import { AdapterCapabilities, EnvironmentInfo } from '@codesync/adapter-sdk';

/**
 * AntigravityBridge Interface.
 * Defines the public, observable local bridge abstraction for Google Antigravity environment integration.
 * Isolates local filesystem/environment checks from CodeSync collaboration core.
 * MUST NEVER access, request, or handle user credentials, session cookies, API keys, or private internal endpoints.
 */
export interface AntigravityBridge {
  detect(): Promise<boolean>;

  getEnvironmentInfo(): Promise<EnvironmentInfo>;

  getWorkspacePath(): Promise<string | null>;

  getCapabilities(): Promise<AdapterCapabilities>;

  start(): Promise<void>;

  stop(): Promise<void>;
}
