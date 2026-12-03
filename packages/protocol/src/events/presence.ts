import { ISO8601Timestamp, ProviderId } from '../common/types.js';

export interface CursorPosition {
  line: number;
  column: number;
}

export interface SelectionRange {
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

export interface DeveloperPresence {
  developerId: string;
  developerName: string;
  providerId: ProviderId;
  workspaceId: string;
  isOnline: boolean;
  activeFile?: string;
  currentTaskId?: string;
  cursor?: CursorPosition;
  selection?: SelectionRange;
  isTyping?: boolean;
  color?: string;
  updatedAt: ISO8601Timestamp;
}

export interface PresenceJoinEvent {
  type: 'presence:join';
  presence: DeveloperPresence;
  timestamp: ISO8601Timestamp;
}

export interface PresenceUpdateEvent {
  type: 'presence:update';
  presence: DeveloperPresence;
  timestamp: ISO8601Timestamp;
}

export interface PresenceLeaveEvent {
  type: 'presence:leave';
  developerId: string;
  workspaceId: string;
  timestamp: ISO8601Timestamp;
}

export interface PresenceCursorEvent {
  type: 'presence:cursor';
  developerId: string;
  workspaceId: string;
  activeFile: string;
  cursor: CursorPosition;
  selection?: SelectionRange;
  timestamp: ISO8601Timestamp;
}

export interface PresenceTypingEvent {
  type: 'presence:typing';
  developerId: string;
  workspaceId: string;
  activeFile: string;
  isTyping: boolean;
  timestamp: ISO8601Timestamp;
}

export type PresenceEvent =
  | PresenceJoinEvent
  | PresenceUpdateEvent
  | PresenceLeaveEvent
  | PresenceCursorEvent
  | PresenceTypingEvent;

