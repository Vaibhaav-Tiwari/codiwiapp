import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import {
  CodeChangeSet,
  ChangeSetStatus,
  ChangeSetAckEvent,
  ChangeSetFailedEvent,
} from '@codesync/protocol';
import { computeSha256, isSensitiveFile } from '../utils/diff.util.js';
import { ChangeSetApplierService, resolveWorkspaceFile } from './changeset-applier.service.js';
import { WatcherService } from './watcher.service.js';
import { logger } from './logger.service.js';

export interface ReceivedChangeSetRecord {
  changeSet: CodeChangeSet;
  status: ChangeSetStatus;
  receivedAt: string;
  verifiedAt?: string;
  failureReason?: string;
  appliedFiles?: string[];
  conflictFiles?: string[];
  conflictDetails?: import('@codesync/protocol').ConflictDetails;
}

export class ChangeSetReceiverService extends EventEmitter {
  private receivedStore: Map<string, ReceivedChangeSetRecord> = new Map();
  private processedSetIds: Set<string> = new Set();
  private lastReceivedSequenceMap: Map<string, number> = new Map();
  private maxStoredRecords: number = 500;
  private maxFileSize: number = 2 * 1024 * 1024; // 2MB
  private maxChangeSetSize: number = 10 * 1024 * 1024; // 10MB
  private applier: ChangeSetApplierService;

  constructor(private storageDir?: string) {
    super();
    this.applier = new ChangeSetApplierService();
  }

  public setStorageDir(dir: string): void {
    this.storageDir = dir;
    if (dir && !fs.existsSync(dir)) {
      try {
        fs.mkdirSync(dir, { recursive: true });
      } catch {
        // ignore dir creation error if fallback
      }
    }
  }

  public isDuplicate(changeSetId: string): boolean {
    return this.processedSetIds.has(changeSetId);
  }

  public getRecord(changeSetId: string): ReceivedChangeSetRecord | undefined {
    return this.receivedStore.get(changeSetId);
  }

  public getLatestRecord(): ReceivedChangeSetRecord | undefined {
    const all = Array.from(this.receivedStore.values());
    return all.length > 0 ? all[all.length - 1] : undefined;
  }

