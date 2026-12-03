import fs from 'node:fs';
import path from 'node:path';
import { AdapterCapabilities, EnvironmentInfo } from '@codesync/adapter-sdk';
import { AntigravityBridge } from './bridge.interface.js';

export class LocalAntigravityBridge implements AntigravityBridge {
  private isStarted: boolean = false;

  constructor(private initialWorkspacePath?: string) {}

  public async detect(): Promise<boolean> {
    if (this.initialWorkspacePath && fs.existsSync(this.initialWorkspacePath)) {
      const geminiDir = path.join(this.initialWorkspacePath, '.gemini');
      if (fs.existsSync(geminiDir)) {
        return true;
      }
      return true;
    }
    return false;
  }

  public async getCapabilities(): Promise<AdapterCapabilities> {
    const isDetected = await this.detect();

    return {
      canDetectProjectPath: isDetected,
      canDeclareTask: true,
      canObserveFileActivity: true, // Provided via daemon FS watcher
      canReceiveProjectContext: true,
      canReceiveCollisionWarnings: true,
      canReportTaskStatus: true,
      canDetectIntent: true, // Supports estimated intended files or fallback to "unknown"
    };
  }

  public async getEnvironmentInfo(): Promise<EnvironmentInfo> {
    const capabilities = await this.getCapabilities();

    return {
      providerId: 'antigravity',
      environmentId: 'env_antigravity_local',
      displayName: 'Google Antigravity',
      version: '0.1.0',
      capabilities,
    };
  }

  public async getWorkspacePath(): Promise<string | null> {
    if (this.initialWorkspacePath && fs.existsSync(this.initialWorkspacePath)) {
      return path.resolve(this.initialWorkspacePath);
    }
    return null;
  }

  public async start(): Promise<void> {
    if (this.isStarted) return;
    this.isStarted = true;
  }

  public async stop(): Promise<void> {
    if (!this.isStarted) return;
    this.isStarted = false;
  }
}
