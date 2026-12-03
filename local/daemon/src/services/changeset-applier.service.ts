import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { CodeChangeSet, ChangeSetStatus } from '@codesync/protocol';
import { computeSha256, applyUnifiedPatch, isSensitiveFile } from '../utils/diff.util.js';
import { WatcherService } from './watcher.service.js';
import { logger } from './logger.service.js';

export interface ApplyChangeSetOptions {
  workspaceRoot: string;
  watcherService?: WatcherService;
  applyIndependentFiles?: boolean;
  beforeReplace?: (file: string, content: Buffer) => void;
}

export interface ApplyResult {
  success: boolean;
  status: ChangeSetStatus;
  appliedFiles: string[];
  conflictFiles?: string[];
  conflictDetails?: import('@codesync/protocol').ConflictDetails;
  failureReason?: string;
  verifiedAt?: string;
}

interface BackupItem {
  absPath: string;
  relativePath: string;
  exists: boolean;
  content?: Buffer;
}

export function resolveWorkspaceFile(root: string, relativePath: string): string {
  const normalized = relativePath.split(String.fromCharCode(92)).join('/');
  const parts = normalized.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || part.includes(':'))) {
    throw new Error('File is outside the workspace.');
  }
  let target = root;
  for (const part of parts) {
    target = path.join(target, part);
    try {
      if (fs.lstatSync(target).isSymbolicLink()) throw new Error('Symbolic links cannot receive file updates.');
    } catch (error: any) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return target;
}

