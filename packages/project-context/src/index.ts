/**
 * @codesync/project-context
 * Shared Project Context & Intelligence Engine contracts.
 * Responsible for maintaining shared architecture, module boundaries, API/schema contracts,
 * component dependency graphs, and cross-agent context feeds.
 */

export interface ModuleBoundary {
  name: string;
  rootPath: string;
  description?: string;
  exports?: string[];
}

export interface ApiContract {
  id: string;
  endpoint: string;
  method: string;
  summary: string;
  status: 'STABLE' | 'UNDER_REVISION' | 'DEPRECATED';
  modifiedByTaskId?: string;
}

export interface SchemaContract {
  id: string;
  schemaName: string;
  filePath: string;
  status: 'STABLE' | 'UNDER_REVISION';
  modifiedByTaskId?: string;
}

export interface DependencyEdge {
  consumerPath: string;
  dependencyPath: string;
  relationshipType: 'IMPORTS' | 'CALLS_API' | 'USES_SCHEMA';
}

export interface ComponentDependencyGraph {
  edges: DependencyEdge[];
  updatedAt: number;
}

export interface CrossAgentContextItem {
  id: string;
  developerId: string;
  providerId: string;
  taskSummary: string;
  affectedContracts: string[];
  downstreamImpacts: string[];
  timestamp: number;
}

export interface ProjectContextState {
  workspaceId: string;
  architectureSummary?: string;
  modules: ModuleBoundary[];
  apiContracts: ApiContract[];
  schemaContracts: SchemaContract[];
  dependencyGraph: ComponentDependencyGraph;
  activeContextFeed: CrossAgentContextItem[];
  updatedAt: number;
}

export * from './context-engine.js';