  public processIncomingChangeSet(
    changeSet: CodeChangeSet,
    authenticatedWorkspaceId?: string,
    workspaceRoot?: string,
    watcherService?: WatcherService,
    beforeReplace?: (file: string, content: Buffer) => void
  ): ChangeSetAckEvent | ChangeSetFailedEvent {
    const { changeSetId, workspaceId, projectId, deviceId, sequence, totalSizeBytes, files } = changeSet;

    // 1. Idempotent Duplicate Protection
    if (this.isDuplicate(changeSetId)) {
      logger.info('Duplicate ChangeSet received, returning previous ACK', { changeSetId });
      const existing = this.receivedStore.get(changeSetId);
      return {
        type: 'changeset:ack',
        changeSetId,
        projectId,
        workspaceId,
        recipientDeviceId: deviceId,
        status: existing?.status || 'VERIFIED',
        failureReason: existing?.failureReason,
        conflictDetails: existing?.conflictDetails,
        timestamp: new Date().toISOString(),
      };
    }

    // 2. Strict Workspace Isolation Validation
    if (authenticatedWorkspaceId && workspaceId !== authenticatedWorkspaceId) {
      logger.warn('ChangeSet rejected: Workspace ID mismatch', { changeSetId, workspaceId, authenticatedWorkspaceId });
      return {
        type: 'changeset:failed',
        changeSetId,
        projectId,
        workspaceId,
        recipientDeviceId: deviceId,
        error: 'ERR_UNAUTHORIZED: Mismatched workspace authorization',
        timestamp: new Date().toISOString(),
      };
    }

    // 3. Total Size Limit Check
    if (totalSizeBytes > this.maxChangeSetSize) {
      logger.warn('ChangeSet rejected: Exceeds total size limit', { changeSetId, totalSizeBytes });
      return {
        type: 'changeset:failed',
        changeSetId,
        projectId,
        workspaceId,
        recipientDeviceId: deviceId,
        error: `EXCEEDS_SIZE_LIMIT: ChangeSet size ${totalSizeBytes} exceeds maximum ${this.maxChangeSetSize}`,
        timestamp: new Date().toISOString(),
      };
    }

    // 4. File Safety & Path Traversal Verification
    for (const file of files) {
      const normPath = file.path.replace(/\\/g, '/');

      // Comprehensive path traversal security check
      if (
        normPath === '..' ||
        normPath.startsWith('../') ||
        normPath.includes('/../') ||
        normPath.endsWith('/..') ||
        normPath.startsWith('/') ||
        /^[a-zA-Z]:/.test(normPath)
      ) {
        logger.error('Security Violation: Path traversal detected in ChangeSet', { changeSetId, path: file.path });
        return {
          type: 'changeset:failed',
          changeSetId,
          projectId,
          workspaceId,
          recipientDeviceId: deviceId,
          error: `SECURITY_VIOLATION: Invalid path traversal attempt in file "${file.path}"`,
          timestamp: new Date().toISOString(),
        };
      }

      // Secret & Sensitive file check
      if (isSensitiveFile(normPath)) {
        logger.error('Security Violation: Sensitive file transfer rejected', { changeSetId, path: file.path });
        return {
          type: 'changeset:failed',
          changeSetId,
          projectId,
          workspaceId,
          recipientDeviceId: deviceId,
          error: `SECURITY_VIOLATION: Sensitive credential file "${file.path}" rejected`,
          timestamp: new Date().toISOString(),
        };
      }

      // File Size Check
      if ((file.fileSizeBytes || 0) > this.maxFileSize) {
        return {
          type: 'changeset:failed',
          changeSetId,
          projectId,
          workspaceId,
          recipientDeviceId: deviceId,
          error: `EXCEEDS_FILE_SIZE_LIMIT: File "${file.path}" exceeds size limit ${this.maxFileSize}`,
          timestamp: new Date().toISOString(),
        };
      }

      // Hash verification for fallback content
      if (file.contentFallback && file.newHash && !file.isBinary) {
        const computed = computeSha256(file.contentFallback);
        if (computed !== file.newHash) {
          logger.error('Hash Verification Failed', { changeSetId, path: file.path, expected: file.newHash, computed });
          return {
            type: 'changeset:failed',
            changeSetId,
            projectId,
            workspaceId,
            recipientDeviceId: deviceId,
            error: `VERIFICATION_FAILED: Hash mismatch for file "${file.path}"`,
            timestamp: new Date().toISOString(),
          };
        }
      }
    }

    // 5. Sequence Gap Detection
    const lastSeq = this.lastReceivedSequenceMap.get(workspaceId) || 0;
    if (sequence > lastSeq + 1 && lastSeq !== 0) {
      logger.warn('Sequence gap detected in incoming ChangeSets', { workspaceId, lastSeq, receivedSeq: sequence });
    }
    this.lastReceivedSequenceMap.set(workspaceId, sequence);

    const now = new Date().toISOString();

    // 8. Step 18B: Automatic Patch Application (if workspaceRoot provided)
    let finalStatus: ChangeSetStatus = 'READY_TO_APPLY';
    let failureReason: string | undefined = undefined;
    let appliedFiles: string[] = [];
    let conflictFiles: string[] = [];
    let conflictDetails: import('@codesync/protocol').ConflictDetails | undefined = undefined;

    if (workspaceRoot && fs.existsSync(workspaceRoot)) {
      try {
        const applyResult = this.applier.applyChangeSet(changeSet, { workspaceRoot, watcherService, applyIndependentFiles: Boolean(beforeReplace), beforeReplace });
        finalStatus = applyResult.status;
        failureReason = applyResult.failureReason;
        appliedFiles = applyResult.appliedFiles;
        conflictFiles = applyResult.conflictFiles || [];
        conflictDetails = applyResult.conflictDetails;
      } catch (error) {
        finalStatus = 'FAILED';
        failureReason = error instanceof Error ? error.message : 'Could not read or update the workspace.';
      }
    }

    const record: ReceivedChangeSetRecord = {
      changeSet,
      status: finalStatus,
      receivedAt: now,
      verifiedAt: finalStatus === 'VERIFIED' ? now : undefined,
      failureReason,
      appliedFiles,
      conflictFiles,
      conflictDetails,
    };

    if (finalStatus !== 'FAILED') {
      this.processedSetIds.add(changeSetId);
      if (this.processedSetIds.size > this.maxStoredRecords) {
        const oldest = this.processedSetIds.values().next().value;
        if (oldest) this.processedSetIds.delete(oldest);
      }

    }
    this.receivedStore.set(changeSetId, record);
    if (this.storageDir && finalStatus === 'READY_TO_APPLY' && /^[a-zA-Z0-9_-]+$/.test(changeSetId)) {
      try {
        fs.writeFileSync(path.join(this.storageDir, changeSetId + '.pending.json'), JSON.stringify(changeSet));
      } catch (error) {
        logger.warn('Failed to save pending file updates', { changeSetId, error });
      }
    }
    if (this.storageDir && finalStatus === 'CONFLICTED' && /^[a-zA-Z0-9_-]+$/.test(changeSetId)) {
      try {
        fs.writeFileSync(path.join(this.storageDir, changeSetId + '.conflict.json'), JSON.stringify(record));
      } catch (error) {
        logger.warn('Failed to save unresolved conflict', { changeSetId, error });
      }
    }

    logger.info(`ChangeSet processed: ${finalStatus}`, { changeSetId, filesCount: files.length, status: finalStatus });

    this.emit('changesetProcessed', record);

    // Return ACK
    return {
      type: 'changeset:ack',
      changeSetId,
      projectId,
      workspaceId,
      recipientDeviceId: deviceId,
      status: finalStatus,
      failureReason,
      conflictDetails,
      timestamp: now,
    };
  }

