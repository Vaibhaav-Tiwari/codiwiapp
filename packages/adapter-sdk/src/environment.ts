import { ProviderId } from '@codesync/protocol';
import { AdapterCapabilities } from './capabilities.js';

/**
 * Provider-agnostic environment information model.
 */
export interface EnvironmentInfo {
  providerId: ProviderId;
  environmentId: string;
  displayName: string;
  version?: string;
  capabilities: AdapterCapabilities;
}
