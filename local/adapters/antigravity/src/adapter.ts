import {
  CodingEnvironmentAdapter,
  AdapterCapabilities,
  EnvironmentInfo,
  TaskDeclaration,
  TaskStatusUpdate,
} from '@codesync/adapter-sdk';
import { ProviderId } from '@codesync/protocol';
import { AntigravityBridge } from './bridge/bridge.interface.js';
import { LocalAntigravityBridge } from './bridge/local-bridge.js';

export class AntigravityAdapter implements CodingEnvironmentAdapter {
  public readonly providerId: ProviderId = 'antigravity';
  private bridge: AntigravityBridge;
  private isRunning: boolean = false;
  private activeTaskMap: Map<string, TaskDeclaration> = new Map();

  constructor(bridge?: AntigravityBridge) {
    this.bridge = bridge || new LocalAntigravityBridge();
  }

  public getCapabilities(): AdapterCapabilities {
    return {
      canDetectProjectPath: true,
      canDeclareTask: true,
      canObserveFileActivity: true,
      canReceiveProjectContext: true,
      canReceiveCollisionWarnings: true,
      canReportTaskStatus: true,
      canDetectIntent: true,
    };
  }

  public async getEnvironmentInfo(): Promise<EnvironmentInfo> {
    try {
      return await this.bridge.getEnvironmentInfo();
    } catch {
      return {
        providerId: 'antigravity',
        environmentId: 'env_antigravity_unavailable',
        displayName: 'Google Antigravity (Unavailable)',
        version: '0.1.0',
        capabilities: {
          canDetectProjectPath: false,
          canDeclareTask: false,
          canObserveFileActivity: false,
          canReceiveProjectContext: false,
          canReceiveCollisionWarnings: false,
          canReportTaskStatus: false,
          canDetectIntent: false,
        },
      };
    }
  }

  public async getProjectPath(): Promise<string | null> {
    try {
      return await this.bridge.getWorkspacePath();
    } catch {
      return null;
    }
  }

  public async declareTask(task: TaskDeclaration): Promise<void> {
    if (!task || !task.taskId) {
      throw new Error('Invalid TaskDeclaration: taskId is required');
    }
    this.activeTaskMap.set(task.taskId, task);
  }

  public async reportTaskStatus(statusUpdate: TaskStatusUpdate): Promise<void> {
    if (!statusUpdate || !statusUpdate.taskId) {
      throw new Error('Invalid TaskStatusUpdate: taskId is required');
    }
    const existing = this.activeTaskMap.get(statusUpdate.taskId);
    if (existing && (statusUpdate.status === 'completed' || statusUpdate.status === 'cancelled')) {
      this.activeTaskMap.delete(statusUpdate.taskId);
    }
  }

  public getActiveTask(taskId: string): TaskDeclaration | undefined {
    return this.activeTaskMap.get(taskId);
  }

  public async start(): Promise<void> {
    if (this.isRunning) return;
    try {
      await this.bridge.start();
      this.isRunning = true;
    } catch {
      this.isRunning = false;
    }
  }

  public async stop(): Promise<void> {
    if (!this.isRunning) return;
    try {
      await this.bridge.stop();
    } finally {
      this.activeTaskMap.clear();
      this.isRunning = false;
    }
  }
}
