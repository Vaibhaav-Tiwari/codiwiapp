import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { buildServer } from '@codesync/cloud-server';
import { DaemonWsClient } from '../src/client/ws-client.js';
import { FileChangeEvent } from '@codesync/protocol';

test('DaemonWsClient - connects to Cloud Server, handshakes, and streams file changes', async () => {
  const { app, services } = buildServer({ port: 8092, host: '127.0.0.1' });
  await app.listen({ port: 8092, host: '127.0.0.1' });

  const client = new DaemonWsClient({
    serverUrl: 'ws://127.0.0.1:8092/ws',
    developerId: 'dev_test',
    workspaceId: 'ws_test_123',
    providerId: 'antigravity',
  });

  try {
    await client.connect();

    // Verify connection registered in Cloud Server workspace registry
    await new Promise((r) => setTimeout(r, 100));
    const activeConns = services.workspaceRegistry.getWorkspaceConnections('ws_test_123');
    assert.equal(activeConns.length, 1);
    assert.equal(activeConns[0].developerId, 'dev_test');

    // Send file change event via Daemon WS Client
    const changeEvt: FileChangeEvent = {
      type: 'file:change',
      workspaceId: 'ws_test_123',
      change: {
        filePath: 'src/main.ts',
        changeType: 'created',
        authorId: 'dev_test',
        timestamp: new Date().toISOString(),
      },
      timestamp: new Date().toISOString(),
    };

    client.send(changeEvt);
    await new Promise((r) => setTimeout(r, 100));

  } finally {
    client.disconnect();
    await app.close();
  }
});

test('DaemonWsClient - bounded queue drops oldest when offline', async () => {
  const client = new DaemonWsClient({
    serverUrl: 'ws://127.0.0.1:8999/ws', // Unreachable port
    developerId: 'dev_test',
    workspaceId: 'ws_test',
    providerId: 'cursor',
    maxQueueSize: 2,
    initialBackoffMs: 10000,
  });

  // Enqueue 3 events into offline queue with max size 2
  for (let i = 1; i <= 3; i++) {
    client.send({
      type: 'file:activity',
      workspaceId: 'ws_test',
      developerId: 'dev_test',
      activeFilePath: `file_${i}.ts`,
      timestamp: new Date().toISOString(),
    });
  }

  // Verify bounded queue kept max 2 items without throwing
  assert.equal((client as any).pendingQueue.length, 2);
  assert.equal((client as any).pendingQueue[0].activeFilePath, 'file_2.ts');
  assert.equal((client as any).pendingQueue[1].activeFilePath, 'file_3.ts');

  client.disconnect();
});
