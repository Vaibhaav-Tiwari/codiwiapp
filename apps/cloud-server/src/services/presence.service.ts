import { DeveloperPresence, PresenceLeaveEvent, CodingSession } from '@codesync/protocol';

export class PresenceService {
  private workspacePresence: Map<string, Map<string, DeveloperPresence>> = new Map();
  private workspaceSessions: Map<string, Map<string, CodingSession>> = new Map();

  public updatePresence(presence: DeveloperPresence): void {
    const { workspaceId, developerId } = presence;
    if (!this.workspacePresence.has(workspaceId)) {
      this.workspacePresence.set(workspaceId, new Map());
    }
    this.workspacePresence.get(workspaceId)!.set(developerId, presence);
  }

  public removePresence(workspaceId: string, developerId: string): PresenceLeaveEvent | null {
    const devMap = this.workspacePresence.get(workspaceId);
    if (!devMap || !devMap.has(developerId)) {
      return null;
    }

    devMap.delete(developerId);
    if (devMap.size === 0) {
      this.workspacePresence.delete(workspaceId);
    }

    return {
      type: 'presence:leave',
      developerId,
      workspaceId,
      timestamp: new Date().toISOString(),
    };
  }

  public getWorkspacePresence(workspaceId: string): DeveloperPresence[] {
    const devMap = this.workspacePresence.get(workspaceId);
    return devMap ? Array.from(devMap.values()) : [];
  }

  public updateCodingSession(session: CodingSession): void {
    const { workspaceId, sessionId } = session;
    if (!this.workspaceSessions.has(workspaceId)) {
      this.workspaceSessions.set(workspaceId, new Map());
    }
    if (session.status === 'STOPPED' || session.status === 'COMPLETED') {
      this.workspaceSessions.get(workspaceId)!.delete(sessionId);
    } else {
      this.workspaceSessions.get(workspaceId)!.set(sessionId, session);
    }
  }

  public getWorkspaceSessions(workspaceId: string, projectId?: string): CodingSession[] {
    const sessMap = this.workspaceSessions.get(workspaceId);
    if (!sessMap) return [];
    const sessions = Array.from(sessMap.values());
    if (projectId) {
      return sessions.filter((s) => s.projectId === projectId);
    }
    return sessions;
  }

  public clearAll(): void {
    this.workspacePresence.clear();
    this.workspaceSessions.clear();
  }
}
