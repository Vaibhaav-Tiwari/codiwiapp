import {
  CodeSyncProtocolEvent,
  ConnectionAckEvent,
  ConnectionHelloEvent,
  ConnectionErrorEvent,
  PresenceJoinEvent,
  PresenceUpdateEvent,
  PresenceLeaveEvent,
  PresenceCursorEvent,
  PresenceTypingEvent,
  FileLeaseAcquireEvent,
  FileLeaseHeartbeatEvent,
  FileLeaseReleasedEvent,
  FileLeaseAcquiredEvent,
  FileLeaseConflictEvent,
  FileChangeEvent,
  TaskDeclareEvent,
  TaskCompleteEvent,
  DependencyChangedEvent,
  ActivityNewEvent,
  ActivityActor,
  ActivitySeverity,
  ProviderId,
  ProtocolError,
} from '@codesync/protocol';
import type { CodiwiDatabase } from '@codesync/database';
import { ConnectionSession } from './connection.service.js';
import { WorkspaceRegistryService } from './workspace-registry.service.js';
import { PresenceService } from './presence.service.js';
import { FileLeaseService } from './file-lease.service.js';
import { ActivityService } from './activity.service.js';

export type WorkspaceAccessGuard = (workspaceId: string, developerId: string, accessKey?: string) => {
  allowed: boolean; reason?: string; role?: 'editor' | 'viewer'; publishGithub?: boolean; isOwner?: boolean;
};

export class EventRouterService {
  private seenEventIds: Set<string> = new Set();
  private maxSeenEvents: number = 1000;

  constructor(
    private workspaceRegistry: WorkspaceRegistryService,
    private presenceService: PresenceService,
    private fileLeaseService?: FileLeaseService,
    private activityService?: ActivityService,
    private accessGuard?: WorkspaceAccessGuard,
    private durableSync?: { database: CodiwiDatabase; enabled: (workspaceId: string) => boolean }
  ) {}

  private isDuplicateEvent(event: any): boolean {
    if (!event || !event.eventId || typeof event.eventId !== 'string') return false;
    if (this.seenEventIds.has(event.eventId)) {
      return true;
    }
    if (this.seenEventIds.size >= this.maxSeenEvents) {
      const oldest = this.seenEventIds.values().next().value;
      if (oldest) this.seenEventIds.delete(oldest);
    }
    this.seenEventIds.add(event.eventId);
    return false;
  }

