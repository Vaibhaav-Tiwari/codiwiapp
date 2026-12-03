import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { FileLeaseService } from '../src/services/file-lease.service.js';
import { buildServer } from '../src/server.js';
import {
  FileLeaseAcquireEvent,
  FileLeaseHeartbeatEvent,
  FileLeaseReleasedEvent,
  ConnectionHelloEvent,
} from '@codesync/protocol';

function waitForEvent(ws: WebSocket): Promise<any> {
  return new Promise((resolve, reject) => {
    const handler = (data: Buffer) => {
      ws.off('message', handler);
      try {
        resolve(JSON.parse(data.toString()));
      } catch (err) {
        reject(err);
      }
    };
    ws.on('message', handler);
  });
}

test('FileLeaseService - Unit Tests (1-10 & 21-22)', () => {
  const service = new FileLeaseService();

  // 21. Normalized paths resolve consistently & 22. Workspace traversal is rejected
  assert.equal(service.normalizePath('./src/auth.ts'), 'src/auth.ts');
  assert.equal(service.normalizePath('src\\auth.ts'), 'src/auth.ts');
  assert.throws(() => service.normalizePath('../outside.ts'), /traversal/i);

  // 1. Acquire lease successfully
  const acq1 = service.acquireLease({
    workspaceId: 'ws_alpha',
    filePath: 'src/auth.ts',
    ownerId: 'dev_A',
    ownerType: 'agent',
    providerId: 'antigravity',
    taskId: 'task_auth_123',
    ttlMs: 500, // 500ms TTL
  });
  assert.equal(acq1.status, 'acquired');
  assert.equal(acq1.lease.filePath, 'src/auth.ts');
  assert.equal(acq1.lease.ownerId, 'dev_A');

  // 2. Acquire second lease on same file & 3. Detect collision
  const acq2 = service.acquireLease({
    workspaceId: 'ws_alpha',
    filePath: 'src/auth.ts',
    ownerId: 'dev_B',
    ownerType: 'human',
    providerId: 'cursor',
  });
  assert.equal(acq2.status, 'conflict');
  assert.equal((acq2 as any).existingLease.ownerId, 'dev_A');

  // 4. Acquire different files independently & 10. Multiple active leases on different files
  const acq3 = service.acquireLease({
    workspaceId: 'ws_alpha',
    filePath: 'src/components/Login.tsx',
    ownerId: 'dev_B',
    ownerType: 'human',
    providerId: 'cursor',
    ttlMs: 500,
  });
  assert.equal(acq3.status, 'acquired');

  const activeLeases = service.getActiveLeases('ws_alpha');
  assert.equal(activeLeases.length, 2);

  // 5. Heartbeat extends lease
  const origExpires = acq1.lease.expiresAt;
  const hbLease = service.heartbeatLease('ws_alpha', acq1.lease.leaseId, 'dev_A', 2000);
  assert.ok(hbLease);
  assert.ok(new Date(hbLease!.expiresAt).getTime() > new Date(origExpires).getTime());

  // 6. Release lease
  const relLease = service.releaseLease('ws_alpha', acq3.lease.leaseId, 'dev_B');
  assert.ok(relLease);
  assert.equal(relLease!.status, 'released');
  assert.equal(service.getActiveLeases('ws_alpha').length, 1);

  // 9. Workspace isolation
  const acqBeta = service.acquireLease({
    workspaceId: 'ws_beta',
    filePath: 'src/auth.ts',
    ownerId: 'dev_C',
    ownerType: 'agent',
    providerId: 'codex',
  });
  assert.equal(acqBeta.status, 'acquired');
  assert.equal(service.getActiveLeases('ws_beta').length, 1);
});

test('FileLeaseService - Expiration and Re-acquire (7-8)', async () => {
  const service = new FileLeaseService();

  const acqShort = service.acquireLease({
    workspaceId: 'ws_exp',
    filePath: 'src/config.ts',
    ownerId: 'dev_old',
    ownerType: 'human',
    ttlMs: 100, // 100ms TTL
  });
  assert.equal(acqShort.status, 'acquired');

  // Wait 150ms for lease to expire
  await new Promise((r) => setTimeout(r, 150));

  // 7. Expired lease is removed
  const expiredList = service.cleanExpiredLeases('ws_exp');
  assert.equal(expiredList.length, 1);
  assert.equal(expiredList[0].status, 'expired');
  assert.equal(service.getActiveLeases('ws_exp').length, 0);

  // 8. Expired lease can be acquired by another agent
  const acqNew = service.acquireLease({
    workspaceId: 'ws_exp',
    filePath: 'src/config.ts',
    ownerId: 'dev_new',
    ownerType: 'agent',
    providerId: 'antigravity',
  });
  assert.equal(acqNew.status, 'acquired');
  assert.equal(acqNew.lease.ownerId, 'dev_new');
});

