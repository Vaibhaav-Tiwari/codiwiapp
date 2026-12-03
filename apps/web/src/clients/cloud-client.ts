import { WorkspaceRecord, PairingTokenRecord, FileLease, ActivityItem } from '@codesync/protocol';
import { ProjectContextSnapshot } from '@codesync/project-context';

export class CloudClient {
  constructor(private cloudUrl: string = 'http://127.0.0.1:8080') {}

  public async createWorkspace(name: string, developerId: string): Promise<WorkspaceRecord> {
    const res = await fetch(`${this.cloudUrl}/api/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, developerId }),
    });
    if (!res.ok) {
      throw new Error(`Failed to create workspace: ${res.statusText}`);
    }
    return res.json();
  }

  public async getWorkspace(workspaceId: string): Promise<WorkspaceRecord> {
    const res = await fetch(`${this.cloudUrl}/api/workspaces/${workspaceId}`);
    if (!res.ok) {
      throw new Error(`Failed to get workspace: ${res.statusText}`);
    }
    return res.json();
  }

  public async requestPairingToken(workspaceId: string, developerId: string): Promise<PairingTokenRecord> {
    const res = await fetch(`${this.cloudUrl}/api/pairing/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceId, developerId }),
    });
    if (!res.ok) {
      throw new Error(`Failed to create pairing token: ${res.statusText}`);
    }
    return res.json();
  }

  public async getPairingTokenStatus(token: string): Promise<PairingTokenRecord> {
    const res = await fetch(`${this.cloudUrl}/api/pairing/status/${token}`);
    if (!res.ok) {
      throw new Error(`Failed to fetch pairing status: ${res.statusText}`);
    }
    return res.json();
  }

  public async createInvite(workspaceId: string): Promise<{ inviteCode: string; workspaceId: string }> {
    const res = await fetch(`${this.cloudUrl}/api/invites/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceId }),
    });
    if (!res.ok) {
      throw new Error(`Failed to create invitation: ${res.statusText}`);
    }
    return res.json();
  }

  public async acceptInvite(inviteCode: string, developerId: string, environment?: string): Promise<WorkspaceRecord> {
    const res = await fetch(`${this.cloudUrl}/api/invites/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inviteCode, developerId, environment }),
    });
    if (!res.ok) {
      throw new Error(`Failed to accept invitation: ${res.statusText}`);
    }
    return res.json();
  }

  public async getWorkspaceLeases(workspaceId: string): Promise<FileLease[]> {
    const res = await fetch(`${this.cloudUrl}/api/leases/${workspaceId}`);
    if (!res.ok) {
      return [];
    }
    const data = (await res.json()) as { leases: FileLease[] };
    return data.leases || [];
  }

  public async getActivities(workspaceId: string, filter?: string, limit: number = 50): Promise<ActivityItem[]> {
    const query = filter ? `?filter=${encodeURIComponent(filter)}&limit=${limit}` : `?limit=${limit}`;
    const res = await fetch(`${this.cloudUrl}/api/workspaces/${workspaceId}/activities${query}`);
    if (!res.ok) {
      return [];
    }
    const data = (await res.json()) as { activities: ActivityItem[] };
    return data.activities || [];
  }

  public async getProjectContext(workspaceId: string): Promise<ProjectContextSnapshot | null> {
    const res = await fetch(`${this.cloudUrl}/api/workspaces/${workspaceId}/context`);
    if (!res.ok) {
      return null;
    }
    return res.json();
  }

  public async acknowledgeDependencyDrift(workspaceId: string): Promise<boolean> {
    const res = await fetch(`${this.cloudUrl}/api/workspaces/${workspaceId}/dependency-drift/acknowledge`, {
      method: 'POST',
    });
    return res.ok;
  }
}
