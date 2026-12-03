import { test, describe, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { WebSocketServer, WebSocket } from 'ws';
import { CodeSyncDaemon } from '../src/daemon.js';
import { ChangeSetReceiverService } from '../src/services/changeset-receiver.service.js';
import { ChangeSetApplierService } from '../src/services/changeset-applier.service.js';
import { computeSha256, createUnifiedPatch } from '../src/utils/diff.util.js';
import { CodeChangeSet, ChangeSetCreatedEvent, ChangeSetAckEvent } from '@codesync/protocol';
import { EventRouterService } from '@codesync/cloud-server/src/services/event-router.service.js';

describe('Step 18B — Automatic Patch Application & Conflict Protection', () => {
  let tmpDir: string;
  let workspacePath: string;

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-apply-test-'));
    workspacePath = path.join(tmpDir, 'project');
    fs.mkdirSync(workspacePath, { recursive: true });
  });

  after(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  });

  test('Test 1: Incoming modified file with matching baseHash is automatically applied & verified', () => {
    const applier = new ChangeSetApplierService();
    const filePath = 'src/service.ts';
    const absPath = path.join(workspacePath, filePath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });

    const initialContent = 'export function run() { return 1; }\n';
    fs.writeFileSync(absPath, initialContent, 'utf-8');

    const baseHash = computeSha256(initialContent);
    const updatedContent = 'export function run() { return 2; }\n';
    const newHash = computeSha256(updatedContent);
    const patch = createUnifiedPatch(filePath, initialContent, updatedContent);

    const changeSet: CodeChangeSet = {
      changeSetId: 'cs_test_1',
      projectId: 'proj_1',
      workspaceId: 'ws_1',
      actorId: 'dev_a',
      deviceId: 'device_a',
      sequence: 1,
      createdAt: new Date().toISOString(),
      files: [
        {
          path: filePath,
          changeType: 'modified',
          baseHash,
          newHash,
          patch,
          contentFallback: updatedContent,
        },
      ],
      totalSizeBytes: 500,
    };

    const startTime = performance.now();
    const result = applier.applyChangeSet(changeSet, { workspaceRoot: workspacePath });
    const applyLatency = performance.now() - startTime;

    assert.strictEqual(result.success, true);
    assert.strictEqual(result.status, 'VERIFIED');
    assert.deepStrictEqual(result.appliedFiles, [filePath]);

    // Verify on disk
    const diskContent = fs.readFileSync(absPath, 'utf-8');
    assert.strictEqual(diskContent, updatedContent);
    assert.strictEqual(computeSha256(diskContent), newHash);

    console.log(`  ✔ Automatic Apply Latency: ${applyLatency.toFixed(2)}ms`);
  });

  test('Test 2: Incoming new file is created & verified automatically', () => {
    const applier = new ChangeSetApplierService();
    const filePath = 'src/components/Button.tsx';
    const absPath = path.join(workspacePath, filePath);

    if (fs.existsSync(absPath)) fs.unlinkSync(absPath);

    const newContent = 'export const Button = () => <button>Click</button>;\n';
    const newHash = computeSha256(newContent);

    const changeSet: CodeChangeSet = {
      changeSetId: 'cs_test_2',
      projectId: 'proj_1',
      workspaceId: 'ws_1',
      actorId: 'dev_a',
      deviceId: 'device_a',
      sequence: 2,
      createdAt: new Date().toISOString(),
      files: [
        {
          path: filePath,
          changeType: 'added',
          newHash,
          contentFallback: newContent,
        },
      ],
      totalSizeBytes: 300,
    };

    const result = applier.applyChangeSet(changeSet, { workspaceRoot: workspacePath });

    assert.strictEqual(result.success, true);
    assert.strictEqual(result.status, 'VERIFIED');
    assert.strictEqual(fs.existsSync(absPath), true);
    assert.strictEqual(fs.readFileSync(absPath, 'utf-8'), newContent);
  });

  test('Test 3: Incoming deletion with unchanged local state deletes file & verifies', () => {
    const applier = new ChangeSetApplierService();
    const filePath = 'src/temp-old.ts';
    const absPath = path.join(workspacePath, filePath);
    const content = 'const old = true;\n';
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, content, 'utf-8');

    const baseHash = computeSha256(content);

    const changeSet: CodeChangeSet = {
      changeSetId: 'cs_test_3',
      projectId: 'proj_1',
      workspaceId: 'ws_1',
      actorId: 'dev_a',
      deviceId: 'device_a',
      sequence: 3,
      createdAt: new Date().toISOString(),
      files: [
        {
          path: filePath,
          changeType: 'deleted',
          baseHash,
        },
      ],
      totalSizeBytes: 100,
    };

    const result = applier.applyChangeSet(changeSet, { workspaceRoot: workspacePath });

    assert.strictEqual(result.success, true);
    assert.strictEqual(result.status, 'VERIFIED');
    assert.strictEqual(fs.existsSync(absPath), false);
  });

  test('Test 4: Local file modified since sender base -> CONFLICTED, local content preserved', () => {
    const applier = new ChangeSetApplierService();
    const filePath = 'src/conflict-file.ts';
    const absPath = path.join(workspacePath, filePath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });

    const originalSenderBase = 'original base content\n';
    const baseHash = computeSha256(originalSenderBase);

    // Local user modified the file before receiving update!
    const localModifiedContent = 'local developer modifications\n';
    fs.writeFileSync(absPath, localModifiedContent, 'utf-8');

    const incomingSenderUpdate = 'remote developer update\n';
    const newHash = computeSha256(incomingSenderUpdate);

    const changeSet: CodeChangeSet = {
      changeSetId: 'cs_test_4',
      projectId: 'proj_1',
      workspaceId: 'ws_1',
      actorId: 'dev_a',
      deviceId: 'device_a',
      sequence: 4,
      createdAt: new Date().toISOString(),
      files: [
        {
          path: filePath,
          changeType: 'modified',
          baseHash, // sender expected original base, but local content differs!
          newHash,
          contentFallback: incomingSenderUpdate,
        },
      ],
      totalSizeBytes: 400,
    };

    const startTime = performance.now();
    const result = applier.applyChangeSet(changeSet, { workspaceRoot: workspacePath });
    const conflictLatency = performance.now() - startTime;

    assert.strictEqual(result.success, false);
    assert.strictEqual(result.status, 'CONFLICTED');
    assert.deepStrictEqual(result.conflictFiles, [filePath]);

    // Local content MUST be preserved!
    const preservedContent = fs.readFileSync(absPath, 'utf-8');
    assert.strictEqual(preservedContent, localModifiedContent);

    console.log(`  ✔ Conflict Detection Latency: ${conflictLatency.toFixed(2)}ms`);
  });

  test('Test 5: Wrong baseHash marks CONFLICTED and protects local file', () => {
    const applier = new ChangeSetApplierService();
    const filePath = 'src/wrong-base.ts';
    const absPath = path.join(workspacePath, filePath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });

    const currentContent = 'current file content on machine B\n';
    fs.writeFileSync(absPath, currentContent, 'utf-8');

    const wrongBaseHash = 'sha256:0000000000000000000000000000000000000000000000000000000000000000';

    const changeSet: CodeChangeSet = {
      changeSetId: 'cs_test_5',
      projectId: 'proj_1',
      workspaceId: 'ws_1',
      actorId: 'dev_a',
      deviceId: 'device_a',
      sequence: 5,
      createdAt: new Date().toISOString(),
      files: [
        {
          path: filePath,
          changeType: 'modified',
          baseHash: wrongBaseHash,
          newHash: computeSha256('new data\n'),
          contentFallback: 'new data\n',
        },
      ],
      totalSizeBytes: 200,
    };

    const result = applier.applyChangeSet(changeSet, { workspaceRoot: workspacePath });

    assert.strictEqual(result.success, false);
    assert.strictEqual(result.status, 'CONFLICTED');
    assert.strictEqual(fs.readFileSync(absPath, 'utf-8'), currentContent);
  });

  test('Test 6: Corrupted patch triggers rollback, returns FAILED, preserves original file', () => {
    const applier = new ChangeSetApplierService();
    const filePath = 'src/corrupt-test.ts';
    const absPath = path.join(workspacePath, filePath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });

    const originalContent = 'export const val = 100;\n';
    fs.writeFileSync(absPath, originalContent, 'utf-8');

    const baseHash = computeSha256(originalContent);
    // Give a wrong expected newHash (corrupted expected hash)
    const expectedNewHash = 'sha256:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff';

    const changeSet: CodeChangeSet = {
      changeSetId: 'cs_test_6',
      projectId: 'proj_1',
      workspaceId: 'ws_1',
      actorId: 'dev_a',
      deviceId: 'device_a',
      sequence: 6,
      createdAt: new Date().toISOString(),
      files: [
        {
          path: filePath,
          changeType: 'modified',
          baseHash,
          newHash: expectedNewHash, // Hash mismatch!
          contentFallback: 'export const val = 200;\n',
        },
      ],
      totalSizeBytes: 300,
    };

    const startTime = performance.now();
    const result = applier.applyChangeSet(changeSet, { workspaceRoot: workspacePath });
    const verificationLatency = performance.now() - startTime;

    assert.strictEqual(result.success, false);
    assert.strictEqual(result.status, 'FAILED');
    assert.match(result.failureReason || '', /VERIFICATION_FAILED/);

    // Rollback MUST restore original file
    assert.strictEqual(fs.readFileSync(absPath, 'utf-8'), originalContent);

    console.log(`  ✔ Verification & Rollback Latency: ${verificationLatency.toFixed(2)}ms`);
  });

  test('Test 7: Project A patch received by Project B user is REJECTED', () => {
    const receiver = new ChangeSetReceiverService();

    const changeSet: CodeChangeSet = {
      changeSetId: 'cs_test_7',
      projectId: 'proj_A',
      workspaceId: 'ws_project_A',
      actorId: 'dev_hacker',
      deviceId: 'device_hacker',
      sequence: 1,
      createdAt: new Date().toISOString(),
      files: [
        {
          path: 'src/secret.ts',
          changeType: 'added',
          newHash: computeSha256('hacked'),
          contentFallback: 'hacked',
        },
      ],
      totalSizeBytes: 100,
    };

    // User is authenticated for ws_project_B
    const ack = receiver.processIncomingChangeSet(changeSet, 'ws_project_B', workspacePath);

    assert.strictEqual(ack.type, 'changeset:failed');
    assert.match((ack as any).error, /ERR_UNAUTHORIZED/);
  });

  test('Test 8: Duplicate ChangeSet is applied exactly once (idempotent)', () => {
    const receiver = new ChangeSetReceiverService();
    const filePath = 'src/idempotent.ts';
    const absPath = path.join(workspacePath, filePath);
    if (fs.existsSync(absPath)) fs.unlinkSync(absPath);

    const content = 'export const idemp = true;\n';
    const newHash = computeSha256(content);

    const changeSet: CodeChangeSet = {
      changeSetId: 'cs_test_8_dup',
      projectId: 'proj_1',
      workspaceId: 'ws_1',
      actorId: 'dev_a',
      deviceId: 'device_a',
      sequence: 8,
      createdAt: new Date().toISOString(),
      files: [
        {
          path: filePath,
          changeType: 'added',
          newHash,
          contentFallback: content,
        },
      ],
      totalSizeBytes: 200,
    };

    const ack1 = receiver.processIncomingChangeSet(changeSet, 'ws_1', workspacePath);
    assert.strictEqual((ack1 as ChangeSetAckEvent).status, 'VERIFIED');

    // Process second time (duplicate)
    const ack2 = receiver.processIncomingChangeSet(changeSet, 'ws_1', workspacePath);
    assert.strictEqual((ack2 as ChangeSetAckEvent).status, 'VERIFIED');

    assert.strictEqual(fs.readFileSync(absPath, 'utf-8'), content);
  });

  test('Test 9: Restart daemon after receiving a ChangeSet recovers pending state', () => {
    const storageDir = path.join(tmpDir, 'incoming_storage');
    fs.mkdirSync(storageDir, { recursive: true });

    const receiver1 = new ChangeSetReceiverService(storageDir);
    const filePath = 'src/recovered.ts';
    const absPath = path.join(workspacePath, filePath);
    if (fs.existsSync(absPath)) fs.unlinkSync(absPath);

    const content = 'export const recovered = 42;\n';
    const newHash = computeSha256(content);

    const changeSet: CodeChangeSet = {
      changeSetId: 'cs_test_9_recover',
      projectId: 'proj_1',
      workspaceId: 'ws_1',
      actorId: 'dev_a',
      deviceId: 'device_a',
      sequence: 9,
      createdAt: new Date().toISOString(),
      files: [
        {
          path: filePath,
          changeType: 'added',
          newHash,
          contentFallback: content,
        },
      ],
      totalSizeBytes: 200,
    };

    // Store without workspaceRoot (simulating received while workspace wasn't loaded)
    receiver1.processIncomingChangeSet(changeSet, 'ws_1');

    // Simulate daemon restart with new receiver instance loading storageDir
    const receiver2 = new ChangeSetReceiverService(storageDir);
    receiver2.recoverPendingChangeSets(workspacePath);

    const record = receiver2.getRecord('cs_test_9_recover');
    assert.strictEqual(record?.status, 'VERIFIED');
    assert.strictEqual(fs.readFileSync(absPath, 'utf-8'), content);
  });

  test('Test 10: E2E Real-machine Auto-Sync Scenario (Developer A changes auth.ts -> Developer B receives & applies automatically without git pull)', async () => {
    const clients: Set<WebSocket> = new Set();

    const serverWs = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await new Promise<void>(resolve => serverWs.once('listening', resolve));
    const address = serverWs.address();
    assert.ok(address && typeof address !== 'string');
    const cloudPort = address.port;

    serverWs.on('connection', (ws) => {
      clients.add(ws);
      ws.on('message', (msg) => {
        const raw = msg.toString();
        const event = JSON.parse(raw);
        if (event.type === 'connection:hello') {
          ws.send(JSON.stringify({ type: 'connection:ack', workspaceId: event.workspaceId }));
          return;
        }
        // Relay event to all other clients in workspace
        for (const client of clients) {
          if (client !== ws && client.readyState === WebSocket.OPEN) {
            client.send(raw);
          }
        }
      });
      ws.on('close', () => {
        clients.delete(ws);
      });
    });

    // Create Machine A workspace & Daemon A
    const workspaceDirA = path.join(tmpDir, 'machineA');
    fs.mkdirSync(workspaceDirA, { recursive: true });
    const authFileA = path.join(workspaceDirA, 'backend', 'auth.ts');
    fs.mkdirSync(path.dirname(authFileA), { recursive: true });
    const initialAuthContent = '// Auth service initial v1\nexport function authenticate() { return true; }\n';
    fs.writeFileSync(authFileA, initialAuthContent, 'utf-8');

    const daemonA = new CodeSyncDaemon({
      port: 0,
      workspacePath: workspaceDirA,
      workspaceId: 'ws_e2e_sync',
      developerId: 'dev_A_backend',
    });
    await daemonA.start();
    await daemonA.connectCloud({
      serverUrl: `ws://127.0.0.1:${cloudPort}`,
      workspaceId: 'ws_e2e_sync',
      developerId: 'dev_A_backend',
      providerId: 'antigravity',
    });

    // Create Machine B workspace & Daemon B
    const workspaceDirB = path.join(tmpDir, 'machineB');
    fs.mkdirSync(workspaceDirB, { recursive: true });
    const authFileB = path.join(workspaceDirB, 'backend', 'auth.ts');
    fs.mkdirSync(path.dirname(authFileB), { recursive: true });
    // Machine B starts with the exact same initial base file
    fs.writeFileSync(authFileB, initialAuthContent, 'utf-8');

    const daemonB = new CodeSyncDaemon({
      port: 0,
      workspacePath: workspaceDirB,
      workspaceId: 'ws_e2e_sync',
      developerId: 'dev_B_frontend',
    });
    await daemonB.start();
    await daemonB.connectCloud({
      serverUrl: `ws://127.0.0.1:${cloudPort}`,
      workspaceId: 'ws_e2e_sync',
      developerId: 'dev_B_frontend',
      providerId: 'antigravity',
    });

    // Give WebSockets time to handshake
    await new Promise((res) => setTimeout(res, 200));

    // Developer A edits backend/auth.ts
    const updatedAuthContent = '// Auth service updated v2\nexport function authenticate() { return false; }\n';

    const e2eStartTime = performance.now();

    // Trigger edit on Machine A
    fs.writeFileSync(authFileA, updatedAuthContent, 'utf-8');
    daemonA.watcherService.handleRawChange(authFileA, 'modified');

    // Trigger batch flush on Daemon A
    daemonA.changeSetBuilder.flushBatch();

    // Wait for WebSocket relay & automatic application on Machine B
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('E2E auto sync timed out waiting for Machine B file application'));
      }, 5000);

      const checkInterval = setInterval(() => {
        if (fs.existsSync(authFileB)) {
          const contentB = fs.readFileSync(authFileB, 'utf-8');
          if (contentB === updatedAuthContent) {
            clearInterval(checkInterval);
            clearTimeout(timeout);
            resolve();
          }
        }
      }, 50);
    });

    const e2eLatency = performance.now() - e2eStartTime;

    // Verify Machine B contains the exact update automatically WITHOUT running git pull!
    const contentBFinal = fs.readFileSync(authFileB, 'utf-8');
    assert.strictEqual(contentBFinal, updatedAuthContent);
    assert.strictEqual(computeSha256(contentBFinal), computeSha256(updatedAuthContent));

    console.log(`  ✔ E2E Realtime Auto-Sync Latency (Developer A -> Developer B disk without git pull): ${e2eLatency.toFixed(2)}ms`);

    // Cleanup
    await daemonA.stop();
    await daemonB.stop();
    await new Promise((res) => serverWs.close(() => res(null)));
  });
});
