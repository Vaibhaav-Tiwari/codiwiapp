import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import {
  CodeChangeSet,
  CodeChangeFile,
  CodeChangeType,
  ChangeSetCreatedEvent,
} from '@codesync/protocol';
import { ObservedFileChange, WatcherService } from './watcher.service.js';
import { computeSha256, isBinaryBuffer, isSensitiveFile, createUnifiedPatch } from '../utils/diff.util.js';
import { logger } from './logger.service.js';

export interface ChangeSetBuilderConfig {
  maxFileSize: number; // Default 2MB
  maxChangeSetSize: number; // Default 10MB
  batchDelayMs: number; // Default 200ms
}

export const MAX_SYNC_FILE_SIZE = 2 * 1024 * 1024;

export class ChangeSetBuilderService extends EventEmitter {
  private fileBaselineMap = new Map<string, { content?: string; hash: string; knownToPeers: boolean }>();
  private pendingBatch: Map<string, ObservedFileChange> = new Map();
  private batchTimer: NodeJS.Timeout | null = null;
  private sequenceCounter: number = 0;
  private actorId: string = 'dev_local';
  public requiresKnownBaseline = false;
  private config: ChangeSetBuilderConfig;

  public setActorId(actorId: string): void {
    if (actorId) this.actorId = actorId;
  }

  public restoreFileBaseline(relativePath: string, hash: string): void {
    this.fileBaselineMap.set(relativePath, { hash, knownToPeers: true });
  }

  public getFileBaseline(relativePath: string): string | undefined {
    return this.fileBaselineMap.get(relativePath)?.hash;
  }

  public hasBaseline(relativePath: string): boolean {
    return this.fileBaselineMap.has(relativePath);
  }

  public hasFileChanged(relativePath: string, absolutePath: string): boolean {
    const baseline = this.fileBaselineMap.get(relativePath);
    if (!baseline) return true;
    if (!fs.existsSync(absolutePath)) return true;
    try {
      const buffer = fs.readFileSync(absolutePath);
      return computeSha256(buffer) !== baseline.hash;
    } catch {
      return false;
    }
  }

  constructor(
    private watcherService: WatcherService,
    config?: Partial<ChangeSetBuilderConfig>
  ) {
    super();
    this.config = {
      maxFileSize: config?.maxFileSize || MAX_SYNC_FILE_SIZE, // 2MB
      maxChangeSetSize: config?.maxChangeSetSize || 10 * 1024 * 1024, // 10MB
      batchDelayMs: config?.batchDelayMs || 200,
    };

    this.watcherService.on('fileChange', (change: ObservedFileChange) => {
      this.handleFileChange(change);
    });
  }

  public setFileBaseline(relativePath: string, absolutePath: string, knownToPeers = false): void {
    if (isSensitiveFile(relativePath) || this.watcherService.isIgnored(relativePath)) {
      return;
    }
    if (!fs.existsSync(absolutePath)) {
      this.fileBaselineMap.delete(relativePath);
      return;
    }

    try {
      const stat = fs.statSync(absolutePath);
      if (stat.size > this.config.maxFileSize) return;

      const buffer = fs.readFileSync(absolutePath);
      const isBinary = isBinaryBuffer(buffer);
      const hash = computeSha256(buffer);
      const content = !isBinary && buffer.length <= 256 * 1024 ? buffer.toString('utf-8') : undefined;

      this.fileBaselineMap.set(relativePath, { content, hash, knownToPeers });
    } catch {
      // Ignore read errors during baseline recording
    }
  }

  public handleFileChange(change: ObservedFileChange): void {
    if (isSensitiveFile(change.filePath) || this.watcherService.isIgnored(change.filePath)) {
      logger.warn('Skipped secret/ignored file in ChangeSet builder', { filePath: change.filePath });
      return;
    }

    if (change.changeType === 'dirCreated' || change.changeType === 'dirDeleted') return;
    this.pendingBatch.set(change.filePath, change);

    if (this.batchTimer) {
      clearTimeout(this.batchTimer);
    }

    this.batchTimer = setTimeout(() => {
      this.batchTimer = null;
      this.flushBatch();
    }, this.config.batchDelayMs);
  }

