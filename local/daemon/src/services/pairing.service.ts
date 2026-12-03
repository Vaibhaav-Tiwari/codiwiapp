import { DaemonPairingStatus } from '@codesync/protocol';

export class DaemonPairingService {
  private machineId: string;
  private machineName: string;
  private status: 'unpaired' | 'pairing' | 'paired' | 'connected' = 'unpaired';
  private workspaceId: string | null = null;
  private cloudUrl: string;

  constructor(options?: { machineId?: string; machineName?: string; cloudUrl?: string }) {
    this.machineId = options?.machineId || `mach_${Math.random().toString(36).substring(2, 10)}`;
    this.machineName = options?.machineName || 'Local Developer Machine';
    this.cloudUrl = options?.cloudUrl || 'http://127.0.0.1:8080';
  }

  public getPairingStatus(isConnectedToCloud: boolean = false): DaemonPairingStatus {
    let currentStatus = this.status;
    if (this.workspaceId && isConnectedToCloud) {
      currentStatus = 'connected';
    } else if (this.workspaceId) {
      currentStatus = 'paired';
    } else {
      currentStatus = 'unpaired';
    }

    return {
      status: currentStatus,
      workspaceId: this.workspaceId,
      machineId: this.machineId,
      connected: isConnectedToCloud,
    };
  }

  public async claimPairingToken(
    token: string,
    cloudUrlOverride?: string
  ): Promise<{ success: boolean; workspaceId: string }> {
    this.status = 'pairing';
    const targetCloudUrl = cloudUrlOverride || this.cloudUrl;

    try {
      const res = await fetch(`${targetCloudUrl}/api/pairing/exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingToken: token,
          machineId: this.machineId,
          machineName: this.machineName,
        }),
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({ error: 'Token exchange failed' }));
        this.status = 'unpaired';
        throw new Error(errorData.error || `HTTP ${res.status} token exchange failed`);
      }

      const data = (await res.json()) as { success: boolean; workspaceId: string };
      this.workspaceId = data.workspaceId;
      this.status = 'paired';
      return { success: true, workspaceId: data.workspaceId };
    } catch (err: unknown) {
      this.status = 'unpaired';
      throw err;
    }
  }

  public setWorkspaceId(workspaceId: string): void {
    this.workspaceId = workspaceId;
    this.status = 'paired';
  }

  public resetPairing(): void {
    this.workspaceId = null;
    this.status = 'unpaired';
  }

  public getMachineId(): string {
    return this.machineId;
  }
}
