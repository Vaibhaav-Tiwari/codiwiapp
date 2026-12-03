import { ISO8601Timestamp } from './common/types.js';

export interface PairingTokenRecord {
  token: string;
  workspaceId: string;
  createdByDeveloperId: string;
  createdAt: ISO8601Timestamp;
  expiresAt: ISO8601Timestamp;
  status: 'pending' | 'claimed' | 'expired';
  machineId?: string;
  machineName?: string;
  pairedAt?: ISO8601Timestamp;
}

export interface WorkspaceMember {
  developerId: string;
  role: 'owner' | 'member';
  environment?: string;
  joinedAt: ISO8601Timestamp;
}

export interface ConnectedMachine {
  machineId: string;
  machineName: string;
  pairedAt: ISO8601Timestamp;
  connected: boolean;
}

export interface WorkspaceRecord {
  workspaceId: string;
  name: string;
  createdBy: string;
  createdAt: ISO8601Timestamp;
  inviteCode: string;
  members: WorkspaceMember[];
  connectedMachines: ConnectedMachine[];
}

export interface ProjectMetadata {
  projectName: string;
  projectPath: string;
  gitDetected: boolean;
  environmentsDetected: string[];
  ready: boolean;
}

export interface DaemonPairingStatus {
  status: 'unpaired' | 'pairing' | 'paired' | 'connected';
  workspaceId: string | null;
  machineId: string;
  connected: boolean;
}
