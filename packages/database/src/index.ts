import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Pool } from 'pg';

export const DATABASE_PACKAGE_VERSION = '0.2.0';

export interface UserRecord {
  userId: string;
  githubId?: string | null;
  githubUsername?: string | null;
  displayName: string;
  email?: string | null;
  avatarUrl?: string | null;
  os?: string | null;
  appVersion?: string | null;
  createdAt: string;
  lastActiveAt: string;
}

export interface UpsertUserInput {
  userId?: string;
  githubId?: string | null;
  githubUsername?: string | null;
  displayName?: string;
  email?: string | null;
  avatarUrl?: string | null;
  os?: string | null;
  appVersion?: string | null;
}

export interface CloudInviteRecord {
  token: string;
  workspaceId: string;
  projectId: string;
  projectName: string;
  githubRepo?: string | null;
  creatorId: string;
  creatorName: string;
  relayUrl?: string | null;
  maxUses: number;
  usedCount: number;
  requireApproval?: boolean;
  defaultRole?: 'editor' | 'viewer';
  status: 'active' | 'revoked' | 'expired';
  expiresAt: string;
  createdAt: string;
}

export interface WorkspacePolicyRecord {
  workspaceId: string;
  ownerId: string;
  ownerKeyHash?: string | null;
  projectName?: string | null;
  requireApproval: boolean;
  defaultRole: 'editor' | 'viewer';
  updatedAt: string;
}

export type AccessRequestStatus = 'pending' | 'approved' | 'rejected' | 'revoked';

export interface AccessRequestRecord {
  id: string;
  workspaceId: string;
  projectId?: string | null;
  inviteToken?: string | null;
  requesterId: string;
  memberKeyHash?: string | null;
  requesterName: string;
  requesterUsername?: string | null;
  requesterEmail?: string | null;
  requesterAvatar?: string | null;
  role: 'editor' | 'viewer';
  publishGithub?: boolean;
  status: AccessRequestStatus;
  createdAt: string;
  decidedAt?: string | null;
  decidedBy?: string | null;
}

export interface WorkspacePublishingState {
  managed: boolean;
  revision: number;
  draftRevision: number;
  reviewedRevision: number;
}

export interface AnalyticsEventRecord {
  id: string;
  eventName: string;
  userId?: string | null;
  workspaceId?: string | null;
  os?: string | null;
  appVersion?: string | null;
  metadata?: Record<string, any>;
  createdAt: string;
}

export interface DownloadRecord {
  id: string;
  platform: 'windows' | 'macos' | 'linux' | 'unknown';
  version?: string | null;
  referrer?: string | null;
  userAgent?: string | null;
  ipHash?: string | null;
  createdAt: string;
}

export interface AnalyticsSummary {
  backend: 'postgresql' | 'file' | 'memory';
  totalUsers: number;
  dau: number;
  wau: number;
  mau: number;
  totalDownloads: number;
  downloadsByPlatform: Record<string, number>;
  activeInvites: number;
  totalEventsLast24h: number;
  eventBreakdownLast7d: Record<string, number>;
  recentUsers: Array<{
    userId: string;
    githubUsername?: string | null;
    displayName: string;
    os?: string | null;
    lastActiveAt: string;
  }>;
}

export interface DailyActivityTotal {
  date: string;
  activeUsers: number;
  newAccounts: number;
}

export interface DesktopLaunch {
  id: string;
  installationId: string;
  openedAt: string;
  platform: 'win32' | 'darwin' | 'linux';
  version: string;
  country?: string | null;
}

export const desktopLaunchRanges = [30, 60, 360, 1440, 10080, 43200] as const;
export type DesktopLaunchRange = typeof desktopLaunchRanges[number];
type LaunchCount = { opens: number; installations: number };
type LaunchBreakdown = LaunchCount & { key: string | null };
export const desktopAnalyticsTimeZone = 'Asia/Kolkata';
const dayMs = 86400000;
const analyticsOffsetMs = 330 * 60000;
const analyticsDate = (time: number) => new Date(time + analyticsOffsetMs).toISOString().slice(0, 10);
type LaunchDimension = 'all' | 'country' | 'platform' | 'version';
type ArchivedLaunchDay = LaunchCount & { date: string; dimension: LaunchDimension; segment: string };
type AnalyticsDay = LaunchCount & { date: string; signedInReports: number; newAccounts: number };

const launchDayGroups = `
  SELECT day, CASE WHEN GROUPING(country) = 0 THEN 'country'
    WHEN GROUPING(platform) = 0 THEN 'platform' WHEN GROUPING(app_version) = 0 THEN 'version' ELSE 'all' END AS dimension,
    COALESCE(country::text, platform, app_version, '') AS segment,
    count(*)::int AS opens, count(DISTINCT installation_id)::int AS installations
  FROM launches GROUP BY day, GROUPING SETS ((), (country), (platform), (app_version))
`;

function launchDayKey(row: Pick<ArchivedLaunchDay, 'date' | 'dimension' | 'segment'>) {
  return [row.date, row.dimension, row.segment].join('|');
}

function groupLocalLaunchDays(launches: Iterable<DesktopLaunch>): ArchivedLaunchDay[] {
  const groups = new Map<string, Omit<ArchivedLaunchDay, 'installations'> & { ids: Set<string> }>();
  for (const launch of launches) {
    const date = analyticsDate(Date.parse(launch.openedAt));
    const segments = [['all', ''], ['country', launch.country ?? ''], ['platform', launch.platform], ['version', launch.version]] as const;
    for (const [dimension, segment] of segments) {
      const identity = { date, dimension, segment };
      const key = launchDayKey(identity);
      const group = groups.get(key) ?? { ...identity, opens: 0, ids: new Set<string>() };
      group.opens++;
      group.ids.add(launch.installationId);
      groups.set(key, group);
    }
  }
  return [...groups.values()].map(({ ids, ...group }) => ({ ...group, installations: ids.size }));
}

interface LocalDbSnapshot {
  users: UserRecord[];
  invites: CloudInviteRecord[];
  policies?: WorkspacePolicyRecord[];
  accessRequests?: AccessRequestRecord[];
  events: AnalyticsEventRecord[];
  downloads: DownloadRecord[];
  desktopLaunches?: DesktopLaunch[];
  desktopLaunchArchive?: ArchivedLaunchDay[];
}

export interface CodiwiDatabaseOptions {
  connectionString?: string;
  schemaConnectionString?: string;
  storageFilePath?: string;
}

export interface SyncRevision {
  revision: number;
  payload: string;
}
const SYNC_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const SYNC_EVENT_LIMIT = 2048;
const SYNC_STORAGE_LIMIT = 128 * 1024 * 1024;

function openPostgresPool(connectionString: string, max: number): Pool {
  const url = new URL(connectionString);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.hostname.endsWith('.neon.tech')) url.searchParams.set('sslmode', 'verify-full');
  const ssl = local || url.searchParams.get('sslmode') === 'disable' ? false : { rejectUnauthorized: true };
  return new Pool({ connectionString: url.toString(), ssl, max });
}

export class CodiwiDatabase {
  private pool: Pool | null = null;
  private initialized = false;
  private storageFilePath: string | null = null;
  private syncSqlite?: Promise<import('node:sqlite').DatabaseSync>;
  private users = new Map<string, UserRecord>();
  private invites = new Map<string, CloudInviteRecord>();
  private policies = new Map<string, WorkspacePolicyRecord>();
  private accessRequests = new Map<string, AccessRequestRecord>();
  private events: AnalyticsEventRecord[] = [];
  private downloads: DownloadRecord[] = [];
  private readonly analyticsSessions = new Map<string, number>();
  private readonly desktopLaunches = new Map<string, DesktopLaunch>();
  private readonly desktopLaunchArchive = new Map<string, ArchivedLaunchDay>();
  private launchPruneDay = '';
  private readonly dailyWorkspaceActivity = new Map<string, Set<string>>();
  private dailyActivityPrunedFor = '';

  constructor(private options: CodiwiDatabaseOptions = {}) {
    if (options.connectionString) {
      this.pool = openPostgresPool(options.connectionString, 10);
    } else if (options.storageFilePath) {
      this.storageFilePath = options.storageFilePath;
      this.loadLocalSnapshot();
    }
  }

  public getBackendMode(): 'postgresql' | 'file' | 'memory' {
    if (this.pool) return 'postgresql';
    if (this.storageFilePath) return 'file';
    return 'memory';
  }

