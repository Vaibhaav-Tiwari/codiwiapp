import { EventEmitter } from 'node:events';
import {
  CodingSession,
  CodingSessionState,
  CodingSessionStartedEvent,
  CodingSessionUpdatedEvent,
  CodingSessionIdleEvent,
  CodingSessionCompletedEvent,
  CodingSessionStoppedEvent,
} from '@codesync/protocol';
import { ObservedFileChange } from './watcher.service.js';
import { logger } from './logger.service.js';

export interface StartSessionOptions {
  workspaceId: string;
  projectId: string;
  taskId: string;
  taskTitle: string;
  userId: string;
  displayName: string;
  worktreeId?: string;
}

export class CodingSessionService extends EventEmitter {
  private activeSessions: Map<string, CodingSession> = new Map();
  private idleTimers: Map<string, NodeJS.Timeout> = new Map();
  private idleTimeoutMs: number;

  constructor(idleTimeoutMs: number = 300000) { // Default 5 minutes
    super();
    this.idleTimeoutMs = idleTimeoutMs;
  }

  public startSession(options: StartSessionOptions): CodingSession {
    const sessionId = `sess_${options.taskId}_${Date.now()}`;
    const now = new Date().toISOString();

    const session: CodingSession = {
      sessionId,
      workspaceId: options.workspaceId,
      projectId: options.projectId,
      taskId: options.taskId,
      taskTitle: options.taskTitle,
      userId: options.userId,
      displayName: options.displayName,
      worktreeId: options.worktreeId,
      status: 'WORKING',
      activeFiles: [],
      startedAt: now,
      lastUpdatedAt: now,
    };

    this.activeSessions.set(sessionId, session);
    this.resetIdleTimer(sessionId);

    const startedEvt: CodingSessionStartedEvent = {
      type: 'coding_session:started',
      session,
      timestamp: now,
    };

    logger.info('Coding session started', { sessionId, taskId: options.taskId });
    this.emit('sessionStarted', startedEvt);
    return session;
  }

  public handleFileChange(change: ObservedFileChange): void {
    if (this.activeSessions.size === 0) return;

    const now = new Date().toISOString();
    const changeTypeMap: Record<string, 'added' | 'modified' | 'deleted'> = {
      created: 'added',
      modified: 'modified',
      deleted: 'deleted',
      renamed: 'modified',
    };

    for (const [sessionId, session] of this.activeSessions.entries()) {
      if (session.status === 'COMPLETED' || session.status === 'STOPPED') continue;

      // Update session status to WORKING on active file change
      session.status = 'WORKING';
      session.lastUpdatedAt = now;

      // Upsert active file
      const existingIdx = session.activeFiles.findIndex((f) => f.filePath === change.filePath);
      const fileEntry = {
        filePath: change.filePath,
        changeType: changeTypeMap[change.changeType] || 'modified',
        timestamp: now,
      };

      if (existingIdx >= 0) {
        session.activeFiles[existingIdx] = fileEntry;
      } else {
        session.activeFiles.push(fileEntry);
      }

      this.resetIdleTimer(sessionId);

      const updatedEvt: CodingSessionUpdatedEvent = {
        type: 'coding_session:updated',
        session,
        timestamp: now,
      };

      logger.info('Coding session updated with file activity', { sessionId, filePath: change.filePath });
      this.emit('sessionUpdated', updatedEvt);
    }
  }

  public completeSession(taskId: string): CodingSession | null {
    for (const [sessionId, session] of this.activeSessions.entries()) {
      if (session.taskId === taskId && session.status !== 'COMPLETED' && session.status !== 'STOPPED') {
        const now = new Date().toISOString();
        session.status = 'COMPLETED';
        session.lastUpdatedAt = now;
        this.clearIdleTimer(sessionId);

        const completedEvt: CodingSessionCompletedEvent = {
          type: 'coding_session:completed',
          sessionId,
          workspaceId: session.workspaceId,
          projectId: session.projectId,
          userId: session.userId,
          timestamp: now,
        };

        logger.info('Coding session completed', { sessionId, taskId });
        this.emit('sessionCompleted', completedEvt);
        this.activeSessions.delete(sessionId);
        return session;
      }
    }
    return null;
  }

  public stopSession(sessionId: string): CodingSession | null {
    const session = this.activeSessions.get(sessionId);
    if (!session) return null;

    const now = new Date().toISOString();
    session.status = 'STOPPED';
    session.lastUpdatedAt = now;
    this.clearIdleTimer(sessionId);

    const stoppedEvt: CodingSessionStoppedEvent = {
      type: 'coding_session:stopped',
      sessionId,
      workspaceId: session.workspaceId,
      projectId: session.projectId,
      userId: session.userId,
      timestamp: now,
    };

    logger.info('Coding session stopped', { sessionId });
    this.emit('sessionStopped', stoppedEvt);
    this.activeSessions.delete(sessionId);
    return session;
  }

  public getActiveSessions(): CodingSession[] {
    return Array.from(this.activeSessions.values());
  }

  public getSessionByTask(taskId: string): CodingSession | undefined {
    return Array.from(this.activeSessions.values()).find((s) => s.taskId === taskId);
  }

  private resetIdleTimer(sessionId: string): void {
    this.clearIdleTimer(sessionId);

    const timer = setTimeout(() => {
      const session = this.activeSessions.get(sessionId);
      if (session && session.status === 'WORKING') {
        const now = new Date().toISOString();
        session.status = 'IDLE';
        session.lastUpdatedAt = now;

        const idleEvt: CodingSessionIdleEvent = {
          type: 'coding_session:idle',
          sessionId,
          workspaceId: session.workspaceId,
          projectId: session.projectId,
          userId: session.userId,
          timestamp: now,
        };

        logger.info('Coding session entered IDLE state', { sessionId });
        this.emit('sessionIdle', idleEvt);
      }
    }, this.idleTimeoutMs);

    this.idleTimers.set(sessionId, timer);
  }

  private clearIdleTimer(sessionId: string): void {
    const existing = this.idleTimers.get(sessionId);
    if (existing) {
      clearTimeout(existing);
      this.idleTimers.delete(sessionId);
    }
  }

  public stopAll(): void {
    for (const timer of this.idleTimers.values()) {
      clearTimeout(timer);
    }
    this.idleTimers.clear();
    this.activeSessions.clear();
  }
}