  public handleIncomingMessage(session: ConnectionSession, rawData: string): void {
    let event: CodeSyncProtocolEvent;

    try {
      event = JSON.parse(rawData);
    } catch {
      this.sendError(session, 'ERR_INVALID_JSON', 'Malformed JSON payload');
      return;
    }

    if (!event || typeof event !== 'object' || !event.type) {
      this.sendError(session, 'ERR_MALFORMED_EVENT', 'Event missing type field');
      return;
    }

    if (this.isDuplicateEvent(event)) {
      // Deduplicate event idempotently
      return;
    }

    if (event.type !== 'connection:hello') {
      if (!session.workspaceId) {
        this.sendError(session, 'ERR_NOT_INITIALIZED', 'Connection handshake required before sending events');
        return;
      }
      if ((event as any).workspaceId && (event as any).workspaceId !== session.workspaceId) {
        this.sendError(session, 'ERR_UNAUTHORIZED', 'Event workspaceId does not match authenticated session workspaceId');
        return;
      }
    }

    switch (event.type) {
      case 'connection:hello':
        this.handleHello(session, event as ConnectionHelloEvent);
        break;

      case 'presence:join':
      case 'presence:update':
        this.handlePresenceUpdate(session, event as PresenceJoinEvent | PresenceUpdateEvent);
        break;

      case 'presence:leave':
        this.handlePresenceLeave(session, event as PresenceLeaveEvent);
        break;

      case 'presence:cursor':
      case 'presence:typing':
        if (session.workspaceId) {
          this.broadcastEvent(session, event, rawData);
        }
        break;

      // File Lease Events
      case 'file:lease:acquire':
        this.handleLeaseAcquire(session, event as FileLeaseAcquireEvent);
        break;

      case 'file:lease:heartbeat':
        this.handleLeaseHeartbeat(session, event as FileLeaseHeartbeatEvent);
        break;

      case 'file:lease:released':
        this.handleLeaseRelease(session, event as FileLeaseReleasedEvent);
        break;

      case 'task:declare':
        this.handleTaskDeclare(session, event as TaskDeclareEvent, rawData);
        break;

      case 'task:complete':
        this.handleTaskComplete(session, event as TaskCompleteEvent, rawData);
        break;

      case 'file:change':
        this.handleFileChange(session, event as FileChangeEvent, rawData);
        break;

      case 'dependency:changed':
        this.handleDependencyChanged(session, event as DependencyChangedEvent, rawData);
        break;

      case 'worktree:created':
        this.handleWorktreeCreated(session, event as any, rawData);
        break;

      case 'worktree:updated':
      case 'worktree:status':
        this.broadcastEvent(session, event, rawData);
        break;

      case 'worktree:removed':
        this.handleWorktreeRemoved(session, event as any, rawData);
        break;

      case 'validation:started':
        this.handleValidationStarted(session, event as any, rawData);
        break;

      case 'validation:check:completed':
        this.handleValidationCheckCompleted(session, event as any, rawData);
        break;

      case 'validation:completed':
        this.handleValidationCompleted(session, event as any, rawData);
        break;

      case 'conflict_analysis:started':
        this.handleConflictAnalysisStarted(session, event as any, rawData);
        break;

      case 'conflict_analysis:completed':
        this.handleConflictAnalysisCompleted(session, event as any, rawData);
        break;

      case 'coding_session:started':
      case 'coding_session:updated':
        this.handleCodingSessionUpdate(session, event as any, rawData);
        break;

      case 'coding_session:completed':
      case 'coding_session:stopped':
        this.handleCodingSessionEnd(session, event as any, rawData);
        break;

      case 'file:activity':
        this.handleFileActivity(session, event as any, rawData);
        break;

      case 'changeset:created':
        void this.handleChangeSetCreated(session, event, rawData).catch(() => {
          this.sendError(session, 'ERR_SYNC_STORAGE', 'Changes are still saved on the sending device. The relay will retry.');
        });
        break;

      case 'changeset:resume':
        void this.handleSyncReplay(session, event.after).catch(() => {
          this.sendError(session, 'ERR_SYNC_STORAGE', 'The relay could not load saved changes. Try again shortly.');
        });
        break;

      case 'changeset:snapshot-end': {
        const role = session.developerId && this.accessGuard?.(event.workspaceId, session.developerId, session.accessKey);
        if (role && role.allowed && role.role !== 'viewer' && session.workspaceId === event.workspaceId) {
          if (role.isOwner || !this.durableSync) this.sendToTeammate(event.workspaceId, event.recipientId, rawData);
          else void this.durableSync.database.getPublishingState(event.workspaceId).then(state => {
            if (!state.managed) this.sendToTeammate(event.workspaceId, event.recipientId, rawData);
          }).catch(() => {});
        }
        break;
      }
      case 'changeset:received':
      case 'changeset:ack':
      case 'changeset:failed':
        this.broadcastEvent(session, event, rawData);
        break;

      case 'file:lease:acquired':
      case 'file:lease:expired':
      case 'file:lease:conflict':
      case 'task:update':
      case 'task:cancel':
      case 'file:lock-warning':
      case 'context:update':
      case 'context:dependency-change':
      case 'context:api-change':
      case 'context:collision-warning':
      case 'validation:check:started':
      case 'validation:updated':
      case 'conflict_analysis:updated':
      case 'activity:new':
        this.broadcastEvent(session, event, rawData);
        break;

      default:
        this.sendError(session, 'ERR_UNKNOWN_EVENT', `Unsupported event type: ${(event as any).type}`);
        break;
    }
  }