  public async init(): Promise<void> {
    if (this.initialized) return;
    if (this.pool) {
      const schemaPool = this.options.schemaConnectionString && this.options.schemaConnectionString !== this.options.connectionString
        ? openPostgresPool(this.options.schemaConnectionString, 1)
        : this.pool;
      try {
        await schemaPool.query(`
        CREATE TABLE IF NOT EXISTS codiwi_sync_heads (
          workspace_id TEXT PRIMARY KEY,
          revision BIGINT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS codiwi_sync_revisions (
          workspace_id TEXT NOT NULL,
          revision BIGINT NOT NULL,
          change_id TEXT NOT NULL,
          payload TEXT NOT NULL,
          created_ms BIGINT NOT NULL,
          PRIMARY KEY (workspace_id, revision),
          UNIQUE (workspace_id, change_id)
        );
        CREATE INDEX IF NOT EXISTS codiwi_sync_created ON codiwi_sync_revisions (created_ms);
        CREATE TABLE IF NOT EXISTS codiwi_publish_review (
          workspace_id TEXT PRIMARY KEY, draft_revision BIGINT NOT NULL DEFAULT 0, reviewed_revision BIGINT NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS codiwi_users (
          user_id TEXT PRIMARY KEY,
          github_id TEXT,
          github_username TEXT,
          display_name TEXT NOT NULL,
          email TEXT,
          avatar_url TEXT,
          os TEXT,
          app_version TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_codiwi_users_github ON codiwi_users(github_username);
        CREATE INDEX IF NOT EXISTS idx_codiwi_users_active ON codiwi_users(last_active_at DESC);

        CREATE TABLE IF NOT EXISTS codiwi_invites (
          token TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL,
          project_id TEXT NOT NULL,
          project_name TEXT NOT NULL,
          github_repo TEXT,
          creator_id TEXT NOT NULL,
          creator_name TEXT NOT NULL,
          relay_url TEXT,
          max_uses INT NOT NULL DEFAULT 10,
          used_count INT NOT NULL DEFAULT 0,
          require_approval BOOLEAN NOT NULL DEFAULT TRUE,
          default_role TEXT NOT NULL DEFAULT 'editor',
          status TEXT NOT NULL DEFAULT 'active',
          expires_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        ALTER TABLE codiwi_invites ADD COLUMN IF NOT EXISTS require_approval BOOLEAN NOT NULL DEFAULT TRUE;
        ALTER TABLE codiwi_invites ADD COLUMN IF NOT EXISTS default_role TEXT NOT NULL DEFAULT 'editor';

        CREATE TABLE IF NOT EXISTS codiwi_analytics_events (
          id TEXT PRIMARY KEY,
          event_name TEXT NOT NULL,
          user_id TEXT,
          workspace_id TEXT,
          os TEXT,
          app_version TEXT,
          metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_codiwi_events_name_time ON codiwi_analytics_events(event_name, created_at DESC);

        CREATE TABLE IF NOT EXISTS codiwi_desktop_launches (
          id UUID PRIMARY KEY,
          installation_id UUID NOT NULL,
          opened_at TIMESTAMPTZ NOT NULL,
          platform TEXT NOT NULL,
          app_version TEXT NOT NULL
        );
        ALTER TABLE codiwi_desktop_launches ADD COLUMN IF NOT EXISTS country CHAR(2);
        CREATE INDEX IF NOT EXISTS idx_codiwi_desktop_launches_opened ON codiwi_desktop_launches(opened_at);
        CREATE TABLE IF NOT EXISTS codiwi_desktop_launch_archive (
          day DATE NOT NULL, dimension TEXT NOT NULL, segment TEXT NOT NULL,
          opens INTEGER NOT NULL, installations INTEGER NOT NULL,
          PRIMARY KEY (day, dimension, segment)
        );

        CREATE TABLE IF NOT EXISTS codiwi_analytics_credentials (
          name TEXT PRIMARY KEY,
          verifier TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS codiwi_analytics_sessions (
          token_hash TEXT PRIMARY KEY,
          expires_at TIMESTAMPTZ NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_codiwi_analytics_session_expiry ON codiwi_analytics_sessions(expires_at);
        CREATE TABLE IF NOT EXISTS codiwi_daily_workspace_activity (
          activity_date DATE NOT NULL,
          user_id TEXT NOT NULL,
          PRIMARY KEY (activity_date, user_id)
        );

        CREATE TABLE IF NOT EXISTS codiwi_downloads (
          id TEXT PRIMARY KEY,
          platform TEXT NOT NULL,
          version TEXT,
          referrer TEXT,
          user_agent TEXT,
          ip_hash TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_codiwi_downloads_platform ON codiwi_downloads(platform, created_at DESC);

        CREATE TABLE IF NOT EXISTS codiwi_workspace_policies (
          workspace_id TEXT PRIMARY KEY,
          owner_id TEXT NOT NULL,
          project_name TEXT,
          require_approval BOOLEAN NOT NULL DEFAULT TRUE,
          default_role TEXT NOT NULL DEFAULT 'editor',
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        ALTER TABLE codiwi_workspace_policies ADD COLUMN IF NOT EXISTS owner_key_hash TEXT;

        CREATE TABLE IF NOT EXISTS codiwi_access_requests (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL,
          project_id TEXT,
          invite_token TEXT,
          requester_id TEXT NOT NULL,
          requester_name TEXT NOT NULL,
          requester_username TEXT,
          requester_email TEXT,
          requester_avatar TEXT,
          role TEXT NOT NULL DEFAULT 'editor',
          status TEXT NOT NULL DEFAULT 'pending',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          decided_at TIMESTAMPTZ,
          decided_by TEXT
        );
        ALTER TABLE codiwi_access_requests ADD COLUMN IF NOT EXISTS member_key_hash TEXT;
        ALTER TABLE codiwi_access_requests ADD COLUMN IF NOT EXISTS publish_github BOOLEAN;
        CREATE INDEX IF NOT EXISTS idx_codiwi_access_ws ON codiwi_access_requests(workspace_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_codiwi_access_user ON codiwi_access_requests(workspace_id, requester_id);
        `);
      } finally {
        if (schemaPool !== this.pool) await schemaPool.end();
      }
    }
    this.initialized = true;
  }

  public async upsertUser(input: UpsertUserInput): Promise<UserRecord> {
    await this.init();
    const now = new Date().toISOString();
    const resolvedId =
      input.userId ||
      (input.githubId ? `gh_${input.githubId}` : undefined) ||
      (input.githubUsername ? `gh_${input.githubUsername.toLowerCase()}` : undefined) ||
      `usr_${crypto.randomBytes(6).toString('hex')}`;
    const displayName = input.displayName || input.githubUsername || 'Developer';

    if (this.pool) {
      const res = await this.pool.query(
        `
        INSERT INTO codiwi_users (
          user_id, github_id, github_username, display_name, email, avatar_url, os, app_version, created_at, last_active_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz, $9::timestamptz)
        ON CONFLICT (user_id) DO UPDATE SET
          github_id = COALESCE(EXCLUDED.github_id, codiwi_users.github_id),
          github_username = COALESCE(EXCLUDED.github_username, codiwi_users.github_username),
          display_name = COALESCE(NULLIF(EXCLUDED.display_name, ''), codiwi_users.display_name),
          email = COALESCE(EXCLUDED.email, codiwi_users.email),
          avatar_url = COALESCE(EXCLUDED.avatar_url, codiwi_users.avatar_url),
          os = COALESCE(EXCLUDED.os, codiwi_users.os),
          app_version = COALESCE(EXCLUDED.app_version, codiwi_users.app_version),
          last_active_at = EXCLUDED.last_active_at
        RETURNING user_id, github_id, github_username, display_name, email, avatar_url, os, app_version, created_at, last_active_at
        `,
        [
          resolvedId,
          input.githubId || null,
          input.githubUsername || null,
          displayName,
          input.email || null,
          input.avatarUrl || null,
          input.os || null,
          input.appVersion || null,
          now,
        ]
      );
      const row = res.rows[0];
      return {
        userId: row.user_id,
        githubId: row.github_id,
        githubUsername: row.github_username,
        displayName: row.display_name,
        email: row.email,
        avatarUrl: row.avatar_url,
        os: row.os,
        appVersion: row.app_version,
        createdAt: new Date(row.created_at).toISOString(),
        lastActiveAt: new Date(row.last_active_at).toISOString(),
      };
    }

    const existing = this.users.get(resolvedId);
    const record: UserRecord = {
      userId: resolvedId,
      githubId: input.githubId ?? existing?.githubId ?? null,
      githubUsername: input.githubUsername ?? existing?.githubUsername ?? null,
      displayName: displayName || existing?.displayName || 'Developer',
      email: input.email ?? existing?.email ?? null,
      avatarUrl: input.avatarUrl ?? existing?.avatarUrl ?? null,
      os: input.os ?? existing?.os ?? null,
      appVersion: input.appVersion ?? existing?.appVersion ?? null,
      createdAt: existing?.createdAt || now,
      lastActiveAt: now,
    };
    this.users.set(resolvedId, record);
    this.saveLocalSnapshot();
    return record;
  }

  public async saveInvite(invite: CloudInviteRecord): Promise<CloudInviteRecord> {
    await this.init();
    if (this.pool) {
      await this.pool.query(
        `
        INSERT INTO codiwi_invites (
          token, workspace_id, project_id, project_name, github_repo, creator_id, creator_name,
          relay_url, max_uses, used_count, status, expires_at, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::timestamptz, $13::timestamptz)
        ON CONFLICT (token) DO UPDATE SET
          relay_url = COALESCE(EXCLUDED.relay_url, codiwi_invites.relay_url),
          status = EXCLUDED.status,
          used_count = EXCLUDED.used_count
        `,
        [
          invite.token,
          invite.workspaceId,
          invite.projectId,
          invite.projectName,
          invite.githubRepo || null,
          invite.creatorId,
          invite.creatorName,
          invite.relayUrl || null,
          invite.maxUses,
          invite.usedCount,
          invite.status,
          invite.expiresAt,
          invite.createdAt,
        ]
      );
      return invite;
    }

    this.invites.set(invite.token, { ...invite });
    this.saveLocalSnapshot();
    return invite;
  }

