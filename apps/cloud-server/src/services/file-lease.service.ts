import {
  FileLease,
  LeaseOwnerType,
  ProviderId,
  ISO8601Timestamp,
} from '@codesync/protocol';

export const DEFAULT_LEASE_TTL_MS = 30_000; // 30 seconds

export interface AcquireLeaseParams {
  workspaceId: string;
  filePath: string;
  ownerId: string;
  ownerType: LeaseOwnerType;
  providerId?: ProviderId;
  taskId?: string;
  worktreeId?: string;
  ttlMs?: number;
}

export type AcquireLeaseResult =
  | { status: 'acquired'; lease: FileLease }
  | {
      status: 'conflict';
      existingLease: FileLease;
      conflictLevel: 'HARD_COLLISION' | 'ISOLATED_WORKTREE';
      worktreeId?: string;
    };

export class FileLeaseService {
  // Map<workspaceId, Map<leaseId, FileLease>>
  private leasesByWorkspace = new Map<string, Map<string, FileLease>>();
  // Map<workspaceId, Map<normalizedFilePath, leaseId>>
  private activePathToLeaseId = new Map<string, Map<string, string>>();

  public normalizePath(filePath: string): string {
    if (!filePath) throw new Error('File path cannot be empty');
    let normalized = filePath.replace(/\\/g, '/');
    if (normalized.startsWith('./')) {
      normalized = normalized.substring(2);
    }
    // Reject root traversal
    if (normalized.startsWith('/') || normalized.includes('../') || normalized.includes('..\\')) {
      throw new Error(`Invalid file path traversal outside workspace: ${filePath}`);
    }
    return normalized;
  }

  public acquireLease(params: AcquireLeaseParams): AcquireLeaseResult {
    const { workspaceId, ownerId, ownerType, providerId, taskId, worktreeId } = params;
    const ttlMs = params.ttlMs || DEFAULT_LEASE_TTL_MS;
    const normalizedPath = this.normalizePath(params.filePath);

    this.cleanExpiredLeases(workspaceId);

    const activePaths = this.getWorkspacePathMap(workspaceId);
    const leaseMap = this.getWorkspaceLeaseMap(workspaceId);

    const existingLeaseId = activePaths.get(normalizedPath);
    if (existingLeaseId) {
      const existing = leaseMap.get(existingLeaseId);
      if (existing && existing.status === 'active' && new Date(existing.expiresAt).getTime() > Date.now()) {
        // Same owner acquiring/renewing lease
        if (existing.ownerId === ownerId) {
          const now = new Date();
          existing.lastHeartbeatAt = now.toISOString();
          existing.expiresAt = new Date(now.getTime() + ttlMs).toISOString();
          if (taskId) existing.taskId = taskId;
          if (providerId) existing.providerId = providerId;
          if (worktreeId) existing.worktreeId = worktreeId;
          return { status: 'acquired', lease: existing };
        }

        // Different owner -> check if isolated in different worktree vs hard collision
        const isIsolatedWorktree =
          Boolean(existing.worktreeId && worktreeId && existing.worktreeId !== worktreeId);
        const conflictLevel = isIsolatedWorktree ? 'ISOLATED_WORKTREE' : 'HARD_COLLISION';

        return {
          status: 'conflict',
          existingLease: existing,
          conflictLevel,
          worktreeId,
        };
      }
    }

    // Acquire new lease
    const now = new Date();
    const leaseId = `lease_${Math.random().toString(36).substring(2, 10)}_${now.getTime()}`;
    const expiresAt = new Date(now.getTime() + ttlMs).toISOString();

    const lease: FileLease = {
      leaseId,
      workspaceId,
      filePath: normalizedPath,
      ownerId,
      ownerType,
      providerId,
      taskId,
      worktreeId,
      acquiredAt: now.toISOString(),
      lastHeartbeatAt: now.toISOString(),
      expiresAt,
      status: 'active',
    };

    leaseMap.set(leaseId, lease);
    activePaths.set(normalizedPath, leaseId);

    return { status: 'acquired', lease };
  }

  public heartbeatLease(
    workspaceId: string,
    leaseId: string,
    ownerId: string,
    ttlMs: number = DEFAULT_LEASE_TTL_MS
  ): FileLease | null {
    const leaseMap = this.getWorkspaceLeaseMap(workspaceId);
    const lease = leaseMap.get(leaseId);
    if (!lease) return null;

    if (lease.ownerId !== ownerId || lease.status !== 'active') {
      return null;
    }

    const now = new Date();
    if (new Date(lease.expiresAt).getTime() <= now.getTime()) {
      lease.status = 'expired';
      this.getWorkspacePathMap(workspaceId).delete(lease.filePath);
      return null;
    }

    lease.lastHeartbeatAt = now.toISOString();
    lease.expiresAt = new Date(now.getTime() + ttlMs).toISOString();
    return lease;
  }

  public releaseLease(workspaceId: string, leaseId: string, ownerId: string): FileLease | null {
    const leaseMap = this.getWorkspaceLeaseMap(workspaceId);
    const lease = leaseMap.get(leaseId);
    if (!lease) return null;

    if (lease.ownerId !== ownerId) {
      return null;
    }

    lease.status = 'released';
    this.getWorkspacePathMap(workspaceId).delete(lease.filePath);
    return lease;
  }

  public getActiveLeases(workspaceId: string): FileLease[] {
    this.cleanExpiredLeases(workspaceId);
    const leaseMap = this.getWorkspaceLeaseMap(workspaceId);
    const active: FileLease[] = [];
    const now = Date.now();

    for (const lease of leaseMap.values()) {
      if (lease.status === 'active' && new Date(lease.expiresAt).getTime() > now) {
        active.push(lease);
      }
    }
    return active;
  }

  public cleanExpiredLeases(targetWorkspaceId?: string): FileLease[] {
    const expired: FileLease[] = [];
    const now = Date.now();

    const workspaceIds = targetWorkspaceId
      ? [targetWorkspaceId]
      : Array.from(this.leasesByWorkspace.keys());

    for (const wsId of workspaceIds) {
      const leaseMap = this.leasesByWorkspace.get(wsId);
      const pathMap = this.activePathToLeaseId.get(wsId);
      if (!leaseMap || !pathMap) continue;

      for (const lease of leaseMap.values()) {
        if (lease.status === 'active' && new Date(lease.expiresAt).getTime() <= now) {
          lease.status = 'expired';
          pathMap.delete(lease.filePath);
          expired.push(lease);
        }
      }
    }

    return expired;
  }

  private getWorkspaceLeaseMap(workspaceId: string): Map<string, FileLease> {
    let map = this.leasesByWorkspace.get(workspaceId);
    if (!map) {
      map = new Map<string, FileLease>();
      this.leasesByWorkspace.set(workspaceId, map);
    }
    return map;
  }

  private getWorkspacePathMap(workspaceId: string): Map<string, string> {
    let map = this.activePathToLeaseId.get(workspaceId);
    if (!map) {
      map = new Map<string, string>();
      this.activePathToLeaseId.set(workspaceId, map);
    }
    return map;
  }
}
