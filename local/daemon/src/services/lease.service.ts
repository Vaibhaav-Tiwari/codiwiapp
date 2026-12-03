import { EventEmitter } from 'node:events';
import {
  FileLease,
  LeaseOwnerType,
  ProviderId,
  FileLeaseAcquiredEvent,
  FileLeaseConflictEvent,
  FileLeaseReleasedEvent,
  FileLeaseExpiredEvent,
} from '@codesync/protocol';
import { DaemonPairingService } from './pairing.service.js';
import { WorkspaceService } from './workspace.service.js';
import { logger } from './logger.service.js';

export interface AcquireLeaseRequest {
  filePath: string;
  ownerId?: string;
  ownerType?: LeaseOwnerType;
  providerId?: ProviderId;
  taskId?: string;
  worktreeId?: string;
  ttlMs?: number;
}

export interface LocalLeaseEntry {
  lease: FileLease;
  timer?: NodeJS.Timeout;
}

export class DaemonLeaseService extends EventEmitter {
  private activeLocalLeases = new Map<string, LocalLeaseEntry>();
  private activeWorkspaceLeases = new Map<string, FileLease>(); // All leases in workspace

  constructor(
    private pairingService: DaemonPairingService,
    private workspaceService: WorkspaceService,
    private cloudUrl: string = 'http://127.0.0.1:8080'
  ) {
    super();
  }

  public getActiveWorkspaceLeases(): FileLease[] {
    const now = Date.now();
    const active: FileLease[] = [];
    for (const lease of this.activeWorkspaceLeases.values()) {
      if (lease.status === 'active' && new Date(lease.expiresAt).getTime() > now) {
        active.push(lease);
      }
    }
    return active;
  }