  public resolveConflict(target?: string): boolean {
    let resolvedAny = false;
    for (const [id, record] of this.receivedStore.entries()) {
      if (record.status === 'CONFLICTED') {
        if (!target || id === target || record.conflictFiles?.includes(target)) {
          record.status = 'APPLIED';
          record.failureReason = undefined;
          record.conflictDetails = undefined;
          this.clearConflictArtifact(id);
          resolvedAny = true;
          logger.info('Conflict resolved manually/by user action', { changeSetId: id, target });
        }
      }
    }
    return resolvedAny;
  }

  public recheckConflicts(workspaceRoot?: string): void {
    if (!workspaceRoot || !fs.existsSync(workspaceRoot)) return;
    for (const [_, record] of this.receivedStore.entries()) {
      if (record.status === 'CONFLICTED' && record.conflictFiles) {
        const resolvedAll = record.conflictFiles.every((relPath) => {
          const abs = path.resolve(workspaceRoot, relPath.replace(/\\/g, '/'));
          return fs.existsSync(abs);
        });
        if (resolvedAll) {
          record.status = 'APPLIED';
          record.failureReason = undefined;
          record.conflictDetails = undefined;
        }
      }
    }
  }

  private clearConflictArtifact(changeSetId: string): void {
    if (!this.storageDir || !/^[a-zA-Z0-9_-]+$/.test(changeSetId)) return;
    try { fs.unlinkSync(path.join(this.storageDir, changeSetId + '.conflict.json')); } catch {}
  }

