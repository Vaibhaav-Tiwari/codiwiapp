import { AgentProvider, AgentTaskStatus } from './types.js';

export const CODESYNC_LOCAL_IPC_PORT = 7990;

export interface LocalIPCRegisterEvent {
  type: 'REGISTER_AGENT';
  provider: AgentProvider;
  version?: string;
  workspacePath: string;
}

export interface LocalIPCAgentStartEvent {
  type: 'AGENT_START';
  provider: AgentProvider;
  promptSummary: string;
  targetFiles?: string[];
  worktreeRequested?: boolean;
}

export interface LocalIPCAgentProgressEvent {
  type: 'AGENT_PROGRESS';
  provider: AgentProvider;
  status: AgentTaskStatus;
  currentStep?: string;
  targetFiles?: string[];
}

export interface LocalIPCAgentStopEvent {
  type: 'AGENT_STOP';
  provider: AgentProvider;
  status: 'COMPLETED' | 'FAILED' | 'CANCELLED';
  summary?: string;
}

export type LocalIPCEvent =
  | LocalIPCRegisterEvent
  | LocalIPCAgentStartEvent
  | LocalIPCAgentProgressEvent
  | LocalIPCAgentStopEvent;

export interface LocalIPCResponse {
  success: boolean;
  worktreePath?: string;
  branchName?: string;
  error?: string;
}