  public async acquireLease(req: AcquireLeaseRequest): Promise<
    | { status: 'acquired'; lease: FileLease }
    | { status: 'conflict'; existingLease: FileLease; conflictLevel?: 'HARD_COLLISION' | 'ISOLATED_WORKTREE'; worktreeId?: string }
  > {
    const currentWorkspace = this.workspaceService.getCurrentWorkspace();
    const workspaceId = this.pairingService.getPairingStatus().workspaceId || currentWorkspace?.workspaceId;

    if (!workspaceId) {
      throw new Error('No workspace registered or paired for lease acquisition');
    }

    const relPath = this.workspaceService.toWorkspaceRelativePath(
      currentWorkspace?.projectPath || process.cwd(),
      req.filePath
    ) || req.filePath;

    const payload = {
      workspaceId,
      filePath: relPath,
      ownerId: req.ownerId || this.pairingService.getMachineId(),
      ownerType: req.ownerType || 'human',
      providerId: req.providerId,
      taskId: req.taskId,
      worktreeId: req.worktreeId,
      ttlMs: req.ttlMs || 30_000,
    };

    const res = await fetch(`${this.cloudUrl}/api/leases/acquire`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (res.status === 409) {
      const conflictData = (await res.json()) as {
        status: 'conflict';
        existingLease: FileLease;
        conflictLevel?: 'HARD_COLLISION' | 'ISOLATED_WORKTREE';
        worktreeId?: string;
      };
      logger.info('File lease conflict detected', {
        filePath: relPath,
        existingOwner: conflictData.existingLease.ownerId,
        conflictLevel: conflictData.conflictLevel || 'HARD_COLLISION',
      });
      this.emit('conflict', conflictData.existingLease);
      return conflictData;
    }

    if (!res.ok) {
      const errData = await res.json().catch(() => ({ error: 'Acquire failed' }));
      throw new Error(errData.error || `HTTP ${res.status} lease acquire failed`);
    }

    const acquiredData = (await res.json()) as { status: 'acquired'; lease: FileLease };
    const lease = acquiredData.lease;

    this.registerLocalLease(lease, payload.ttlMs);
    this.activeWorkspaceLeases.set(lease.leaseId, lease);

    logger.info('File lease acquired successfully', { leaseId: lease.leaseId, filePath: lease.filePath });
    this.emit('acquired', lease);

    return acquiredData;
  }

  public async heartbeatLease(leaseId: string, ownerId?: string): Promise<FileLease | null> {
    const entry = this.activeLocalLeases.get(leaseId);
    const targetOwnerId = ownerId || entry?.lease.ownerId || this.pairingService.getMachineId();
    const workspaceId = entry?.lease.workspaceId || this.pairingService.getPairingStatus().workspaceId;

    if (!workspaceId) return null;

    const res = await fetch(`${this.cloudUrl}/api/leases/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspaceId,
        leaseId,
        ownerId: targetOwnerId,
        ttlMs: 30_000,
      }),
    });

    if (!res.ok) {
      this.clearLocalLeaseTimer(leaseId);
      this.activeLocalLeases.delete(leaseId);
      return null;
    }

    const data = (await res.json()) as { success: boolean; lease: FileLease };
    if (entry) {
      entry.lease = data.lease;
    }
    this.activeWorkspaceLeases.set(leaseId, data.lease);
    return data.lease;
  }

  public async releaseLease(leaseId: string, ownerId?: string): Promise<boolean> {
    const entry = this.activeLocalLeases.get(leaseId);
    const targetOwnerId = ownerId || entry?.lease.ownerId || this.pairingService.getMachineId();
    const workspaceId = entry?.lease.workspaceId || this.pairingService.getPairingStatus().workspaceId;

    this.clearLocalLeaseTimer(leaseId);
    this.activeLocalLeases.delete(leaseId);

    if (!workspaceId) return false;

    try {
      const res = await fetch(`${this.cloudUrl}/api/leases/release`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceId,
          leaseId,
          ownerId: targetOwnerId,
        }),
      });

      if (res.ok) {
        const data = (await res.json()) as { success: boolean; lease: FileLease };
        this.activeWorkspaceLeases.delete(leaseId);
        logger.info('File lease released cleanly', { leaseId });
        this.emit('released', data.lease);
        return true;
      }
    } catch (err) {
      logger.warn('Failed to release lease on cloud server', { leaseId, error: err });
    }

    return false;
  }

  public handleIncomingLeaseEvent(
    event: FileLeaseAcquiredEvent | FileLeaseConflictEvent | FileLeaseReleasedEvent | FileLeaseExpiredEvent
  ): void {
    if (event.type === 'file:lease:acquired') {
      this.activeWorkspaceLeases.set(event.lease.leaseId, event.lease);
      this.emit('acquired', event.lease);
    } else if (event.type === 'file:lease:conflict') {
      this.emit('conflict', event.existingLease);
    } else if (event.type === 'file:lease:released') {
      this.activeWorkspaceLeases.delete(event.leaseId);
      this.emit('released', { leaseId: event.leaseId, filePath: event.filePath, ownerId: event.ownerId });
    } else if (event.type === 'file:lease:expired') {
      this.activeWorkspaceLeases.delete(event.leaseId);
      this.clearLocalLeaseTimer(event.leaseId);
      this.activeLocalLeases.delete(event.leaseId);
      this.emit('expired', { leaseId: event.leaseId, filePath: event.filePath, ownerId: event.ownerId });
    }
  }

  public handleReconnect(): void {
    this.clearAllLocalLeases();
    logger.info('Daemon reconnected; local lease timers reset safely');
  }

  public clearAllLocalLeases(): void {
    for (const leaseId of Array.from(this.activeLocalLeases.keys())) {
      this.clearLocalLeaseTimer(leaseId);
    }
    this.activeLocalLeases.clear();
    this.activeWorkspaceLeases.clear();
  }

  private registerLocalLease(lease: FileLease, ttlMs: number): void {
    this.clearLocalLeaseTimer(lease.leaseId);

    // Heartbeat interval at 50% of TTL (e.g., every 15s for 30s TTL)
    const intervalMs = Math.max(2000, Math.floor(ttlMs / 2));
    const timer = setInterval(() => {
      this.heartbeatLease(lease.leaseId, lease.ownerId).catch((err) => {
        logger.warn('Lease heartbeat failed', { leaseId: lease.leaseId, error: err });
      });
    }, intervalMs);

    if (timer.unref) {
      timer.unref();
    }

    this.activeLocalLeases.set(lease.leaseId, { lease, timer });
  }

  private clearLocalLeaseTimer(leaseId: string): void {
    const entry = this.activeLocalLeases.get(leaseId);
    if (entry?.timer) {
      clearInterval(entry.timer);
      entry.timer = undefined;
    }
  }
}
