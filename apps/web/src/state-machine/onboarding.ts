import { WorkspaceRecord, ProjectMetadata, FileLease, ActivityItem } from '@codesync/protocol';
import { ProjectContextSnapshot } from '@codesync/project-context';
import { CloudClient } from '../clients/cloud-client.js';
import { DaemonClient } from '../clients/daemon-client.js';

export type OnboardingStep =
  | 'LANDING'
  | 'LOGIN'
  | 'SIGNUP'
  | 'CREATE_WORKSPACE'
  | 'CONNECT_COMPUTER'
  | 'WAITING_FOR_AGENT'
  | 'CONNECTED'
  | 'SELECT_PROJECT'
  | 'PROJECT_CONNECTED'
  | 'DETECT_ENVIRONMENT'
  | 'ENVIRONMENT_SELECTED'
  | 'DASHBOARD';

export type WorkspaceTab = 'overview' | 'projects' | 'tasks' | 'activity' | 'team' | 'settings';
export type ProjectTab = 'overview' | 'tasks' | 'activity' | 'team' | 'sessions' | 'changes' | 'validation' | 'conflicts' | 'settings';
export type NavScope = 'workspace' | 'project';

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string;
}

export interface DashboardStatusIndicators {
  codeSyncStatus: 'live' | 'offline';
  computerStatus: 'connected' | 'disconnected';
  projectStatus: 'connected' | 'disconnected';
  realtimeStatus: 'connected' | 'disconnected';
  antigravityStatus: 'detected' | 'not_detected';
  reconnectMessage?: string;
}

export class OnboardingStateMachine {
  public currentStep: OnboardingStep = 'LANDING';
  public developerId: string = 'dev_user_1';
  public currentUser: UserProfile | null = {
    id: 'dev_user_1',
    name: 'Hitesh',
    email: 'hitesh@codesync.dev',
  };
  public workspace: WorkspaceRecord | null = null;
  public pairingToken: string | null = null;
  public projectMetadata: ProjectMetadata | null = null;
  public selectedEnvironment: string | null = null;
  public detectedEnvironments: string[] = [];
  public activeLeases: FileLease[] = [];
  public activities: ActivityItem[] = [];
  public projectContext: ProjectContextSnapshot | null = null;
  public activeFilter: string = 'all';
  public navScope: NavScope = 'project';
  public activeWorkspaceTab: WorkspaceTab = 'overview';
  public activeProjectTab: ProjectTab = 'overview';
  public statusIndicators: DashboardStatusIndicators = {
    codeSyncStatus: 'live',
    computerStatus: 'disconnected',
    projectStatus: 'disconnected',
    realtimeStatus: 'disconnected',
    antigravityStatus: 'not_detected',
  };

  constructor(
    private cloudClient: CloudClient = new CloudClient(),
    private daemonClient: DaemonClient = new DaemonClient()
  ) {}

  public startLogin(): void {
    this.currentStep = 'LOGIN';
  }

  public submitLogin(email: string, _pass: string): UserProfile {
    const name = email.split('@')[0] || 'User';
    this.currentUser = {
      id: `dev_${name.toLowerCase()}`,
      name: name.charAt(0).toUpperCase() + name.slice(1),
      email,
    };
    this.developerId = this.currentUser.id;
    this.currentStep = 'CREATE_WORKSPACE';
    return this.currentUser;
  }

  public submitGitHubLogin(ghUser: {
    login: string;
    name?: string | null;
    email?: string | null;
    avatarUrl?: string | null;
  }): UserProfile {
    const displayName = (ghUser.name || ghUser.login || 'Developer').trim();
    const email = (ghUser.email || `${ghUser.login}@users.noreply.github.com`).trim();
    this.currentUser = {
      id: `dev_gh_${ghUser.login.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}`,
      name: displayName,
      email,
      avatarUrl: ghUser.avatarUrl || undefined,
    };
    this.developerId = this.currentUser.id;
    this.currentStep = 'CREATE_WORKSPACE';
    return this.currentUser;
  }

  public startSignup(): void {
    this.currentStep = 'SIGNUP';
  }

  public submitSignup(name: string, email: string, _pass: string): UserProfile {
    this.currentUser = {
      id: `dev_${name.toLowerCase().replace(/[^a-z0-9]/g, '_')}`,
      name,
      email,
    };
    this.developerId = this.currentUser.id;
    this.currentStep = 'CREATE_WORKSPACE';
    return this.currentUser;
  }

  public setNavScope(scope: NavScope): void {
    this.navScope = scope;
  }

  public setWorkspaceTab(tab: WorkspaceTab): void {
    this.navScope = 'workspace';
    this.activeWorkspaceTab = tab;
  }

  public setProjectTab(tab: ProjectTab): void {
    this.navScope = 'project';
    this.activeProjectTab = tab;
  }

  public async startCreateWorkspace(): Promise<void> {
    this.currentStep = 'CREATE_WORKSPACE';
  }

  public async submitCreateWorkspace(workspaceName: string): Promise<WorkspaceRecord> {
    this.workspace = await this.cloudClient.createWorkspace(workspaceName, this.developerId);
    this.currentStep = 'CONNECT_COMPUTER';
    return this.workspace;
  }

