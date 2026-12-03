import {
  FileLease,
  ObservedFileChange,
  ISO8601Timestamp,
  ProviderId,
  PackageManagerType,
  DependencyChange,
  GitWorktreeMetadata,
  WorktreeStatus,
  ValidationRun,
  ConflictAnalysis,
} from '@codesync/protocol';

export interface ConnectedAgentInfo {
  developerId: string;
  displayName: string;
  providerId: ProviderId;
  environmentId?: string;
  isConnected: boolean;
}

export interface ActiveCollisionInfo {
  filePath: string;
  ownerId: string;
  conflictingOwnerId: string;
  providerId?: ProviderId;
  conflictingProviderId?: ProviderId;
  timestamp: ISO8601Timestamp;
  conflictLevel?: 'HARD_COLLISION' | 'ISOLATED_WORKTREE';
  worktreeId?: string;
}

export interface ProjectDependencyState {
  packageManager: PackageManagerType;
  dependencyDriftDetected: boolean;
  recentDependencyChanges: DependencyChange[];
  lastDependencyChangeAt?: ISO8601Timestamp;
  summaryMessage?: string;
  recommendedCommand?: string;
}

export interface ProjectContextSnapshot {
  workspaceId: string;
  projectName: string;
  connectedAgents: ConnectedAgentInfo[];
  activeTasks: any[];
  activeFileLeases: FileLease[];
  recentFileChanges: ObservedFileChange[];
  recentCollisions: ActiveCollisionInfo[];
  activeWorktrees: GitWorktreeMetadata[];
  gitDetected: boolean;
  detectedEnvironments: ProviderId[];
  dependencyState: ProjectDependencyState;
  latestValidation?: ValidationRun;
  latestConflictAnalysis?: ConflictAnalysis;
  updatedAt: ISO8601Timestamp;
}

export class ProjectContextEngine {
  private workspaceId: string;
  private projectName: string = 'CodeSync Workspace';
  private connectedAgents = new Map<string, ConnectedAgentInfo>();
  private activeTasks = new Map<string, any>();
  private activeFileLeases = new Map<string, FileLease>();
  private activeWorktrees = new Map<string, GitWorktreeMetadata>();
  private recentFileChanges: ObservedFileChange[] = [];
  private recentCollisions: ActiveCollisionInfo[] = [];
  private gitDetected: boolean = false;
  private detectedEnvironments = new Set<ProviderId>();
  private maxChangesLimit = 50;
  private dependencyState: ProjectDependencyState = {
    packageManager: 'unknown',
    dependencyDriftDetected: false,
    recentDependencyChanges: [],
  };
  private latestValidation?: ValidationRun;
  private latestConflictAnalysis?: ConflictAnalysis;

  constructor(workspaceId: string, projectName?: string) {
    this.workspaceId = workspaceId;
    if (projectName) this.projectName = projectName;
  }

  public setProjectName(name: string): void {
    this.projectName = name;
  }

  public setGitDetected(detected: boolean): void {
    this.gitDetected = detected;
  }

  public addDetectedEnvironment(providerId: ProviderId): void {
    this.detectedEnvironments.add(providerId);
  }

  public updateConnectedAgents(agents: ConnectedAgentInfo[]): void {
    this.connectedAgents.clear();
    for (const a of agents) {
      this.connectedAgents.set(a.developerId, a);
      if (a.providerId) this.detectedEnvironments.add(a.providerId);
    }
  }

  public setTask(task: any): void {
    if (task && task.taskId) {
      this.activeTasks.set(task.taskId, task);
    }
  }

  public removeTask(taskId: string): void {
    this.activeTasks.delete(taskId);
  }

  public updateLeases(leases: FileLease[]): void {
    this.activeFileLeases.clear();
    for (const l of leases) {
      if (l.status === 'active') {
        this.activeFileLeases.set(l.leaseId, l);
      }
    }
  }

  public addObservedFileChange(change: ObservedFileChange): void {
    if (!change || !change.filePath) return;
    this.recentFileChanges.unshift(change);
    if (this.recentFileChanges.length > this.maxChangesLimit) {
      this.recentFileChanges.pop();
    }
  }

  public addCollision(collision: ActiveCollisionInfo): void {
    this.recentCollisions.unshift(collision);
    if (this.recentCollisions.length > 20) {
      this.recentCollisions.pop();
    }
  }

  public updateDependencyState(state: Partial<ProjectDependencyState>): void {
    this.dependencyState = {
      ...this.dependencyState,
      ...state,
    };
  }

  public acknowledgeDependencyDrift(): void {
    this.dependencyState.dependencyDriftDetected = false;
  }

  public setLatestValidation(validation: ValidationRun): void {
    this.latestValidation = validation;
  }

  public setLatestConflictAnalysis(analysis: ConflictAnalysis): void {
    this.latestConflictAnalysis = analysis;
  }

  public setWorktree(worktree: GitWorktreeMetadata): void {
    if (worktree && worktree.worktreeId) {
      this.activeWorktrees.set(worktree.worktreeId, worktree);
    }
  }

  public removeWorktree(worktreeId: string): void {
    this.activeWorktrees.delete(worktreeId);
  }

  public updateWorktreeStatus(worktreeId: string, status: WorktreeStatus, dirtyFileCount?: number): void {
    const existing = this.activeWorktrees.get(worktreeId);
    if (existing) {
      existing.status = status;
      if (typeof dirtyFileCount === 'number') {
        existing.dirtyFileCount = dirtyFileCount;
      }
    }
  }

  public getSnapshot(): ProjectContextSnapshot {
    return {
      workspaceId: this.workspaceId,
      projectName: this.projectName,
      connectedAgents: Array.from(this.connectedAgents.values()),
      activeTasks: Array.from(this.activeTasks.values()),
      activeFileLeases: Array.from(this.activeFileLeases.values()),
      recentFileChanges: [...this.recentFileChanges],
      recentCollisions: [...this.recentCollisions],
      activeWorktrees: Array.from(this.activeWorktrees.values()),
      gitDetected: this.gitDetected,
      detectedEnvironments: Array.from(this.detectedEnvironments),
      dependencyState: { ...this.dependencyState },
      latestValidation: this.latestValidation ? { ...this.latestValidation } : undefined,
      latestConflictAnalysis: this.latestConflictAnalysis ? { ...this.latestConflictAnalysis } : undefined,
      updatedAt: new Date().toISOString(),
    };
  }
}
