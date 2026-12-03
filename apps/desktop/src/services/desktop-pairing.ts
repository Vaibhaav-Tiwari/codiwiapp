import path from 'node:path';
import fs from 'node:fs';
import { getPlatformAdapter, IPlatformAdapter } from '@codesync/platform';

export interface ComputerSession {
  computerId: string;
  computerName: string;
  platform: 'win32' | 'darwin' | 'linux';
  userId: string;
  displayName: string;
  userEmail: string;
  workspaceId: string;
  workspaceName: string;
  authToken: string;
  connectedAt: string;
  lastSeen: string;
}

export class DesktopPairingService {
  private platform: IPlatformAdapter;
  private sessionFile: string;
  private currentSession: ComputerSession | null = null;

  constructor(platformAdapter?: IPlatformAdapter) {
    this.platform = platformAdapter || getPlatformAdapter();
    this.sessionFile = path.join(this.platform.getConfigDir(), 'session.json');
    this.loadSession();
  }

  public getSession(): ComputerSession | null {
    if (this.currentSession) {
      this.currentSession.lastSeen = new Date().toISOString();
    }
    return this.currentSession;
  }

  public isConnected(): boolean {
    return this.currentSession !== null;
  }

  public async authorizeComputer(opts: {
    pairingCode: string;
    userId?: string;
    displayName?: string;
    userEmail?: string;
    workspaceId?: string;
    workspaceName?: string;
  }): Promise<ComputerSession> {
    const info = this.platform.getPlatformInfo();
    const computerId = `comp_${Buffer.from(info.computerName + '_' + info.platform).toString('hex').slice(0, 12)}`;

    const session: ComputerSession = {
      computerId,
      computerName: info.computerName,
      platform: info.platform,
      userId: opts.userId || 'usr_codiwi',
      displayName: opts.displayName || 'Developer',
      userEmail: opts.userEmail || 'dev@codiwi.com',
      workspaceId: opts.workspaceId || 'ws_codiwi_default',
      workspaceName: opts.workspaceName || 'Workspace',
      authToken: `sec_token_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
      connectedAt: new Date().toISOString(),
      lastSeen: new Date().toISOString(),
    };

    this.currentSession = session;
    this.saveSession();
    return session;
  }

  public disconnectComputer(): void {
    this.currentSession = null;
    if (fs.existsSync(this.sessionFile)) {
      try {
        fs.unlinkSync(this.sessionFile);
      } catch {
        // Ignore file removal errors
      }
    }
  }

  private loadSession(): void {
    if (fs.existsSync(this.sessionFile)) {
      try {
        const raw = fs.readFileSync(this.sessionFile, 'utf-8');
        this.currentSession = JSON.parse(raw);
      } catch {
        this.currentSession = null;
      }
    }
  }

  private saveSession(): void {
    if (this.currentSession) {
      try {
        fs.writeFileSync(this.sessionFile, JSON.stringify(this.currentSession, null, 2), 'utf-8');
      } catch {
        // Ignore write failures in fallback environments
      }
    }
  }
}