  private handleHello(session: ConnectionSession, event: ConnectionHelloEvent): void {
    if (session.workspaceId) {
      this.sendError(session, 'ERR_INVALID_HANDSHAKE', 'This connection already joined a workspace');
      return;
    }
    if (!event.developerId || !event.workspaceId || !event.providerId) {
      this.sendError(session, 'ERR_INVALID_HANDSHAKE', 'Missing required hello payload fields');
      return;
    }

    if (this.accessGuard) {
      const check = this.accessGuard(event.workspaceId, event.developerId, event.accessKey);
      if (!check.allowed) {
        this.sendError(
          session,
          'ERR_APPROVAL_REQUIRED',
          check.reason || 'Team leader approval is required before syncing this project'
        );
        try {
          session.socket.close(4003, 'Approval required');
        } catch {}
        return;
      }
    }

    session.developerId = event.developerId;
    session.accessKey = event.accessKey;
    session.providerId = event.providerId;
    session.durableSync = event.durableSync === true && this.durableSync?.enabled(event.workspaceId);

    this.workspaceRegistry.registerConnection(event.workspaceId, session);

    const ack: ConnectionAckEvent = {
      type: 'connection:ack',
      durableSync: session.durableSync,
      sessionId: session.sessionId,
      workspaceId: event.workspaceId,
      serverVersion: '0.1.0',
      timestamp: new Date().toISOString(),
    };

    session.socket.send(JSON.stringify(ack));

    // Record Activity
    this.recordAndBroadcastActivity({
      workspaceId: event.workspaceId,
      type: 'agent:connected',
      actor: { id: event.developerId, displayName: event.developerId, type: 'agent' },
      providerId: event.providerId,
      message: `${event.providerId} (${event.developerId}) connected to workspace`,
      severity: 'info',
    });
  }

  private handlePresenceUpdate(
    session: ConnectionSession,
    event: PresenceJoinEvent | PresenceUpdateEvent
  ): void {
    if (!session.workspaceId) {
      this.sendError(session, 'ERR_NOT_INITIALIZED', 'Connection handshake required before presence updates');
      return;
    }

    if (event.presence) {
      this.presenceService.updatePresence(event.presence);
      this.broadcastEvent(session, event, JSON.stringify(event));

      this.recordAndBroadcastActivity({
        workspaceId: session.workspaceId,
        type: event.type === 'presence:join' ? 'developer:joined' : 'presence:update',
        actor: {
          id: event.presence.developerId,
          displayName: event.presence.developerName || event.presence.developerId,
          type: 'human',
        },
        providerId: event.presence.providerId,
        message: `${event.presence.developerName || event.presence.developerId} is ${event.presence.isOnline ? 'online' : 'offline'}`,
        severity: 'info',
      });
    }
  }

  private handlePresenceLeave(session: ConnectionSession, event: PresenceLeaveEvent): void {
    if (!session.workspaceId) return;

    this.presenceService.removePresence(event.workspaceId, event.developerId);
    this.broadcastEvent(session, event, JSON.stringify(event));

    this.recordAndBroadcastActivity({
      workspaceId: event.workspaceId,
      type: 'developer:left',
      actor: { id: event.developerId, displayName: event.developerId, type: 'human' },
      message: `${event.developerId} left the workspace`,
      severity: 'info',
    });
  }

