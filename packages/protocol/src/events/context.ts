import { ISO8601Timestamp, ProviderId, SeverityLevel } from '../common/types.js';

export interface CollisionWarning {
  warningId: string;
  workspaceId: string;
  affectedFiles: string[];
  sourceTaskId: string;
  sourceDeveloperId: string;
  sourceProviderId: ProviderId;
  relatedDependency?: string;
  severity: SeverityLevel;
  explanation: string;
  timestamp: ISO8601Timestamp;
}

export interface ContextUpdateEvent {
  type: 'context:update';
  workspaceId: string;
  summary: string;
  affectedFiles: string[];
  sourceDeveloperId: string;
  timestamp: ISO8601Timestamp;
}

export interface ContextDependencyChangeEvent {
  type: 'context:dependency-change';
  workspaceId: string;
  consumerPath: string;
  dependencyPath: string;
  changeDescription: string;
  timestamp: ISO8601Timestamp;
}

export interface ContextApiChangeEvent {
  type: 'context:api-change';
  workspaceId: string;
  apiContractId: string;
  endpoint: string;
  modifiedByTaskId: string;
  timestamp: ISO8601Timestamp;
}

export interface ContextCollisionWarningEvent {
  type: 'context:collision-warning';
  warning: CollisionWarning;
  timestamp: ISO8601Timestamp;
}

export type ContextEvent =
  | ContextUpdateEvent
  | ContextDependencyChangeEvent
  | ContextApiChangeEvent
  | ContextCollisionWarningEvent;
