import { ProviderId } from '@codesync/protocol';
import { AdapterCapabilities } from './capabilities.js';
import { EnvironmentInfo } from './environment.js';
import { TaskDeclaration, TaskStatusUpdate } from './task.js';

/**
 * Core provider-agnostic interface that all local AI coding environment adapters implement.
 * Allows CodeSync to support Antigravity, Cursor, Codex, Claude Code, VS Code, etc.
 * without coupling the collaboration core to any provider internals.
 */
export interface CodingEnvironmentAdapter {
  readonly providerId: ProviderId;

  getCapabilities(): AdapterCapabilities;

  getEnvironmentInfo(): Promise<EnvironmentInfo>;

  getProjectPath(): Promise<string | null>;

  declareTask(task: TaskDeclaration): Promise<void>;

  reportTaskStatus(status: TaskStatusUpdate): Promise<void>;
}
