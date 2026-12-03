import type { WebSocket } from 'ws';
import { ProviderId } from '@codesync/protocol';

export interface ConnectionSession {
  sessionId: string;
  socket: WebSocket;
  developerId?: string;
  accessKey?: string;
  workspaceId?: string;
  durableSync?: boolean;
  replayInProgress?: boolean;
  providerId?: ProviderId;
  connectedAt: string;
  waitingForPong?: boolean;
}

export class ConnectionService {
  private connections: Map<string, ConnectionSession> = new Map();

  public createSession(socket: WebSocket): ConnectionSession {
    const sessionId = `sess_${Math.random().toString(36).substring(2, 11)}_${Date.now()}`;
    const session: ConnectionSession = {
      sessionId,
      socket,
      connectedAt: new Date().toISOString(),
      waitingForPong: false,
    };
    socket.on('pong', () => { session.waitingForPong = false; });
    this.connections.set(sessionId, session);
    return session;
  }

  public getSession(sessionId: string): ConnectionSession | undefined {
    return this.connections.get(sessionId);
  }

  public removeSession(sessionId: string): ConnectionSession | undefined {
    const session = this.connections.get(sessionId);
    if (session) {
      this.connections.delete(sessionId);
    }
    return session;
  }

  public clearAll(): void {
    this.connections.clear();
  }

  public connectedUserIds(isAuthorized: (session: ConnectionSession) => boolean): Set<string> {
    const users = new Set<string>();
    for (const session of this.connections.values()) {
      if (session.developerId && session.workspaceId && session.socket.readyState === 1 && isAuthorized(session)) {
        users.add(session.developerId);
      }
    }
    return users;
  }

  public checkConnections(): void {
    for (const session of this.connections.values()) {
      if (session.socket.readyState !== 1) continue;
      if (session.waitingForPong) session.socket.terminate();
      else {
        session.waitingForPong = true;
        session.socket.ping();
      }
    }
  }
}
