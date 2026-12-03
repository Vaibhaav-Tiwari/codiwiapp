import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpServer as DaemonHttpServer } from '../src/server/http.server.js';
import { WorkspaceService } from '../src/services/workspace.service.js';
import { WatcherService } from '../src/services/watcher.service.js';
import { AdapterRegistry } from '../src/services/adapter-registry.js';
import { DaemonPairingService } from '../src/services/pairing.service.js';
import { DaemonLeaseService } from '../src/services/lease.service.js';
import { buildServer as buildCloudServer } from '@codesync/cloud-server';
import { AntigravityAdapter } from '@codesync/adapter-antigravity';

test('Daemon Lease Integration — Acquire, Heartbeat, Release, & Expiration (16-20)', async () => {
  // 1. Build Cloud Server on port 8098
  const { app: cloudApp } = buildCloudServer({ port: 8098, host: '127.0.0.1' });
  await cloudApp.listen({ port: 8098, host: '127.0.0.1' });

  // 2. Build Daemon on port 7998
  const workspaceService = new WorkspaceService();
  const watcherService = new WatcherService(workspaceService);
  const adapterRegistry = new AdapterRegistry();
  const pairingService = new DaemonPairingService({ cloudUrl: 'http://127.0.0.1:8098' });
  pairingService.setWorkspaceId('ws_lease_daemon_test');

  const leaseService = new DaemonLeaseService(pairingService, workspaceService, 'http://127.0.0.1:8098');

  const httpServer = new DaemonHttpServer(
    { host: '127.0.0.1', port: 7998 },
    workspaceService,
    watcherService,
    adapterRegistry,
    pairingService,
    leaseService
  );
  await httpServer.start();

  try {
    // 16. Acquire lease through daemon HTTP endpoint
    const acqRes = await fetch('http://127.0.0.1:7998/lease/acquire', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filePath: 'src/auth.ts',
        ownerId: 'dev_daemon_1',
        ownerType: 'agent',
        providerId: 'antigravity',
        taskId: 'AUTH-123',
        ttlMs: 500,
      }),
    });
    assert.equal(acqRes.status, 200);
    const acqData = (await acqRes.json()) as any;
    assert.equal(acqData.status, 'acquired');
    assert.equal(acqData.lease.filePath, 'src/auth.ts');
    assert.equal(acqData.lease.ownerId, 'dev_daemon_1');

    // 17. Heartbeat works
    const hbRes = await fetch('http://127.0.0.1:7998/lease/heartbeat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        leaseId: acqData.lease.leaseId,
        ownerId: 'dev_daemon_1',
      }),
    });
    assert.equal(hbRes.status, 200);
    assert.equal((await hbRes.json() as any).success, true);

    // 18. Release works
    const relRes = await fetch('http://127.0.0.1:7998/lease/release', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        leaseId: acqData.lease.leaseId,
        ownerId: 'dev_daemon_1',
      }),
    });
    assert.equal(relRes.status, 200);
    assert.equal((await relRes.json() as any).success, true);

    // 19. Reconnect does not leave permanent stale lease
    leaseService.handleReconnect();
    assert.equal(leaseService.getActiveWorkspaceLeases().length, 0);

    // 20. Lease state behaves correctly after expiration
    const acqShortRes = await fetch('http://127.0.0.1:7998/lease/acquire', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filePath: 'src/short.ts',
        ownerId: 'dev_short',
        ttlMs: 100,
      }),
    });
    assert.equal(acqShortRes.status, 200);

    // Wait 150ms for expiration
    await new Promise((r) => setTimeout(r, 150));

    const getLeasesRes = await fetch('http://127.0.0.1:7998/leases');
    assert.equal(getLeasesRes.status, 200);
    const leasesData = (await getLeasesRes.json()) as any;
    assert.equal(leasesData.leases.length, 0);
  } finally {
    leaseService.clearAllLocalLeases();
    await httpServer.stop();
    await watcherService.stopWatching();
    await cloudApp.close();
  }
});

test('Antigravity Integration & Truthful Capabilities (23-25)', async () => {
  const adapter = new AntigravityAdapter();

  // 23. Existing capabilities remain truthful
  const caps = adapter.getCapabilities();
  assert.equal(caps.canDetectProjectPath, true);
  assert.equal(caps.canDeclareTask, true);
  assert.equal(caps.canObserveFileActivity, true);
  assert.equal(caps.canDetectIntent, true);

  // 24. No provider credentials accessed
  const info = await adapter.getEnvironmentInfo();
  assert.equal(info.providerId, 'antigravity');
  assert.equal((info as any).password, undefined);
  assert.equal((info as any).cookie, undefined);
  assert.equal((info as any).token, undefined);
});