  public async getInvite(token: string): Promise<CloudInviteRecord | null> {
    await this.init();
    if (this.pool) {
      const res = await this.pool.query(
        `SELECT * FROM codiwi_invites WHERE token = $1 LIMIT 1`,
        [token]
      );
      if (res.rows.length === 0) return null;
      const r = res.rows[0];
      return {
        token: r.token,
        workspaceId: r.workspace_id,
        projectId: r.project_id,
        projectName: r.project_name,
        githubRepo: r.github_repo,
        creatorId: r.creator_id,
        creatorName: r.creator_name,
        relayUrl: r.relay_url,
        maxUses: Number(r.max_uses),
        usedCount: Number(r.used_count),
        status: r.status,
        expiresAt: new Date(r.expires_at).toISOString(),
        createdAt: new Date(r.created_at).toISOString(),
      };
    }

    return this.invites.get(token) || null;
  }

  public async redeemInvite(token: string): Promise<{ valid: boolean; invite?: CloudInviteRecord; reason?: string }> {
    const invite = await this.getInvite(token);
    if (!invite) return { valid: false, reason: 'Invite not found' };
    if (invite.status !== 'active') return { valid: false, reason: `Invite is ${invite.status}` };
    if (new Date(invite.expiresAt).getTime() < Date.now()) {
      invite.status = 'expired';
      await this.saveInvite(invite);
      return { valid: false, reason: 'Invite has expired' };
    }
    if (invite.usedCount >= invite.maxUses) {
      return { valid: false, reason: 'Invite usage limit reached' };
    }
    invite.usedCount += 1;
    await this.saveInvite(invite);
    return { valid: true, invite };
  }

  public async trackEvent(input: {
    eventName: string;
    userId?: string | null;
    workspaceId?: string | null;
    os?: string | null;
    appVersion?: string | null;
    metadata?: Record<string, any>;
  }): Promise<AnalyticsEventRecord> {
    await this.init();
    const record: AnalyticsEventRecord = {
      id: `evt_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      eventName: input.eventName,
      userId: input.userId || null,
      workspaceId: input.workspaceId || null,
      os: input.os || null,
      appVersion: input.appVersion || null,
      metadata: input.metadata || {},
      createdAt: new Date().toISOString(),
    };

    if (this.pool) {
      await this.pool.query(
        `INSERT INTO codiwi_analytics_events (id, event_name, user_id, workspace_id, os, app_version, metadata, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::timestamptz)`,
        [
          record.id,
          record.eventName,
          record.userId,
          record.workspaceId,
          record.os,
          record.appVersion,
          JSON.stringify(record.metadata || {}),
          record.createdAt,
        ]
      );
      if (record.userId) {
        await this.pool.query(
          `UPDATE codiwi_users SET last_active_at = $2::timestamptz WHERE user_id = $1`,
          [record.userId, record.createdAt]
        );
      }
      return record;
    }

    this.events.push(record);
    if (this.events.length > 10_000) {
      this.events.splice(0, this.events.length - 10_000);
    }
    if (record.userId && this.users.has(record.userId)) {
      const u = this.users.get(record.userId)!;
      u.lastActiveAt = record.createdAt;
    }
    this.saveLocalSnapshot();
    return record;
  }

  public async trackDownload(input: {
    platform: 'windows' | 'macos' | 'linux' | 'unknown';
    version?: string | null;
    referrer?: string | null;
    userAgent?: string | null;
    rawIp?: string | null;
  }): Promise<DownloadRecord> {
    await this.init();
    const ipHash = input.rawIp
      ? crypto.createHash('sha256').update(input.rawIp).digest('hex').slice(0, 16)
      : null;
    const record: DownloadRecord = {
      id: `dl_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      platform: input.platform,
      version: input.version || null,
      referrer: input.referrer || null,
      userAgent: input.userAgent || null,
      ipHash,
      createdAt: new Date().toISOString(),
    };

    if (this.pool) {
      await this.pool.query(
        `INSERT INTO codiwi_downloads (id, platform, version, referrer, user_agent, ip_hash, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz)`,
        [record.id, record.platform, record.version, record.referrer, record.userAgent, record.ipHash, record.createdAt]
      );
      return record;
    }

    this.downloads.push(record);
    if (this.downloads.length > 10_000) {
      this.downloads.splice(0, this.downloads.length - 10_000);
    }
    this.saveLocalSnapshot();
    return record;
  }

  public async getAnalyticsCredential(): Promise<string | null> {
    await this.init();
    if (!this.pool) return null;
    const result = await this.pool.query("SELECT verifier FROM codiwi_analytics_credentials WHERE name = 'admin'");
    return result.rows[0]?.verifier ?? null;
  }

  public async provisionAnalyticsCredential(verifier: string): Promise<boolean> {
    await this.init();
    if (!/^[0-9a-f]{64}$/.test(verifier)) throw new Error('Invalid analytics credential verifier.');
    if (!this.pool) return false;
    const result = await this.pool.query(
      "INSERT INTO codiwi_analytics_credentials (name, verifier) VALUES ('admin', $1) ON CONFLICT DO NOTHING", [verifier],
    );
    return result.rowCount === 1;
  }

  public async createAnalyticsSession(tokenHash: string, expiresAt: number): Promise<void> {
    await this.init();
    if (this.pool) {
      await this.pool.query('DELETE FROM codiwi_analytics_sessions WHERE expires_at <= NOW()');
      await this.pool.query('INSERT INTO codiwi_analytics_sessions (token_hash, expires_at) VALUES ($1, $2)',
        [tokenHash, new Date(expiresAt)]);
    } else {
      for (const [hash, expiration] of this.analyticsSessions) {
        if (expiration <= Date.now()) this.analyticsSessions.delete(hash);
      }
      this.analyticsSessions.set(tokenHash, expiresAt);
    }
  }

  public async getAnalyticsSessionExpiry(tokenHash: string): Promise<number | null> {
    await this.init();
    if (this.pool) {
      const result = await this.pool.query(
        'SELECT expires_at FROM codiwi_analytics_sessions WHERE token_hash = $1 AND expires_at > NOW()', [tokenHash],
      );
      return result.rows[0] ? new Date(result.rows[0].expires_at).getTime() : null;
    }
    const expiry = this.analyticsSessions.get(tokenHash);
    if (!expiry || expiry <= Date.now()) {
      this.analyticsSessions.delete(tokenHash);
      return null;
    }
    return expiry;
  }

  public async removeAnalyticsSession(tokenHash: string): Promise<void> {
    await this.init();
    if (this.pool) await this.pool.query('DELETE FROM codiwi_analytics_sessions WHERE token_hash = $1', [tokenHash]);
    else this.analyticsSessions.delete(tokenHash);
  }

  public async recordDesktopLaunches(launches: DesktopLaunch[], now = Date.now()): Promise<void> {
    await this.init();
    const day = analyticsDate(now);
    const cutoff = Math.floor((now + analyticsOffsetMs) / dayMs) * dayMs - analyticsOffsetMs - 30 * dayMs;
    if (this.pool) {
      await this.pool.query(`INSERT INTO codiwi_desktop_launches (id, installation_id, opened_at, platform, app_version, country)
        SELECT id, "installationId", "openedAt", platform, version, country
        FROM jsonb_to_recordset($1::jsonb) AS launch(id uuid, "installationId" uuid,
          "openedAt" timestamptz, platform text, version text, country char(2))
        ON CONFLICT (id) DO NOTHING`, [JSON.stringify(launches)]);
      if (this.launchPruneDay !== day) {
        // Deleting and archiving in the same statement keeps both copies consistent if a request fails.
        await this.pool.query(`
          WITH launches AS (
            DELETE FROM codiwi_desktop_launches WHERE opened_at < $1
            RETURNING (opened_at AT TIME ZONE $2)::date AS day, installation_id, country, platform, app_version
          )
          INSERT INTO codiwi_desktop_launch_archive (day, dimension, segment, opens, installations)
          ${launchDayGroups}
          ON CONFLICT (day, dimension, segment) DO UPDATE
          SET opens = codiwi_desktop_launch_archive.opens + EXCLUDED.opens,
              installations = codiwi_desktop_launch_archive.installations + EXCLUDED.installations
        `, [new Date(cutoff), desktopAnalyticsTimeZone]);
        this.launchPruneDay = day;
      }
      return;
    }
    for (const launch of launches) if (!this.desktopLaunches.has(launch.id)) this.desktopLaunches.set(launch.id, launch);
    if (this.launchPruneDay !== day) {
      const aged = [...this.desktopLaunches.values()].filter(launch => Date.parse(launch.openedAt) < cutoff);
      for (const row of groupLocalLaunchDays(aged)) {
        const key = launchDayKey(row);
        const existing = this.desktopLaunchArchive.get(key);
        if (existing) {
          existing.opens += row.opens;
          existing.installations += row.installations;
        } else this.desktopLaunchArchive.set(key, row);
      }
      for (const launch of aged) this.desktopLaunches.delete(launch.id);
      this.launchPruneDay = day;
    }
    this.saveLocalSnapshot();
  }

