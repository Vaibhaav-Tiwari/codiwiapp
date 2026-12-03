import { ISO8601Timestamp, ProviderId, TaskStatus } from '@codesync/protocol';

/**
 * Task declaration contract provided by an adapter when starting a task.
 */
export interface TaskDeclaration {
  taskId: string;
  developerId: string;
  providerId: ProviderId;
  description: string;
  intendedFiles: string[] | 'unknown';
  baseRevision: string;
  createdAt: ISO8601Timestamp;
}

/**
 * Task status update contract reported during task execution.
 */
export interface TaskStatusUpdate {
  taskId: string;
  status: TaskStatus;
  reason?: string;
  observedFiles?: string[];
  updatedAt: ISO8601Timestamp;
}
