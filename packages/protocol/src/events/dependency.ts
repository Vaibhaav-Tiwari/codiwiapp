import { ISO8601Timestamp, ProviderId } from '../common/types.js';
import { ActivityActor } from '../activity.js';

export type PackageManagerType =
  | 'npm'
  | 'pnpm'
  | 'yarn'
  | 'bun'
  | 'pip'
  | 'poetry'
  | 'pipenv'
  | 'go'
  | 'cargo'
  | 'unknown';

export type DependencyChangeType = 'added' | 'removed' | 'updated';

export type DependencyCategory =
  | 'dependencies'
  | 'devDependencies'
  | 'peerDependencies'
  | 'optionalDependencies';

export interface DependencyChange {
  type: DependencyChangeType;
  name: string;
  previousVersion?: string;
  newVersion?: string;
  category?: DependencyCategory;
}

export interface DependencyManifest {
  packageManager: PackageManagerType;
  manifestPath: string; // Relative to workspace root (e.g. "package.json")
  lockfilePath?: string; // Relative to workspace root (e.g. "pnpm-lock.yaml")
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  packageManagerVersion?: string;
}

export interface DependencyChangedEvent {
  type: 'dependency:changed';
  workspaceId: string;
  packageManager: PackageManagerType;
  manifestPath: string;
  lockfilePath?: string;
  changes: DependencyChange[];
  lockfileOnlyChange?: boolean;
  packageManagerChanged?: boolean;
  previousPackageManager?: PackageManagerType;
  summaryMessage: string;
  actor?: ActivityActor;
  providerId?: ProviderId;
  severity: 'info' | 'warning' | 'high';
  timestamp: ISO8601Timestamp;
}

export type DependencyEvent = DependencyChangedEvent;