  public async getDesktopLaunchActivity(now = Date.now()) {
    await this.init();
    const periods = [30, 60, 360, 1440, 10080];
    const hour = 3600000;
    const start = now - 24 * hour;
    const hourly = Array.from({ length: 24 }, (_, index) => ({ from: new Date(start + index * hour).toISOString(), opens: 0 }));
    if (this.pool) {
      const [counts, history] = await Promise.all([
        this.pool.query(`SELECT minutes, count(l.id)::int AS opens, count(DISTINCT l.installation_id)::int AS installations
          FROM unnest($2::int[]) AS windows(minutes)
          LEFT JOIN codiwi_desktop_launches l ON l.opened_at > $1::timestamptz - minutes * interval '1 minute'
            AND l.opened_at <= $1::timestamptz
          GROUP BY minutes ORDER BY minutes`, [new Date(now), periods]),
        this.pool.query(`SELECT LEAST(23, floor(extract(epoch FROM (opened_at - $1::timestamptz)) / 3600))::int AS bucket,
          count(*)::int AS opens FROM codiwi_desktop_launches
          WHERE opened_at > $1::timestamptz AND opened_at <= $2::timestamptz GROUP BY bucket`, [new Date(start), new Date(now)]),
      ]);
      for (const row of history.rows) hourly[row.bucket].opens = row.opens;
      return { windows: counts.rows as ({ minutes: number } & LaunchCount)[], hourly };
    }
    const launches = [...this.desktopLaunches.values()].filter(launch => Date.parse(launch.openedAt) <= now);
    for (const launch of launches) {
      const opened = Date.parse(launch.openedAt);
      if (opened > start) hourly[Math.min(23, Math.floor((opened - start) / hour))].opens++;
    }
    const windows = periods.map(minutes => {
      const recent = launches.filter(launch => Date.parse(launch.openedAt) > now - minutes * 60000);
      return { minutes, opens: recent.length, installations: new Set(recent.map(launch => launch.installationId)).size };
    });
    return { windows, hourly };
  }

  public async getAnalyticsHistory(from: string | null, through: string): Promise<AnalyticsDay[]> {
    await this.init();
    if (this.pool) {
      const { rows } = await this.pool.query<AnalyticsDay>(`
        WITH bounds AS (
          SELECT $1::date AS first_day, $2::date AS last_day,
            COALESCE($1::date::timestamp AT TIME ZONE $3, '-infinity'::timestamptz) AS since,
            ($2::date + 1)::timestamp AT TIME ZONE $3 AS until
        ), totals AS (
          SELECT day, opens, installations, 0 AS signed_in, 0 AS new_accounts FROM codiwi_desktop_launch_archive, bounds
            WHERE dimension = 'all' AND day >= COALESCE(first_day, '-infinity'::date) AND day <= last_day
          UNION ALL SELECT (opened_at AT TIME ZONE $3)::date AS day, count(*)::int, count(DISTINCT installation_id)::int, 0, 0
            FROM codiwi_desktop_launches, bounds WHERE opened_at >= since AND opened_at < until GROUP BY day
          UNION ALL SELECT (created_at AT TIME ZONE $3)::date AS day, 0, 0, count(*)::int, 0
            FROM codiwi_analytics_events, bounds WHERE event_name = 'app_launch' AND created_at >= since AND created_at < until
            GROUP BY day
          UNION ALL SELECT (created_at AT TIME ZONE $3)::date AS day, 0, 0, 0, count(*)::int
            FROM codiwi_users, bounds WHERE created_at >= since AND created_at < until GROUP BY day
        )
        SELECT to_char(day, 'YYYY-MM-DD') AS date, sum(opens)::int AS opens, sum(installations)::int AS installations,
          sum(signed_in)::int AS "signedInReports", sum(new_accounts)::int AS "newAccounts"
          FROM totals GROUP BY day ORDER BY day
      `, [from, through, desktopAnalyticsTimeZone]);
      return rows;
    }
    const totals = new Map<string, AnalyticsDay>();
    const dayRow = (date: string) => {
      const existing = totals.get(date);
      if (existing) return existing;
      const row = { date, opens: 0, installations: 0, signedInReports: 0, newAccounts: 0 };
      totals.set(date, row);
      return row;
    };
    const inRange = (date: string) => (!from || date >= from) && date <= through;
    for (const launch of await this.getLaunchBreakdownHistory(from, through)) {
      if (launch.dimension === 'all') {
        const row = dayRow(launch.date);
        row.opens += launch.opens;
        row.installations += launch.installations;
      }
    }
    for (const event of this.events) {
      const date = analyticsDate(Date.parse(event.createdAt));
      if (event.eventName === 'app_launch' && inRange(date)) dayRow(date).signedInReports++;
    }
    for (const user of this.users.values()) {
      const date = analyticsDate(Date.parse(user.createdAt));
      if (inRange(date)) dayRow(date).newAccounts++;
    }
    return [...totals.values()].sort((a, b) => a.date.localeCompare(b.date));
  }

  public async getLaunchBreakdownHistory(from: string | null, through: string): Promise<ArchivedLaunchDay[]> {
    await this.init();
    if (this.pool) {
      const { rows } = await this.pool.query<ArchivedLaunchDay>(`
        WITH launches AS (
          SELECT (opened_at AT TIME ZONE $3)::date AS day, installation_id, country, platform, app_version
            FROM codiwi_desktop_launches
            WHERE opened_at >= COALESCE($1::date::timestamp AT TIME ZONE $3, '-infinity'::timestamptz)
              AND opened_at < (($2::date + 1)::timestamp AT TIME ZONE $3)
        ), counts AS (
          SELECT day, dimension, segment, opens, installations FROM codiwi_desktop_launch_archive
            WHERE day >= COALESCE($1::date, '-infinity'::date) AND day <= $2::date
          UNION ALL ${launchDayGroups}
        )
        SELECT to_char(day, 'YYYY-MM-DD') AS date, dimension, segment, sum(opens)::int AS opens,
          sum(installations)::int AS installations FROM counts
          GROUP BY day, dimension, segment ORDER BY day, dimension, segment
      `, [from, through, desktopAnalyticsTimeZone]);
      return rows;
    }
    const counts = new Map<string, ArchivedLaunchDay>();
    for (const row of [...this.desktopLaunchArchive.values(), ...groupLocalLaunchDays(this.desktopLaunches.values())]) {
      if ((from && row.date < from) || row.date > through) continue;
      const key = launchDayKey(row);
      const existing = counts.get(key);
      if (existing) {
        existing.opens += row.opens;
        existing.installations += row.installations;
      } else counts.set(key, { ...row });
    }
    return [...counts.values()].sort((a, b) => launchDayKey(a).localeCompare(launchDayKey(b)));
  }

