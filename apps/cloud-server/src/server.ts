import crypto from 'node:crypto';
import Fastify, { FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyWebsocket from '@fastify/websocket';
import { ServerConfig, loadServerConfig } from './config/index.js';
import { ConnectionService } from './services/connection.service.js';
import { WorkspaceRegistryService } from './services/workspace-registry.service.js';
import { PresenceService } from './services/presence.service.js';
import { EventRouterService } from './services/event-router.service.js';
import { PairingService } from './services/pairing.service.js';
import { FileLeaseService } from './services/file-lease.service.js';
import { ActivityService } from './services/activity.service.js';
import { ProjectContextEngine } from '@codesync/project-context';
import { AccessRequestRecord, CodiwiDatabase, WorkspacePolicyRecord, createDatabaseFromEnv } from '@codesync/database';
import { dashboardDay, registerAnalyticsDashboard } from './analytics/dashboard.js';

export interface CloudServerServices {
  connectionService: ConnectionService;
  workspaceRegistry: WorkspaceRegistryService;
  presenceService: PresenceService;
  eventRouter: EventRouterService;
  pairingService: PairingService;
  fileLeaseService: FileLeaseService;
  activityService: ActivityService;
  database: CodiwiDatabase;
}

export function buildServer(config?: Partial<ServerConfig> & { database?: CodiwiDatabase; storageFilePath?: string }): {
  app: FastifyInstance;
  services: CloudServerServices;
} {
  const finalConfig = { ...loadServerConfig(), ...config };
  const app = Fastify({ logger: false });

  app.addHook('onRequest', async (req, reply) => {
    reply.header('Access-Control-Allow-Origin', '*');
    reply.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    reply.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Admin-Key');
    if (req.method === 'OPTIONS') {
      return reply.code(204).send();
    }
  });

  app.register(fastifyWebsocket);

  const connectionService = new ConnectionService();
  const workspaceRegistry = new WorkspaceRegistryService();
  const presenceService = new PresenceService();
  const fileLeaseService = new FileLeaseService();
  const activityService = new ActivityService();
  const database = config?.database || createDatabaseFromEnv(config?.storageFilePath);

  // In-memory ACL cache synchronized with database for zero-latency WebSocket gating
  const policyCache = new Map<string, WorkspacePolicyRecord>();
  const approvedUsersCache = new Map<string, Map<string, { role: 'editor' | 'viewer'; keyHash?: string | null; publishGithub?: boolean }>>();
  function cacheApprovedRole(workspaceId: string, userId: string, role: 'editor' | 'viewer', keyHash?: string | null, publishGithub?: boolean): void {
    let members = approvedUsersCache.get(workspaceId);
    if (!members) {
      members = new Map();
      approvedUsersCache.set(workspaceId, members);
    }
    members.set(userId, { role, keyHash, publishGithub });
  }

  function keyHash(key: unknown): string | null {
    return typeof key === 'string' && /^[0-9a-f]{64}$/.test(key)
      ? crypto.createHash('sha256').update(key).digest('hex') : null;
  }

  function suppliedKeyHash(authorization?: string): string | null {
    return keyHash(authorization?.match(/^Bearer (.+)$/i)?.[1]);
  }

  function onlineUsers(): Set<string> {
    return connectionService.connectedUserIds(session => {
      const policy = session.workspaceId && policyCache.get(session.workspaceId);
      const device = keyHash(session.accessKey);
      if (!policy || !policy.ownerKeyHash || !device || !session.developerId) return false;
      return (policy.ownerId === session.developerId && policy.ownerKeyHash === device)
        || approvedUsersCache.get(policy.workspaceId)?.get(session.developerId)?.keyHash === device;
    });
  }
  registerAnalyticsDashboard(app, database, () => onlineUsers().size);

  let activityClock: ReturnType<typeof setInterval> | undefined;
  let activityDay = '';
  let recordingActivity = false;
  const recordedUsers = new Set<string>();
  async function recordOnlineActivity(): Promise<void> {
    if (recordingActivity) return;
    const today = dashboardDay();
    if (activityDay !== today) {
      activityDay = today;
      recordedUsers.clear();
    }
    const users = [...onlineUsers()].filter(user => !recordedUsers.has(user));
    if (!users.length) return;
    recordingActivity = true;
    try {
      await database.recordDailyWorkspaceActivity(today, users);
      for (const user of users) recordedUsers.add(user);
    } catch {
      // Retry new activity on the next tick without delaying file sync.
    } finally {
      recordingActivity = false;
    }
  }
  app.addHook('onReady', async () => {
    activityClock = setInterval(() => {
      connectionService.checkConnections();
      void recordOnlineActivity();
    }, 30000);
    activityClock.unref();
  });
  app.addHook('onClose', async () => {
    if (activityClock) clearInterval(activityClock);
  });

  function canManage(policy: WorkspacePolicyRecord | undefined, ownerId: unknown, authorization?: string): boolean {
    return Boolean(policy && policy.ownerId === ownerId
      && (!policy.ownerKeyHash || policy.ownerKeyHash === suppliedKeyHash(authorization)));
  }

  function publicPolicy(policy: WorkspacePolicyRecord | null) {
    if (!policy) return null;
    const { ownerKeyHash, ...visible } = policy;
    return visible;
  }

  function publicRequest(request: AccessRequestRecord) {
    const { memberKeyHash, inviteToken, requesterEmail, ...visible } = request;
    return visible;
  }

  app.addHook('onReady', async () => {
    const { policies, approvedPairs } = await database.getAllAclSnapshot();
    for (const policy of policies) policyCache.set(policy.workspaceId, policy);
    for (const pair of approvedPairs) cacheApprovedRole(pair.workspaceId, pair.userId, pair.role, pair.memberKeyHash, pair.publishGithub);
  });

  let syncPruneTimer: ReturnType<typeof setInterval> | undefined;
  app.addHook('onReady', async () => {
    if (database.getBackendMode() === 'memory') return;
    const prune = () => { void database.pruneSyncRevisions().catch(() => {}); };
    prune();
    syncPruneTimer = setInterval(prune, 60 * 60 * 1000);
    syncPruneTimer.unref();
  });
  app.addHook('onClose', async () => {
    if (syncPruneTimer) clearInterval(syncPruneTimer);
  });

  const eventRouter = new EventRouterService(
    workspaceRegistry,
    presenceService,
    fileLeaseService,
    activityService,
    (workspaceId: string, developerId: string, accessKey?: string) => {
      const policy = policyCache.get(workspaceId);
      const hash = keyHash(accessKey);
      if (policy?.ownerId === developerId && (!policy.ownerKeyHash || policy.ownerKeyHash === hash)) {
        return { allowed: true, role: 'editor', publishGithub: true, isOwner: true };
      }
      const member = approvedUsersCache.get(workspaceId)?.get(developerId);
      if (member && (!policy?.ownerKeyHash || (hash && member.keyHash === hash))) return { allowed: true, role: member.role, publishGithub: member.publishGithub === true };
      if ((!policy && !accessKey) || (policy && !policy.requireApproval && !policy.ownerKeyHash)) {
        return { allowed: true, role: policy?.defaultRole || 'editor' };
      }
      return {
        allowed: false,
        reason: 'Team leader approval is required before syncing this project.',
      };
    },
    {
      database,
      enabled: workspaceId => database.getBackendMode() !== 'memory' && Boolean(policyCache.get(workspaceId)?.ownerKeyHash),
    }
  );
  const pairingService = new PairingService();

  app.addHook('onClose', async () => {
    if (!config?.database) {
      await database.close();
    }
  });

  const services: CloudServerServices = {
    connectionService,
    workspaceRegistry,
    presenceService,
    eventRouter,
    pairingService,
    fileLeaseService,
    activityService,
    database,
  };

  app.get('/health', async () => {
    return { status: 'ok', database: database.getBackendMode() };
  });

  app.get('/info', async () => {
    return {
      name: 'codesync-cloud-server',
      version: '0.1.0',
      protocolVersion: '0.1.0',
      status: 'running',
    };
  });

  // --- GitHub OAuth Gateway (Cursor Architecture) ---

  app.get('/api/auth/github', async (req, reply) => {
    const clientId = process.env.GITHUB_CLIENT_ID;
    if (!clientId) {
      return reply.code(500).send({ error: 'GITHUB_CLIENT_ID is not configured on cloud server.' });
    }
    const host = req.headers.host || 'localhost:8080';
    const proto = (req.headers['x-forwarded-proto'] as string) || 'https';
    const redirectUri = encodeURIComponent(process.env.GITHUB_REDIRECT_URI || `${proto}://${host}/api/auth/callback`);
    const state = Math.random().toString(36).substring(2, 15);
    const githubUrl = `https://github.com/login/oauth/authorize?client_id=${clientId}&redirect_uri=${redirectUri}&scope=read:user%20user:email%20repo&state=${state}`;
    return reply.redirect(githubUrl);
  });

  app.get('/api/auth/callback', async (req, reply) => {
    const query = req.query as { code?: string; error?: string; error_description?: string };
    if (query.error) {
      reply.type('text/html');
      return reply.code(400).send(`<!DOCTYPE html><html><body style="background:#07090e;color:#ef4444;font-family:sans-serif;padding:3rem;text-align:center;"><h2>GitHub Authorization Denied</h2><p>${query.error_description || query.error}</p></body></html>`);
    }

    const code = query.code;
    if (!code) {
      reply.type('text/html');
      return reply.code(400).send(`<!DOCTYPE html><html><body style="background:#07090e;color:#ef4444;font-family:sans-serif;padding:3rem;text-align:center;"><h2>Missing Authorization Code</h2></body></html>`);
    }

    const clientId = process.env.GITHUB_CLIENT_ID;
    const clientSecret = process.env.GITHUB_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      reply.type('text/html');
      return reply.code(500).send(`<!DOCTYPE html><html><body style="background:#07090e;color:#ef4444;font-family:sans-serif;padding:3rem;text-align:center;"><h2>Cloud Server Error</h2><p>GITHUB_CLIENT_ID or GITHUB_CLIENT_SECRET not configured.</p></body></html>`);
    }

    try {
      const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'User-Agent': 'CodeSync-Cloud-Gateway/1.2.0',
        },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          code,
        }),
      });

      const tokenData = (await tokenRes.json()) as any;
      if (tokenData.error || !tokenData.access_token) {
        throw new Error(tokenData.error_description || tokenData.error || 'Failed exchanging authorization code');
      }

      const token = tokenData.access_token;
      let userLogin = 'developer';
      let avatarUrl = '';
      let githubId: string | null = null;
      let displayName = 'Developer';
      let email: string | null = null;

      try {
        const uRes = await fetch('https://api.github.com/user', {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github.v3+json',
            'User-Agent': 'CodeSync-Cloud-Gateway/1.2.0',
          },
        });
        if (uRes.ok) {
          const uData = (await uRes.json()) as any;
          userLogin = uData.login || userLogin;
          avatarUrl = uData.avatar_url || '';
          githubId = uData.id ? String(uData.id) : null;
          displayName = uData.name || userLogin;
          email = uData.email || null;
        }
      } catch {}

      try {
        const savedUser = await database.upsertUser({
          userId: githubId ? `gh_${githubId}` : `gh_${userLogin.toLowerCase()}`,
          githubId,
          githubUsername: userLogin,
          displayName,
          email,
          avatarUrl,
        });
        await database.trackEvent({
          eventName: 'github_oauth_login',
          userId: savedUser.userId,
          metadata: { githubUsername: userLogin },
        });
      } catch {}

      const deepLink = `codiwi://auth?token=${encodeURIComponent(token)}`;

      reply.type('text/html');
      return reply.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Codiwi — Authentication Complete</title>
  <style>
    body {
      background: #07090e;
      color: #f8fafc;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      margin: 0;
    }
    .card {
      background: rgba(13, 17, 28, 0.95);
      border: 1px solid rgba(255, 255, 255, 0.1);
      border-radius: 16px;
      padding: 3rem 2.5rem;
      text-align: center;
      max-width: 440px;
      box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.7);
    }
    .avatar {
      width: 72px;
      height: 72px;
      border-radius: 50%;
      margin: 0 auto 1.25rem;
      border: 3px solid #34d399;
      display: block;
    }
    h2 {
      margin: 0 0 0.5rem;
      font-size: 1.4rem;
      color: #38bdf8;
    }
    p {
      color: #94a3b8;
      font-size: 0.95rem;
      line-height: 1.5;
      margin: 0 0 1.5rem;
    }
    .btn {
      display: inline-block;
      background: #0284c7;
      color: #ffffff;
      padding: 0.75rem 1.5rem;
      border-radius: 8px;
      text-decoration: none;
      font-weight: 600;
      font-size: 0.95rem;
      transition: background 0.2s;
    }
    .btn:hover {
      background: #0369a1;
    }
    .hint {
      margin-top: 1.25rem;
      font-size: 0.8rem;
      color: #64748b;
    }
  </style>
