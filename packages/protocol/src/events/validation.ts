import { ISO8601Timestamp } from '../common/types.js';

export type ValidationRunStatus =
  | 'QUEUED'
  | 'RUNNING'
  | 'PASSED'
  | 'FAILED'
  | 'CANCELLED'
  | 'ERROR';

export type CheckType =
  | 'GIT_STATUS'
  | 'GIT_DIFF'
  | 'TYPECHECK'
  | 'BUILD'
  | 'TEST'
  | 'LINT';

export type CheckStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'PASSED'
  | 'FAILED'
  | 'SKIPPED'
  | 'ERROR';

export interface ValidationCheckResult {
  checkId: string;
  type: CheckType;
  status: CheckStatus;
  startedAt: ISO8601Timestamp;
  completedAt?: ISO8601Timestamp;
  durationMs: number;
  exitCode?: number;
  summary: string;
  outputSummary?: string;
  commandName?: string;
  skippedReason?: string;
  metadata?: Record<string, any>;
}

export interface ValidationPolicy {
  typecheck?: boolean;
  build?: boolean;
  test?: boolean;
  lint?: boolean;
  failFast?: boolean;
}

export interface ValidationRun {
  validationRunId: string;
  workspaceId: string;
  taskId: string;
  worktreeId: string;
  baseRevision?: string;
  currentHead?: string;
  startedAt: ISO8601Timestamp;
  completedAt?: ISO8601Timestamp;
  status: ValidationRunStatus;
  checks: ValidationCheckResult[];
  overallResult: ValidationRunStatus;
  failureSummary?: string;
  policy?: ValidationPolicy;
}

export interface ValidationCheckStartedEvent {
  type: 'validation:check:started';
  workspaceId: string;
  taskId: string;
  worktreeId: string;
  validationRunId: string;
  checkType: CheckType;
  timestamp: ISO8601Timestamp;
}

export interface ValidationCheckCompletedEvent {
  type: 'validation:check:completed';
  workspaceId: string;
  taskId: string;
  worktreeId: string;
  validationRunId: string;
  check: ValidationCheckResult;
  timestamp: ISO8601Timestamp;
}

export interface ValidationStartedEvent {
  type: 'validation:started';
  validationId: string;
  validationRunId: string;
  workspaceId: string;
  taskId: string;
  worktreeId: string;
  policy?: ValidationPolicy;
  timestamp: ISO8601Timestamp;
}

export interface ValidationCompletedEvent {
  type: 'validation:completed';
  validationId: string;
  validationRunId: string;
  workspaceId: string;
  taskId: string;
  worktreeId: string;
  overallStatus: ValidationRunStatus;
  checks: ValidationCheckResult[];
  failureSummary?: string;
  timestamp: ISO8601Timestamp;
}

// Backwards compatibility alias for previous lightweight events
export interface ValidationUpdatedEvent {
  type: 'validation:updated';
  validationId: string;
  workspaceId: string;
  taskId: string;
  stageResult: {
    stage: string;
    status: string;
    message?: string;
    durationMs?: number;
  };
  timestamp: ISO8601Timestamp;
}

export type ValidationEvent =
  | ValidationStartedEvent
  | ValidationCheckStartedEvent
  | ValidationCheckCompletedEvent
  | ValidationCompletedEvent
  | ValidationUpdatedEvent;
