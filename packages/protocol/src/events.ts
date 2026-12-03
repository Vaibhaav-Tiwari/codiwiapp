import { UserPresence, AgentActivity, FileChangeDelta, MergeConflictItem } from './types.js';

export type WSEventType =
  | 'AUTH_JOIN'
  | 'AUTH_ACK'
  | 'PRESENCE_UPDATE'
  | 'AGENT_ACTIVITY_UPDATE'
  | 'FILE_DELTA'
  | 'WORKTREE_SYNC'
  | 'CONFLICT_DETECTED'
  | 'CONFLICT_RESOLVED'
  | 'ERROR';

export interface WSBaseMessage {
  type: WSEventType;
  projectId: string;
  senderUserId: string;
  timestamp: number;
}

export interface WSAuthJoinMessage extends WSBaseMessage {
  type: 'AUTH_JOIN';
  token: string;
  workspacePath: string;
}

export interface WSAuthAckMessage extends WSBaseMessage {
  type: 'AUTH_ACK';
  success: boolean;
  activeUsers: UserPresence[];
}

export interface WSPresenceUpdateMessage extends WSBaseMessage {
  type: 'PRESENCE_UPDATE';
  presence: UserPresence;
}

export interface WSAgentActivityUpdateMessage extends WSBaseMessage {
  type: 'AGENT_ACTIVITY_UPDATE';
  activity: AgentActivity;
}

export interface WSFileDeltaMessage extends WSBaseMessage {
  type: 'FILE_DELTA';
  delta: FileChangeDelta;
}

export interface WSConflictDetectedMessage extends WSBaseMessage {
  type: 'CONFLICT_DETECTED';
  conflict: MergeConflictItem;
}

export type WSMessage =
  | WSAuthJoinMessage
  | WSAuthAckMessage
  | WSPresenceUpdateMessage
  | WSAgentActivityUpdateMessage
  | WSFileDeltaMessage
  | WSConflictDetectedMessage;