  public async getDesktopLaunchReport(range: DesktopLaunchRange, now: number, dayOffsetMinutes = 0) {
    await this.init();
    const start = now - range * 60000;
    const day = 86400000;
    const localOffset = dayOffsetMinutes * 60000;
    const todayStart = Math.floor((now + localOffset) / day) * day - localOffset;
    const bucketMinutes = range >= 10080 ? 1440 : range === 1440 ? 60 : range === 360 ? 10 : 1;
    const step = bucketMinutes * 60000;
    const offset = bucketMinutes === 1440 ? localOffset : 0;
    const first = Math.floor((start + offset) / step) * step - offset;
    const buckets = Array.from({ length: Math.floor((now - first) / step) + 1 }, (_, index) => ({
      from: new Date(first + index * step).toISOString(), opens: 0, installations: 0,
    }));
    const breakdowns: Record<'country' | 'platform' | 'version', LaunchBreakdown[]> = { country: [], platform: [], version: [] };
    let totals: LaunchCount = { opens: 0, installations: 0 };
    let today: LaunchCount = { opens: 0, installations: 0 };
    if (this.pool) {
      const { rows } = await this.pool.query<LaunchBreakdown & { dimension: 'total' | 'today' | 'bucket' | keyof typeof breakdowns }>(`
        WITH launches AS (
          SELECT floor(extract(epoch FROM (opened_at - $3::timestamptz)) / $4::int)::int AS bucket,
            installation_id, country, platform, app_version
          FROM codiwi_desktop_launches WHERE opened_at > $1::timestamptz AND opened_at <= $2::timestamptz
        ), counts AS (
          SELECT CASE WHEN GROUPING(bucket) = 0 THEN 'bucket' WHEN GROUPING(country) = 0 THEN 'country'
            WHEN GROUPING(platform) = 0 THEN 'platform' WHEN GROUPING(app_version) = 0 THEN 'version' ELSE 'total' END AS dimension,
            COALESCE(bucket::text, country::text, platform, app_version) AS key,
            count(*)::int AS opens, count(DISTINCT installation_id)::int AS installations
          FROM launches GROUP BY GROUPING SETS ((), (bucket), (country), (platform), (app_version))
        ), ranked AS (
          SELECT *, row_number() OVER (PARTITION BY dimension ORDER BY opens DESC, key) AS rank FROM counts
        ) SELECT dimension, key, opens, installations FROM ranked
          WHERE dimension <> 'version' OR rank <= 12
          UNION ALL SELECT 'today', NULL, count(*)::int, count(DISTINCT installation_id)::int
            FROM codiwi_desktop_launches WHERE opened_at >= $5::timestamptz AND opened_at <= $2::timestamptz
          ORDER BY opens DESC, key`, [new Date(start), new Date(now), new Date(first), step / 1000, new Date(todayStart)]);
      for (const { dimension, key, opens, installations } of rows) {
        const count = { opens, installations };
        if (dimension === 'bucket') Object.assign(buckets[Number(key)], count);
        else if (dimension === 'total') totals = count;
        else if (dimension === 'today') today = count;
        else if (dimension === 'country' || dimension === 'platform' || dimension === 'version') breakdowns[dimension].push({ key, ...count });
      }
    } else {
      const all = new Set<string>();
      const todayInstallations = new Set<string>();
      const byBucket = buckets.map(() => new Set<string>());
      const groups = { country: new Map(), platform: new Map(), version: new Map() } as Record<keyof typeof breakdowns,
        Map<string | null, { opens: number; installations: Set<string> }>>;
      for (const launch of this.desktopLaunches.values()) {
        const at = Date.parse(launch.openedAt);
        if (at > now) continue;
        if (at >= todayStart) {
          today.opens++;
          todayInstallations.add(launch.installationId);
        }
        if (at <= start) continue;
        totals.opens++;
        all.add(launch.installationId);
        const index = Math.floor((at - first) / step);
        buckets[index].opens++;
        byBucket[index].add(launch.installationId);
        for (const dimension of ['country', 'platform', 'version'] as const) {
          const key = launch[dimension] ?? null;
          const group = groups[dimension].get(key) ?? { opens: 0, installations: new Set<string>() };
          group.opens++;
          group.installations.add(launch.installationId);
          groups[dimension].set(key, group);
        }
      }
      totals.installations = all.size;
      today.installations = todayInstallations.size;
      buckets.forEach((bucket, index) => { bucket.installations = byBucket[index].size; });
      for (const dimension of ['country', 'platform', 'version'] as const) {
        breakdowns[dimension] = Array.from(groups[dimension], ([key, group]) => ({
          key, opens: group.opens, installations: group.installations.size,
        })).sort((a, b) => b.opens - a.opens || (a.key ?? '\uffff').localeCompare(b.key ?? '\uffff'))
          .filter((_row, index) => dimension !== 'version' || index < 12);
      }
    }
    return { range, bucketMinutes, start: new Date(start).toISOString(), end: new Date(now).toISOString(), ...totals, today, buckets, breakdowns };
  }

  public async recordDailyWorkspaceActivity(date: string, users: string[]): Promise<void> {
    if (!users.length) return;
    await this.init();
    if (this.pool) {
      await this.pool.query(`INSERT INTO codiwi_daily_workspace_activity (activity_date, user_id)
        SELECT $1::date, unnest($2::text[]) ON CONFLICT DO NOTHING`, [date, users]);
      if (this.dailyActivityPrunedFor !== date) {
        await this.pool.query('DELETE FROM codiwi_daily_workspace_activity WHERE activity_date < $1::date - 89', [date]);
        this.dailyActivityPrunedFor = date;
      }
    } else {
      const active = this.dailyWorkspaceActivity.get(date) ?? new Set<string>();
      for (const user of users) active.add(user);
      this.dailyWorkspaceActivity.set(date, active);
    }
  }

  public async getDailyActivity(date: string, timeZone: string, days = 14): Promise<DailyActivityTotal[]> {
    await this.init();
    if (this.pool) {
      const { rows } = await this.pool.query(`
        WITH dates AS (
          SELECT $1::date - generate_series(0, $2::int - 1) AS day
        ), activity AS (
          SELECT activity_date AS day, user_id FROM codiwi_daily_workspace_activity
            WHERE activity_date >= $1::date - ($2::int - 1)
          UNION
          SELECT (e.created_at AT TIME ZONE $3)::date, e.user_id FROM codiwi_analytics_events e
            JOIN codiwi_users u ON u.user_id = e.user_id
            WHERE e.event_name IN ('app_launch', 'github_oauth_login')
              AND e.created_at >= (($1::date - ($2::int - 1))::timestamp AT TIME ZONE $3)
        ), active_counts AS (
          SELECT day, count(*)::int AS total FROM activity GROUP BY day
        ), signups AS (
          SELECT (created_at AT TIME ZONE $3)::date AS day, count(*)::int AS total FROM codiwi_users
            WHERE created_at >= (($1::date - ($2::int - 1))::timestamp AT TIME ZONE $3) GROUP BY day
        )
        SELECT to_char(dates.day, 'YYYY-MM-DD') AS date, COALESCE(a.total, 0) AS active, COALESCE(s.total, 0) AS new_accounts
        FROM dates LEFT JOIN active_counts a ON a.day = dates.day LEFT JOIN signups s ON s.day = dates.day
        ORDER BY dates.day`, [date, days, timeZone]);
      return rows.map(row => ({ date: row.date, activeUsers: Number(row.active), newAccounts: Number(row.new_accounts) }));
    }
    const localDay = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    const active = new Map<string, Set<string>>();
    for (const [day, users] of this.dailyWorkspaceActivity) active.set(day, new Set(users));
    for (const event of this.events) {
      if (!event.userId || !this.users.has(event.userId) || !['app_launch', 'github_oauth_login'].includes(event.eventName)) continue;
      const day = localDay.format(new Date(event.createdAt));
      const users = active.get(day) ?? new Set<string>();
      users.add(event.userId);
      active.set(day, users);
    }
    const newAccounts = new Map<string, number>();
    for (const user of this.users.values()) {
      const day = localDay.format(new Date(user.createdAt));
      newAccounts.set(day, (newAccounts.get(day) ?? 0) + 1);
    }
    return Array.from({ length: days }, (_, offset) => {
      const day = new Date(Date.parse(date) - (days - 1 - offset) * 86400000).toISOString().slice(0, 10);
      return { date: day, activeUsers: active.get(day)?.size ?? 0, newAccounts: newAccounts.get(day) ?? 0 };
    });
  }

