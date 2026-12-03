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
}

export class ConnectionService {
  private connections: Map<string, ConnectionSession> = new Map();

  public createSession(socket: WebSocket): ConnectionSession {
    const sessionId = `sess_${Math.random().toString(36).substring(2, 11)}_${Date.now()}`;
    const session: ConnectionSession = {
      sessionId,
      socket,
      connectedAt: new Date().toISOString(),
    };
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
}
