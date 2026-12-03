import {
  ActivityItem,
  ActivitySeverity,
  ActivityActor,
  ActivityNewEvent,
  ProviderId,
  ISO8601Timestamp,
} from '@codesync/protocol';

export const DEFAULT_MAX_ACTIVITY_HISTORY = 200;

export interface CreateActivityParams {
  workspaceId: string;
  type: string;
  actor?: ActivityActor;
  providerId?: ProviderId;
  taskId?: string;
  filePath?: string;
  message: string;
  severity?: ActivitySeverity;
  timestamp?: ISO8601Timestamp;
}

export class ActivityService {
  // Map<workspaceId, ActivityItem[]>
  private activitiesByWorkspace = new Map<string, ActivityItem[]>();

  constructor(private maxHistoryLimit: number = DEFAULT_MAX_ACTIVITY_HISTORY) {}

  public addActivity(params: CreateActivityParams): ActivityItem {
    const { workspaceId, type, actor, providerId, taskId, filePath, message } = params;
    const severity = params.severity || 'info';
    const timestamp = params.timestamp || new Date().toISOString();

    const sanitizedMessage = this.sanitizeText(message);
    const id = `act_${Math.random().toString(36).substring(2, 10)}_${Date.now()}`;

    const activity: ActivityItem = {
      id,
      workspaceId,
      type,
      actor,
      providerId,
      taskId,
      filePath,
      message: sanitizedMessage,
      severity,
      timestamp,
    };

    let list = this.activitiesByWorkspace.get(workspaceId);
    if (!list) {
      list = [];
      this.activitiesByWorkspace.set(workspaceId, list);
    }

    list.unshift(activity);
    if (list.length > this.maxHistoryLimit) {
      list.pop(); // Remove oldest entry to maintain bounded limit
    }

    return activity;
  }

  public getRecentActivities(
    workspaceId: string,
    filter?: string,
    limit: number = 50
  ): ActivityItem[] {
    const list = this.activitiesByWorkspace.get(workspaceId) || [];
    if (!filter || filter === 'all') {
      return list.slice(0, limit);
    }

    const lowerFilter = filter.toLowerCase();
    return list
      .filter((item) => {
        if (lowerFilter === 'files') {
          return item.type.startsWith('file:') || Boolean(item.filePath);
        }
        if (lowerFilter === 'tasks') {
          return item.type.startsWith('task:') || Boolean(item.taskId);
        }
        if (lowerFilter === 'agents') {
          return (
            item.type.startsWith('agent:') ||
            item.type.startsWith('developer:') ||
            (item.actor && item.actor.type === 'agent')
          );
        }
        if (lowerFilter === 'conflicts') {
          return (
            item.type.includes('conflict') ||
            item.type.includes('collision') ||
            item.severity === 'warning'
          );
        }
        return true;
      })
      .slice(0, limit);
  }

  public sanitizeText(text: string): string {
    if (!text) return '';
    // Strip obvious credentials, authorization headers, tokens, and cookies
    return text
      .replace(/bearer\s+[a-zA-Z0-9\._\-]+/gi, 'Bearer [REDACTED]')
      .replace(/token=[a-zA-Z0-9\._\-]+/gi, 'token=[REDACTED]')
      .replace(/password=[^\s&]+/gi, 'password=[REDACTED]')
      .replace(/cookie:[^\n]+/gi, 'Cookie: [REDACTED]');
  }
}
