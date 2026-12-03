import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { buildServer } from '../src/server.js';
import {
  ConnectionHelloEvent,
  ConnectionAckEvent,
  PresenceJoinEvent,
  TaskDeclareEvent,
  FileChangeEvent,
  ConnectionErrorEvent,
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

test('Cloud Server - HTTP /health and /info', async () => {
  const { app } = buildServer({ port: 8089, host: '127.0.0.1' });
  await app.listen({ port: 8089, host: '127.0.0.1' });

  try {
    const healthRes = await app.inject({ method: 'GET', url: '/health' });
    assert.equal(healthRes.statusCode, 200);
    assert.equal(JSON.parse(healthRes.body).status, 'ok');

    const infoRes = await app.inject({ method: 'GET', url: '/info' });
    assert.equal(infoRes.statusCode, 200);
    assert.equal(JSON.parse(infoRes.body).name, 'codesync-cloud-server');
  } finally {
    await app.close();
  }
});

test('Cloud Server - WebSocket Handshake, Presence, & Event Routing', async () => {
  const { app } = buildServer({ port: 8089, host: '127.0.0.1' });
  await app.listen({ port: 8089, host: '127.0.0.1' });

  const clientA = new WebSocket('ws://127.0.0.1:8089/ws');
  const clientB = new WebSocket('ws://127.0.0.1:8089/ws');

  await new Promise((r) => clientA.once('open', r));
  await new Promise((r) => clientB.once('open', r));

  try {
    // Send Hello from Client A
    const helloA: ConnectionHelloEvent = {
      type: 'connection:hello',
      sessionId: 'devA_sess',
      developerId: 'dev_A',
      workspaceId: 'ws_alpha',
      providerId: 'antigravity',
      clientVersion: '0.1.0',
      timestamp: new Date().toISOString(),
    };
    clientA.send(JSON.stringify(helloA));
    const ackA: ConnectionAckEvent = await waitForEvent(clientA);
    assert.equal(ackA.type, 'connection:ack');
    assert.equal(ackA.workspaceId, 'ws_alpha');

    // Send Hello from Client B (Same workspace)
    const helloB: ConnectionHelloEvent = {
      type: 'connection:hello',
      sessionId: 'devB_sess',
      developerId: 'dev_B',
      workspaceId: 'ws_alpha',
      providerId: 'cursor',
      clientVersion: '0.1.0',
      timestamp: new Date().toISOString(),
    };
    clientB.send(JSON.stringify(helloB));
    const ackB: ConnectionAckEvent = await waitForEvent(clientB);
    assert.equal(ackB.type, 'connection:ack');

    // Task Declare from Client A -> Received by Client B
    const taskEvent: TaskDeclareEvent = {
      type: 'task:declare',
      task: {
        taskId: 'task_1',
        developerId: 'dev_A',
        providerId: 'antigravity',
        workspaceId: 'ws_alpha',
        description: 'Build auth API',
        status: 'declared',
        baseRevision: 'main@123',
        intendedFiles: ['src/auth.ts'],
        observedFiles: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      timestamp: new Date().toISOString(),
    };

    const clientBEventPromise = waitForEvent(clientB);
    clientA.send(JSON.stringify(taskEvent));
    const rcvdBEvent = await clientBEventPromise;
    assert.equal(rcvdBEvent.type, 'task:declare');
    assert.equal(rcvdBEvent.task.taskId, 'task_1');

  } finally {
    clientA.close();
    clientB.close();
    await app.close();
  }
});

test('Cloud Server - Workspace Isolation', async () => {
  const { app } = buildServer({ port: 8090, host: '127.0.0.1' });
  await app.listen({ port: 8090, host: '127.0.0.1' });

  const clientAlpha = new WebSocket('ws://127.0.0.1:8090/ws');
  const clientBeta = new WebSocket('ws://127.0.0.1:8090/ws');

  await new Promise((r) => clientAlpha.once('open', r));
  await new Promise((r) => clientBeta.once('open', r));

  try {
    clientAlpha.send(
      JSON.stringify({
        type: 'connection:hello',
        sessionId: 's1',
        developerId: 'd1',
        workspaceId: 'ws_ALPHA',
        providerId: 'antigravity',
        clientVersion: '0.1.0',
        timestamp: new Date().toISOString(),
      })
    );
    await waitForEvent(clientAlpha);

    clientBeta.send(
      JSON.stringify({
        type: 'connection:hello',
        sessionId: 's2',
        developerId: 'd2',
        workspaceId: 'ws_BETA',
        providerId: 'codex',
        clientVersion: '0.1.0',
        timestamp: new Date().toISOString(),
      })
    );
    await waitForEvent(clientBeta);

    let betaReceivedEvent = false;
    clientBeta.on('message', () => {
      betaReceivedEvent = true;
    });

    // Send file change in WS_ALPHA
    const fileEvt: FileChangeEvent = {
      type: 'file:change',
      workspaceId: 'ws_ALPHA',
      change: {
        filePath: 'src/secret.ts',
        changeType: 'modified',
        authorId: 'd1',
        timestamp: new Date().toISOString(),
      },
      timestamp: new Date().toISOString(),
    };

    clientAlpha.send(JSON.stringify(fileEvt));
    await new Promise((r) => setTimeout(r, 100));

    // Verify Workspace BETA client NEVER received Workspace ALPHA event
    assert.equal(betaReceivedEvent, false);
  } finally {
    clientAlpha.close();
    clientBeta.close();
    await app.close();
  }
});
