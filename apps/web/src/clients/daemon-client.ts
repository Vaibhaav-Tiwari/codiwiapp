import { ProjectMetadata, DaemonPairingStatus, FileLease } from '@codesync/protocol';

export class DaemonClient {
  constructor(private daemonUrl: string = 'http://127.0.0.1:7990') {}

  public async checkHealth(): Promise<boolean> {
    try {
      const res = await fetch(`${this.daemonUrl}/health`, { signal: AbortSignal.timeout(2000) });
      if (!res.ok) return false;
      const data = (await res.json()) as { status?: string };
      return data.status === 'ok';
    } catch {
      return false;
    }
  }

  public async getDaemonInfo(): Promise<{ name: string; version: string; activeAdapters: string[]; machineId: string } | null> {
    try {
      const res = await fetch(`${this.daemonUrl}/info`, { signal: AbortSignal.timeout(2000) });
      if (!res.ok) return null;
      return res.json();
    } catch {
      return null;
    }
  }

  public async getPairingStatus(): Promise<DaemonPairingStatus | null> {
    try {
      const res = await fetch(`${this.daemonUrl}/pairing/status`, { signal: AbortSignal.timeout(2000) });
      if (!res.ok) return null;
      return res.json();
    } catch {
      return null;
    }
  }

  public async claimPairingToken(pairingToken: string, cloudUrl?: string): Promise<{ success: boolean; workspaceId: string }> {
    const res = await fetch(`${this.daemonUrl}/pairing/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairingToken, cloudUrl }),
    });
    if (!res.ok) {
      const errorData = await res.json().catch(() => ({ error: 'Claim failed' }));
      throw new Error(errorData.error || `HTTP ${res.status} claim failed`);
    }
    return res.json();
  }

  public async detectProject(path?: string): Promise<ProjectMetadata> {
    const url = path
      ? `${this.daemonUrl}/projects/detect?path=${encodeURIComponent(path)}`
      : `${this.daemonUrl}/projects/detect`;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Failed to detect project: ${res.statusText}`);
    }
    return res.json();
  }

  public async selectProject(projectPath: string): Promise<{ success: boolean; metadata: ProjectMetadata }> {
    const res = await fetch(`${this.daemonUrl}/project/select`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectPath }),
    });
    if (!res.ok) {
      const errorData = await res.json().catch(() => ({ error: 'Select project failed' }));
      throw new Error(errorData.error || `HTTP ${res.status} select project failed`);
    }
    return res.json();
  }

  public async getActiveLeases(): Promise<FileLease[]> {
    try {
      const res = await fetch(`${this.daemonUrl}/leases`);
      if (!res.ok) return [];
      const data = (await res.json()) as { leases: FileLease[] };
      return data.leases || [];
    } catch {
      return [];
    }
  }

  public async acquireLease(
    filePath: string,
    ownerId?: string,
    providerId?: string,
    taskId?: string
  ): Promise<
    | { status: 'acquired'; lease: FileLease }
    | { status: 'conflict'; existingLease: FileLease }
  > {
    const res = await fetch(`${this.daemonUrl}/lease/acquire`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filePath, ownerId, providerId, taskId }),
    });
    if (res.status === 409) {
      return res.json();
    }
    if (!res.ok) {
      const errorData = await res.json().catch(() => ({ error: 'Acquire lease failed' }));
      throw new Error(errorData.error || `HTTP ${res.status} lease acquire failed`);
    }
    return res.json();
  }
}