  private handleLeaseAcquire(session: ConnectionSession, event: FileLeaseAcquireEvent): void {
    const wsId = session.workspaceId || event.workspaceId;
    if (!wsId) {
      this.sendError(session, 'ERR_NOT_INITIALIZED', 'Workspace handshake required');
      return;
    }

    if (!this.fileLeaseService) {
      this.broadcastEvent(session, event, JSON.stringify(event));
      return;
    }

    try {
      const result = this.fileLeaseService.acquireLease({
        workspaceId: wsId,
        filePath: event.filePath,
        ownerId: event.ownerId || session.developerId || 'unknown',
        ownerType: event.ownerType || 'human',
        providerId: event.providerId || session.providerId,
        taskId: event.taskId,
        ttlMs: event.ttlMs,
      });

      if (result.status === 'acquired') {
        const acquiredEvt: FileLeaseAcquiredEvent = {
          type: 'file:lease:acquired',
          workspaceId: wsId,
          lease: result.lease,
          timestamp: new Date().toISOString(),
        };
        const payload = JSON.stringify(acquiredEvt);
        this.workspaceRegistry.broadcastToWorkspace(wsId, payload);

        this.recordAndBroadcastActivity({
          workspaceId: wsId,
          type: 'file:lease:acquired',
          actor: { id: result.lease.ownerId, displayName: result.lease.ownerId, type: result.lease.ownerType },
          providerId: result.lease.providerId,
          taskId: result.lease.taskId,
          filePath: result.lease.filePath,
          message: `${result.lease.providerId || 'Participant'} acquired lease on ${result.lease.filePath}`,
          severity: 'info',
        });
      } else {
        const conflictEvt: FileLeaseConflictEvent = {
          type: 'file:lease:conflict',
          workspaceId: wsId,
          requestedFilePath: event.filePath,
          requestingOwnerId: event.ownerId || session.developerId || 'unknown',
          existingLease: result.existingLease,
          timestamp: new Date().toISOString(),
        };
        const payload = JSON.stringify(conflictEvt);
        if (session.socket.readyState === 1) {
          session.socket.send(payload);
        }

        this.recordAndBroadcastActivity({
          workspaceId: wsId,
          type: 'file:collision',
          actor: { id: event.ownerId || session.developerId || 'unknown', displayName: event.ownerId || 'Participant', type: event.ownerType || 'human' },
          providerId: event.providerId || session.providerId,
          filePath: event.filePath,
          message: `⚠️ Potential collision: ${event.providerId || 'Agent'} and ${result.existingLease.providerId || 'Owner'} working on ${event.filePath}`,
          severity: 'warning',
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.sendError(session, 'ERR_LEASE_FAILED', msg);
    }
  }

  private handleLeaseHeartbeat(session: ConnectionSession, event: FileLeaseHeartbeatEvent): void {
    const wsId = session.workspaceId || event.workspaceId;
    if (!wsId) return;

    if (this.fileLeaseService) {
      this.fileLeaseService.heartbeatLease(wsId, event.leaseId, event.ownerId || session.developerId || '');
    }
    // Heartbeats are broadcast pass-through for state, but DO NOT record activity spam
    this.broadcastEvent(session, event, JSON.stringify(event));
  }

  private handleLeaseRelease(session: ConnectionSession, event: FileLeaseReleasedEvent): void {
    const wsId = session.workspaceId || event.workspaceId;
    if (!wsId) return;

    if (this.fileLeaseService) {
      this.fileLeaseService.releaseLease(wsId, event.leaseId, event.ownerId || session.developerId || '');
    }
    this.broadcastEvent(session, event, JSON.stringify(event));

    this.recordAndBroadcastActivity({
      workspaceId: wsId,
      type: 'file:lease:released',
      actor: { id: event.ownerId, displayName: event.ownerId, type: 'human' },
      filePath: event.filePath,
      message: `Released lease on ${event.filePath}`,
      severity: 'info',
    });
  }

  private handleTaskDeclare(session: ConnectionSession, event: TaskDeclareEvent, rawData: string): void {
    this.broadcastEvent(session, event, rawData);
    if (event.task) {
      this.recordAndBroadcastActivity({
        workspaceId: event.task.workspaceId || session.workspaceId || 'unknown',
        type: 'task:started',
        actor: { id: event.task.developerId, displayName: event.task.developerId, type: 'agent' },
        providerId: event.task.providerId,
        taskId: event.task.taskId,
        message: `Started task "${event.task.description}" (${event.task.taskId})`,
        severity: 'info',
      });
    }
  }

  private handleTaskComplete(session: ConnectionSession, event: TaskCompleteEvent, rawData: string): void {
    this.broadcastEvent(session, event, rawData);
    if (event.taskId) {
      this.recordAndBroadcastActivity({
        workspaceId: session.workspaceId || 'unknown',
        type: 'task:completed',
        actor: { id: session.developerId || 'unknown', displayName: session.developerId || 'Participant', type: 'agent' },
        providerId: session.providerId,
        taskId: event.taskId,
        message: `Completed task ${event.taskId}`,
        severity: 'success',
      });
    }
  }

  private handleFileChange(session: ConnectionSession, event: FileChangeEvent, rawData: string): void {
    this.broadcastEvent(session, event, rawData);
    if (event.change) {
      this.recordAndBroadcastActivity({
        workspaceId: event.workspaceId || session.workspaceId || 'unknown',
        type: 'file:changed',
        actor: { id: event.change.authorId || session.developerId || 'Watcher', displayName: event.change.authorId || 'Watcher', type: 'human' },
        providerId: session.providerId,
        taskId: event.change.taskId,
        filePath: event.change.filePath,
        message: `Observed change in ${event.change.filePath} (${event.change.changeType})`,
        severity: 'info',
      });
    }
  }

  private handleDependencyChanged(
    session: ConnectionSession,
    event: DependencyChangedEvent,
    rawData: string
  ): void {
    const wsId = session.workspaceId || event.workspaceId;
    if (!wsId) return;

    this.broadcastEvent(session, event, rawData);

    this.recordAndBroadcastActivity({
      workspaceId: wsId,
      type: 'dependency:changed',
      actor: event.actor || {
        id: session.developerId || 'unknown',
        displayName: session.developerId || 'System',
        type: 'agent',
      },
      providerId: event.providerId || session.providerId,
      filePath: event.manifestPath,
      message: event.summaryMessage,
      severity: event.severity || 'warning',
    });
  }

  private handleWorktreeCreated(session: ConnectionSession, event: any, rawData: string): void {
    this.broadcastEvent(session, event, rawData);
    if (event.worktree) {
      this.recordAndBroadcastActivity({
        workspaceId: event.workspaceId || session.workspaceId || 'unknown',
        type: 'worktree:created',
        actor: {
          id: session.developerId || 'system',
          displayName: session.developerId || 'System',
          type: 'agent',
        },
        providerId: session.providerId,
        taskId: event.worktree.taskId,
        message: `Git Worktree created: ${event.worktree.branchName} at ${event.worktree.path}`,
        severity: 'info',
      });
    }
  }

  private handleWorktreeRemoved(session: ConnectionSession, event: any, rawData: string): void {
    this.broadcastEvent(session, event, rawData);
    if (event.worktreeId) {
      this.recordAndBroadcastActivity({
        workspaceId: event.workspaceId || session.workspaceId || 'unknown',
        type: 'worktree:removed',
        actor: {
          id: session.developerId || 'system',
          displayName: session.developerId || 'System',
          type: 'agent',
        },
        providerId: session.providerId,
        taskId: event.taskId,
        message: `Git Worktree removed: ${event.worktreeId}`,
        severity: 'info',
      });
    }
  }

  private handleValidationStarted(session: ConnectionSession, event: any, rawData: string): void {
    this.broadcastEvent(session, event, rawData);
    this.recordAndBroadcastActivity({
      workspaceId: event.workspaceId || session.workspaceId || 'unknown',
      type: 'validation:started',
      actor: {
        id: session.developerId || 'system',
        displayName: session.developerId || 'System',
        type: 'agent',
      },
      providerId: session.providerId,
      taskId: event.taskId,
      message: `🟡 Started validation pipeline for Task ${event.taskId || 'worktree'} (${event.worktreeId})`,
      severity: 'info',
    });
  }

  private handleValidationCheckCompleted(session: ConnectionSession, event: any, rawData: string): void {
    this.broadcastEvent(session, event, rawData);
    if (event.check) {
      const check = event.check;
      const isPass = check.status === 'PASSED';
      const isSkip = check.status === 'SKIPPED';
      const prefix = isPass ? '🟢' : isSkip ? '⏭' : '🔴';
      const durationSec = ((check.durationMs || 0) / 1000).toFixed(1);

      this.recordAndBroadcastActivity({
        workspaceId: event.workspaceId || session.workspaceId || 'unknown',
        type: 'validation:check',
        actor: {
          id: session.developerId || 'system',
          displayName: session.developerId || 'System',
          type: 'agent',
        },
        providerId: session.providerId,
        taskId: event.taskId,
        message: `${prefix} Check ${check.type}: ${check.summary} (${durationSec}s)`,
        severity: isPass ? 'info' : isSkip ? 'info' : 'warning',
      });
    }
  }

  private handleValidationCompleted(session: ConnectionSession, event: any, rawData: string): void {
    this.broadcastEvent(session, event, rawData);
    const isPass = event.overallStatus === 'PASSED';
    const msg = isPass
      ? `🟢 Validation completed: READY FOR REVIEW`
      : `🔴 Validation failed: ${event.failureSummary || 'One or more validation checks failed'}`;

    this.recordAndBroadcastActivity({
      workspaceId: event.workspaceId || session.workspaceId || 'unknown',
      type: 'validation:completed',
      actor: {
        id: session.developerId || 'system',
        displayName: session.developerId || 'System',
        type: 'agent',
      },
      providerId: session.providerId,
      taskId: event.taskId,
      message: msg,
      severity: isPass ? 'success' : 'warning',
    });
  }

  private handleConflictAnalysisStarted(session: ConnectionSession, event: any, rawData: string): void {
    this.broadcastEvent(session, event, rawData);
    this.recordAndBroadcastActivity({
      workspaceId: event.workspaceId || session.workspaceId || 'unknown',
      type: 'conflict_analysis:started',
      actor: {
        id: session.developerId || 'system',
        displayName: session.developerId || 'System',
        type: 'agent',
      },
      providerId: session.providerId,
      taskId: event.taskId,
      message: `🔍 Started read-only conflict analysis for Task ${event.taskId || 'worktree'} (${event.worktreeId})`,
      severity: 'info',
    });
  }

  private handleConflictAnalysisCompleted(session: ConnectionSession, event: any, rawData: string): void {
    this.broadcastEvent(session, event, rawData);
    const readiness = event.mergeReadiness || 'review_required';
    const isReady = readiness === 'merge_ready';
    const isBlocked = readiness === 'conflict_blocked' || readiness === 'validation_blocked';

    let msg = `Conflict analysis completed: ${event.summary || readiness}`;
    if (isReady) {
      msg = `🟢 Conflict analysis completed — MERGE READY (0 blocking conflicts)`;
    } else if (readiness === 'conflict_blocked') {
      msg = `🔴 Conflict analysis completed — CONFLICT BLOCKED (${event.blockingConflictsCount || 0} blocking conflict(s))`;
    } else if (readiness === 'validation_blocked') {
      msg = `🔴 Conflict analysis completed — VALIDATION BLOCKED`;
    } else if (readiness === 'stale_reanalysis_required') {
      msg = `⚠️ Conflict analysis completed — STALE (Target branch advanced)`;
    }

    this.recordAndBroadcastActivity({
      workspaceId: event.workspaceId || session.workspaceId || 'unknown',
      type: 'conflict_analysis:completed',
      actor: {
        id: session.developerId || 'system',
        displayName: session.developerId || 'System',
        type: 'agent',
      },
      providerId: session.providerId,
      taskId: event.taskId,
      message: msg,
      severity: isReady ? 'success' : isBlocked ? 'warning' : 'info',
    });
  }

  public recordAndBroadcastActivity(params: {
    workspaceId: string;
    type: string;
    actor?: ActivityActor;
    providerId?: ProviderId;
    taskId?: string;
    filePath?: string;
    message: string;
    severity?: ActivitySeverity;
  }): void {
    if (!this.activityService) return;

    const activity = this.activityService.addActivity(params);

    const activityEvt: ActivityNewEvent = {
      type: 'activity:new',
      workspaceId: params.workspaceId,
      activity,
      timestamp: activity.timestamp,
    };

    this.workspaceRegistry.broadcastToWorkspace(params.workspaceId, JSON.stringify(activityEvt));
  }

  private handleCodingSessionUpdate(session: ConnectionSession, event: any, rawData: string): void {
    if (event.session) {
      this.presenceService.updateCodingSession(event.session);
    }
    this.broadcastEvent(session, event, rawData);
    if (this.activityService) {
      this.activityService.addActivity({
        workspaceId: event.workspaceId || session.workspaceId || 'default',
        type: 'coding:session',
        severity: 'info',
        actor: { id: event.session?.userId || session.developerId || 'user', displayName: event.session?.displayName || session.developerId || 'Developer', type: 'human' },
        providerId: session.providerId || 'system',
        message: `🟢 ${event.session?.displayName || 'Developer'} started work session on "${event.session?.taskTitle || event.session?.taskId || 'Task'}"`,
        taskId: event.session?.taskId,
      });
    }
  }

  private handleCodingSessionEnd(session: ConnectionSession, event: any, rawData: string): void {
    if (event.session) {
      this.presenceService.updateCodingSession(event.session);
    }
    this.broadcastEvent(session, event, rawData);
  }

  private handleFileActivity(session: ConnectionSession, event: any, rawData: string): void {
    this.broadcastEvent(session, event, rawData);
    if (this.activityService && event.filePath) {
      this.activityService.addActivity({
        workspaceId: event.workspaceId || session.workspaceId || 'default',
        type: 'file:changed',
        severity: 'info',
        actor: { id: event.userId || session.developerId || 'user', displayName: event.displayName || session.developerId || 'Developer', type: 'human' },
        providerId: session.providerId || 'system',
        message: `📝 ${event.displayName || 'Developer'} modified ${event.filePath}`,
        filePath: event.filePath,
        taskId: event.taskId,
      });
    }
  }

  private sendToTeammate(workspaceId: string, recipient: string, data: string): void {
    for (const peer of this.workspaceRegistry.getWorkspaceConnections(workspaceId)) {
      if (peer.developerId === recipient && peer.socket.readyState === 1) peer.socket.send(data);
    }
  }

  private async handleSyncReplay(session: ConnectionSession, after: number): Promise<void> {
    const workspaceId = session.workspaceId;
    const developerId = session.developerId;
    if (!workspaceId || !developerId || !session.durableSync || !this.durableSync
      || !Number.isSafeInteger(after) || after < 0 || session.replayInProgress) return;
    session.replayInProgress = true;
    try {
      const result = await this.durableSync.database.readSyncRevisions(workspaceId, after);
      if (session.workspaceId !== workspaceId || session.socket.readyState !== 1
        || !this.accessGuard?.(workspaceId, developerId, session.accessKey).allowed) return;
      let sent = 0;
      let bytes = 0;
      for (const item of result.revisions) {
        if (sent > 0 && bytes + Buffer.byteLength(item.payload) > 16 * 1024 * 1024) break;
        const event = JSON.parse(item.payload);
        session.socket.send(JSON.stringify({ ...event, revision: item.revision }));
        sent++;
        bytes += Buffer.byteLength(item.payload);
      }
      session.socket.send(JSON.stringify({
        type: 'changeset:replay-end', workspaceId, oldest: result.oldest,
        more: sent < result.revisions.length || result.revisions.length === 8,
      }));
    } finally {
      session.replayInProgress = false;
    }
  }

  private async handleChangeSetCreated(session: ConnectionSession, event: any, rawData: string): Promise<void> {
    const wsId = session.workspaceId;
    if (!wsId) {
      this.sendError(session, 'ERR_NOT_INITIALIZED', 'Connection handshake required');
      return;
    }

    const access = session.developerId && this.accessGuard?.(wsId, session.developerId, session.accessKey);
    if (access && !access.allowed) {
      this.sendError(session, 'ERR_APPROVAL_REQUIRED', 'Team leader approval is required to sync changes');
      return;
    }
    if (access && access.role === 'viewer') {
      this.sendError(session, 'ERR_READ_ONLY', 'Viewers can receive files but cannot send changes');
      return;
    }

    const changeSet = event.changeSet;
    if (!changeSet || !changeSet.changeSetId) {
      this.sendError(session, 'ERR_MALFORMED_EVENT', 'Missing changeSet payload');
      return;
    }

    if (changeSet.workspaceId && changeSet.workspaceId !== wsId) {
      this.sendError(session, 'ERR_UNAUTHORIZED', 'ChangeSet workspaceId does not match authenticated session workspaceId');
      return;
    }

    if (session.durableSync && this.durableSync && !changeSet.snapshot) {
      const { encryptedFiles } = changeSet;
      if (!session.developerId || changeSet.actorId !== session.developerId
        || !Array.isArray(changeSet.files) || changeSet.files.length
        || !encryptedFiles || encryptedFiles.algo !== 'AES-256-GCM'
        || typeof encryptedFiles.ciphertext !== 'string' || typeof encryptedFiles.iv !== 'string'
        || typeof encryptedFiles.tag !== 'string' || typeof encryptedFiles.fingerprint !== 'string'
        || !/^[a-zA-Z0-9_-]{1,128}$/.test(changeSet.changeSetId)
        || typeof changeSet.deviceId !== 'string' || changeSet.deviceId.length > 100
        || Buffer.byteLength(rawData) > 24 * 1024 * 1024) {
        this.sendError(session, 'ERR_INVALID_CHANGESET', 'Only a valid encrypted file change can be stored.');
        return;
      }
      const { iv, ciphertext, tag, algo, fingerprint } = encryptedFiles;
      const payload = JSON.stringify({
        type: 'changeset:created',
        timestamp: event.timestamp,
        changeSet: {
          changeSetId: changeSet.changeSetId, workspaceId: wsId, projectId: wsId,
          actorId: session.developerId, deviceId: changeSet.deviceId,
          sequence: changeSet.sequence, createdAt: changeSet.createdAt, totalSizeBytes: changeSet.totalSizeBytes,
          files: [], encryptedFiles: { iv, ciphertext, tag, algo, fingerprint },
        },
      });
      const revision = await this.durableSync.database.storeSyncRevision(wsId, changeSet.changeSetId, payload,
        changeSet.reviewBeforePublishing === true || !access || access.publishGithub !== true, session.developerId);
      if (session.workspaceId !== wsId) return;
      for (const peer of this.workspaceRegistry.getWorkspaceConnections(wsId)) {
        if (peer.socket.readyState !== 1) continue;
        if (peer.sessionId === session.sessionId) {
          peer.socket.send(JSON.stringify({ type: 'changeset:stored', workspaceId: wsId, changeSetId: changeSet.changeSetId, revision }));
        }
        if (peer.durableSync) peer.socket.send(JSON.stringify({ type: 'changeset:available', workspaceId: wsId }));
        else if (peer.sessionId !== session.sessionId) peer.socket.send(payload);
      }
    } else if (changeSet.snapshot && typeof changeSet.recipientId === 'string') {
      if ((!access || !access.isOwner) && this.durableSync && (await this.durableSync.database.getPublishingState(wsId)).managed) return;
      this.sendToTeammate(wsId, changeSet.recipientId, rawData);
    } else {
      if (this.durableSync && (await this.durableSync.database.getPublishingState(wsId)).managed) {
        this.sendError(session, 'ERR_INVALID_CHANGESET', 'Use encrypted, durable sync for updates to this project.');
        return;
      }
      this.workspaceRegistry.broadcastToWorkspace(wsId, rawData, session.sessionId);
    }

    if (this.activityService) {
      const filesCount = changeSet.files ? changeSet.files.length : 1;
      const firstFile = changeSet.files && changeSet.files[0] ? changeSet.files[0].path : 'files';
      this.activityService.addActivity({
        workspaceId: wsId,
        type: 'changeset:created',
        severity: 'info',
        actor: { id: changeSet.actorId || session.developerId || 'user', displayName: changeSet.displayName || session.developerId || 'Developer', type: 'human' },
        providerId: session.providerId || 'system',
        message: `⚡ Code ChangeSet #${changeSet.changeSetId} created (${filesCount} file(s): ${firstFile})`,
        filePath: firstFile,
        taskId: changeSet.taskId,
      });
    }
  }

  public handleDisconnect(session: ConnectionSession): void {
    if (session.workspaceId && session.developerId) {
      const leaveEvent = this.presenceService.removePresence(session.workspaceId, session.developerId);
      if (leaveEvent) {
        this.workspaceRegistry.broadcastToWorkspace(
          session.workspaceId,
          JSON.stringify(leaveEvent),
          session.sessionId
        );
      }
    }
    this.workspaceRegistry.unregisterConnection(session);
  }

  private broadcastEvent(
    session: ConnectionSession,
    event: CodeSyncProtocolEvent,
    rawPayload: string
  ): void {
    if (!session.workspaceId) {
      this.sendError(session, 'ERR_NOT_INITIALIZED', 'Connection handshake required before sending events');
      return;
    }

    this.workspaceRegistry.broadcastToWorkspace(session.workspaceId, rawPayload, session.sessionId);
  }

  private sendError(session: ConnectionSession, code: string, message: string): void {
    const errorPayload: ProtocolError = {
      code,
      message,
      timestamp: new Date().toISOString(),
    };

    const errEvent: ConnectionErrorEvent = {
      type: 'connection:error',
      sessionId: session.sessionId,
      error: errorPayload,
      timestamp: new Date().toISOString(),
    };

    if (session.socket.readyState === 1) {
      session.socket.send(JSON.stringify(errEvent));
    }
  }
}
