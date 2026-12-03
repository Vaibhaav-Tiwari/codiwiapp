import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { WebSocket } from 'ws';
import { buildServer } from '@codesync/cloud-server';
import { CodeSyncDaemon } from '../src/daemon.js';
import {
  FileActivityRealtimeEvent,
  CodingSessionStartedEvent,
  CodingSessionUpdatedEvent,
  CodingSessionCompletedEvent,
} from '@codesync/protocol';

function waitForEvent(ws: WebSocket, timeoutMs: number = 3000): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', handler);
      reject(new Error(`Timeout waiting for event after ${timeoutMs}ms`));
    }, timeoutMs);

    const handler = (data: Buffer) => {
      ws.off('message', handler);
      clearTimeout(timer);
      try {
        resolve(JSON.parse(data.toString()));
      } catch (err) {
        reject(err);
      }
    };
    ws.on('message', handler);
  });
}

function waitForSpecificEvent(ws: WebSocket, eventType: string, timeoutMs: number = 5000): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', handler);
      reject(new Error(`Timeout waiting for ${eventType} event after ${timeoutMs}ms`));
    }, timeoutMs);

    const handler = (data: Buffer) => {
      try {
        const parsed = JSON.parse(data.toString());
        if (parsed.type === eventType) {
          ws.off('message', handler);
          clearTimeout(timer);
          resolve(parsed);
        }
      } catch {
        // ignore parse error
      }
    };
    ws.on('message', handler);
  });
}

function createTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Step 17 — End-to-End Real Developer Collaboration Flow (Daemon -> Cloud -> Web)', async () => {
  // 1. Start Cloud Server on dynamic port
  const { app } = buildServer({ port: 0, host: '127.0.0.1' });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const cloudPort = (app.server.address() as any).port;
  const cloudWsUrl = `ws://127.0.0.1:${cloudPort}/ws`;

  // 2. Prepare temp repo folder
  const tempDir = createTempDir('codesync-e2e-test-');
  const srcDir = path.join(tempDir, 'src');
  fs.mkdirSync(srcDir, { recursive: true });
  fs.writeFileSync(path.join(srcDir, 'index.ts'), '// initial content');

  // 3. Start Local CodeSync Daemon watching temp repo
  const daemon = new CodeSyncDaemon({
    host: '127.0.0.1',
    port: 0,
    workspacePath: tempDir,
    workspaceId: 'ws_e2e_collab',
    developerId: 'dev_hitesh',
    debounceMs: 50,
  });
  await daemon.start();

  // Connect Daemon to Cloud WebSocket
  await daemon.connectCloud({
    serverUrl: cloudWsUrl,
    developerId: 'dev_hitesh',
    workspaceId: 'ws_e2e_collab',
    providerId: 'antigravity',
  });

  // 4. Connect Web App Client to Cloud WebSocket (representing Developer B)
  const webClient = new WebSocket(cloudWsUrl);
  await new Promise((r) => webClient.once('open', r));

  webClient.send(JSON.stringify({
    type: 'connection:hello',
    sessionId: 'sess_web_B',
    developerId: 'dev_aman',
    workspaceId: 'ws_e2e_collab',
    providerId: 'web-dashboard',
    clientVersion: '0.1.0',
    timestamp: new Date().toISOString(),
  }));
  const ackWeb = await waitForEvent(webClient);
  assert.equal(ackWeb.type, 'connection:ack');

  try {
    const targetFile = path.join(srcDir, 'auth.ts');
    fs.writeFileSync(targetFile, 'export function login() { return true; }');
    daemon.watcherService.handleRawChange(targetFile, 'created');

    // 6. Expect Web Client to receive real-time file:activity event
    const receivedEvent: FileActivityRealtimeEvent = await waitForSpecificEvent(webClient, 'file:activity', 5000);
    assert.equal(receivedEvent.type, 'file:activity');
    assert.equal(receivedEvent.workspaceId, 'ws_e2e_collab');
    assert.equal(receivedEvent.filePath, 'src/auth.ts');
    assert.equal(receivedEvent.changeType, 'added');
    assert.ok(receivedEvent.eventId, 'Event MUST contain unique eventId');
    assert.ok(receivedEvent.sequence! > 0, 'Event MUST contain sequence number');

    // Metadata Privacy Guarantee check: payload MUST NOT contain file source code or diff
    const rawPayload = JSON.stringify(receivedEvent);
    assert.equal(rawPayload.includes('login'), false, 'ZERO source code/keystrokes uploaded!');

  } finally {
    webClient.close();
    await daemon.stop();
    await app.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Step 17 — Coding Session Lifecycle (Start -> Active File Edit -> Completed)', async () => {
  const { app } = buildServer({ port: 0, host: '127.0.0.1' });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const cloudPort = (app.server.address() as any).port;
  const cloudWsUrl = `ws://127.0.0.1:${cloudPort}/ws`;

  const tempDir = createTempDir('codesync-session-test-');
  fs.writeFileSync(path.join(tempDir, 'package.json'), JSON.stringify({ name: 'session-test', scripts: { build: 'echo ok', typecheck: 'echo ok', test: 'echo ok' } }));

  const daemon = new CodeSyncDaemon({
    host: '127.0.0.1',
    port: 0,
    workspacePath: tempDir,
    workspaceId: 'ws_session_test',
    developerId: 'dev_hitesh',
    debounceMs: 50,
  });
  await daemon.start();

  await daemon.connectCloud({
    serverUrl: cloudWsUrl,
    developerId: 'dev_hitesh',
    workspaceId: 'ws_session_test',
    providerId: 'antigravity',
  });

  const webClient = new WebSocket(cloudWsUrl);
  await new Promise((r) => webClient.once('open', r));

  webClient.send(JSON.stringify({
    type: 'connection:hello',
    sessionId: 'sess_web_subscriber',
    developerId: 'dev_subscriber',
    workspaceId: 'ws_session_test',
    providerId: 'web-dashboard',
    clientVersion: '0.1.0',
    timestamp: new Date().toISOString(),
  }));
  await waitForEvent(webClient);

  try {
    // Start coding session
    daemon.sessionService.startSession({
      workspaceId: 'ws_session_test',
      projectId: 'proj_test',
      taskId: 'TASK-101',
      taskTitle: 'Implement User Auth',
      userId: 'dev_hitesh',
      displayName: 'Hitesh',
    });

    const startEvt: CodingSessionStartedEvent = await waitForSpecificEvent(webClient, 'coding_session:started', 5000);
    assert.equal(startEvt.type, 'coding_session:started');
    assert.equal(startEvt.session.taskId, 'TASK-101');
    assert.equal(startEvt.session.status, 'WORKING');

    // Local edit updates session activeFiles
    fs.writeFileSync(path.join(tempDir, 'user.ts'), 'export const user = {};');
    const updateEvt: CodingSessionUpdatedEvent = await waitForSpecificEvent(webClient, 'coding_session:updated', 5000);
    assert.equal(updateEvt.type, 'coding_session:updated');
    assert.equal(updateEvt.session.taskId, 'TASK-101');
    assert.ok(updateEvt.session.activeFiles.some((f) => f.filePath === 'user.ts'));

    // Complete session
    daemon.sessionService.completeSession('TASK-101');
    const completeEvt: CodingSessionCompletedEvent = await waitForSpecificEvent(webClient, 'coding_session:completed', 5000);
    assert.equal(completeEvt.type, 'coding_session:completed');
    assert.equal(completeEvt.sessionId, startEvt.session.sessionId);

  } finally {
    webClient.close();
    await daemon.stop();
    await app.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Step 17 — Event Deduplication & Sequence Numbering', async () => {
  const { app } = buildServer({ port: 0, host: '127.0.0.1' });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const cloudPort = (app.server.address() as any).port;
  const cloudWsUrl = `ws://127.0.0.1:${cloudPort}/ws`;

  const clientSender = new WebSocket(cloudWsUrl);
  const clientReceiver = new WebSocket(cloudWsUrl);

  await new Promise((r) => clientSender.once('open', r));
  await new Promise((r) => clientReceiver.once('open', r));

  try {
    clientSender.send(JSON.stringify({
      type: 'connection:hello',
      sessionId: 'sess_sender',
      developerId: 'dev_sender',
      workspaceId: 'ws_dedup',
      providerId: 'antigravity',
      clientVersion: '0.1.0',
      timestamp: new Date().toISOString(),
    }));
    await waitForEvent(clientSender);

    clientReceiver.send(JSON.stringify({
      type: 'connection:hello',
      sessionId: 'sess_receiver',
      developerId: 'dev_receiver',
      workspaceId: 'ws_dedup',
      providerId: 'web-dashboard',
      clientVersion: '0.1.0',
      timestamp: new Date().toISOString(),
    }));
    await waitForEvent(clientReceiver);

    const dupEventId = 'evt_duplicate_unique_123';
    const sampleEvent: FileActivityRealtimeEvent = {
      type: 'file:activity',
      eventId: dupEventId,
      sequence: 1,
      workspaceId: 'ws_dedup',
      projectId: 'proj_dedup',
      userId: 'dev_sender',
      displayName: 'Sender',
      filePath: 'src/config.ts',
      changeType: 'modified',
      timestamp: new Date().toISOString(),
    };

    let receivedCount = 0;
    clientReceiver.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'file:activity' && msg.eventId === dupEventId) {
        receivedCount++;
      }
    });

    // Send original event
    clientSender.send(JSON.stringify(sampleEvent));
    await new Promise((r) => setTimeout(r, 100));

    // Send duplicate event with exact same eventId
    clientSender.send(JSON.stringify(sampleEvent));
    await new Promise((r) => setTimeout(r, 150));

    assert.equal(receivedCount, 1, 'Duplicate event with same eventId MUST be deduplicated!');
  } finally {
    clientSender.close();
    clientReceiver.close();
    await app.close();
  }
});

