import { WebSocket } from 'ws';
import {
  CodeSyncProtocolEvent,
  ConnectionHelloEvent,
  ProviderId,
} from '@codesync/protocol';
import { logger } from '../services/logger.service.js';

export interface WsClientOptions {
  serverUrl: string;
  developerId: string;
  workspaceId: string;
  providerId: ProviderId;
  maxQueueSize?: number;
  readOnly?: boolean;
  durableSync?: boolean;
  accessKey?: string;
  beforeConnect?: () => Promise<void>;
  initialBackoffMs?: number;
  maxBackoffMs?: number;
}

export class DaemonWsClient {
  private socket: WebSocket | null = null;
  private acknowledged = false;
  private isExplicitDisconnect: boolean = false;
  private pendingQueue: CodeSyncProtocolEvent[] = [];
  private eventCallbacks: Set<(event: CodeSyncProtocolEvent) => void> = new Set();
  private reconnectAttempts: number = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private maxQueueSize: number;
  private initialBackoffMs: number;
  private maxBackoffMs: number;

  constructor(private options: WsClientOptions) {
    this.maxQueueSize = options.maxQueueSize || 100;
    this.initialBackoffMs = options.initialBackoffMs || 1000;
    this.maxBackoffMs = options.maxBackoffMs || (options.durableSync ? 60000 : 10000);
  }

  public async connect(): Promise<void> {
    this.isExplicitDisconnect = false;
    return this.initSocket();
  }

  private async initSocket(): Promise<void> {
    await this.options.beforeConnect?.();
    if (this.isExplicitDisconnect) return;
    return new Promise((resolve) => {
      logger.info('Daemon connecting to Cloud Server WebSocket...', { url: this.options.serverUrl });

      const socket = new WebSocket(this.options.serverUrl, { handshakeTimeout: 3500 });
      this.socket = socket;
      const ackTimeout = setTimeout(() => {
        if (!this.acknowledged) socket.close();
      }, 5000);

      socket.on('open', () => {
        logger.info('WebSocket connection established');

        // Send connection:hello handshake
        const hello: ConnectionHelloEvent = {
          type: 'connection:hello',
          sessionId: `daemon_${Date.now()}`,
          developerId: this.options.developerId,
          workspaceId: this.options.workspaceId,
          providerId: this.options.providerId,
          accessKey: this.options.accessKey,
          durableSync: this.options.durableSync,
          clientVersion: '0.1.0',
          timestamp: new Date().toISOString(),
        };

        this.sendImmediate(hello);
      });

      socket.on('message', (data: Buffer | string) => {
        try {
          const event: CodeSyncProtocolEvent = JSON.parse(data.toString());
          if (event.type === 'connection:ack') {
            clearTimeout(ackTimeout);
            this.acknowledged = true;
            this.reconnectAttempts = 0;
            this.flushPendingQueue();
            resolve();
          }
          this.notifyCallbacks(event);
        } catch (err) {
          logger.warn('Failed to parse incoming WebSocket message', { error: err });
        }
      });

      socket.on('close', () => {
        clearTimeout(ackTimeout);
        logger.warn('WebSocket connection closed');
        if (this.socket === socket) {
          this.socket = null;
          this.acknowledged = false;
        }
        resolve();
        if (!this.isExplicitDisconnect) {
          this.scheduleReconnect();
        }
      });

      socket.on('error', (err) => {
        logger.error('WebSocket client error', err);
        // Socket close event handles reconnect
      });
    });
  }

  public disconnect(): void {
    this.isExplicitDisconnect = true;
    this.acknowledged = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      this.socket.close();
      this.socket = null;
    }
    logger.info('Daemon WebSocket client disconnected explicitly');
  }

  public isConnected(): boolean {
    return this.acknowledged;
  }

  public send(event: CodeSyncProtocolEvent): void {
    if (this.acknowledged && this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.sendImmediate(event);
    } else {
      this.enqueuePending(event);
    }
  }

  private sendImmediate(event: CodeSyncProtocolEvent): void {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(event));
    }
  }

  private enqueuePending(event: CodeSyncProtocolEvent): void {
    if (this.pendingQueue.length >= this.maxQueueSize) {
      const disposable = this.pendingQueue.findIndex((queued) => queued.type !== 'changeset:created');
      if (disposable >= 0) this.pendingQueue.splice(disposable, 1);
      else if (event.type !== 'changeset:created') return;
    }
    this.pendingQueue.push(event);
  }

  private flushPendingQueue(): void {
    while (this.pendingQueue.length > 0 && this.socket && this.socket.readyState === WebSocket.OPEN) {
      const event = this.pendingQueue.shift();
      if (event) {
        this.sendImmediate(event);
      }
    }
  }

  public onEvent(callback: (event: CodeSyncProtocolEvent) => void): () => void {
    this.eventCallbacks.add(callback);
    return () => {
      this.eventCallbacks.delete(callback);
    };
  }

  private notifyCallbacks(event: CodeSyncProtocolEvent): void {
    for (const callback of this.eventCallbacks) {
      callback(event);
    }
  }

  private scheduleReconnect(): void {
    if (this.isExplicitDisconnect || this.reconnectTimer) return;

    const delay = Math.min(
      this.initialBackoffMs * Math.pow(2, this.reconnectAttempts),
      this.maxBackoffMs
    );
    this.reconnectAttempts++;

    logger.info(`Scheduling WebSocket reconnect attempt #${this.reconnectAttempts} in ${delay}ms`);

    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      try {
        await this.initSocket();
      } catch {
        // Retry logic continues on close
      }
    }, delay);
  }
}
