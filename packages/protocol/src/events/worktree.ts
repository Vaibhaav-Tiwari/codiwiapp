import { ISO8601Timestamp } from '../common/types.js';

export type WorktreeStatus = 'CLEAN' | 'DIRTY' | 'MISSING' | 'ERROR';

export interface GitWorktreeMetadata {
  worktreeId: string;
  taskId: string;
  branchName: string;
  baseRevision: string;
  path: string; // Safe relative path from workspace root, e.g. .codesync/worktrees/wt-task-1
  status: WorktreeStatus;
  createdAt: number;
  dirtyFileCount?: number;
}

export interface TaskSnapshot {
  snapshotId: string;
  taskId: string;
  worktreeId: string;
  baseRevision: string;
  branchName: string;
  createdAt: number;
  initialStatus: WorktreeStatus;
  initialDependencyState?: {
    lockfileChecksum?: string;
    packageCount?: number;
  };
}

export interface WorktreeCreatedEvent {
  type: 'worktree:created';
  workspaceId: string;
  worktree: GitWorktreeMetadata;
  snapshot?: TaskSnapshot;
  timestamp: ISO8601Timestamp;
}

export interface WorktreeUpdatedEvent {
  type: 'worktree:updated';
  workspaceId: string;
  worktree: GitWorktreeMetadata;
  timestamp: ISO8601Timestamp;
}

export interface WorktreeStatusEvent {
  type: 'worktree:status';
  workspaceId: string;
  worktreeId: string;
  status: WorktreeStatus;
  dirtyFileCount?: number;
  timestamp: ISO8601Timestamp;
}

export interface WorktreeRemovedEvent {
  type: 'worktree:removed';
  workspaceId: string;
  worktreeId: string;
  taskId: string;
  timestamp: ISO8601Timestamp;
}

export type WorktreeEvent =
  | WorktreeCreatedEvent
  | WorktreeUpdatedEvent
  | WorktreeStatusEvent
  | WorktreeRemovedEvent;
