import { ISO8601Timestamp } from '../common/types.js';

export type ProjectHealthState =
  | 'HEALTHY'
  | 'SYNCING'
  | 'DEPENDENCY_UPDATE_REQUIRED'
  | 'CONFIGURATION_REQUIRED'
  | 'BUILD_FAILED'
  | 'TEST_FAILED'
  | 'CONFLICT_BLOCKED'
  | 'OFFLINE';

export type ProjectRunnabilityState =
  | 'CAN_RUN'
  | 'CANNOT_RUN'
  | 'NEEDS_ACTION'
  | 'CHECKING';

export interface EnvironmentInfo {
  nodeVersion?: string;
  nodeRequired?: string;
  nodeCompatible?: boolean;
  pythonVersion?: string;
  packageManager?: string;
  packageManagerVersion?: string;
  gitVersion?: string;
  platform?: string;
  osRelease?: string;
}

export interface ServiceHealthStatus {
  serviceName: string;
  type: 'database' | 'cache' | 'search' | 'external';
  required: boolean;
  reachable: boolean;
  statusText: string;
}

export interface ProjectHealthStatus {
  workspaceId: string;
  projectId: string;
  healthState: ProjectHealthState;
  runnability: ProjectRunnabilityState;
  sourceSynced: boolean;
  dependenciesSynced: boolean;
  environmentCompatible: boolean;
  buildStatus: 'PASSED' | 'FAILED' | 'SKIPPED' | 'CHECKING';
  testStatus: 'PASSED' | 'FAILED' | 'SKIPPED' | 'CHECKING';
  environmentInfo: EnvironmentInfo;
  services: ServiceHealthStatus[];
  issues: string[];
  conflictDetails?: import('./changeset.js').ConflictDetails;
  lastCheckedAt: ISO8601Timestamp;
}

export interface ProjectHealthChangedEvent {
  type: 'project_health:changed';
  health: ProjectHealthStatus;
  timestamp: ISO8601Timestamp;
}

export type ProjectHealthEvent = ProjectHealthChangedEvent;
