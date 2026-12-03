import {
  PairingTokenRecord,
  WorkspaceRecord,
  ConnectedMachine,
} from '@codesync/protocol';

export class PairingService {
  private workspaces = new Map<string, WorkspaceRecord>();
  private inviteCodeToWorkspaceId = new Map<string, string>();
  private pairingTokens = new Map<string, PairingTokenRecord>();

  public createWorkspace(name: string, createdByDeveloperId: string): WorkspaceRecord {
    const workspaceId = `ws_${Math.random().toString(36).substring(2, 10)}`;
    const inviteCode = `invite_${Math.random().toString(36).substring(2, 10)}`;
    const now = new Date().toISOString();

    const record: WorkspaceRecord = {
      workspaceId,
      name,
      createdBy: createdByDeveloperId,
      createdAt: now,
      inviteCode,
      members: [
        {
          developerId: createdByDeveloperId,
          role: 'owner',
          joinedAt: now,
        },
      ],
      connectedMachines: [],
    };

    this.workspaces.set(workspaceId, record);
    this.inviteCodeToWorkspaceId.set(inviteCode, workspaceId);
    return record;
  }

  public getWorkspace(workspaceId: string): WorkspaceRecord | null {
    return this.workspaces.get(workspaceId) || null;
  }

  public getWorkspaceByInviteCode(inviteCode: string): WorkspaceRecord | null {
    const workspaceId = this.inviteCodeToWorkspaceId.get(inviteCode);
    if (!workspaceId) return null;
    return this.getWorkspace(workspaceId);
  }

  public acceptInvite(inviteCode: string, developerId: string, environment?: string): WorkspaceRecord {
    const workspace = this.getWorkspaceByInviteCode(inviteCode);
    if (!workspace) {
      throw new Error(`Invalid invitation code: ${inviteCode}`);
    }

    const existing = workspace.members.find((m) => m.developerId === developerId);
    if (!existing) {
      workspace.members.push({
        developerId,
        role: 'member',
        environment,
        joinedAt: new Date().toISOString(),
      });
    } else if (environment && !existing.environment) {
      existing.environment = environment;
    }

    return workspace;
  }

  public createPairingRequest(
    workspaceId: string,
    createdByDeveloperId: string,
    ttlMs: number = 300000 // 5 minutes
  ): PairingTokenRecord {
    const workspace = this.getWorkspace(workspaceId);
    if (!workspace) {
      throw new Error(`Workspace not found: ${workspaceId}`);
    }

    const token = `pair_tok_${Math.random().toString(36).substring(2, 12)}_${Date.now().toString(36)}`;
    const createdAt = new Date();
    const expiresAt = new Date(createdAt.getTime() + ttlMs);

    const tokenRecord: PairingTokenRecord = {
      token,
      workspaceId,
      createdByDeveloperId,
      createdAt: createdAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      status: 'pending',
    };

    this.pairingTokens.set(token, tokenRecord);
    return tokenRecord;
  }

  public getPairingStatus(token: string): PairingTokenRecord | null {
    const record = this.pairingTokens.get(token);
    if (!record) return null;

    // Check expiration
    if (record.status === 'pending' && new Date(record.expiresAt).getTime() < Date.now()) {
      record.status = 'expired';
    }

    return record;
  }

  public claimPairingToken(
    token: string,
    machineId: string,
    machineName: string = 'Local Developer Machine'
  ): { success: boolean; workspaceId: string; pairedAt: string } {
    const record = this.getPairingStatus(token);
    if (!record) {
      throw new Error('Invalid pairing token');
    }

    if (record.status === 'expired') {
      throw new Error('Pairing token has expired');
    }

    if (record.status === 'claimed') {
      throw new Error('Pairing token has already been used');
    }

    const workspace = this.getWorkspace(record.workspaceId);
    if (!workspace) {
      throw new Error(`Associated workspace not found: ${record.workspaceId}`);
    }

    const pairedAt = new Date().toISOString();
    record.status = 'claimed';
    record.machineId = machineId;
    record.machineName = machineName;
    record.pairedAt = pairedAt;

    // Update connected machine on workspace
    const existingMachine = workspace.connectedMachines.find((m) => m.machineId === machineId);
    if (existingMachine) {
      existingMachine.connected = true;
      existingMachine.pairedAt = pairedAt;
    } else {
      const machineRecord: ConnectedMachine = {
        machineId,
        machineName,
        pairedAt,
        connected: true,
      };
      workspace.connectedMachines.push(machineRecord);
    }

    return {
      success: true,
      workspaceId: record.workspaceId,
      pairedAt,
    };
  }
}
