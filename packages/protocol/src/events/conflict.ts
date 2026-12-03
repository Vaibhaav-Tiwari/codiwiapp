import { ISO8601Timestamp } from '../common/types.js';

export type ConflictAnalysisStatus =
  | 'queued'
  | 'analyzing'
  | 'clean'
  | 'conflict'
  | 'stale'
  | 'error';

export type ConflictFindingType =
  | 'file_overlap'
  | 'content_conflict'
  | 'delete_modify'
  | 'rename_conflict'
  | 'dependency_conflict'
  | 'api_contract_risk'
  | 'stale_base';

export type ConflictSeverity =
  | 'info'
  | 'warning'
  | 'high'
  | 'blocking';

export type MergeReadiness =
  | 'merge_ready'
  | 'review_required'
  | 'conflict_blocked'
  | 'validation_blocked'
  | 'stale_reanalysis_required';

export interface ConflictFinding {
  id: string;
  type: ConflictFindingType;
  severity: ConflictSeverity;
  files: string[];
  message: string;
  details?: string;
  evidence?: string[];
  recommendation?: string;
}

export interface ChangedFile {
  filePath: string;
  changeType: 'added' | 'modified' | 'deleted' | 'renamed';
  insertions: number;
  deletions: number;
  oldFilePath?: string;
}

export interface ValidationStateSummary {
  validationRunId?: string;
  status: string;
  isFresh: boolean;
  failedChecksCount?: number;
}

export interface ConflictAnalysis {
  analysisId: string;
  workspaceId: string;
  taskId: string;
  worktreeId: string;
  baseRevision: string;
  currentRevision: string;
  targetRevision: string;
  status: ConflictAnalysisStatus;
  conflicts: ConflictFinding[];
  changedFiles: ChangedFile[];
  validationState?: ValidationStateSummary;
  mergeReadiness: MergeReadiness;
  summary: string;
  analyzedAt: ISO8601Timestamp;
}

export interface ConflictAnalysisStartedEvent {
  type: 'conflict_analysis:started';
  analysisId: string;
  workspaceId: string;
  taskId: string;
  worktreeId: string;
  timestamp: ISO8601Timestamp;
}

export interface ConflictAnalysisCompletedEvent {
  type: 'conflict_analysis:completed';
  analysisId: string;
  workspaceId: string;
  taskId: string;
  worktreeId: string;
  mergeReadiness: MergeReadiness;
  conflictsCount: number;
  blockingConflictsCount: number;
  summary: string;
  timestamp: ISO8601Timestamp;
}

export interface ConflictAnalysisUpdatedEvent {
  type: 'conflict_analysis:updated';
  analysisId: string;
  workspaceId: string;
  taskId: string;
  worktreeId: string;
  status: ConflictAnalysisStatus;
  mergeReadiness: MergeReadiness;
  timestamp: ISO8601Timestamp;
}

export type ConflictAnalysisEvent =
  | ConflictAnalysisStartedEvent
  | ConflictAnalysisCompletedEvent
  | ConflictAnalysisUpdatedEvent;
