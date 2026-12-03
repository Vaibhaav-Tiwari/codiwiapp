import { getPlatformAdapter, IPlatformAdapter, ProcessResourceUsage } from '@codesync/platform';
import { DaemonManagerService } from './daemon-manager.js';
import { DesktopPairingService } from './desktop-pairing.js';
import { ProjectAuthorizationService } from './project-auth.js';

export interface DesktopAppStatus {
  connectionStatus: 'Connected' | 'Offline' | 'Connecting';
  user: {
    displayName: string;
    email: string;
    userId: string;
  } | null;
  workspace: {
    workspaceId: string;
    workspaceName: string;
  } | null;
  project: {
    projectId: string;
    projectName: string;
    localPath: string;
    gitBranch: string;
    gitConnected: boolean;
  } | null;
  computer: {
    computerId: string;
    computerName: string;
    platform: string;
    osRelease: string;
  };
  agent: {
    running: boolean;
    pid: number | null;
    memoryMb: number;
    cpuPercent: number;
    statusText: string;
  };
  sync: {
    status: 'Connected' | 'Offline' | 'SYNC_BLOCKED' | 'Up to date' | 'Conflict' | 'Sync failed';
    pendingCount: number;
    incomingCount: number;
    lastChangeSetId?: string;
  };
  projectHealth: {
    status: 'HEALTHY' | 'SYNCING' | 'DEPENDENCY_UPDATE_REQUIRED' | 'CONFIGURATION_REQUIRED' | 'BUILD_FAILED' | 'TEST_FAILED' | 'CONFLICT_BLOCKED' | 'OFFLINE';
    runnability: 'CAN_RUN' | 'CANNOT_RUN' | 'NEEDS_ACTION' | 'CHECKING';
    dependenciesSynced: boolean;
    environmentCompatible: boolean;
    displayText: string;
  };
  autostartEnabled: boolean;
  lastUpdated: string;
}

export class DesktopStatusManager {
  private platform: IPlatformAdapter;
  private daemonManager: DaemonManagerService;
  private pairingService: DesktopPairingService;
  private projectAuthService: ProjectAuthorizationService;

  constructor(
    daemonManager: DaemonManagerService,
    pairingService: DesktopPairingService,
    projectAuthService: ProjectAuthorizationService,
    platformAdapter?: IPlatformAdapter
  ) {
    this.daemonManager = daemonManager;
    this.pairingService = pairingService;
    this.projectAuthService = projectAuthService;
    this.platform = platformAdapter || getPlatformAdapter();
  }

  public async getFullStatus(): Promise<DesktopAppStatus> {
    const session = this.pairingService.getSession();
    const daemonStatus = this.daemonManager.getStatus();
    const connectedProjects = session ? this.projectAuthService.getConnectedProjects(session.userId) : [];
    const activeProject = connectedProjects[0] || null;
    const resourceUsage: ProcessResourceUsage = await this.platform.getResourceUsage();
    const isAutostart = await this.platform.isAutostartEnabled().catch(() => false);

    const platformInfo = this.platform.getPlatformInfo();

    return {
      connectionStatus: session ? 'Connected' : 'Offline',
      user: session
        ? {
            displayName: session.displayName,
            email: session.userEmail,
            userId: session.userId,
          }
        : null,
      workspace: session
        ? {
            workspaceId: session.workspaceId,
            workspaceName: session.workspaceName,
          }
        : null,
      project: activeProject
        ? {
            projectId: activeProject.projectId,
            projectName: activeProject.projectName,
            localPath: activeProject.localPath,
            gitBranch: activeProject.currentBranch,
            gitConnected: true,
          }
        : null,
      computer: {
        computerId: session?.computerId || `comp_${Buffer.from(platformInfo.computerName).toString('hex').slice(0, 10)}`,
        computerName: platformInfo.computerName,
        platform: platformInfo.platform === 'win32' ? 'Windows' : platformInfo.platform === 'darwin' ? 'macOS' : 'Linux',
        osRelease: platformInfo.osRelease,
      },
      agent: {
        running: daemonStatus.running,
        pid: daemonStatus.pid,
        memoryMb: resourceUsage.memoryMb,
        cpuPercent: resourceUsage.cpuPercent,
        statusText: daemonStatus.running
          ? `✓ Running (RAM: ${resourceUsage.memoryMb}MB, CPU: ${resourceUsage.cpuPercent}%)`
          : '🔴 Stopped',
      },
      sync: {
        status: session ? 'Connected' : 'Offline',
        pendingCount: 0,
        incomingCount: 0,
        lastChangeSetId: undefined,
      },
      projectHealth: {
        status: session ? 'HEALTHY' : 'OFFLINE',
        runnability: session ? 'CAN_RUN' : 'NEEDS_ACTION',
        dependenciesSynced: true,
        environmentCompatible: true,
        displayText: session ? '🟢 Project Ready' : '🟡 Offline',
      },
      autostartEnabled: isAutostart,
      lastUpdated: new Date().toISOString(),
    };
  }
}
