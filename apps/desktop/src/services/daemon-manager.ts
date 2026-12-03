import { EventEmitter } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { getPlatformAdapter, IPlatformAdapter } from '@codesync/platform';
import type { CodeSyncDaemon } from '@codesync/daemon';

export interface DaemonStatus {
  running: boolean;
  port: number;
  pid: number | null;
  lastHealthCheck: string | null;
  restartsCount: number;
  cloudRunning: boolean;
  error?: string;
}

export interface DaemonManagerConfig {
  daemonPort: number;
  daemonHost: string;
  cloudPort: number;
  cloudHost: string;
  autoStartDaemon: boolean;
  publicRelayUrl?: string | null;
}

export class DaemonManagerService extends EventEmitter {
  private config: DaemonManagerConfig;
  private platform: IPlatformAdapter;
  private isRunning = false;
  private pid: number | null = null;
  private restartsCount = 0;
  private lastHealthCheck: string | null = null;
  private healthCheckTimer: NodeJS.Timeout | null = null;

  public daemon: CodeSyncDaemon | null = null;
  public cloudApp: any = null;
  private cloudPort: number | null = null;

  constructor(config?: Partial<DaemonManagerConfig>, platformAdapter?: IPlatformAdapter) {
    super();
    this.config = {
      daemonPort: config?.daemonPort ?? 7990,
      daemonHost: config?.daemonHost || '127.0.0.1',
      cloudPort: config?.cloudPort ?? 8080,
      cloudHost: config?.cloudHost || '0.0.0.0',
      autoStartDaemon: config?.autoStartDaemon ?? true,
      publicRelayUrl: config?.publicRelayUrl,
    };
    this.platform = platformAdapter || getPlatformAdapter();
  }

  public getCloudPort(): number {
    return this.cloudPort ?? this.config.cloudPort;
  }

  public getNetworkIp(): string {
    try {
      const nets = os.networkInterfaces();
      for (const n of Object.keys(nets)) {
        for (const net of nets[n] || []) {
          if (net.family === 'IPv4' && !net.internal) {
            return net.address;
          }
        }
      }
    } catch {}
    return '127.0.0.1';
  }

  public getLocalRelayUrl(): string {
    const host = this.config.cloudHost === '0.0.0.0' ? this.getNetworkIp() : this.config.cloudHost;
    return `ws://${host}:${this.getCloudPort()}/ws`;
  }

  public getRelayUrl(): string {
    return process.env.CODESYNC_RELAY_URL || this.config.publicRelayUrl
      || this.getLocalRelayUrl();
  }

  public getStatus(): DaemonStatus {
    return {
      running: this.isRunning,
      port: this.daemon?.httpServer.getPort() || this.config.daemonPort,
      pid: this.pid,
      lastHealthCheck: this.lastHealthCheck,
      restartsCount: this.restartsCount,
      cloudRunning: this.cloudPort !== null,
    };
  }

  public async startDaemon(): Promise<boolean> {
    if (this.isRunning) return true;

    try {
      // 1. Ensure Cloud Server is running on port 8080
      let cloudActive = false;
      try {
        const probeHost = this.config.cloudHost === '0.0.0.0' ? '127.0.0.1' : this.config.cloudHost;
        const res = await fetch(`http://${probeHost}:${this.config.cloudPort}/health`, {
          signal: AbortSignal.timeout(150),
        });
        if (res.ok) {
          cloudActive = true;
          this.cloudPort = this.config.cloudPort;
        }
      } catch {
        cloudActive = false;
      }

      if (!cloudActive) {
        try {
          const { buildServer } = await import('@codesync/cloud-server');
          const { app } = buildServer({
            port: this.config.cloudPort,
            host: this.config.cloudHost,
            storageFilePath: path.join(this.platform.getConfigDir(), 'cloud-state.json'),
          });
          try {
            await app.listen({ port: this.config.cloudPort, host: this.config.cloudHost });
          } catch (error) {
            await app.close().catch(() => {});
            throw error;
          }
          this.cloudApp = app;
          const address = app.server.address();
          this.cloudPort = typeof address === 'object' && address ? address.port : this.config.cloudPort;
          console.log(`✓ CodeSync Cloud Relay Server started on http://${this.config.cloudHost}:${this.getCloudPort()}`);
        } catch (cloudErr: any) {
          console.warn('Notice starting Cloud Relay in-process:', cloudErr.message);
        }
      }

      // 2. Start Local Daemon
      if (!this.daemon) {
        const { CodeSyncDaemon } = await import('@codesync/daemon');
        this.daemon = new CodeSyncDaemon({
          host: this.config.daemonHost,
          port: this.config.daemonPort,
        });
        await this.daemon.start({ installSignalHandlers: false });
        console.log(`✓ CodeSync Daemon started on http://${this.config.daemonHost}:${this.daemon.httpServer.getPort()}`);
      }

      this.isRunning = true;
      this.pid = process.pid;
      this.lastHealthCheck = new Date().toISOString();
      this.startHealthCheckLoop();
      this.emit('daemon:started', this.getStatus());
      return true;
    } catch (err: any) {
      this.isRunning = false;
      this.pid = null;
      this.emit('daemon:error', err);
      console.error('Failed starting daemon/cloud:', err);
      return false;
    }
  }

  public async stopDaemon(): Promise<void> {
    this.stopHealthCheckLoop();
    if (this.daemon) {
      await this.daemon.stop();
      this.daemon = null;
    }
    if (this.cloudApp) {
      await this.cloudApp.close();
      this.cloudApp = null;
    }
    this.cloudPort = null;
    this.isRunning = false;
    this.pid = null;
    this.emit('daemon:stopped', this.getStatus());
  }

  public async checkHealth(): Promise<boolean> {
    const daemonUrl = `http://${this.config.daemonHost}:${this.getStatus().port}/health`;
    try {
      const res = await fetch(daemonUrl, { signal: AbortSignal.timeout(2000) });
      if (res.ok) {
        this.isRunning = true;
        this.lastHealthCheck = new Date().toISOString();
        return true;
      }
    } catch {
      // Daemon might be in-process or restarting
    }
    this.lastHealthCheck = new Date().toISOString();
    return this.isRunning;
  }

  private startHealthCheckLoop(): void {
    if (this.healthCheckTimer) return;
    this.healthCheckTimer = setInterval(() => {
      this.checkHealth().catch(() => {});
    }, 15000);
  }

  private stopHealthCheckLoop(): void {
    if (this.healthCheckTimer) {
      clearInterval(this.healthCheckTimer);
      this.healthCheckTimer = null;
    }
  }
}