  public async startJoinWorkspace(inviteCode: string): Promise<WorkspaceRecord> {
    this.workspace = await this.cloudClient.acceptInvite(inviteCode, this.developerId);
    this.currentStep = 'CONNECT_COMPUTER';
    return this.workspace;
  }

  public async initiateComputerConnection(): Promise<{ pairingToken: string }> {
    if (!this.workspace) {
      throw new Error('Workspace must be created or joined before connecting computer');
    }
    const tokenRecord = await this.cloudClient.requestPairingToken(this.workspace.workspaceId, this.developerId);
    this.pairingToken = tokenRecord.token;
    this.currentStep = 'WAITING_FOR_AGENT';
    return { pairingToken: this.pairingToken };
  }

  public async checkAgentPairing(): Promise<boolean> {
    if (!this.pairingToken) return false;

    // First check if daemon is alive locally
    const daemonAlive = await this.daemonClient.checkHealth();
    if (!daemonAlive) {
      return false;
    }

    // Try claiming pairing token via local daemon
    try {
      const claimResult = await this.daemonClient.claimPairingToken(this.pairingToken);
      if (claimResult.success) {
        this.statusIndicators.computerStatus = 'connected';
        this.statusIndicators.realtimeStatus = 'connected';
        this.currentStep = 'CONNECTED';
        return true;
      }
    } catch {
      // Daemon might already be paired or token not ready
    }

    // Check pairing status on Cloud Server
    const cloudStatus = await this.cloudClient.getPairingTokenStatus(this.pairingToken);
    if (cloudStatus.status === 'claimed') {
      this.statusIndicators.computerStatus = 'connected';
      this.statusIndicators.realtimeStatus = 'connected';
      this.currentStep = 'CONNECTED';
      return true;
    }

    return false;
  }

  public async proceedToProjectSelection(): Promise<void> {
    this.currentStep = 'SELECT_PROJECT';
  }

  public async selectProject(projectPath: string): Promise<ProjectMetadata> {
    const result = await this.daemonClient.selectProject(projectPath);
    this.projectMetadata = result.metadata;
    this.statusIndicators.projectStatus = 'connected';
    this.currentStep = 'PROJECT_CONNECTED';
    return this.projectMetadata;
  }

  public async detectEnvironments(): Promise<string[]> {
    const daemonInfo = await this.daemonClient.getDaemonInfo();
    this.detectedEnvironments = daemonInfo?.activeAdapters || [];
    if (this.detectedEnvironments.includes('antigravity')) {
      this.statusIndicators.antigravityStatus = 'detected';
    }
    this.currentStep = 'DETECT_ENVIRONMENT';
    return this.detectedEnvironments;
  }

  public selectEnvironment(providerId: string): void {
    if (!this.detectedEnvironments.includes(providerId) && providerId !== 'antigravity') {
      throw new Error(`Environment ${providerId} is not detected on local machine`);
    }
    this.selectedEnvironment = providerId;
    this.currentStep = 'ENVIRONMENT_SELECTED';
  }

  public async openWorkspaceDashboard(): Promise<void> {
    this.currentStep = 'DASHBOARD';
    this.statusIndicators.codeSyncStatus = 'live';
    this.statusIndicators.computerStatus = 'connected';
    this.statusIndicators.projectStatus = 'connected';
    this.statusIndicators.realtimeStatus = 'connected';
    await this.refreshDashboardData();
  }

  public async refreshDashboardData(filter?: string): Promise<void> {
    if (filter) this.activeFilter = filter;
    await Promise.all([
      this.refreshLeases(),
      this.refreshActivities(),
      this.refreshProjectContext(),
    ]);
  }

  public async refreshLeases(): Promise<FileLease[]> {
    if (this.workspace) {
      this.activeLeases = await this.cloudClient.getWorkspaceLeases(this.workspace.workspaceId);
    } else {
      this.activeLeases = await this.daemonClient.getActiveLeases();
    }
    return this.activeLeases;
  }

  public async refreshActivities(filter?: string): Promise<ActivityItem[]> {
    if (filter) this.activeFilter = filter;
    if (this.workspace) {
      this.activities = await this.cloudClient.getActivities(this.workspace.workspaceId, this.activeFilter);
    }
    return this.activities;
  }

  public async refreshProjectContext(): Promise<ProjectContextSnapshot | null> {
    if (this.workspace) {
      this.projectContext = await this.cloudClient.getProjectContext(this.workspace.workspaceId);
    }
    return this.projectContext;
  }

  public setOffline(): void {
    this.statusIndicators.codeSyncStatus = 'offline';
    this.statusIndicators.realtimeStatus = 'disconnected';
    this.statusIndicators.reconnectMessage = "Your local project is safe. We'll reconnect automatically.";
  }

  public setOnline(): void {
    this.statusIndicators.codeSyncStatus = 'live';
    this.statusIndicators.realtimeStatus = 'connected';
    this.statusIndicators.reconnectMessage = 'Realtime collaboration restored.';
  }

  public async acknowledgeDependencyDrift(): Promise<void> {
    if (this.workspace) {
      await this.cloudClient.acknowledgeDependencyDrift(this.workspace.workspaceId);
    }
    if (this.projectContext?.dependencyState) {
      this.projectContext.dependencyState.dependencyDriftDetected = false;
    }
  }
}