  public recoverPendingChangeSets(workspaceRoot: string, watcherService?: WatcherService, includeLegacy = true): void {
    if (!this.storageDir || !fs.existsSync(this.storageDir)) return;
    for (const file of fs.readdirSync(this.storageDir)) {
      if (!file.endsWith('.json')) continue;
      try {
        const filePath = path.join(this.storageDir, file);
        const stored = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
        if (file.endsWith('.conflict.json')) {
          const record: ReceivedChangeSetRecord = stored;
          const id = record.changeSet.changeSetId;
          if (record.status !== 'CONFLICTED' || file !== id + '.conflict.json') continue;
          this.receivedStore.set(id, record);
          this.processedSetIds.add(id);
        } else if (includeLegacy || file.endsWith('.pending.json')) {
          const changeSet: CodeChangeSet = stored;
          if (!changeSet.changeSetId) continue;
          const expectedWorkspace = watcherService?.getActiveWorkspace()?.workspaceId || changeSet.workspaceId;
          const result = this.processIncomingChangeSet(changeSet, expectedWorkspace, workspaceRoot, watcherService);
          if (result.type === 'changeset:ack' && ['VERIFIED', 'CONFLICTED', 'APPLIED'].includes(result.status)) fs.unlinkSync(filePath);
        }
      } catch {}
    }
  }

  public hasStoredConflict(changeSetId: string): boolean {
    return Boolean(this.storageDir && /^[a-zA-Z0-9_-]+$/.test(changeSetId)
      && fs.existsSync(path.join(this.storageDir, changeSetId + '.conflict.json')));
  }

  public getConflictedRecords(): ReceivedChangeSetRecord[] {
    return Array.from(this.receivedStore.values()).filter((r) => r.status === 'CONFLICTED');
  }

  public acceptRemoteConflict(
    changeSetId: string,
    workspaceRoot?: string,
    watcherService?: WatcherService,
    beforeReplace?: (file: string, content: Buffer) => void
  ): boolean {
    const record = this.receivedStore.get(changeSetId);
    if (!record || record.status !== 'CONFLICTED' || !workspaceRoot) return false;
    const resolvedRoot = path.resolve(workspaceRoot);
    if (!fs.existsSync(resolvedRoot)) return false;

    try {
      const replacement = record.changeSet.files.filter(file => !record.appliedFiles?.includes(file.path)).map(file => {
        const normPath = file.path.replace(/\\/g, '/');
        if (isSensitiveFile(normPath) || watcherService?.isIgnored(normPath)) throw new Error('File is excluded from sync.');
        const absPath = resolveWorkspaceFile(resolvedRoot, normPath);
        const current = fs.existsSync(absPath) ? fs.readFileSync(absPath) : undefined;
        if (file.changeType === 'renamed' && file.previousPath) {
          const previous = resolveWorkspaceFile(resolvedRoot, file.previousPath);
          const content = fs.existsSync(previous) ? fs.readFileSync(previous) : undefined;
          return { ...file, baseHash: content ? computeSha256(content) : undefined };
        }
        const changeType = file.changeType === 'deleted' ? 'deleted' : current ? 'modified' : 'added';
        return { ...file, changeType, baseHash: current ? computeSha256(current) : undefined } as typeof file;
      });
      const result = this.applier.applyChangeSet({ ...record.changeSet, snapshot: false, files: replacement }, { workspaceRoot, watcherService, beforeReplace });
      if (!result.success) return false;
      record.status = 'APPLIED';
      record.appliedFiles = [...(record.appliedFiles || []), ...result.appliedFiles];
      record.failureReason = undefined;
      record.conflictDetails = undefined;
      record.conflictFiles = [];
      this.clearConflictArtifact(changeSetId);
      this.emit('changesetProcessed', record);
      logger.info('Conflict accepted remote version cleanly', { changeSetId });
      return true;
    } catch (err) {
      logger.error('Failed to accept remote conflict resolution', { changeSetId, error: err });
      return false;
    }
  }

  public getAllRecords(): ReceivedChangeSetRecord[] {
    return Array.from(this.receivedStore.values());
  }
}

