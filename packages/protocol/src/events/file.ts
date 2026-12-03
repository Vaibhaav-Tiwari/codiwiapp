import { ISO8601Timestamp, SeverityLevel } from '../common/types.js';

export type FileChangeType = 'created' | 'modified' | 'deleted';

export interface ObservedFileChange {
  filePath: string;
  changeType: FileChangeType;
  authorId: string;
  taskId?: string;
  timestamp: ISO8601Timestamp;
}

export interface FileActivityEvent {
  type: 'file:activity';
  workspaceId: string;
  developerId: string;
  activeFilePath: string;
  timestamp: ISO8601Timestamp;
}

export interface FileChangeEvent {
  type: 'file:change';
  eventId?: string;
  sequence?: number;
  workspaceId: string;
  change: ObservedFileChange;
  timestamp: ISO8601Timestamp;
}

export interface FileLockWarningEvent {
  type: 'file:lock-warning';
  workspaceId: string;
  filePath: string;
  targetDeveloperId: string;
  conflictingDeveloperId: string;
  severity: SeverityLevel;
  message: string;
  timestamp: ISO8601Timestamp;
}

export type FileEvent =
  | FileActivityEvent
  | FileChangeEvent
  | FileLockWarningEvent;
