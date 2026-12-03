import { ConnectionSession } from './connection.service.js';

export class WorkspaceRegistryService {
  private workspaceSessions: Map<string, Set<ConnectionSession>> = new Map();

  public registerConnection(workspaceId: string, session: ConnectionSession): void {
    if (!this.workspaceSessions.has(workspaceId)) {
      this.workspaceSessions.set(workspaceId, new Set());
    }
    this.workspaceSessions.get(workspaceId)!.add(session);
    session.workspaceId = workspaceId;
  }

  public unregisterConnection(session: ConnectionSession): void {
    if (!session.workspaceId) return;

    const set = this.workspaceSessions.get(session.workspaceId);
    if (set) {
      set.delete(session);
      if (set.size === 0) {
        this.workspaceSessions.delete(session.workspaceId);
      }
    }
    session.workspaceId = undefined;
  }

  public getWorkspaceConnections(workspaceId: string): ConnectionSession[] {
    const set = this.workspaceSessions.get(workspaceId);
    return set ? Array.from(set) : [];
  }

  public broadcastToWorkspace(
    workspaceId: string,
    messageStr: string,
    excludeSessionId?: string
  ): void {
    const sessions = this.getWorkspaceConnections(workspaceId);
    for (const session of sessions) {
      if (excludeSessionId && session.sessionId === excludeSessionId) {
        continue;
      }
      if (session.socket.readyState === 1) { // 1 = OPEN
        session.socket.send(messageStr);
      }
    }
  }

  public kickDeveloper(workspaceId: string, developerId: string, message = 'Access revoked by team leader'): number {
    const sessions = this.getWorkspaceConnections(workspaceId);
    let kicked = 0;
    for (const session of sessions) {
      if (session.developerId === developerId) {
        try {
          if (session.socket.readyState === 1) {
            session.socket.send(JSON.stringify({
              type: 'connection:error',
              sessionId: session.sessionId,
              error: { code: 'ERR_APPROVAL_REQUIRED', message, timestamp: new Date().toISOString() },
              timestamp: new Date().toISOString(),
            }));
          }
          session.socket.close(4003, message);
        } catch {}
        this.unregisterConnection(session);
        kicked++;
      }
    }
    return kicked;
  }

  public clearAll(): void {
    this.workspaceSessions.clear();
  }
}
