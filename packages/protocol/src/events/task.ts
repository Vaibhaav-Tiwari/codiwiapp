import { ISO8601Timestamp, ProviderId } from '../common/types.js';

export type TaskStatus =
  | 'declared'
  | 'active'
  | 'changes_detected'
  | 'validating'
  | 'ready_for_review'
  | 'validation_failed'
  | 'blocked'
  | 'completed'
  | 'cancelled';

export interface TaskPayload {
  taskId: string;
  developerId: string;
  providerId: ProviderId;
  workspaceId: string;
  description: string;
  status: TaskStatus;
  baseRevision: string;
  intendedFiles: string[] | 'unknown';
  observedFiles: string[];
  createdAt: ISO8601Timestamp;
  updatedAt: ISO8601Timestamp;
}

export interface TaskDeclareEvent {
  type: 'task:declare';
  task: TaskPayload;
  timestamp: ISO8601Timestamp;
}

export interface TaskUpdateEvent {
  type: 'task:update';
  taskId: string;
  workspaceId: string;
  status: TaskStatus;
  reason?: string;
  observedFiles?: string[];
  updatedAt: ISO8601Timestamp;
  timestamp: ISO8601Timestamp;
}

export interface TaskCompleteEvent {
  type: 'task:complete';
  taskId: string;
  workspaceId: string;
  summary?: string;
  finalObservedFiles: string[];
  timestamp: ISO8601Timestamp;
}

export interface TaskCancelEvent {
  type: 'task:cancel';
  taskId: string;
  workspaceId: string;
  reason?: string;
  timestamp: ISO8601Timestamp;
}

export type TaskEvent =
  | TaskDeclareEvent
  | TaskUpdateEvent
  | TaskCompleteEvent
  | TaskCancelEvent;
