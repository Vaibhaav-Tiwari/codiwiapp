import { ISO8601Timestamp, ProviderId } from '../common/types.js';

export type LeaseStatus = 'active' | 'expired' | 'released';
export type LeaseOwnerType = 'human' | 'agent';

export interface FileLease {
  leaseId: string;
  workspaceId: string;
  filePath: string;
  ownerId: string;
  ownerType: LeaseOwnerType;
  providerId?: ProviderId;
  taskId?: string;
  worktreeId?: string;
  acquiredAt: ISO8601Timestamp;
  lastHeartbeatAt: ISO8601Timestamp;
  expiresAt: ISO8601Timestamp;
  status: LeaseStatus;
}

export interface FileLeaseAcquireEvent {
  type: 'file:lease:acquire';
  workspaceId: string;
  filePath: string;
  ownerId: string;
  ownerType: LeaseOwnerType;
  providerId?: ProviderId;
  taskId?: string;
  worktreeId?: string;
  ttlMs?: number;
  timestamp: ISO8601Timestamp;
}

export interface FileLeaseAcquiredEvent {
  type: 'file:lease:acquired';
  workspaceId: string;
  lease: FileLease;
  timestamp: ISO8601Timestamp;
}

export interface FileLeaseHeartbeatEvent {
  type: 'file:lease:heartbeat';
  workspaceId: string;
  leaseId: string;
  ownerId: string;
  timestamp: ISO8601Timestamp;
}

export interface FileLeaseReleasedEvent {
  type: 'file:lease:released';
  workspaceId: string;
  leaseId: string;
  filePath: string;
  ownerId: string;
  timestamp: ISO8601Timestamp;
}

export interface FileLeaseExpiredEvent {
  type: 'file:lease:expired';
  workspaceId: string;
  leaseId: string;
  filePath: string;
  ownerId: string;
  timestamp: ISO8601Timestamp;
}

export interface FileLeaseConflictEvent {
  type: 'file:lease:conflict';
  workspaceId: string;
  requestedFilePath: string;
  requestingOwnerId: string;
  existingLease: FileLease;
  conflictLevel?: 'HARD_COLLISION' | 'ISOLATED_WORKTREE';
  worktreeId?: string;
  timestamp: ISO8601Timestamp;
}

export type FileLeaseEvent =
  | FileLeaseAcquireEvent
  | FileLeaseAcquiredEvent
  | FileLeaseHeartbeatEvent
  | FileLeaseReleasedEvent
  | FileLeaseExpiredEvent
  | FileLeaseConflictEvent;
