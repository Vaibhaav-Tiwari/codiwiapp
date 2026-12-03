import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { buildServer } from '../src/server.js';
import {
  ConnectionHelloEvent,
  ConnectionAckEvent,
  CodingSessionStartedEvent,
  CodingSessionUpdatedEvent,
  CodingSessionStoppedEvent,
  FileActivityRealtimeEvent,
  PresenceJoinEvent,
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

test('Step 14 — Coding Session & File Activity Broadcasting over WebSocket', async () => {
  const { app } = buildServer({ port: 8092, host: '127.0.0.1' });
  await app.listen({ port: 8092, host: '127.0.0.1' });

  const clientA = new WebSocket('ws://127.0.0.1:8092/ws');
  const clientB = new WebSocket('ws://127.0.0.1:8092/ws');

  await new Promise((r) => clientA.once('open', r));
  await new Promise((r) => clientB.once('open', r));

  try {
    // Handshake Client A in Workspace A
    const helloA: ConnectionHelloEvent = {
      type: 'connection:hello',
      sessionId: 'sess_dev_A',
      developerId: 'dev_user_A',
      workspaceId: 'ws_step14',
      providerId: 'antigravity',
      clientVersion: '0.1.0',
      timestamp: new Date().toISOString(),
    };
    clientA.send(JSON.stringify(helloA));
    const ackA: ConnectionAckEvent = await waitForEvent(clientA);
    assert.equal(ackA.type, 'connection:ack');

    // Handshake Client B in Workspace A
    const helloB: ConnectionHelloEvent = {
      type: 'connection:hello',
      sessionId: 'sess_dev_B',
      developerId: 'dev_user_B',
      workspaceId: 'ws_step14',
      providerId: 'cursor',
      clientVersion: '0.1.0',
      timestamp: new Date().toISOString(),
    };
    clientB.send(JSON.stringify(helloB));
    const ackB: ConnectionAckEvent = await waitForEvent(clientB);
    assert.equal(ackB.type, 'connection:ack');

    // Start Coding Session from Client A -> Received by Client B
    const startSession: CodingSessionStartedEvent = {
      type: 'coding_session:started',
      timestamp: new Date().toISOString(),
      session: {
        sessionId: 'sess_coding_1',
        workspaceId: 'ws_step14',
        projectId: 'proj_skyops',
        taskId: 'AUTH-12',
        taskTitle: 'Authentication API',
        userId: 'dev_user_A',
        displayName: 'Hitesh',
        worktreeId: 'wt-auth-12',
        status: 'WORKING',
        activeFiles: [
          {
            filePath: 'src/auth.ts',
            changeType: 'modified',
            timestamp: new Date().toISOString(),
          },
        ],
        startedAt: new Date().toISOString(),
        lastUpdatedAt: new Date().toISOString(),
      },
    };

    clientA.send(JSON.stringify(startSession));

    const receivedSession: CodingSessionStartedEvent = await waitForEvent(clientB);
    assert.equal(receivedSession.type, 'coding_session:started');
    assert.equal(receivedSession.session.sessionId, 'sess_coding_1');
    assert.equal(receivedSession.session.userId, 'dev_user_A');

    // Send File Activity from Client A -> Received by Client B
    const fileAct: FileActivityRealtimeEvent = {
      type: 'file:activity',
      workspaceId: 'ws_step14',
      projectId: 'proj_skyops',
      userId: 'dev_user_A',
      displayName: 'Hitesh',
      taskId: 'AUTH-12',
      filePath: 'src/user.ts',
      changeType: 'modified',
      timestamp: new Date().toISOString(),
    };

    clientA.send(JSON.stringify(fileAct));

    const receivedFileAct: FileActivityRealtimeEvent = await waitForEvent(clientB);
    assert.equal(receivedFileAct.type, 'file:activity');
    assert.equal(receivedFileAct.filePath, 'src/user.ts');

  } finally {
    clientA.close();
    clientB.close();
    await app.close();
  }
});

test('Step 14 — Server-Side Workspace Isolation (No Leak to Workspace B)', async () => {
  const { app } = buildServer({ port: 8093, host: '127.0.0.1' });
  await app.listen({ port: 8093, host: '127.0.0.1' });

  const clientAlpha = new WebSocket('ws://127.0.0.1:8093/ws');
  const clientBeta = new WebSocket('ws://127.0.0.1:8093/ws');

  await new Promise((r) => clientAlpha.once('open', r));
  await new Promise((r) => clientBeta.once('open', r));

  try {
    // Handshake Alpha in ws_alpha
    clientAlpha.send(JSON.stringify({
      type: 'connection:hello',
      sessionId: 'sess_alpha',
      developerId: 'dev_alpha',
      workspaceId: 'ws_alpha',
      providerId: 'antigravity',
      clientVersion: '0.1.0',
      timestamp: new Date().toISOString(),
    }));
    await waitForEvent(clientAlpha);

    // Handshake Beta in ws_beta
    clientBeta.send(JSON.stringify({
      type: 'connection:hello',
      sessionId: 'sess_beta',
      developerId: 'dev_beta',
      workspaceId: 'ws_beta',
      providerId: 'cursor',
      clientVersion: '0.1.0',
      timestamp: new Date().toISOString(),
    }));
    await waitForEvent(clientBeta);

    let clientBetaReceived = false;
    clientBeta.on('message', () => {
      clientBetaReceived = true;
    });

    // Send coding session event in ws_alpha
    clientAlpha.send(JSON.stringify({
      type: 'coding_session:started',
      timestamp: new Date().toISOString(),
      session: {
        sessionId: 'sess_isolated_1',
        workspaceId: 'ws_alpha',
        projectId: 'proj_alpha',
        taskId: 'TASK-1',
        taskTitle: 'Alpha Secret Task',
        userId: 'dev_alpha',
        displayName: 'Dev Alpha',
        status: 'WORKING',
        activeFiles: [],
        startedAt: new Date().toISOString(),
        lastUpdatedAt: new Date().toISOString(),
      },
    }));

    await new Promise((r) => setTimeout(r, 150));
    assert.equal(clientBetaReceived, false, 'Client Beta in ws_beta MUST NOT receive ws_alpha events!');
  } finally {
    clientAlpha.close();
    clientBeta.close();
    await app.close();
  }
});