function writeWorkspaceFile(absolutePath: string, content: Buffer): void {
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  const temporary = absolutePath + '.codesync.tmp_' + randomUUID();
  try {
    fs.writeFileSync(temporary, content, { flag: 'wx' });
    fs.renameSync(temporary, absolutePath);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

export class ChangeSetApplierService {
  public applyChangeSet(
    changeSet: CodeChangeSet,
    options: ApplyChangeSetOptions
  ): ApplyResult {
    const { workspaceRoot, watcherService } = options;
    const { changeSetId } = changeSet;
    const files = changeSet.files.filter(file => !watcherService?.isIgnored(file.path));

    if (!workspaceRoot || !fs.existsSync(workspaceRoot)) {
      return {
        success: false,
        status: 'FAILED',
        appliedFiles: [],
        failureReason: `INVALID_WORKSPACE: Workspace root directory does not exist: "${workspaceRoot}"`,
      };
    }

    const resolvedRoot = path.resolve(workspaceRoot);
    const conflictFiles: string[] = [];
    const alreadyCurrent = new Set<string>();

    // --- PHASE 1: PRE-CHECK SAFETY & CONFLICT DETECTION ---
    for (const file of files) {
      const normPath = file.path.replace(/\\/g, '/');
      let absPath: string;
      try {
        absPath = resolveWorkspaceFile(resolvedRoot, normPath);
        if (file.previousPath) resolveWorkspaceFile(resolvedRoot, file.previousPath);
      } catch {
        logger.error('Security Violation: ChangeSet applier blocked path traversal', {
          changeSetId,
          path: file.path,
        });
        return {
          success: false,
          status: 'FAILED',
          appliedFiles: [],
          failureReason: `SECURITY_VIOLATION: Invalid path traversal in "${file.path}"`,
        };
      }

      // 2. Sensitive File Guard
      if (isSensitiveFile(normPath) || (file.previousPath && (isSensitiveFile(file.previousPath) || watcherService?.isIgnored(file.previousPath)))) {
        logger.error('Security Violation: ChangeSet applier blocked sensitive file update', {
          changeSetId,
          path: file.path,
        });
        return {
          success: false,
          status: 'FAILED',
          appliedFiles: [],
          failureReason: `SECURITY_VIOLATION: Target file "${file.path}" is restricted`,
        };
      }

      // 3. Local Modification & Conflict Detection
      const existsLocally = fs.existsSync(absPath);

      if (file.changeType === 'modified') {
        if (!existsLocally) {
          logger.warn('Conflict: Target file does not exist locally for modification', {
            changeSetId,
            path: file.path,
          });
          conflictFiles.push(file.path);
        } else {
          const currentContent = fs.readFileSync(absPath);
          const currentHash = computeSha256(currentContent);

          if (file.newHash && currentHash === file.newHash) alreadyCurrent.add(file.path);
          if (file.baseHash && currentHash !== file.baseHash && currentHash !== file.newHash) {
            logger.warn('Conflict: Local file modified since sender base hash', {
              changeSetId,
              path: file.path,
              expectedBase: file.baseHash,
              currentHash,
            });
            conflictFiles.push(file.path);
          }
        }
      } else if (file.changeType === 'deleted') {
        if (existsLocally) {
          const currentContent = fs.readFileSync(absPath);
          const currentHash = computeSha256(currentContent);

          if (file.baseHash && currentHash !== file.baseHash) {
            logger.warn('Conflict: Local file modified, refusing safe deletion', {
              changeSetId,
              path: file.path,
              expectedBase: file.baseHash,
              currentHash,
            });
            conflictFiles.push(file.path);
          }
        }
      } else if (file.changeType === 'added') {
        if (existsLocally) {
          const currentContent = fs.readFileSync(absPath);
          const currentHash = computeSha256(currentContent);

          if (file.newHash && currentHash === file.newHash) alreadyCurrent.add(file.path);
          if (file.newHash && currentHash !== file.newHash) {
            logger.warn('Conflict: File already exists locally with differing content', {
              changeSetId,
              path: file.path,
            });
            conflictFiles.push(file.path);
          }
        }
      } else if (file.changeType === 'renamed') {
        const prevPath = file.previousPath || file.path;
        const prevAbsPath = path.resolve(resolvedRoot, prevPath);
        if (!fs.existsSync(prevAbsPath)) {
          if (!file.newHash || !existsLocally || computeSha256(fs.readFileSync(absPath)) !== file.newHash) conflictFiles.push(file.path);
        } else {
          const prevHash = computeSha256(fs.readFileSync(prevAbsPath));
          if ((file.baseHash && prevHash !== file.baseHash) || (prevAbsPath !== absPath && existsLocally
            && computeSha256(fs.readFileSync(absPath)) !== file.newHash)) {
            conflictFiles.push(file.path);
          }
        }
      }
    }

    if (conflictFiles.length > 0) {
      const firstConflictPath = conflictFiles[0];
      const conflictFileObj = files.find((f) => f.path === firstConflictPath);
      let localHash: string | undefined = undefined;
      const absConf = path.resolve(resolvedRoot, firstConflictPath.replace(/\\/g, '/'));
      if (fs.existsSync(absConf)) {
        localHash = computeSha256(fs.readFileSync(absConf));
      }

      const conflictDetails = {
        filePath: firstConflictPath,
        reason: `Local modifications in "${firstConflictPath}" conflict with incoming ChangeSet ${changeSetId}`,
        changeSetId,
        actorId: changeSet.actorId,
        displayName: changeSet.displayName,
        baseHash: conflictFileObj?.baseHash,
        currentHash: localHash,
        timestamp: new Date().toISOString(),
      };

      logger.info('Conflicting files require review', {
        changeSetId,
        conflictFiles,
        conflictDetails,
      });
      let appliedFiles: string[] = [];
      if (changeSet.snapshot || options.applyIndependentFiles) {
        const conflicts = new Set(conflictFiles);
        const blockedPaths = new Set<string>();
        for (const file of files.filter(file => conflicts.has(file.path))) {
          blockedPaths.add(file.path);
          if (file.previousPath) blockedPaths.add(file.previousPath);
        }
        const independent = files.filter(file => !blockedPaths.has(file.path) && (!file.previousPath || !blockedPaths.has(file.previousPath)));
        if (independent.length > 0) {
          const result = this.applyChangeSet({ ...changeSet, snapshot: false, files: independent }, { ...options, applyIndependentFiles: false });
          if (result.status === 'FAILED') return result;
          if (result.conflictFiles) return result;
          appliedFiles = result.appliedFiles;
        }
        for (const file of files) {
          if (!independent.includes(file) && !conflicts.has(file.path)) conflictFiles.push(file.path);
        }
      }
      return {
        success: false,
        status: 'CONFLICTED',
        appliedFiles,
        conflictFiles,
        conflictDetails,
        failureReason: `CONFLICTED: Local modifications conflict with incoming update in ${conflictFiles.join(', ')}`,
      };
    }

    // --- PHASE 2: BACKUP PREPARATION FOR ATOMIC ROLLBACK ---
    const backups: BackupItem[] = [];
    for (const file of files) {
      if (alreadyCurrent.has(file.path)) continue;
      const normPath = file.path.replace(/\\/g, '/');
      const absPath = path.resolve(resolvedRoot, normPath);
      const exists = fs.existsSync(absPath);
      const content = exists ? fs.readFileSync(absPath) : undefined;
      backups.push({
        absPath,
        relativePath: normPath,
        exists,
        content,
      });
      if (content && file.newHash !== computeSha256(content)) options.beforeReplace?.(normPath, content);

      if (file.changeType === 'renamed' && file.previousPath) {
        const prevAbsPath = path.resolve(resolvedRoot, file.previousPath);
        const prevExists = fs.existsSync(prevAbsPath);
        const prevContent = prevExists ? fs.readFileSync(prevAbsPath) : undefined;
        backups.push({
          absPath: prevAbsPath,
          relativePath: file.previousPath,
          exists: prevExists,
          content: prevContent,
        });
        if (prevContent && prevAbsPath !== absPath) options.beforeReplace?.(file.previousPath, prevContent);
      }
    }

    // Rollback helper function
    const rollback = () => {
      logger.warn('Rolling back ChangeSet application to original state...', { changeSetId });
      for (const item of backups) {
        try {
          if (item.exists && item.content) {
            fs.mkdirSync(path.dirname(item.absPath), { recursive: true });
            fs.writeFileSync(item.absPath, item.content);
          } else if (!item.exists && fs.existsSync(item.absPath)) {
            fs.unlinkSync(item.absPath);
          }
        } catch (err) {
          logger.error('Rollback error encountered for file', { path: item.relativePath, err });
        }
      }
    };

    // --- PHASE 3: ATOMIC APPLICATION & HASH VERIFICATION ---
    const appliedFiles: string[] = [];

    try {
      for (const file of files) {
        const normPath = file.path.replace(/\\/g, '/');
        if (alreadyCurrent.has(file.path)) {
          appliedFiles.push(normPath);
          continue;
        }
        const absPath = path.resolve(resolvedRoot, normPath);

        if (watcherService) {
          watcherService.suppressPath(normPath, 10000, file.changeType === 'deleted' ? null : file.newHash);
          if (file.previousPath) {
            watcherService.suppressPath(file.previousPath, 10000, null);
          }
        }

        if (file.changeType === 'added' || file.changeType === 'modified') {
          let oldContent = '';
          if (fs.existsSync(absPath)) {
            oldContent = fs.readFileSync(absPath, 'utf-8');
          }

          let newContent: string | null = null;

          // Try unified patch application first
          if (file.patch) {
            const patched = applyUnifiedPatch(oldContent, file.patch);
            if (patched !== null && file.newHash && computeSha256(patched) === file.newHash) {
              newContent = patched;
            } else if (patched !== null && !file.newHash) {
              newContent = patched;
            }
          }

          // Fallback to full content fallback if patch fails or isn't provided
          if (newContent === null && file.contentFallback !== undefined) {
            newContent = file.contentFallback;
          } else if (newContent === null && file.patch) {
            newContent = applyUnifiedPatch(oldContent, file.patch);
          }

          if (newContent === null) {
            rollback();
            return {
              success: false,
              status: 'FAILED',
              appliedFiles: [],
              failureReason: `PATCH_FAILED: Could not apply patch or missing content for "${file.path}"`,
            };
          }

          // Strict Hash Verification
          const appliedHash = computeSha256(file.isBinary ? Buffer.from(newContent, 'base64') : newContent);
          if (file.newHash && appliedHash !== file.newHash) {
            logger.error('Post-apply SHA-256 hash mismatch', {
              path: file.path,
              expected: file.newHash,
              computed: appliedHash,
            });
            rollback();
            return {
              success: false,
              status: 'FAILED',
              appliedFiles: [],
              failureReason: `VERIFICATION_FAILED: Hash mismatch for file "${file.path}" (Expected: ${file.newHash}, Computed: ${appliedHash})`,
            };
          }

          // Atomic write via temp file
          writeWorkspaceFile(absPath, Buffer.from(newContent, file.isBinary ? 'base64' : 'utf-8'));
          appliedFiles.push(normPath);

        } else if (file.changeType === 'deleted') {
          if (fs.existsSync(absPath)) {
            fs.unlinkSync(absPath);
          }
          const parent = path.dirname(absPath);
          if (path.basename(absPath) === '.gitkeep' && parent !== resolvedRoot) {
            try { fs.rmdirSync(parent); } catch {}
          }
          appliedFiles.push(normPath);

        } else if (file.changeType === 'renamed') {
          const prevPath = file.previousPath || file.path;
          const prevAbsPath = path.resolve(resolvedRoot, prevPath);

          const sourceExists = fs.existsSync(prevAbsPath);
          const contentToMove = file.contentFallback !== undefined ? Buffer.from(file.contentFallback, file.isBinary ? 'base64' : 'utf-8')
            : sourceExists ? fs.readFileSync(prevAbsPath) : fs.existsSync(absPath) ? fs.readFileSync(absPath) : undefined;

          if (!contentToMove || (file.newHash && computeSha256(contentToMove) !== file.newHash)) {
            rollback();
            return {
              success: false,
              status: 'FAILED',
              appliedFiles: [],
              failureReason: `RENAME_FAILED: Source content not available for "${file.path}"`,
            };
          }

          writeWorkspaceFile(absPath, contentToMove);
          if (sourceExists && prevAbsPath !== absPath) fs.unlinkSync(prevAbsPath);
          appliedFiles.push(normPath);
        }
      }

      // --- PHASE 4: FINAL INTEGRITY VERIFICATION ---
      for (const file of files) {
        if (file.changeType === 'added' || file.changeType === 'modified') {
          const normPath = file.path.replace(/\\/g, '/');
          const absPath = path.resolve(resolvedRoot, normPath);
          if (!fs.existsSync(absPath)) {
            rollback();
            return {
              success: false,
              status: 'FAILED',
              appliedFiles: [],
              failureReason: `VERIFICATION_FAILED: File missing after write "${file.path}"`,
            };
          }
          const finalHash = computeSha256(fs.readFileSync(absPath));
          if (file.newHash && finalHash !== file.newHash) {
            rollback();
            return {
              success: false,
              status: 'FAILED',
              appliedFiles: [],
              failureReason: `VERIFICATION_FAILED: Final disk hash mismatch for "${file.path}"`,
            };
          }
        }
      }

      const now = new Date().toISOString();
      logger.info('ChangeSet automatically applied and verified cleanly', {
        changeSetId,
        appliedFiles,
      });

      return {
        success: true,
        status: 'VERIFIED',
        appliedFiles,
        verifiedAt: now,
      };

    } catch (err: any) {
      rollback();
      logger.error('Error during ChangeSet application', { changeSetId, err });
      return {
        success: false,
        status: 'FAILED',
        appliedFiles: [],
        failureReason: `APPLICATION_ERROR: ${err.message || String(err)}`,
      };
    }
  }
}