  public flushBatch(): CodeChangeSet | null {
    if (this.batchTimer) {
      clearTimeout(this.batchTimer);
      this.batchTimer = null;
    }
    if (this.pendingBatch.size === 0) return null;

    const changes = Array.from(this.pendingBatch.values());
    this.pendingBatch.clear();

    const activeWs = this.watcherService.getActiveWorkspace();
    if (!activeWs) return null;

    const changeFiles: CodeChangeFile[] = [];
    let lastChangeSet: CodeChangeSet | null = null;
    let totalSize = 0;

    for (const change of changes) {
      if (change.changeType === 'dirCreated' || change.changeType === 'dirDeleted') {
        continue;
      }
      const absPath = path.join(activeWs.projectPath, change.filePath);
      const changeTypeMap: Record<string, CodeChangeType> = {
        created: 'added',
        modified: 'modified',
        deleted: 'deleted',
        renamed: 'renamed',
      };

      const baseline = this.fileBaselineMap.get(change.filePath);
      const observedType = changeTypeMap[change.changeType] || 'modified';
      const changeType = observedType === 'added' && baseline?.knownToPeers ? 'modified'
        : this.requiresKnownBaseline && observedType === 'modified' && !baseline ? 'added' : observedType;

      if (changeType === 'deleted') {
        if (this.requiresKnownBaseline && !baseline) continue;
        const fileEntry: CodeChangeFile = {
          path: change.filePath,
          changeType: 'deleted',
          baseHash: baseline?.hash,
        };
        if (changeFiles.length >= 50) {
          lastChangeSet = this.emitChangeSet(changeFiles.splice(0), totalSize);
          totalSize = 0;
        }
        changeFiles.push(fileEntry);
        this.fileBaselineMap.delete(change.filePath);
        continue;
      }

      if (!fs.existsSync(absPath)) continue;

      try {
        const stat = fs.statSync(absPath);
        if (!stat.isFile()) {
          continue;
        }
        if (stat.size > this.config.maxFileSize) {
          this.emit('fileTooLarge', change.filePath);
          continue;
        }

        const buffer = fs.readFileSync(absPath);
        const isBinary = isBinaryBuffer(buffer);
        const newHash = computeSha256(buffer);
        if (baseline?.hash === newHash) continue;
        const newContentStr = isBinary ? buffer.toString('base64') : buffer.toString('utf-8');

        let patch: string | undefined;
        if (!isBinary && buffer.length <= 256 * 1024) {
          if (changeType === 'added') patch = createUnifiedPatch(change.filePath, '', newContentStr);
          else if (baseline?.content !== undefined) patch = createUnifiedPatch(change.filePath, baseline.content, newContentStr);
        }

        const fileSizeBytes = buffer.length;
        if (changeFiles.length >= 50 || totalSize + fileSizeBytes > this.config.maxChangeSetSize) {
          lastChangeSet = this.emitChangeSet(changeFiles.splice(0), totalSize);
          totalSize = 0;
        }
        totalSize += fileSizeBytes;

        const fileEntry: CodeChangeFile = {
          path: change.filePath,
          changeType,
          baseHash: baseline?.hash,
          newHash,
          patch,
          contentFallback: newContentStr,
          isBinary,
          fileSizeBytes,
        };

        changeFiles.push(fileEntry);
        // Update baseline
        const content = !isBinary && buffer.length <= 256 * 1024 ? newContentStr : undefined;
        this.fileBaselineMap.set(change.filePath, { content, hash: newHash, knownToPeers: true });

      } catch (err) {
        logger.error('Failed to read file for ChangeSet builder', { filePath: change.filePath, error: err });
      }
    }

    return this.emitChangeSet(changeFiles, totalSize) || lastChangeSet;
  }

  public stop(): void {
    if (this.batchTimer) clearTimeout(this.batchTimer);
    this.batchTimer = null;
    this.pendingBatch.clear();
  }

  public sendSnapshotBatch(paths: string[], target?: { snapshotId: string; recipientId: string }): number {
    const workspace = this.watcherService.getActiveWorkspace();
    if (!workspace) return 0;
    const files: CodeChangeFile[] = [];
    let totalSize = 0;
    let sent = 0;
    for (const relativePath of paths) {
      if (this.watcherService.isIgnored(relativePath)) continue;
      try {
        const absolutePath = path.join(workspace.projectPath, relativePath);
        const stat = fs.lstatSync(absolutePath);
        if (!stat.isFile()) continue;
        if (stat.size > this.config.maxFileSize) {
          this.emit('fileTooLarge', relativePath);
          continue;
        }
        const buffer = fs.readFileSync(absolutePath);
        if (files.length >= 50 || totalSize + buffer.length > this.config.maxChangeSetSize) {
          sent += this.emitChangeSet(files.splice(0), totalSize, true, target)?.files.length || 0;
          totalSize = 0;
        }
        const isBinary = isBinaryBuffer(buffer);
        files.push({
          path: relativePath,
          changeType: 'added',
          newHash: computeSha256(buffer),
          contentFallback: buffer.toString(isBinary ? 'base64' : 'utf-8'),
          isBinary,
          fileSizeBytes: buffer.length,
        });
        totalSize += buffer.length;
      } catch (error) {
        logger.warn('Could not read snapshot file', { filePath: relativePath, error });
      }
    }
    return sent + (this.emitChangeSet(files, totalSize, true, target)?.files.length || 0);
  }

  private emitChangeSet(changeFiles: CodeChangeFile[], totalSize: number, snapshot = false, target?: { snapshotId: string; recipientId: string }): CodeChangeSet | null {
    const activeWs = this.watcherService.getActiveWorkspace();
    if (!activeWs || changeFiles.length === 0) return null;
    const changeSetId = `cs_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
    this.sequenceCounter++;
    const changeSet: CodeChangeSet = {
      changeSetId,
      workspaceId: activeWs.workspaceId,
      projectId: activeWs.workspaceId,
      actorId: this.actorId || 'dev_local',
      deviceId: `mach_${activeWs.workspaceId.slice(0, 8)}`,
      sequence: this.sequenceCounter,
      createdAt: new Date().toISOString(),
      files: changeFiles,
      totalSizeBytes: totalSize,
      ...(snapshot ? { snapshot: true, ...target } : {}),
    };

    const evt: ChangeSetCreatedEvent = {
      type: 'changeset:created',
      changeSet,
      timestamp: new Date().toISOString(),
    };

    logger.info('ChangeSet created', { changeSetId, filesCount: changeFiles.length, totalSize });
    this.emit('changesetCreated', evt);
    return changeSet;
  }
}