test('Step 17 — Reconnection & Offline Queue Resynchronization', async () => {
  const { app } = buildServer({ port: 0, host: '127.0.0.1' });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const cloudPort = (app.server.address() as any).port;
  const cloudWsUrl = `ws://127.0.0.1:${cloudPort}/ws`;

  const tempDir = createTempDir('codesync-offline-test-');
  const daemon = new CodeSyncDaemon({
    host: '127.0.0.1',
    port: 0,
    workspacePath: tempDir,
    workspaceId: 'ws_offline_test',
    developerId: 'dev_offline',
    debounceMs: 50,
  });
  await daemon.start();

  const wsClient = await daemon.connectCloud({
    serverUrl: cloudWsUrl,
    developerId: 'dev_offline',
    workspaceId: 'ws_offline_test',
    providerId: 'antigravity',
    initialBackoffMs: 150,
  });

  const webClient = new WebSocket(cloudWsUrl);
  await new Promise((r) => webClient.once('open', r));
  webClient.send(JSON.stringify({
    type: 'connection:hello',
    sessionId: 'sess_web_offline',
    developerId: 'dev_web',
    workspaceId: 'ws_offline_test',
    providerId: 'web-dashboard',
    clientVersion: '0.1.0',
    timestamp: new Date().toISOString(),
  }));
  await waitForEvent(webClient);

  try {
    // Explicitly disconnect daemon socket to simulate network outage
    (wsClient as any).socket.close();
    await new Promise((r) => setTimeout(r, 50));

    // Perform file change while offline
    fs.writeFileSync(path.join(tempDir, 'offline.ts'), '// edited offline');

    // Expect auto-reconnect to succeed and queued offline event to be flushed and received by web client
    const flushedEvent: FileActivityRealtimeEvent = await waitForSpecificEvent(webClient, 'file:activity', 5000);
    assert.equal(flushedEvent.type, 'file:activity');
    assert.equal(flushedEvent.filePath, 'offline.ts');

  } finally {
    webClient.close();
    await daemon.stop();
    await app.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Step 17 — Strict Project Access Isolation & Unauthorized Rejection', async () => {
  const { app } = buildServer({ port: 0, host: '127.0.0.1' });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const cloudPort = (app.server.address() as any).port;
  const cloudWsUrl = `ws://127.0.0.1:${cloudPort}/ws`;

  const clientProjA = new WebSocket(cloudWsUrl);
  const clientProjB = new WebSocket(cloudWsUrl);

  await new Promise((r) => clientProjA.once('open', r));
  await new Promise((r) => clientProjB.once('open', r));

  try {
    clientProjA.send(JSON.stringify({
      type: 'connection:hello',
      sessionId: 'sess_A',
      developerId: 'dev_A',
      workspaceId: 'ws_Project_A',
      providerId: 'antigravity',
      clientVersion: '0.1.0',
      timestamp: new Date().toISOString(),
    }));
    await waitForEvent(clientProjA);

    clientProjB.send(JSON.stringify({
      type: 'connection:hello',
      sessionId: 'sess_B',
      developerId: 'dev_B',
      workspaceId: 'ws_Project_B',
      providerId: 'cursor',
      clientVersion: '0.1.0',
      timestamp: new Date().toISOString(),
    }));
    await waitForEvent(clientProjB);

    let clientBReceivedLeaked = false;
    clientProjB.on('message', () => {
      clientBReceivedLeaked = true;
    });

    // Client A sends file activity in ws_Project_A
    clientProjA.send(JSON.stringify({
      type: 'file:activity',
      workspaceId: 'ws_Project_A',
      projectId: 'proj_A',
      userId: 'dev_A',
      displayName: 'Dev A',
      filePath: 'src/secret.ts',
      changeType: 'modified',
      timestamp: new Date().toISOString(),
    }));

    await new Promise((r) => setTimeout(r, 150));
    assert.equal(clientBReceivedLeaked, false, 'Project B MUST NOT receive Project A activity!');

    // Client A attempts to publish with mismatched workspaceId (ws_Project_B)
    clientProjA.send(JSON.stringify({
      type: 'file:activity',
      workspaceId: 'ws_Project_B', // Spoofed!
      projectId: 'proj_B',
      userId: 'dev_A',
      displayName: 'Dev A',
      filePath: 'src/unauthorized.ts',
      changeType: 'modified',
      timestamp: new Date().toISOString(),
    }));

    const errEvt = await waitForEvent(clientProjA);
    assert.equal(errEvt.type, 'connection:error');
    assert.equal(errEvt.error.code, 'ERR_UNAUTHORIZED');

  } finally {
    clientProjA.close();
    clientProjB.close();
    await app.close();
  }
});
