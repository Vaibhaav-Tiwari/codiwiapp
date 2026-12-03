import { ISO8601Timestamp, ProviderId } from './common/types.js';

export type ActivitySeverity = 'info' | 'warning' | 'success' | 'high';

export interface ActivityActor {
  id: string;
  displayName: string;
  type: 'human' | 'agent';
}

export interface ActivityItem {
  id: string;
  workspaceId: string;
  type: string;
  actor?: ActivityActor;
  providerId?: ProviderId;
  taskId?: string;
  filePath?: string;
  message: string;
  severity: ActivitySeverity;
  timestamp: ISO8601Timestamp;
}

export interface ActivityNewEvent {
  type: 'activity:new';
  workspaceId: string;
  activity: ActivityItem;
  timestamp: ISO8601Timestamp;
}

export type ActivityEvent = ActivityNewEvent;