</head>
<body>
  <div class="card">
    \${avatarUrl ? \`<img class="avatar" src="\${avatarUrl}" alt="\${userLogin}" />\` : ''}
    <h2>✓ Authenticated as @\${userLogin}</h2>
    <p>Launching Codiwi Desktop to complete pairing and repository synchronization...</p>
    <a href="\${deepLink}" class="btn" id="openBtn">Open Codiwi Desktop</a>
    <div class="hint">A browser prompt may appear asking to open CodeSync. If nothing happens, click the button above.</div>
  </div>
  <script>
    window.location.href = "\${deepLink}";
    setTimeout(function() {
      if (window.opener) {
        window.close();
      }
    }, 4000);
  </script>
</body>
</html>`);
    } catch (err: any) {
      reply.type('text/html');
      return reply.code(500).send(`<!DOCTYPE html><html><body style="background:#07090e;color:#ef4444;font-family:sans-serif;padding:3rem;text-align:center;"><h2>OAuth Exchange Failed</h2><p>\${err.message}</p></body></html>`);
    }
  });

  // --- Workspaces & Pairing API Endpoints ---

  app.post('/api/workspaces', async (req, reply) => {
    const { name, developerId } = (req.body || {}) as { name?: string; developerId?: string };
    if (!name || !developerId) {
      return reply.code(400).send({ error: 'name and developerId are required' });
    }
    const workspace = pairingService.createWorkspace(name, developerId);
    return reply.code(201).send(workspace);
  });

  app.get('/api/workspaces/:workspaceId', async (req, reply) => {
    const { workspaceId } = req.params as { workspaceId: string };
    const workspace = pairingService.getWorkspace(workspaceId);
    if (!workspace) {
      return reply.code(404).send({ error: 'Workspace not found' });
    }
    return reply.send(workspace);
  });

  app.post('/api/pairing/request', async (req, reply) => {
    const { workspaceId, developerId, ttlMs } = (req.body || {}) as {
      workspaceId?: string;
      developerId?: string;
      ttlMs?: number;
    };
    if (!workspaceId || !developerId) {
      return reply.code(400).send({ error: 'workspaceId and developerId are required' });
    }
    try {
      const pairingToken = pairingService.createPairingRequest(workspaceId, developerId, ttlMs);
      return reply.code(201).send(pairingToken);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return reply.code(400).send({ error: msg });
    }
  });

  app.get('/api/pairing/status/:token', async (req, reply) => {
    const { token } = req.params as { token: string };
    const status = pairingService.getPairingStatus(token);
    if (!status) {
      return reply.code(404).send({ error: 'Pairing token not found' });
    }
    return reply.send(status);
  });

  app.post('/api/pairing/exchange', async (req, reply) => {
    const { pairingToken, machineId, machineName } = (req.body || {}) as {
      pairingToken?: string;
      machineId?: string;
      machineName?: string;
    };
    if (!pairingToken || !machineId) {
      return reply.code(400).send({ error: 'pairingToken and machineId are required' });
    }
    try {
      const result = pairingService.claimPairingToken(pairingToken, machineId, machineName);
      return reply.send(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return reply.code(400).send({ error: msg });
    }
  });

  app.post('/api/invites/create', async (req, reply) => {
    const { workspaceId } = (req.body || {}) as { workspaceId?: string };
    if (!workspaceId) {
      return reply.code(400).send({ error: 'workspaceId is required' });
    }
    const workspace = pairingService.getWorkspace(workspaceId);
    if (!workspace) {
      return reply.code(404).send({ error: 'Workspace not found' });
    }
    return reply.send({ inviteCode: workspace.inviteCode, workspaceId });
  });

  app.post('/api/invites/accept', async (req, reply) => {
    const { inviteCode, developerId, environment } = (req.body || {}) as {
      inviteCode?: string;
      developerId?: string;
      environment?: string;
    };
    if (!inviteCode || !developerId) {
      return reply.code(400).send({ error: 'inviteCode and developerId are required' });
    }
    try {
      const workspace = pairingService.acceptInvite(inviteCode, developerId, environment);
      return reply.send(workspace);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return reply.code(400).send({ error: msg });
    }
  });

  // --- File Lease REST API Endpoints ---

  app.post('/api/leases/acquire', async (req, reply) => {
    const body = (req.body || {}) as any;
    if (!body.workspaceId || !body.filePath || !body.ownerId) {
      return reply.code(400).send({ error: 'workspaceId, filePath, and ownerId are required' });
    }
    try {
      const result = fileLeaseService.acquireLease({
        workspaceId: body.workspaceId,
        filePath: body.filePath,
        ownerId: body.ownerId,
        ownerType: body.ownerType || 'human',
        providerId: body.providerId,
        taskId: body.taskId,
        worktreeId: body.worktreeId,
        ttlMs: body.ttlMs,
      });

      if (result.status === 'acquired') {
        const payload = JSON.stringify({
          type: 'file:lease:acquired',
          workspaceId: body.workspaceId,
          lease: result.lease,
          timestamp: new Date().toISOString(),
        });
        workspaceRegistry.broadcastToWorkspace(body.workspaceId, payload);

        eventRouter.recordAndBroadcastActivity({
          workspaceId: body.workspaceId,
          type: 'file:lease:acquired',
          actor: { id: result.lease.ownerId, displayName: result.lease.ownerId, type: result.lease.ownerType },
          providerId: result.lease.providerId,
          taskId: result.lease.taskId,
          filePath: result.lease.filePath,
          message: `${result.lease.providerId || 'Participant'} acquired lease on ${result.lease.filePath}${result.lease.worktreeId ? ` (worktree: ${result.lease.worktreeId})` : ''}`,
          severity: 'info',
        });

        return reply.code(200).send(result);
      } else {
        const payload = JSON.stringify({
          type: 'file:lease:conflict',
          workspaceId: body.workspaceId,
          requestedFilePath: body.filePath,
          requestingOwnerId: body.ownerId,
          existingLease: result.existingLease,
          conflictLevel: result.conflictLevel,
          worktreeId: result.worktreeId,
          timestamp: new Date().toISOString(),
        });
        workspaceRegistry.broadcastToWorkspace(body.workspaceId, payload);

        const isIsolated = result.conflictLevel === 'ISOLATED_WORKTREE';
        const msg = isIsolated
          ? `🟡 Potential merge conflict later: ${body.providerId || 'Agent'} and ${result.existingLease.providerId || 'Owner'} editing ${body.filePath} in separate worktrees`
          : `⚠️ Collision: ${body.providerId || 'Agent'} and ${result.existingLease.providerId || 'Owner'} working on ${body.filePath}`;

        eventRouter.recordAndBroadcastActivity({
          workspaceId: body.workspaceId,
          type: 'file:collision',
          actor: { id: body.ownerId, displayName: body.ownerId, type: body.ownerType || 'human' },
          providerId: body.providerId,
          filePath: body.filePath,
          message: msg,
          severity: isIsolated ? 'info' : 'warning',
        });

        return reply.code(409).send(result);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return reply.code(400).send({ error: msg });
    }
  });

  app.post('/api/leases/heartbeat', async (req, reply) => {
    const { workspaceId, leaseId, ownerId, ttlMs } = (req.body || {}) as any;
    if (!workspaceId || !leaseId || !ownerId) {
      return reply.code(400).send({ error: 'workspaceId, leaseId, and ownerId are required' });
    }
    const lease = fileLeaseService.heartbeatLease(workspaceId, leaseId, ownerId, ttlMs);
    if (!lease) {
      return reply.code(404).send({ error: 'Active lease not found or expired' });
    }
    const payload = JSON.stringify({
      type: 'file:lease:heartbeat',
      workspaceId,
      leaseId,
      ownerId,
      timestamp: new Date().toISOString(),
    });
    workspaceRegistry.broadcastToWorkspace(workspaceId, payload);
    // Note: Heartbeats do NOT record activity spam
    return reply.send({ success: true, lease });
  });

  app.post('/api/leases/release', async (req, reply) => {
    const { workspaceId, leaseId, ownerId } = (req.body || {}) as any;
    if (!workspaceId || !leaseId || !ownerId) {
      return reply.code(400).send({ error: 'workspaceId, leaseId, and ownerId are required' });
    }
    const lease = fileLeaseService.releaseLease(workspaceId, leaseId, ownerId);
    if (!lease) {
      return reply.code(404).send({ error: 'Lease not found or unauthorized' });
    }
    const payload = JSON.stringify({
      type: 'file:lease:released',
      workspaceId,
      leaseId,
      filePath: lease.filePath,
      ownerId,
      timestamp: new Date().toISOString(),
    });
    workspaceRegistry.broadcastToWorkspace(workspaceId, payload);

    eventRouter.recordAndBroadcastActivity({
      workspaceId,
      type: 'file:lease:released',
      actor: { id: ownerId, displayName: ownerId, type: 'human' },
      filePath: lease.filePath,
      message: `Released lease on ${lease.filePath}`,
      severity: 'info',
    });

    return reply.send({ success: true, lease });
  });

  app.get('/api/leases/:workspaceId', async (req, reply) => {
    const { workspaceId } = req.params as { workspaceId: string };
    const leases = fileLeaseService.getActiveLeases(workspaceId);
    return reply.send({ leases });
  });

  // --- Activity Feed API Endpoints ---

  app.get('/api/workspaces/:workspaceId/activities', async (req, reply) => {
    const { workspaceId } = req.params as { workspaceId: string };
    const { filter, limit } = (req.query || {}) as { filter?: string; limit?: string };
    const limitNum = limit ? parseInt(limit, 10) : 50;
    const activities = activityService.getRecentActivities(workspaceId, filter, limitNum);
    return reply.send({ activities });
  });

  // --- Project Context Engine API Endpoints ---

  app.get('/api/workspaces/:workspaceId/context', async (req, reply) => {
    const { workspaceId } = req.params as { workspaceId: string };
    const workspace = pairingService.getWorkspace(workspaceId);
    const engine = new ProjectContextEngine(workspaceId, workspace?.name || 'CodeSync Project');

    const activePresences = presenceService.getWorkspacePresence(workspaceId);
    engine.updateConnectedAgents(
      activePresences.map((p) => ({
        developerId: p.developerId,
        displayName: p.developerName || p.developerId,
        providerId: p.providerId,
        isConnected: p.isOnline,
      }))
    );

    const activeLeases = fileLeaseService.getActiveLeases(workspaceId);
    engine.updateLeases(activeLeases);

    const depActivities = activityService.getRecentActivities(workspaceId, 'conflicts', 10);
    const lastDepActivity = depActivities.find((a) => a.type === 'dependency:changed');
    if (lastDepActivity) {
      engine.updateDependencyState({
        dependencyDriftDetected: true,
        summaryMessage: lastDepActivity.message,
        lastDependencyChangeAt: lastDepActivity.timestamp,
      });
    }

    const snapshot = engine.getSnapshot();
    return reply.send(snapshot);
  });

  app.post('/api/workspaces/:workspaceId/dependency-drift/acknowledge', async (req, reply) => {
    const { workspaceId } = req.params as { workspaceId: string };
    return reply.send({ success: true, workspaceId, dependencyDriftDetected: false });
  });

  // --- Users, Persistent Invites & Product Analytics Endpoints ---

  app.post('/api/users/upsert', async (req, reply) => {
    try {
      const body = (req.body || {}) as {
        userId?: string;
        githubId?: string;
        githubUsername?: string;
        displayName?: string;
        email?: string;
        avatarUrl?: string;
        os?: string;
        appVersion?: string;
      };
      const user = await database.upsertUser(body);
      return reply.send({ success: true, user });
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  app.post('/api/invites', async (req, reply) => {
    try {
      const body = (req.body || {}) as any;
      if (!body.token || !body.workspaceId || !body.projectId || !body.projectName || !body.creatorId) {
        return reply.code(400).send({ error: 'token, workspaceId, projectId, projectName, creatorId are required' });
      }
      const policy = policyCache.get(String(body.workspaceId));
      if (!canManage(policy, body.creatorId, req.headers.authorization)) {
        return reply.code(403).send({ error: 'Only the project leader can create invite links.' });
      }
      const saved = await database.saveInvite({
        token: String(body.token),
        workspaceId: String(body.workspaceId),
        projectId: String(body.projectId),
        projectName: String(body.projectName),
        githubRepo: body.githubRepo || null,
        creatorId: String(body.creatorId),
        creatorName: String(body.creatorName || body.creatorId),
        relayUrl: body.relayUrl || null,
        maxUses: Number(body.maxUses || 10),
        usedCount: Number(body.usedCount || 0),
        status: body.status || 'active',
        expiresAt: body.expiresAt || new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        createdAt: body.createdAt || new Date().toISOString(),
      });
      await database.trackEvent({
        eventName: 'invite_created',
        userId: saved.creatorId,
        workspaceId: saved.workspaceId,
        metadata: { projectName: saved.projectName },
      });
      return reply.send({ success: true, invite: saved });
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  app.get('/api/invites/:token', async (req, reply) => {
    const { token } = req.params as { token: string };
    const invite = await database.getInvite(token);
    if (!invite) {
      return reply.code(404).send({ error: 'Invite not found' });
    }
    if (new Date(invite.expiresAt).getTime() < Date.now()) {
      return reply.code(410).send({ error: 'Invite expired', invite });
    }
    return reply.send({ success: true, invite });
  });

  app.post('/api/invites/:token/redeem', async (req, reply) => {
    const { token } = req.params as { token: string };
    const { userId, os } = (req.body || {}) as { userId?: string; os?: string };
    const result = await database.redeemInvite(token);
    if (!result.valid || !result.invite) {
      return reply.code(400).send({ error: result.reason || 'Invalid invite' });
    }
    await database.trackEvent({
      eventName: 'invite_redeemed',
      userId: userId || null,
      workspaceId: result.invite.workspaceId,
      os: os || null,
      metadata: { token },
    });
    return reply.send({ success: true, invite: result.invite });
  });

  // --- Workspace Security Policy & Leader Approval Workflow ---

  app.post('/api/workspaces/:workspaceId/policy', async (req, reply) => {
    const { workspaceId } = req.params as { workspaceId: string };
    const body = (req.body || {}) as {
      ownerId?: string;
      projectName?: string;
      requireApproval?: boolean;
      defaultRole?: 'editor' | 'viewer';
    };
    const existing = await database.getWorkspacePolicy(workspaceId);
    if (existing && !canManage(existing, body.ownerId, req.headers.authorization)) {
      return reply.code(403).send({ error: 'Only the project leader can change approval settings.' });
    }
    const ownerId = existing?.ownerId || body.ownerId || '';
    if (!ownerId) {
      return reply.code(400).send({ error: 'ownerId is required' });
    }
    const saved = await database.setWorkspacePolicy({
      workspaceId,
      ownerId,
      ownerKeyHash: existing ? existing.ownerKeyHash : suppliedKeyHash(req.headers.authorization),
      projectName: body.projectName ?? existing?.projectName ?? null,
      requireApproval: body.requireApproval !== undefined ? Boolean(body.requireApproval) : (existing?.requireApproval ?? true),
      defaultRole: body.defaultRole || existing?.defaultRole || 'editor',
    }).catch(error => {
      if (error instanceof Error && error.message === 'Workspace ownership does not match.') return null;
      throw error;
    });
    if (!saved) return reply.code(403).send({ error: 'Only the project leader can change approval settings.' });
    policyCache.set(workspaceId, saved);
    return reply.send({ success: true, policy: publicPolicy(saved) });
  });

  app.get('/api/workspaces/:workspaceId/policy', async (req, reply) => {
    const { workspaceId } = req.params as { workspaceId: string };
    const policy = policyCache.get(workspaceId) || (await database.getWorkspacePolicy(workspaceId));
    return reply.send({ success: true, policy: publicPolicy(policy) });
  });

  app.post('/api/workspaces/:workspaceId/invites/revoke-all', async (req, reply) => {
    const { workspaceId } = req.params as { workspaceId: string };
    const { ownerId } = (req.body || {}) as { ownerId?: string };
    if (!canManage(policyCache.get(workspaceId), ownerId, req.headers.authorization)) {
      return reply.code(403).send({ error: 'Only the project leader can revoke invite links.' });
    }
    const revokedCount = await database.revokeWorkspaceInvites(workspaceId);
    await database.trackEvent({
      eventName: 'invites_revoked',
      workspaceId,
      metadata: { revokedCount },
    });
    return reply.send({ success: true, revokedCount });
  });

  app.post('/api/workspaces/:workspaceId/join-request', async (req, reply) => {
    const { workspaceId } = req.params as { workspaceId: string };
    const body = (req.body || {}) as {
      inviteToken?: string;
      projectId?: string;
      userId?: string;
      displayName?: string;
      githubUsername?: string;
      email?: string;
      avatarUrl?: string;
      requestedRole?: 'editor' | 'viewer';
    };
    if (!body.userId) {
      return reply.code(400).send({ error: 'userId is required' });
    }

    const inviteRecord = body.inviteToken ? await database.getInvite(body.inviteToken) : null;
    if (!inviteRecord || inviteRecord.workspaceId !== workspaceId || inviteRecord.status !== 'active') {
      return reply.code(403).send({ error: 'This invite link is invalid or has been revoked.' });
    }
    if (new Date(inviteRecord.expiresAt).getTime() < Date.now()) {
      return reply.code(410).send({ error: 'This invite link has expired.' });
    }

    const policy = policyCache.get(workspaceId) || (await database.getWorkspacePolicy(workspaceId));
    if (policy) policyCache.set(workspaceId, policy);

    const memberKeyHash = suppliedKeyHash(req.headers.authorization);
    if (policy?.ownerKeyHash && !memberKeyHash) {
      return reply.code(403).send({ error: 'Update Codiwi before joining this project.' });
    }
    const isOwner = canManage(policy || undefined, body.userId, req.headers.authorization);
    if (policy?.ownerId === body.userId && !isOwner) {
      return reply.code(403).send({ error: 'This project already has a leader.' });
    }
    const requiresApproval = policy ? policy.requireApproval : true;
    const autoApprove = isOwner || !requiresApproval;

    const request = await database.createOrGetAccessRequest({
      workspaceId,
      projectId: inviteRecord.projectId,
      inviteToken: body.inviteToken || null,
      requesterId: body.userId,
      memberKeyHash,
      requesterName: body.displayName || body.githubUsername || 'Collaborator',
      requesterUsername: body.githubUsername || null,
      requesterEmail: body.email || null,
      requesterAvatar: body.avatarUrl || null,
      requestedRole: policy?.defaultRole || inviteRecord?.defaultRole || 'editor',
      autoApprove,
    });

    if (request.memberKeyHash && request.memberKeyHash !== memberKeyHash) {
      return reply.code(403).send({ error: 'This account already requested access from another device.' });
    }
    if (request.status === 'approved') {
      cacheApprovedRole(workspaceId, body.userId, request.role, request.memberKeyHash, request.publishGithub);
    } else if (request.status === 'pending') {
      workspaceRegistry.broadcastToWorkspace(
        workspaceId,
        JSON.stringify({
          type: 'access:request',
          workspaceId,
          request: publicRequest(request),
          timestamp: new Date().toISOString(),
        })
      );
    }

    await database.trackEvent({
      eventName: request.status === 'approved' ? 'access_auto_approved' : 'access_requested',
      userId: body.userId,
      workspaceId,
      metadata: { status: request.status },
    });

    return reply.send({
      success: true, status: request.status, request: publicRequest(request),
      project: { projectId: inviteRecord.projectId, projectName: inviteRecord.projectName, githubRepo: inviteRecord.githubRepo },
      workspaceKeyRequired: Boolean(policy?.ownerKeyHash),
    });
  });

  app.get('/api/workspaces/:workspaceId/access-requests', async (req, reply) => {
    const { workspaceId } = req.params as { workspaceId: string };
    const policy = policyCache.get(workspaceId) || (await database.getWorkspacePolicy(workspaceId));
    const { ownerId } = req.query as { ownerId?: string };
    if (policy?.ownerKeyHash && !canManage(policy, ownerId, req.headers.authorization)) {
      return reply.code(403).send({ error: 'Only the project leader can view access requests.' });
    }
    const requests = await database.listAccessRequests(workspaceId);
    const pendingCount = requests.filter((r) => r.status === 'pending').length;
    return reply.send({
      success: true,
      requests: requests.map(publicRequest),
      pendingCount,
      requireApproval: policy ? policy.requireApproval : true,
    });
  });

  app.get('/api/workspaces/:workspaceId/access-status', async (req, reply) => {
    const { workspaceId } = req.params as { workspaceId: string };
    const query = req.query as { userId?: string };
    if (!query.userId) {
      return reply.code(400).send({ error: 'userId query param is required' });
    }
    const status = await database.getAccessStatusForUser(workspaceId, query.userId);
    const policy = policyCache.get(workspaceId);
    if (policy?.ownerKeyHash) {
      const expected = status.status === 'owner' ? policy.ownerKeyHash : status.request?.memberKeyHash;
      if (!expected || expected !== suppliedKeyHash(req.headers.authorization)) {
        return reply.code(403).send({ error: 'Your access request could not be verified.' });
      }
    }
    if (status.status === 'approved') {
      if (!req.headers['x-codiwi-publishing'] && (await database.getPublishingState(workspaceId)).managed) {
        return reply.code(426).send({ error: 'Update Codiwi to use this project’s publishing permissions.' });
      }
      cacheApprovedRole(workspaceId, query.userId, status.role === 'viewer' ? 'viewer' : 'editor', status.request?.memberKeyHash, status.request?.publishGithub);
    }
    return reply.send({ success: true, ...status, request: status.request && publicRequest(status.request) });
  });

  app.get('/api/workspaces/:workspaceId/members', async (req, reply) => {
    const { workspaceId } = req.params as { workspaceId: string };
    const { userId } = req.query as { userId?: string };
    const policy = policyCache.get(workspaceId) ?? await database.getWorkspacePolicy(workspaceId);
    const key = suppliedKeyHash(req.headers.authorization);
    const member = userId ? approvedUsersCache.get(workspaceId)?.get(userId) : undefined;
    if (!policy || !key || !(policy.ownerId === userId && policy.ownerKeyHash === key || member?.keyHash === key)) {
      return reply.code(403).send({ error: 'Workspace membership could not be verified.' });
    }
    const requests = await database.listAccessRequests(workspaceId);
    const ownerName = policy.ownerId?.startsWith('usr_gh_') ? policy.ownerId.slice(7) : 'Project leader';
    return reply.send({ success: true, members: [
      { requesterId: policy.ownerId, requesterName: ownerName, role: 'leader' },
      ...requests.filter(request => request.status === 'approved').map(request => ({
        requesterId: request.requesterId, requesterName: request.requesterName, requesterUsername: request.requesterUsername, role: request.role, publishGithub: request.publishGithub,
      })),
    ] });
  });

  app.get('/api/workspaces/:workspaceId/publishing', async (req, reply) => {
    const { workspaceId } = req.params as { workspaceId: string };
    const { userId } = req.query as { userId?: string };
    const policy = await database.getWorkspacePolicy(workspaceId);
    const key = suppliedKeyHash(req.headers.authorization);
    const status = userId && key ? await database.getAccessStatusForUser(workspaceId, userId) : null;
    const owner = Boolean(status?.status === 'owner' && policy?.ownerKeyHash && policy.ownerKeyHash === key);
    const member = status?.status === 'approved' && status.request?.memberKeyHash === key;
    if (!owner && !member) return reply.code(403).send({ error: 'Workspace access could not be verified.' });
    const state = await database.getPublishingState(workspaceId);
    const allowed = owner || (status?.role === 'editor' && (!state.managed || status.request?.publishGithub === true));
    return reply.send({ ...state, allowed });
  });

  app.post('/api/workspaces/:workspaceId/publishing/reviewed', async (req, reply) => {
    const { workspaceId } = req.params as { workspaceId: string };
    const { ownerId, revision } = (req.body || {}) as { ownerId?: string; revision?: number };
    if (!canManage(policyCache.get(workspaceId), ownerId, req.headers.authorization) || !suppliedKeyHash(req.headers.authorization)) {
      return reply.code(403).send({ error: 'Only the project leader can approve publishing.' });
    }
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision <= 0) {
      return reply.code(400).send({ error: 'A valid workspace revision is required.' });
    }
    await database.confirmPublishingReview(workspaceId, revision);
    return reply.send({ success: true });
  });

  async function decideWorkspaceAccess(req: FastifyRequest, reply: FastifyReply) {
    const { workspaceId, requestId } = req.params as { workspaceId: string; requestId: string };
    const body = (req.body || {}) as {
      decision?: 'approved' | 'rejected' | 'revoked';
      decidedBy?: string;
      role?: 'editor' | 'viewer';
      publishGithub?: boolean;
    };
    const decision = body.decision;
    if (req.routeOptions.url?.endsWith('/publishing-decision') && typeof body.publishGithub !== 'boolean') {
      return reply.code(400).send({ error: 'A GitHub publishing permission is required.' });
    }
    if (!decision || !['approved', 'rejected', 'revoked'].includes(decision)) {
      return reply.code(400).send({ error: 'decision must be approved, rejected, or revoked' });
    }

    const policy = policyCache.get(workspaceId);
    if (!canManage(policy, body.decidedBy, req.headers.authorization)) {
      return reply.code(403).send({ error: 'Only the project leader can decide access requests.' });
    }
    if (body.role !== undefined && body.role !== 'editor' && body.role !== 'viewer') {
      return reply.code(400).send({ error: 'Invalid teammate role.' });
    }
    if (body.publishGithub !== undefined) {
      if (typeof body.publishGithub !== 'boolean' || decision !== 'approved' || body.role !== 'editor') {
        return reply.code(400).send({ error: 'Choose a publishing permission for an approved editor.' });
      }
      if (!policy?.ownerKeyHash || database.getBackendMode() === 'memory') {
        return reply.code(409).send({ error: 'Publishing permissions require a secured workspace and durable relay storage.' });
      }
      if (!(await database.listAccessRequests(workspaceId)).some(request => request.id === requestId)) {
        return reply.code(404).send({ error: 'Access request not found.' });
      }
      await database.enablePublishingControls(workspaceId);
    }
    const updated = await database.decideAccessRequest(
      workspaceId,
      requestId,
      decision,
      body.decidedBy || 'team_leader',
      body.role,
      body.role === 'viewer' || decision !== 'approved' ? false : body.publishGithub
    );
    if (!updated) {
      return reply.code(404).send({ error: 'Access request not found' });
    }

    if (decision === 'approved') {
      cacheApprovedRole(workspaceId, updated.requesterId, updated.role, updated.memberKeyHash, updated.publishGithub);
    } else {
      approvedUsersCache.get(workspaceId)?.delete(updated.requesterId);
      workspaceRegistry.kickDeveloper(workspaceId, updated.requesterId, `Access ${decision} by team leader`);
      presenceService.removePresence(workspaceId, updated.requesterId);
    }

    workspaceRegistry.broadcastToWorkspace(
      workspaceId,
      JSON.stringify({
        type: 'access:decision',
        workspaceId,
        requestId: updated.id,
        requesterId: updated.requesterId,
        decision,
        role: updated.role,
        publishGithub: updated.publishGithub,
        timestamp: new Date().toISOString(),
      })
    );

    await database.trackEvent({
      eventName: `access_${decision}`,
      userId: updated.requesterId,
      workspaceId,
      metadata: { decidedBy: body.decidedBy || 'team_leader', role: updated.role },
    });

    return reply.send({ success: true, request: publicRequest(updated) });
  }
  app.post('/api/workspaces/:workspaceId/access-requests/:requestId/decide', decideWorkspaceAccess);
  app.post('/api/workspaces/:workspaceId/access-requests/:requestId/publishing-decision', decideWorkspaceAccess);

  app.post('/api/analytics/event', async (req, reply) => {
    try {
      const body = (req.body || {}) as {
        eventName?: string;
        userId?: string;
        workspaceId?: string;
        os?: string;
        appVersion?: string;
        metadata?: Record<string, any>;
      };
      if (!body.eventName) {
        return reply.code(400).send({ error: 'eventName is required' });
      }
      const event = await database.trackEvent({
        eventName: body.eventName,
        userId: body.userId,
        workspaceId: body.workspaceId,
        os: body.os,
        appVersion: body.appVersion,
        metadata: body.metadata,
      });
      return reply.send({ success: true, event });
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  app.get('/download/:platform', async (req, reply) => {
    const { platform } = req.params as { platform: string };
    const query = req.query as { format?: string; version?: string; ref?: string };
    const normalized =
      platform === 'win' || platform === 'windows'
        ? 'windows'
        : platform === 'mac' || platform === 'macos' || platform === 'darwin'
          ? 'macos'
          : platform === 'linux'
            ? 'linux'
            : 'unknown';

    await database.trackDownload({
      platform: normalized,
      version: query.version || process.env.CODIWI_LATEST_VERSION || '0.1.1',
      referrer: query.ref || (req.headers.referer as string) || null,
      userAgent: (req.headers['user-agent'] as string) || null,
      rawIp: req.ip || null,
    });

    const targetUrl =
      normalized === 'windows'
        ? process.env.WIN_DOWNLOAD_URL || 'https://github.com/hiteshkasalya/codiwiapp/releases/latest/download/Codiwi-Setup.exe'
        : normalized === 'macos'
          ? process.env.MAC_DOWNLOAD_URL || 'https://github.com/hiteshkasalya/codiwiapp/releases/latest/download/Codiwi.dmg'
          : process.env.RELEASE_DOWNLOAD_URL || 'https://github.com/hiteshkasalya/codiwiapp/releases/latest';

    if (query.format === 'json') {
      return reply.send({ success: true, platform: normalized, url: targetUrl });
    }
    return reply.redirect(targetUrl);
  });

  // --- WebSocket Endpoint ---

  app.register(async (fastify) => {
    fastify.get('/ws', { websocket: true }, (socket /* WebSocket */, req) => {
      const session = connectionService.createSession(socket as any);

      socket.on('message', (message: Buffer | string) => {
        const rawStr = message.toString();
        const joining = !session.workspaceId;
        eventRouter.handleIncomingMessage(session, rawStr);
        if (joining && session.workspaceId) void recordOnlineActivity();
      });

      socket.on('close', () => {
        eventRouter.handleDisconnect(session);
        connectionService.removeSession(session.sessionId);
      });

      socket.on('error', (err) => {
        eventRouter.handleDisconnect(session);
        connectionService.removeSession(session.sessionId);
      });
    });
  });

  return { app, services };
}

export async function startCloudServer(config?: Partial<ServerConfig>): Promise<FastifyInstance> {
  const { app } = buildServer(config);
  const finalConfig = { ...loadServerConfig(), ...config };

  await app.listen({ host: finalConfig.host, port: finalConfig.port });
  console.log(`[INFO] CodeSync Cloud Server running on http://${finalConfig.host}:${finalConfig.port}`);
  return app;
}