  public async getAnalyticsSummary(includeRecentUsers = true): Promise<AnalyticsSummary> {
    await this.init();
    const now = Date.now();
    const dayAgo = new Date(now - 24 * 60 * 60 * 1000).toISOString();
    const weekAgo = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
    const monthAgo = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();

    if (this.pool) {
      const [uRes, dRes, iRes, e24Res, e7Res, recentRes] = await Promise.all([
        this.pool.query(
          `WITH workspace_activity AS (
            SELECT user_id, max(activity_date)::timestamp AT TIME ZONE 'Asia/Kolkata' AS last_seen
            FROM codiwi_daily_workspace_activity WHERE activity_date >= ($3::timestamptz AT TIME ZONE 'Asia/Kolkata')::date
            GROUP BY user_id
           )
           SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE GREATEST(last_active_at, last_seen) >= $1::timestamptz)::int AS dau,
            COUNT(*) FILTER (WHERE GREATEST(last_active_at, last_seen) >= $2::timestamptz)::int AS wau,
            COUNT(*) FILTER (WHERE GREATEST(last_active_at, last_seen) >= $3::timestamptz)::int AS mau
           FROM codiwi_users LEFT JOIN workspace_activity USING (user_id)`,
          [dayAgo, weekAgo, monthAgo]
        ),
        this.pool.query(`SELECT platform, COUNT(*)::int AS count FROM codiwi_downloads GROUP BY platform`),
        this.pool.query(`SELECT COUNT(*)::int AS active_invites FROM codiwi_invites WHERE status = 'active' AND expires_at > NOW()`),
        this.pool.query(`SELECT COUNT(*)::int AS count FROM codiwi_analytics_events WHERE created_at >= $1::timestamptz`, [dayAgo]),
        this.pool.query(`SELECT event_name, COUNT(*)::int AS count FROM codiwi_analytics_events WHERE created_at >= $1::timestamptz GROUP BY event_name`, [weekAgo]),
        includeRecentUsers ? this.pool.query(`SELECT user_id, github_username, display_name, os, last_active_at FROM codiwi_users ORDER BY last_active_at DESC LIMIT 20`)
          : Promise.resolve({ rows: [] }),
      ]);

      const downloadsByPlatform: Record<string, number> = {};
      let totalDownloads = 0;
      for (const row of dRes.rows) {
        const c = Number(row.count);
        downloadsByPlatform[row.platform] = c;
        totalDownloads += c;
      }

      const eventBreakdownLast7d: Record<string, number> = {};
      for (const row of e7Res.rows) {
        eventBreakdownLast7d[row.event_name] = Number(row.count);
      }

      return {
        backend: 'postgresql',
        totalUsers: Number(uRes.rows[0]?.total || 0),
        dau: Number(uRes.rows[0]?.dau || 0),
        wau: Number(uRes.rows[0]?.wau || 0),
        mau: Number(uRes.rows[0]?.mau || 0),
        totalDownloads,
        downloadsByPlatform,
        activeInvites: Number(iRes.rows[0]?.active_invites || 0),
        totalEventsLast24h: Number(e24Res.rows[0]?.count || 0),
        eventBreakdownLast7d,
        recentUsers: recentRes.rows.map((r: any) => ({
          userId: r.user_id,
          githubUsername: r.github_username,
          displayName: r.display_name,
          os: r.os,
          lastActiveAt: new Date(r.last_active_at).toISOString(),
        })),
      };
    }

    const allUsers = Array.from(this.users.values());
    const dau = allUsers.filter((u) => u.lastActiveAt >= dayAgo).length;
    const wau = allUsers.filter((u) => u.lastActiveAt >= weekAgo).length;
    const mau = allUsers.filter((u) => u.lastActiveAt >= monthAgo).length;

    const downloadsByPlatform: Record<string, number> = {};
    for (const dl of this.downloads) {
      downloadsByPlatform[dl.platform] = (downloadsByPlatform[dl.platform] || 0) + 1;
    }

    const eventBreakdownLast7d: Record<string, number> = {};
    let totalEventsLast24h = 0;
    for (const evt of this.events) {
      if (evt.createdAt >= dayAgo) totalEventsLast24h++;
      if (evt.createdAt >= weekAgo) {
        eventBreakdownLast7d[evt.eventName] = (eventBreakdownLast7d[evt.eventName] || 0) + 1;
      }
    }

    const activeInvites = Array.from(this.invites.values()).filter(
      (i) => i.status === 'active' && new Date(i.expiresAt).getTime() > now
    ).length;

    const recentUsers = (includeRecentUsers ? allUsers : [])
      .slice()
      .sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))
      .slice(0, 20)
      .map((u) => ({
        userId: u.userId,
        githubUsername: u.githubUsername,
        displayName: u.displayName,
        os: u.os,
        lastActiveAt: u.lastActiveAt,
      }));

    return {
      backend: this.getBackendMode(),
      totalUsers: allUsers.length,
      dau,
      wau,
      mau,
      totalDownloads: this.downloads.length,
      downloadsByPlatform,
      activeInvites,
      totalEventsLast24h,
      eventBreakdownLast7d,
      recentUsers,
    };
  }

  public async revokeWorkspaceInvites(workspaceId: string): Promise<number> {
    await this.init();
    if (this.pool) {
      const res = await this.pool.query(
        `UPDATE codiwi_invites SET status = 'revoked' WHERE workspace_id = $1 AND status = 'active'`,
        [workspaceId]
      );
      return res.rowCount || 0;
    }
    let count = 0;
    for (const inv of this.invites.values()) {
      if (inv.workspaceId === workspaceId && inv.status === 'active') {
        inv.status = 'revoked';
        count++;
      }
    }
    if (count > 0) this.saveLocalSnapshot();
    return count;
  }

  public async setWorkspacePolicy(input: {
    workspaceId: string;
    ownerId: string;
    ownerKeyHash?: string | null;
    projectName?: string | null;
    requireApproval: boolean;
    defaultRole?: 'editor' | 'viewer';
  }): Promise<WorkspacePolicyRecord> {
    await this.init();
    const record: WorkspacePolicyRecord = {
      workspaceId: input.workspaceId,
      ownerId: input.ownerId,
      ownerKeyHash: input.ownerKeyHash || null,
      projectName: input.projectName || null,
      requireApproval: Boolean(input.requireApproval),
      defaultRole: input.defaultRole || 'editor',
      updatedAt: new Date().toISOString(),
    };
    if (this.pool) {
      const saved = await this.pool.query(
        `
        INSERT INTO codiwi_workspace_policies (workspace_id, owner_id, project_name, require_approval, default_role, updated_at, owner_key_hash)
        VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7)
        ON CONFLICT (workspace_id) DO UPDATE SET
          project_name = COALESCE(EXCLUDED.project_name, codiwi_workspace_policies.project_name),
          require_approval = EXCLUDED.require_approval,
          default_role = EXCLUDED.default_role,
          updated_at = EXCLUDED.updated_at,
          owner_key_hash = COALESCE(codiwi_workspace_policies.owner_key_hash, EXCLUDED.owner_key_hash)
        WHERE codiwi_workspace_policies.owner_id = EXCLUDED.owner_id
          AND (codiwi_workspace_policies.owner_key_hash IS NULL OR codiwi_workspace_policies.owner_key_hash = EXCLUDED.owner_key_hash)
        `,
        [record.workspaceId, record.ownerId, record.projectName, record.requireApproval, record.defaultRole, record.updatedAt, record.ownerKeyHash]
      );
      if (!saved.rowCount) throw new Error('Workspace ownership does not match.');
    } else {
      const existing = this.policies.get(input.workspaceId);
      if (existing && (existing.ownerId !== record.ownerId || (existing.ownerKeyHash && existing.ownerKeyHash !== record.ownerKeyHash))) {
        throw new Error('Workspace ownership does not match.');
      }
    }
    this.policies.set(record.workspaceId, record);
    this.saveLocalSnapshot();
    return record;
  }

  public async getWorkspacePolicy(workspaceId: string): Promise<WorkspacePolicyRecord | null> {
    await this.init();
    if (this.pool) {
      const res = await this.pool.query(
        `SELECT * FROM codiwi_workspace_policies WHERE workspace_id = $1 LIMIT 1`,
        [workspaceId]
      );
      if (res.rows.length > 0) {
        const r = res.rows[0];
        const rec: WorkspacePolicyRecord = {
          workspaceId: r.workspace_id,
          ownerId: r.owner_id,
          ownerKeyHash: r.owner_key_hash,
          projectName: r.project_name,
          requireApproval: Boolean(r.require_approval),
          defaultRole: (r.default_role === 'viewer' ? 'viewer' : 'editor'),
          updatedAt: new Date(r.updated_at).toISOString(),
        };
        this.policies.set(workspaceId, rec);
        return rec;
      }
    }
    return this.policies.get(workspaceId) || null;
  }

  public async createOrGetAccessRequest(input: {
    workspaceId: string;
    projectId?: string | null;
    inviteToken?: string | null;
    requesterId: string;
    requesterName: string;
    requesterUsername?: string | null;
    requesterEmail?: string | null;
    requesterAvatar?: string | null;
    memberKeyHash?: string | null;
    requestedRole?: 'editor' | 'viewer';
    autoApprove?: boolean;
  }): Promise<AccessRequestRecord> {
    await this.init();
    const existingList = await this.listAccessRequests(input.workspaceId);
    const existing = existingList.find(
      (r) => r.requesterId === input.requesterId && (r.status === 'pending' || r.status === 'approved')
    );
    if (existing) {
      if (existing.memberKeyHash && existing.memberKeyHash !== input.memberKeyHash) return existing;
      if (input.autoApprove && existing.status === 'pending') {
        return (await this.decideAccessRequest(input.workspaceId, existing.id, 'approved', 'auto_policy')) || existing;
      }
      return existing;
    }

    const now = new Date().toISOString();
    const record: AccessRequestRecord = {
      id: `req_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      workspaceId: input.workspaceId,
      projectId: input.projectId || null,
      inviteToken: input.inviteToken || null,
      requesterId: input.requesterId,
      memberKeyHash: input.memberKeyHash || null,
      requesterName: input.requesterName || input.requesterUsername || 'Collaborator',
      requesterUsername: input.requesterUsername || null,
      requesterEmail: input.requesterEmail || null,
      requesterAvatar: input.requesterAvatar || null,
      role: input.requestedRole || 'editor',
      status: input.autoApprove ? 'approved' : 'pending',
      createdAt: now,
      decidedAt: input.autoApprove ? now : null,
      decidedBy: input.autoApprove ? 'auto_policy' : null,
    };

    if (this.pool) {
      await this.pool.query(
        `
        INSERT INTO codiwi_access_requests (
          id, workspace_id, project_id, invite_token, requester_id, requester_name, requester_username,
          requester_email, requester_avatar, role, status, created_at, decided_at, decided_by, member_key_hash
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::timestamptz, $13::timestamptz, $14, $15)
        `,
        [
          record.id,
          record.workspaceId,
          record.projectId,
          record.inviteToken,
          record.requesterId,
          record.requesterName,
          record.requesterUsername,
          record.requesterEmail,
          record.requesterAvatar,
          record.role,
          record.status,
          record.createdAt,
          record.decidedAt,
          record.decidedBy,
          record.memberKeyHash,
        ]
      );
    }

    this.accessRequests.set(record.id, record);
    this.saveLocalSnapshot();
    return record;
  }

  public async listAccessRequests(workspaceId: string): Promise<AccessRequestRecord[]> {
    await this.init();
    if (this.pool) {
      const res = await this.pool.query(
        `SELECT * FROM codiwi_access_requests WHERE workspace_id = $1 ORDER BY created_at DESC`,
        [workspaceId]
      );
      return res.rows.map((r: any) => ({
        id: r.id,
        workspaceId: r.workspace_id,
        projectId: r.project_id,
        inviteToken: r.invite_token,
        requesterId: r.requester_id,
        memberKeyHash: r.member_key_hash,
        requesterName: r.requester_name,
        requesterUsername: r.requester_username,
        requesterEmail: r.requester_email,
        requesterAvatar: r.requester_avatar,
        role: r.role === 'viewer' ? 'viewer' : 'editor',
        publishGithub: r.publish_github ?? undefined,
        status: r.status,
        createdAt: new Date(r.created_at).toISOString(),
        decidedAt: r.decided_at ? new Date(r.decided_at).toISOString() : null,
        decidedBy: r.decided_by || null,
      }));
    }
    return Array.from(this.accessRequests.values())
      .filter((r) => r.workspaceId === workspaceId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async decideAccessRequest(
    workspaceId: string,
    requestId: string,
    decision: 'approved' | 'rejected' | 'revoked',
    decidedBy: string,
    role?: 'editor' | 'viewer',
    publishGithub?: boolean
  ): Promise<AccessRequestRecord | null> {
    await this.init();
    const now = new Date().toISOString();
    if (this.pool) {
      const res = await this.pool.query(
        `
        UPDATE codiwi_access_requests
        SET status = $3,
            role = COALESCE($5, role),
            decided_at = $4::timestamptz,
            decided_by = $6,
            publish_github = COALESCE($7, publish_github)
        WHERE id = $1 AND workspace_id = $2
        RETURNING *
        `,
        [requestId, workspaceId, decision, now, role || null, decidedBy, publishGithub ?? null]
      );
      if (res.rows.length > 0) {
        const r = res.rows[0];
        const updated: AccessRequestRecord = {
          id: r.id,
          workspaceId: r.workspace_id,
          projectId: r.project_id,
          inviteToken: r.invite_token,
          requesterId: r.requester_id,
          memberKeyHash: r.member_key_hash,
          requesterName: r.requester_name,
          requesterUsername: r.requester_username,
          requesterEmail: r.requester_email,
          requesterAvatar: r.requester_avatar,
          role: r.role === 'viewer' ? 'viewer' : 'editor',
          publishGithub: r.publish_github ?? undefined,
          status: r.status,
          createdAt: new Date(r.created_at).toISOString(),
          decidedAt: r.decided_at ? new Date(r.decided_at).toISOString() : now,
          decidedBy: r.decided_by,
        };
        this.accessRequests.set(updated.id, updated);
        return updated;
      }
      return null;
    }

    const req = this.accessRequests.get(requestId);
    if (!req || req.workspaceId !== workspaceId) return null;
    req.status = decision;
    if (role) req.role = role;
    if (publishGithub !== undefined) req.publishGithub = publishGithub;
    req.decidedAt = now;
    req.decidedBy = decidedBy;
    this.saveLocalSnapshot();
    return req;
  }

  public async getAccessStatusForUser(workspaceId: string, userId: string): Promise<{
    status: 'owner' | AccessRequestStatus | 'none';
    role: 'owner' | 'editor' | 'viewer';
    request?: AccessRequestRecord;
  }> {
    const policy = await this.getWorkspacePolicy(workspaceId);
    if (policy && policy.ownerId === userId) {
      return { status: 'owner', role: 'owner' };
    }
    const list = await this.listAccessRequests(workspaceId);
    const latest = list.find((r) => r.requesterId === userId);
    if (!latest) {
      return { status: 'none', role: policy?.defaultRole || 'editor' };
    }
    return { status: latest.status, role: latest.role, request: latest };
  }

  public async getAllAclSnapshot(): Promise<{
    policies: WorkspacePolicyRecord[];
    approvedPairs: Array<{ workspaceId: string; userId: string; role: 'editor' | 'viewer'; memberKeyHash?: string | null; publishGithub?: boolean }>;
  }> {
    await this.init();
    if (this.pool) {
      const [pRes, aRes] = await Promise.all([
        this.pool.query(`SELECT * FROM codiwi_workspace_policies`),
        this.pool.query(`SELECT workspace_id, requester_id, role, member_key_hash, publish_github FROM codiwi_access_requests WHERE status = 'approved'`),
      ]);
      return {
        policies: pRes.rows.map((r: any) => ({
          workspaceId: r.workspace_id,
          ownerId: r.owner_id,
          ownerKeyHash: r.owner_key_hash,
          projectName: r.project_name,
          requireApproval: Boolean(r.require_approval),
          defaultRole: r.default_role === 'viewer' ? 'viewer' : 'editor',
          updatedAt: new Date(r.updated_at).toISOString(),
        })),
        approvedPairs: aRes.rows.map((r: any) => ({
          workspaceId: r.workspace_id,
          userId: r.requester_id,
          memberKeyHash: r.member_key_hash,
          role: r.role === 'viewer' ? 'viewer' : 'editor',
          publishGithub: r.publish_github ?? undefined,
        })),
      };
    }
    const approvedPairs: Array<{ workspaceId: string; userId: string; role: 'editor' | 'viewer'; memberKeyHash?: string | null; publishGithub?: boolean }> = [];
    for (const r of this.accessRequests.values()) {
      if (r.status === 'approved') {
        approvedPairs.push({ workspaceId: r.workspaceId, userId: r.requesterId, memberKeyHash: r.memberKeyHash, role: r.role === 'viewer' ? 'viewer' : 'editor', publishGithub: r.publishGithub });
      }
    }
    return {
      policies: Array.from(this.policies.values()),
      approvedPairs,
    };
  }

  private openSyncSqlite(): Promise<import('node:sqlite').DatabaseSync> {
    if (!this.syncSqlite) {
      this.syncSqlite = import('node:sqlite').then(({ DatabaseSync }) => {
        const filename = this.storageFilePath;
        if (!filename) throw new Error('Durable sync storage is unavailable.');
        fs.mkdirSync(path.dirname(filename), { recursive: true });
        const db = new DatabaseSync(filename + '.sync.sqlite');
        db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
        db.exec(`
          CREATE TABLE IF NOT EXISTS heads (workspace_id TEXT PRIMARY KEY, revision INTEGER NOT NULL);
          CREATE TABLE IF NOT EXISTS publish_review (workspace_id TEXT PRIMARY KEY, draft_revision INTEGER NOT NULL DEFAULT 0, reviewed_revision INTEGER NOT NULL DEFAULT 0);
          CREATE TABLE IF NOT EXISTS revisions (
            workspace_id TEXT NOT NULL, revision INTEGER NOT NULL, change_id TEXT NOT NULL,
            payload TEXT NOT NULL, created_ms INTEGER NOT NULL,
            PRIMARY KEY (workspace_id, revision), UNIQUE (workspace_id, change_id)
          );
          CREATE INDEX IF NOT EXISTS revision_expiry ON revisions (created_ms);
        `);
        return db;
      }).catch(error => { this.syncSqlite = undefined; throw error; });
    }
    return this.syncSqlite;
  }

  public async enablePublishingControls(workspace: string): Promise<void> {
    await this.init();
    if (this.pool) {
      await this.pool.query(`INSERT INTO codiwi_publish_review (workspace_id, draft_revision)
        VALUES ($1, COALESCE((SELECT revision FROM codiwi_sync_heads WHERE workspace_id = $1), 0)) ON CONFLICT DO NOTHING`, [workspace]);
    } else {
      (await this.openSyncSqlite()).prepare(`INSERT OR IGNORE INTO publish_review (workspace_id, draft_revision)
        VALUES (?, COALESCE((SELECT revision FROM heads WHERE workspace_id = ?), 0))`).run(workspace, workspace);
    }
  }

  public async getPublishingState(workspace: string): Promise<WorkspacePublishingState> {
    await this.init();
    if (this.getBackendMode() === 'memory') return { managed: false, revision: 0, draftRevision: 0, reviewedRevision: 0 };
    const sql = (review: string, heads: string, parameter: string) =>
      `SELECT r.workspace_id, r.draft_revision, r.reviewed_revision, h.revision
       FROM (SELECT CAST(${parameter} AS TEXT) AS workspace_id) w
       LEFT JOIN ${review} r ON r.workspace_id = w.workspace_id
       LEFT JOIN ${heads} h ON h.workspace_id = w.workspace_id`;
    const row = this.pool
      ? (await this.pool.query(sql('codiwi_publish_review', 'codiwi_sync_heads', '$1'), [workspace])).rows[0]
      : (await this.openSyncSqlite()).prepare(sql('publish_review', 'heads', '?')).get(workspace);
    return {
      managed: Boolean(row?.workspace_id),
      revision: Number(row?.revision ?? 0),
      draftRevision: Number(row?.draft_revision ?? 0),
      reviewedRevision: Number(row?.reviewed_revision ?? 0),
    };
  }

  public async confirmPublishingReview(workspace: string, revision: number): Promise<void> {
    await this.init();
    if (this.pool) {
      await this.pool.query('UPDATE codiwi_publish_review SET reviewed_revision = GREATEST(reviewed_revision, $2) WHERE workspace_id = $1 AND $2 <= (SELECT revision FROM codiwi_sync_heads WHERE workspace_id = $1)', [workspace, revision]);
    } else {
      (await this.openSyncSqlite()).prepare('UPDATE publish_review SET reviewed_revision = MAX(reviewed_revision, ?) WHERE workspace_id = ? AND ? <= (SELECT revision FROM heads WHERE workspace_id = ?)').run(revision, workspace, revision, workspace);
    }
  }

  public async storeSyncRevision(workspace: string, change: string, payload: string, reviewRequired = false, author?: string): Promise<number> {
    await this.init();
    const createdAt = Date.now();
    if (this.pool) {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('INSERT INTO codiwi_sync_heads VALUES ($1, 0) ON CONFLICT DO NOTHING', [workspace]);
        await client.query('SELECT revision FROM codiwi_sync_heads WHERE workspace_id = $1 FOR UPDATE', [workspace]);
        const existing = await client.query('SELECT revision FROM codiwi_sync_revisions WHERE workspace_id = $1 AND change_id = $2', [workspace, change]);
        const revision = existing.rows.length ? Number(existing.rows[0].revision) : Number((await client.query(
          'UPDATE codiwi_sync_heads SET revision = revision + 1 WHERE workspace_id = $1 RETURNING revision', [workspace]
        )).rows[0].revision);
        if (!existing.rows.length) {
          await client.query('INSERT INTO codiwi_sync_revisions VALUES ($1, $2, $3, $4, $5)', [workspace, revision, change, payload, createdAt]);
          if (author || reviewRequired) await client.query(`
            UPDATE codiwi_publish_review SET draft_revision = $2 WHERE workspace_id = $1
            AND ($3 OR NOT EXISTS (
              SELECT 1 FROM codiwi_workspace_policies WHERE workspace_id = $1 AND owner_id = $4
              UNION ALL
              SELECT 1 FROM codiwi_access_requests WHERE workspace_id = $1 AND requester_id = $4
                AND status = 'approved' AND role = 'editor' AND publish_github IS TRUE
            ))`, [workspace, revision, reviewRequired, author ?? null]);
          await client.query(`
            DELETE FROM codiwi_sync_revisions WHERE workspace_id = $1 AND revision IN (
              SELECT revision FROM (
                SELECT revision, SUM(octet_length(payload)) OVER (ORDER BY revision DESC) AS bytes
                FROM codiwi_sync_revisions WHERE workspace_id = $1
              ) AS recent WHERE revision <= $2 OR bytes > $3
            )
          `, [workspace, revision - SYNC_EVENT_LIMIT, SYNC_STORAGE_LIMIT]);
        }
        await client.query('COMMIT');
        return revision;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    }
    const db = await this.openSyncSqlite();
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = db.prepare('SELECT revision FROM revisions WHERE workspace_id = ? AND change_id = ?').get(workspace, change);
      const revision = existing ? Number(existing.revision) : Number(db.prepare(
        'INSERT INTO heads VALUES (?, 1) ON CONFLICT(workspace_id) DO UPDATE SET revision = revision + 1 RETURNING revision'
      ).get(workspace)!.revision);
      if (!existing) {
        db.prepare('INSERT INTO revisions VALUES (?, ?, ?, ?, ?)').run(workspace, revision, change, payload, createdAt);
        if (reviewRequired) db.prepare('UPDATE publish_review SET draft_revision = ? WHERE workspace_id = ?').run(revision, workspace);
        db.prepare(`
          DELETE FROM revisions WHERE workspace_id = ? AND revision IN (
            SELECT revision FROM (
              SELECT revision, SUM(octet_length(payload)) OVER (ORDER BY revision DESC) AS bytes
              FROM revisions WHERE workspace_id = ?
            ) WHERE revision <= ? OR bytes > ?
          )
        `).run(workspace, workspace, revision - SYNC_EVENT_LIMIT, SYNC_STORAGE_LIMIT);
      }
      db.exec('COMMIT');
      return revision;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  public async readSyncRevisions(workspace: string, after: number): Promise<{ oldest?: number; revisions: SyncRevision[] }> {
    const cutoff = Date.now() - SYNC_RETENTION_MS;
    const limit = 8;
    let rows: Array<{ revision: number | string; payload: string }>;
    let oldest: number | undefined;
    if (this.pool) {
      const result = await this.pool.query(`
        WITH active AS (
          SELECT revision, payload FROM codiwi_sync_revisions WHERE workspace_id = $1 AND created_ms >= $2
        ), floor AS (
          SELECT COALESCE(MIN(revision), (SELECT revision + 1 FROM codiwi_sync_heads WHERE workspace_id = $1)) AS oldest FROM active
        )
        SELECT floor.oldest, batch.revision, batch.payload FROM floor
        LEFT JOIN LATERAL (SELECT revision, payload FROM active WHERE revision > $3 ORDER BY revision LIMIT $4) AS batch ON TRUE
      `, [workspace, cutoff, after, limit]);
      oldest = result.rows[0]?.oldest == null ? undefined : Number(result.rows[0].oldest);
      rows = result.rows.filter(row => row.revision != null);
    } else {
      const db = await this.openSyncSqlite();
      const floor = db.prepare(
        'SELECT COALESCE(MIN(revision), (SELECT revision + 1 FROM heads WHERE workspace_id = ?)) AS oldest FROM revisions WHERE workspace_id = ? AND created_ms >= ?'
      ).get(workspace, workspace, cutoff);
      oldest = floor?.oldest == null ? undefined : Number(floor.oldest);
      rows = db.prepare(
        'SELECT revision, payload FROM revisions WHERE workspace_id = ? AND revision > ? AND created_ms >= ? ORDER BY revision LIMIT ?'
      ).all(workspace, after, cutoff, limit) as typeof rows;
    }
    return { oldest, revisions: rows.map(row => ({ revision: Number(row.revision), payload: row.payload })) };
  }

  public async pruneSyncRevisions(): Promise<void> {
    const cutoff = Date.now() - SYNC_RETENTION_MS;
    if (this.pool) {
      await this.pool.query('DELETE FROM codiwi_sync_revisions WHERE created_ms < $1', [cutoff]);
    } else if (this.storageFilePath) {
      (await this.openSyncSqlite()).prepare('DELETE FROM revisions WHERE created_ms < ?').run(cutoff);
    }
  }

  public async close(): Promise<void> {
    if (this.syncSqlite) (await this.syncSqlite).close();
    this.syncSqlite = undefined;
    if (this.pool) {
      await this.pool.end().catch(() => {});
      this.pool = null;
    }
  }

  private loadLocalSnapshot(): void {
    if (!this.storageFilePath || !fs.existsSync(this.storageFilePath)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.storageFilePath, 'utf-8')) as LocalDbSnapshot;
      for (const u of raw.users || []) this.users.set(u.userId, u);
      for (const i of raw.invites || []) this.invites.set(i.token, i);
      for (const p of raw.policies || []) this.policies.set(p.workspaceId, p);
      for (const a of raw.accessRequests || []) this.accessRequests.set(a.id, a);
      this.events = Array.isArray(raw.events) ? raw.events : [];
      if (Array.isArray(raw.desktopLaunches)) for (const launch of raw.desktopLaunches) this.desktopLaunches.set(launch.id, launch);
      if (Array.isArray(raw.desktopLaunchArchive)) for (const row of raw.desktopLaunchArchive) this.desktopLaunchArchive.set(launchDayKey(row), row);
      this.downloads = Array.isArray(raw.downloads) ? raw.downloads : [];
    } catch {
      // Ignore corrupt snapshot file on boot
    }
  }

  private saveLocalSnapshot(): void {
    if (!this.storageFilePath) return;
    try {
      const dir = path.dirname(this.storageFilePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const snapshot: LocalDbSnapshot = {
        users: Array.from(this.users.values()),
        invites: Array.from(this.invites.values()),
        policies: Array.from(this.policies.values()),
        accessRequests: Array.from(this.accessRequests.values()),
        events: this.events,
        desktopLaunches: [...this.desktopLaunches.values()],
        desktopLaunchArchive: [...this.desktopLaunchArchive.values()],
        downloads: this.downloads,
      };
      const temporaryFile = this.storageFilePath + '.tmp';
      fs.writeFileSync(temporaryFile, JSON.stringify(snapshot, null, 2), 'utf-8');
      fs.renameSync(temporaryFile, this.storageFilePath);
    } catch {
      // Ignore write failures in constrained environments
    }
  }
}

export function createDatabaseFromEnv(fallbackFile?: string): CodiwiDatabase {
  const connectionString = process.env.DATABASE_URL?.trim() || undefined;
  const schemaConnectionString = connectionString ? (process.env.DATABASE_URL_UNPOOLED?.trim() || undefined) : undefined;
  const storageFilePath = !connectionString ? (process.env.CODIWI_DB_FILE?.trim() || fallbackFile) : undefined;
  return new CodiwiDatabase({ connectionString, schemaConnectionString, storageFilePath });
}
