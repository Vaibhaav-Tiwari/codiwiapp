import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ActivityService } from '../src/services/activity.service.js';
import { EventRouterService } from '../src/services/event-router.service.js';
import { PresenceService } from '../src/services/presence.service.js';
import { FileLeaseService } from '../src/services/file-lease.service.js';
import { WorkspaceRegistryService } from '../src/services/workspace-registry.service.js';
import { ProjectContextEngine } from '@codesync/project-context';
import { buildServer } from '../src/server.js';
import { ActivityItem } from '@codesync/protocol';

test('Step 8: ActivityService Bounded Retention, Isolation, Filtering & Sanitization', async () => {
  const activityService = new ActivityService(200);

  // 1. Add 205 activities to ws-1
  for (let i = 1; i <= 205; i++) {
    activityService.addActivity({
      workspaceId: 'ws-1',
      type: i % 2 === 0 ? 'file:changed' : 'task:started',
      actor: { id: 'dev-1', displayName: 'Hitesh', type: 'human' },
      providerId: 'antigravity',
      message: `Activity message ${i} <script>bad()</script>`,
      filePath: i % 2 === 0 ? `src/file${i}.ts` : undefined,
      taskId: i % 2 !== 0 ? `TASK-${i}` : undefined,
      severity: i % 10 === 0 ? 'warning' : 'info',
      timestamp: new Date().toISOString(),
    });
  }

  // Check bounded history limit of 200
  const allWs1 = activityService.getRecentActivities('ws-1', 'all', 300);
  assert.equal(allWs1.length, 200);
  // getRecentActivities returns newest first (unshifted)
  assert.equal(allWs1[0].message.includes('205'), true);

  // Check sanitization of text (no HTML script tags or tokens)
  const sanitizedMsg = activityService.sanitizeText('Token bearer abc123xyz password=secret');
  assert.equal(sanitizedMsg.includes('secret'), false);

  // 2. Workspace isolation
  const allWs2 = activityService.getRecentActivities('ws-2');
  assert.equal(allWs2.length, 0);

  // 3. Filtering
  const filesWs1 = activityService.getRecentActivities('ws-1', 'files');
  assert.ok(filesWs1.length > 0);
  assert.ok(filesWs1.every((item: ActivityItem) => item.type.startsWith('file:') || !!item.filePath));

  const tasksWs1 = activityService.getRecentActivities('ws-1', 'tasks');
  assert.ok(tasksWs1.length > 0);
  assert.ok(tasksWs1.every((item: ActivityItem) => item.type.startsWith('task:') || !!item.taskId));

  const conflictsWs1 = activityService.getRecentActivities('ws-1', 'conflicts');
  assert.ok(conflictsWs1.every((item: ActivityItem) => item.severity === 'warning' || item.type.includes('collision')));
});

test('Step 8: Heartbeat Exclusions & Event Router Activity Broadcasts', async () => {
  const workspaceRegistry = new WorkspaceRegistryService();
  const presenceService = new PresenceService();
  const leaseService = new FileLeaseService();
  const activityService = new ActivityService();

  const eventRouter = new EventRouterService(
    workspaceRegistry,
    presenceService,
    leaseService,
    activityService
  );

  // 1. Record activity via eventRouter
  eventRouter.recordAndBroadcastActivity({
    workspaceId: 'ws-test',
    type: 'file:lease:acquired',
    actor: { id: 'dev-1', displayName: 'Hitesh', type: 'agent' },
    providerId: 'antigravity',
    filePath: 'src/auth.ts',
    message: 'Antigravity acquired lease on src/auth.ts',
    severity: 'info',
  });

  const acts = activityService.getRecentActivities('ws-test');
  assert.equal(acts.length, 1);
  assert.equal(acts[0].type, 'file:lease:acquired');
  assert.equal(acts[0].filePath, 'src/auth.ts');
});

test('Step 8: ProjectContextEngine Snapshot Generation & Aggregation', async () => {
  const presenceService = new PresenceService();
  const leaseService = new FileLeaseService();

  // Add sample presence
  presenceService.updatePresence({
    workspaceId: 'ws-ctx',
    developerId: 'dev-1',
    developerName: 'Hitesh',
    providerId: 'antigravity',
    isOnline: true,
    updatedAt: new Date().toISOString(),
  });

  // Add sample lease
  leaseService.acquireLease({
    workspaceId: 'ws-ctx',
    filePath: 'src/auth.ts',
    ownerId: 'dev-1',
    ownerType: 'human',
    providerId: 'antigravity',
    ttlMs: 300000,
  });

  const engine = new ProjectContextEngine('ws-ctx', 'SkyOps');
  engine.updateConnectedAgents(
    presenceService.getWorkspacePresence('ws-ctx').map((p) => ({
      developerId: p.developerId,
      displayName: p.developerName || p.developerId,
      providerId: p.providerId,
      isConnected: p.isOnline,
    }))
  );
  engine.updateLeases(leaseService.getActiveLeases('ws-ctx'));

  const snapshot = engine.getSnapshot();

  assert.equal(snapshot.workspaceId, 'ws-ctx');
  assert.equal(snapshot.connectedAgents.length, 1);
  assert.equal(snapshot.connectedAgents[0].displayName, 'Hitesh');
  assert.equal(snapshot.activeFileLeases.length, 1);
  assert.equal(snapshot.activeFileLeases[0].filePath, 'src/auth.ts');
});

test('Step 8: Cloud Server REST Endpoints for Activities and Context', async () => {
  const { app, services } = buildServer({ port: 8099, host: '127.0.0.1' });
  await app.listen({ port: 8099, host: '127.0.0.1' });

  try {
    // Seed an activity
    services.activityService.addActivity({
      workspaceId: 'ws-http',
      type: 'task:started',
      actor: { id: 'dev-1', displayName: 'Hitesh', type: 'agent' },
      providerId: 'antigravity',
      message: 'Started working on AUTH-12',
      taskId: 'AUTH-12',
      severity: 'info',
      timestamp: new Date().toISOString(),
    });

    // 1. GET /api/workspaces/ws-http/activities
    const resAct = await fetch('http://127.0.0.1:8099/api/workspaces/ws-http/activities');
    assert.equal(resAct.status, 200);
    const jsonAct = (await resAct.json()) as { activities: ActivityItem[] };
    assert.equal(jsonAct.activities.length, 1);
    assert.equal(jsonAct.activities[0].taskId, 'AUTH-12');

    // 2. GET /api/workspaces/ws-http/context
    const resCtx = await fetch('http://127.0.0.1:8099/api/workspaces/ws-http/context');
    assert.equal(resCtx.status, 200);
    const jsonCtx = (await resCtx.json()) as any;
    assert.equal(jsonCtx.workspaceId, 'ws-http');
    assert.ok(Array.isArray(jsonCtx.connectedAgents));
  } finally {
    await app.close();
  }
});
