/**
 * @codesync/task-coordination
 * Task Coordination & State Management.
 * Manages task declarations, ownership, statuses, base revisions,
 * intended vs. observed files, and task lifecycles.
 */

export type TaskStatus =
  | 'DECLARED'
  | 'EXECUTING'
  | 'WAITING_INPUT'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export interface TaskState {
  taskId: string;
  developerId: string;
  providerId: string;
  description: string;
  status: TaskStatus;
  baseRevision: string;
  intendedFiles: string[] | 'unknown';
  observedFiles: string[];
  worktreePath?: string;
  createdAt: number;
  updatedAt: number;
}

export interface TaskDeclarationRequest {
  description: string;
  intendedFiles?: string[];
  baseRevision?: string;
}

// TODO: Implement Task Coordination State Machine & Store in Phase 1 Step 2.
