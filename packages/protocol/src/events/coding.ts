import { ISO8601Timestamp } from '../common/types.js';

export type CodingSessionState = 'WORKING' | 'IDLE' | 'COMPLETED' | 'STOPPED';

export interface ActiveFileChange {
  filePath: string;
  changeType: 'added' | 'modified' | 'deleted';
  timestamp: ISO8601Timestamp;
}

export interface CodingSession {
  sessionId: string;
  workspaceId: string;
  projectId: string;
  taskId: string;
  taskTitle: string;
  userId: string;
  displayName: string;
  worktreeId?: string;
  status: CodingSessionState;
  activeFiles: ActiveFileChange[];
  startedAt: ISO8601Timestamp;
  lastUpdatedAt: ISO8601Timestamp;
}

export interface CodingSessionStartedEvent {
  type: 'coding_session:started';
  session: CodingSession;
  timestamp: ISO8601Timestamp;
}

export interface CodingSessionUpdatedEvent {
  type: 'coding_session:updated';
  session: CodingSession;
  timestamp: ISO8601Timestamp;
}

export interface CodingSessionIdleEvent {
  type: 'coding_session:idle';
  sessionId: string;
  workspaceId: string;
  projectId: string;
  userId: string;
  timestamp: ISO8601Timestamp;
}

export interface CodingSessionCompletedEvent {
  type: 'coding_session:completed';
  sessionId: string;
  workspaceId: string;
  projectId: string;
  userId: string;
  timestamp: ISO8601Timestamp;
}

export interface CodingSessionStoppedEvent {
  type: 'coding_session:stopped';
  sessionId: string;
  workspaceId: string;
  projectId: string;
  userId: string;
  timestamp: ISO8601Timestamp;
}

export interface FileActivityRealtimeEvent {
  type: 'file:activity';
  eventId?: string;
  sequence?: number;
  projectId: string;
  workspaceId: string;
  userId: string;
  displayName: string;
  taskId?: string;
  filePath: string;
  changeType: 'added' | 'modified' | 'deleted';
  timestamp: ISO8601Timestamp;
}

export type CodingEvent =
  | CodingSessionStartedEvent
  | CodingSessionUpdatedEvent
  | CodingSessionIdleEvent
  | CodingSessionCompletedEvent
  | CodingSessionStoppedEvent
  | FileActivityRealtimeEvent;