test('Cloud Server WebSocket — Lease Events & Workspace Isolation (11-15)', async () => {
  const { app } = buildServer({ port: 8097, host: '127.0.0.1' });
  await app.listen({ port: 8097, host: '127.0.0.1' });

  const clientAlpha = new WebSocket('ws://127.0.0.1:8097/ws');
  const clientAlpha2 = new WebSocket('ws://127.0.0.1:8097/ws');
  const clientBeta = new WebSocket('ws://127.0.0.1:8097/ws');

  await new Promise((r) => clientAlpha.once('open', r));
  await new Promise((r) => clientAlpha2.once('open', r));
  await new Promise((r) => clientBeta.once('open', r));

  try {
    // Handshake Alpha 1
    clientAlpha.send(
      JSON.stringify({
        type: 'connection:hello',
        sessionId: 'sess_a1',
        developerId: 'dev_A1',
        workspaceId: 'ws_ALPHA',
        providerId: 'antigravity',
        clientVersion: '0.1.0',
        timestamp: new Date().toISOString(),
      })
    );
    await waitForEvent(clientAlpha);

    // Handshake Alpha 2
    clientAlpha2.send(
      JSON.stringify({
        type: 'connection:hello',
        sessionId: 'sess_a2',
        developerId: 'dev_A2',
        workspaceId: 'ws_ALPHA',
        providerId: 'cursor',
        clientVersion: '0.1.0',
        timestamp: new Date().toISOString(),
      })
    );
    await waitForEvent(clientAlpha2);

    // Handshake Beta
    clientBeta.send(
      JSON.stringify({
        type: 'connection:hello',
        sessionId: 'sess_b1',
        developerId: 'dev_B1',
        workspaceId: 'ws_BETA',
        providerId: 'codex',
        clientVersion: '0.1.0',
        timestamp: new Date().toISOString(),
      })
    );
    await waitForEvent(clientBeta);

    let betaReceivedLease = false;
    clientBeta.on('message', () => {
      betaReceivedLease = true;
    });

    // 11. Lease Acquired event broadcast
    const acqEvt: FileLeaseAcquireEvent = {
      type: 'file:lease:acquire',
      workspaceId: 'ws_ALPHA',
      filePath: 'src/server.ts',
      ownerId: 'dev_A1',
      ownerType: 'agent',
      providerId: 'antigravity',
      timestamp: new Date().toISOString(),
    };

    const alpha2Promise = waitForEvent(clientAlpha2);
    clientAlpha.send(JSON.stringify(acqEvt));

    const rcvdAcq = await alpha2Promise;
    assert.equal(rcvdAcq.type, 'file:lease:acquired');
    assert.equal(rcvdAcq.lease.filePath, 'src/server.ts');
    assert.equal(rcvdAcq.lease.ownerId, 'dev_A1');

    // 14. Conflict event returned to requesting client
    const conflictEvt: FileLeaseAcquireEvent = {
      type: 'file:lease:acquire',
      workspaceId: 'ws_ALPHA',
      filePath: 'src/server.ts',
      ownerId: 'dev_A2',
      ownerType: 'human',
      providerId: 'cursor',
      timestamp: new Date().toISOString(),
    };

    const alpha2ConflictPromise = waitForEvent(clientAlpha2);
    clientAlpha2.send(JSON.stringify(conflictEvt));

    const rcvdConflict = await alpha2ConflictPromise;
    assert.equal(rcvdConflict.type, 'file:lease:conflict');
    assert.equal(rcvdConflict.existingLease.ownerId, 'dev_A1');

    // 12. Lease Released event broadcast
    const relEvt: FileLeaseReleasedEvent = {
      type: 'file:lease:released',
      workspaceId: 'ws_ALPHA',
      leaseId: rcvdAcq.lease.leaseId,
      filePath: 'src/server.ts',
      ownerId: 'dev_A1',
      timestamp: new Date().toISOString(),
    };

    const alpha2RelPromise = waitForEvent(clientAlpha2);
    clientAlpha.send(JSON.stringify(relEvt));
    const rcvdRel = await alpha2RelPromise;
    assert.equal(rcvdRel.type, 'file:lease:released');

    // 15. Verify Workspace B NEVER received Workspace A lease events
    assert.equal(betaReceivedLease, false);
  } finally {
    clientAlpha.close();
    clientAlpha2.close();
    clientBeta.close();
    await app.close();
  }
});
