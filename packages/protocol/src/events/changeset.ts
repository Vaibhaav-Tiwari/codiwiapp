import { ISO8601Timestamp } from '../common/types.js';

export type CodeChangeType = 'added' | 'modified' | 'deleted' | 'renamed';

export type ChangeSetStatus =
  | 'PENDING'
  | 'RECEIVED'
  | 'VERIFIED'
  | 'READY_TO_APPLY'
  | 'APPLYING'
  | 'APPLIED'
  | 'CONFLICTED'
  | 'FAILED'
  | 'SYNC_BLOCKED';

export interface CodeChangeFile {
  path: string;
  changeType: CodeChangeType;
  baseHash?: string;
  newHash?: string;
  patch?: string;
  contentFallback?: string;
  previousPath?: string;
  isBinary?: boolean;
  fileSizeBytes?: number;
}

export interface CodeChangeSet {
  reviewBeforePublishing?: boolean;
  snapshot?: boolean;
  snapshotId?: string;
  recipientId?: string;
  changeSetId: string;
  projectId: string;
  workspaceId: string;
  actorId: string;
  displayName?: string;
  deviceId: string;
  taskId?: string;
  sessionId?: string;
  baseRevision?: string;
  sequence: number;
  createdAt: ISO8601Timestamp;
  files: CodeChangeFile[];
  totalSizeBytes: number;
}

export interface ChangeSetCreatedEvent {
  type: 'changeset:created';
  revision?: number;
  changeSet: CodeChangeSet;
  timestamp: ISO8601Timestamp;
}

export type DurableChangeSetEvent =
  | { type: 'changeset:stored'; workspaceId: string; changeSetId: string; revision: number }
  | { type: 'changeset:available'; workspaceId: string }
  | { type: 'changeset:resume'; workspaceId: string; after: number }
  | { type: 'changeset:replay-end'; workspaceId: string; more: boolean; oldest?: number }
  | { type: 'changeset:snapshot-end'; workspaceId: string; snapshotId: string; recipientId: string; complete: boolean; skipped?: number };

export interface ChangeSetReceivedEvent {
  type: 'changeset:received';
  changeSetId: string;
  projectId: string;
  workspaceId: string;
  recipientDeviceId: string;
  timestamp: ISO8601Timestamp;
}

export interface ConflictDetails {
  filePath: string;
  reason: string;
  changeSetId: string;
  actorId?: string;
  displayName?: string;
  baseHash?: string;
  currentHash?: string;
  timestamp: ISO8601Timestamp;
}

export interface ChangeSetAckEvent {
  type: 'changeset:ack';
  changeSetId: string;
  projectId: string;
  workspaceId: string;
  recipientDeviceId: string;
  status: ChangeSetStatus;
  failureReason?: string;
  conflictDetails?: ConflictDetails;
  timestamp: ISO8601Timestamp;
}

export interface ChangeSetFailedEvent {
  type: 'changeset:failed';
  changeSetId: string;
  projectId: string;
  workspaceId: string;
  recipientDeviceId: string;
  error: string;
  timestamp: ISO8601Timestamp;
}

export type ChangeSetEvent =
  | ChangeSetCreatedEvent
  | ChangeSetReceivedEvent
  | ChangeSetAckEvent
  | ChangeSetFailedEvent
  | DurableChangeSetEvent;
