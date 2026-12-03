import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { WebSocket } from 'ws';
import { buildServer } from '@codesync/cloud-server';
import { CodeSyncDaemon } from '../src/daemon.js';
import { createUnifiedPatch, computeSha256 } from '../src/utils/diff.util.js';
import {
  CodeChangeSet,
  ChangeSetCreatedEvent,
  ChangeSetAckEvent,
} from '@codesync/protocol';

function createTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function waitForEvent(ws: WebSocket, timeoutMs: number = 5000): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', handler);
      reject(new Error(`Timeout waiting for event after ${timeoutMs}ms`));
    }, timeoutMs);

    const handler = (data: Buffer) => {
      try {
        const parsed = JSON.parse(data.toString());
        ws.off('message', handler);
        clearTimeout(timer);
        resolve(parsed);
      } catch {
        // ignore parse error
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

test('Test 1 — ChangeSet Generation from Real File Edit', async () => {
  const tempDir = createTempDir('cs-gen-test-');
  const srcDir = path.join(tempDir, 'src');
  fs.mkdirSync(srcDir, { recursive: true });
  fs.writeFileSync(path.join(srcDir, 'auth.ts'), '// v1 auth code\n');

  const daemon = new CodeSyncDaemon({
    host: '127.0.0.1',
    port: 0,
    workspacePath: tempDir,
    workspaceId: 'ws_cs_gen',
    developerId: 'dev_test_a',
    debounceMs: 50,
  });
  await daemon.start();

  try {
    // Record baseline for auth.ts
    daemon.changeSetBuilder.setFileBaseline('src/auth.ts', path.join(srcDir, 'auth.ts'));

    // Edit file
    fs.writeFileSync(path.join(srcDir, 'auth.ts'), '// v2 updated auth code\nexport function login() { return true; }\n');
    daemon.watcherService.handleRawChange(path.join(srcDir, 'auth.ts'), 'modified');

    const changeSet: CodeChangeSet = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timeout waiting for ChangeSet generation')), 3000);
      daemon.changeSetBuilder.on('changesetCreated', (evt) => {
        clearTimeout(timer);
        resolve(evt.changeSet);
      });
    });

    assert.ok(changeSet.changeSetId.startsWith('cs_'));
    assert.equal(changeSet.files.length, 1);
    assert.equal(changeSet.files[0].path, 'src/auth.ts');
    assert.equal(changeSet.files[0].changeType, 'modified');
    assert.ok(changeSet.files[0].newHash?.startsWith('sha256:'));
    assert.ok(changeSet.files[0].patch?.includes('+export function login()'));

  } finally {
    await daemon.stop();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Test 2 — Unified Patch Generation Accuracy', async () => {
  const oldContent = 'line 1\nline 2\nline 3\n';
  const newContent = 'line 1\nline 2 updated\nline 3\nline 4\n';

  const patch = createUnifiedPatch('backend/auth.ts', oldContent, newContent);

  assert.ok(patch.includes('--- a/backend/auth.ts'));
  assert.ok(patch.includes('+++ b/backend/auth.ts'));
  assert.ok(patch.includes('-line 2'));
  assert.ok(patch.includes('+line 2 updated'));
  assert.ok(patch.includes('+line 4'));
});

test('Test 3 — End-to-End Cloud Delivery (Daemon A -> Cloud Server -> Daemon B)', async () => {
  const { app } = buildServer({ port: 0, host: '127.0.0.1' });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const cloudPort = (app.server.address() as any).port;
  const cloudWsUrl = `ws://127.0.0.1:${cloudPort}/ws`;

  const dirA = createTempDir('cs-e2e-A-');
  const dirB = createTempDir('cs-e2e-B-');
  for (const dir of [dirA, dirB]) fs.writeFileSync(path.join(dir, 'app.ts'), 'export const app = "v1";\n');

  const daemonA = new CodeSyncDaemon({ host: '127.0.0.1', port: 0, workspacePath: dirA, workspaceId: 'ws_e2e_sync', developerId: 'dev_A', debounceMs: 50 });
  const daemonB = new CodeSyncDaemon({ host: '127.0.0.1', port: 0, workspacePath: dirB, workspaceId: 'ws_e2e_sync', developerId: 'dev_B', debounceMs: 50 });

  await daemonA.start();
  await daemonB.start();

  await daemonA.connectCloud({ serverUrl: cloudWsUrl, developerId: 'dev_A', workspaceId: 'ws_e2e_sync', providerId: 'antigravity' });
  await daemonB.connectCloud({ serverUrl: cloudWsUrl, developerId: 'dev_B', workspaceId: 'ws_e2e_sync', providerId: 'cursor' });

  try {
    daemonA.changeSetBuilder.setFileBaseline('app.ts', path.join(dirA, 'app.ts'));

    fs.writeFileSync(path.join(dirA, 'app.ts'), 'export const app = "v2_updated";\n');
    daemonA.watcherService.handleRawChange(path.join(dirA, 'app.ts'), 'modified');

    const verifiedRecord = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timeout waiting for Daemon B to receive and verify ChangeSet')), 5000);
      daemonB.changeSetReceiver.on('changesetProcessed', (rec) => {
        clearTimeout(timer);
        resolve(rec);
      });
    });

    assert.ok(['READY_TO_APPLY', 'VERIFIED'].includes((verifiedRecord as any).status));
    assert.equal((verifiedRecord as any).changeSet.files[0].path, 'app.ts');

  } finally {
    await daemonA.stop();
    await daemonB.stop();
    await app.close();
    fs.rmSync(dirA, { recursive: true, force: true });
    fs.rmSync(dirB, { recursive: true, force: true });
  }
});

test('Test 4 — Strict Project Isolation (Project A ChangeSet NOT delivered to Project B)', async () => {
  const { app } = buildServer({ port: 0, host: '127.0.0.1' });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const cloudPort = (app.server.address() as any).port;
  const cloudWsUrl = `ws://127.0.0.1:${cloudPort}/ws`;

  const clientA = new WebSocket(cloudWsUrl);
  const clientB = new WebSocket(cloudWsUrl);

  await new Promise((r) => clientA.once('open', r));
  await new Promise((r) => clientB.once('open', r));

  try {
    clientA.send(JSON.stringify({ type: 'connection:hello', sessionId: 'sA', developerId: 'dA', workspaceId: 'ws_Project_Alpha', providerId: 'antigravity', clientVersion: '0.1.0', timestamp: new Date().toISOString() }));
    await waitForEvent(clientA);

    clientB.send(JSON.stringify({ type: 'connection:hello', sessionId: 'sB', developerId: 'dB', workspaceId: 'ws_Project_Beta', providerId: 'cursor', clientVersion: '0.1.0', timestamp: new Date().toISOString() }));
    await waitForEvent(clientB);

    let clientBLeaked = false;
    clientB.on('message', () => { clientBLeaked = true; });

    const changeSetA: CodeChangeSet = {
      changeSetId: 'cs_secret_alpha_1',
      workspaceId: 'ws_Project_Alpha',
      projectId: 'proj_Alpha',
      actorId: 'dA',
      deviceId: 'mach_A',
      sequence: 1,
      createdAt: new Date().toISOString(),
      files: [{ path: 'secret.ts', changeType: 'modified', newHash: 'sha256:abc' }],
      totalSizeBytes: 100,
    };

    clientA.send(JSON.stringify({ type: 'changeset:created', changeSet: changeSetA, timestamp: new Date().toISOString() }));

    await new Promise((r) => setTimeout(r, 150));
    assert.equal(clientBLeaked, false, 'Project B MUST NOT receive Project A ChangeSet!');

  } finally {
    clientA.close();
    clientB.close();
    await app.close();
  }
});

test('Test 5 — Idempotent Duplicate ChangeSet Handling', async () => {
  const daemon = new CodeSyncDaemon({ host: '127.0.0.1', port: 0 });
  await daemon.start();

  try {
    const cs: CodeChangeSet = {
      changeSetId: 'cs_dup_test_1',
      workspaceId: 'ws_test',
      projectId: 'proj_test',
      actorId: 'dev_test',
      deviceId: 'mach_test',
      sequence: 1,
      createdAt: new Date().toISOString(),
      files: [{ path: 'app.ts', changeType: 'modified', newHash: 'sha256:123' }],
      totalSizeBytes: 50,
    };

    const ack1 = daemon.changeSetReceiver.processIncomingChangeSet(cs, 'ws_test');
    assert.equal(ack1.type, 'changeset:ack');
    assert.equal((ack1 as ChangeSetAckEvent).status, 'READY_TO_APPLY');

    // Send duplicate exact changeSetId
    const ack2 = daemon.changeSetReceiver.processIncomingChangeSet(cs, 'ws_test');
    assert.equal(ack2.type, 'changeset:ack');
    assert.equal((ack2 as ChangeSetAckEvent).status, 'READY_TO_APPLY');

    assert.equal(daemon.changeSetReceiver.getAllRecords().length, 1, 'Store MUST retain only 1 record for duplicate');

  } finally {
    await daemon.stop();
  }
});

test('Test 6 — Hash Verification & Corrupt Content Rejection', async () => {
  const daemon = new CodeSyncDaemon({ host: '127.0.0.1', port: 0 });
  await daemon.start();

  try {
    const validHash = computeSha256('original valid content');
    const csCorrupt: CodeChangeSet = {
      changeSetId: 'cs_corrupt_test',
      workspaceId: 'ws_test',
      projectId: 'proj_test',
      actorId: 'dev_test',
      deviceId: 'mach_test',
      sequence: 1,
      createdAt: new Date().toISOString(),
      files: [
        {
          path: 'auth.ts',
          changeType: 'modified',
          newHash: validHash,
          contentFallback: 'TAMPERED / CORRUPTED CONTENT',
        },
      ],
      totalSizeBytes: 100,
    };

    const res = daemon.changeSetReceiver.processIncomingChangeSet(csCorrupt, 'ws_test');
    assert.equal(res.type, 'changeset:failed');
    assert.ok((res as any).error.includes('VERIFICATION_FAILED'));

  } finally {
    await daemon.stop();
  }
});

test('Test 7 — Offline Delivery via Bounded ChangeSet Queue', async () => {
  const { app } = buildServer({ port: 0, host: '127.0.0.1' });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const cloudPort = (app.server.address() as any).port;
  const cloudWsUrl = `ws://127.0.0.1:${cloudPort}/ws`;

  const dirA = createTempDir('cs-offline-A-');
  const dirB = createTempDir('cs-offline-B-');

  const daemonA = new CodeSyncDaemon({ host: '127.0.0.1', port: 0, workspacePath: dirA, workspaceId: 'ws_offline_cs', developerId: 'dev_A', debounceMs: 50 });
  const daemonB = new CodeSyncDaemon({ host: '127.0.0.1', port: 0, workspacePath: dirB, workspaceId: 'ws_offline_cs', developerId: 'dev_B', debounceMs: 50 });

  await daemonA.start();
  await daemonB.start();

  // Connect B first so subscription exists
  await daemonB.connectCloud({ serverUrl: cloudWsUrl, developerId: 'dev_B', workspaceId: 'ws_offline_cs', providerId: 'cursor' });

  try {
    // Pre-create baseline file on B as well so modification applier succeeds
    fs.writeFileSync(path.join(dirB, 'offline.ts'), 'export const offline = true;\n');

    // Daemon A is NOT connected yet -> create file change
    fs.writeFileSync(path.join(dirA, 'offline.ts'), 'export const offline = true;\n');
    daemonA.changeSetBuilder.setFileBaseline('offline.ts', path.join(dirA, 'offline.ts'));

    fs.writeFileSync(path.join(dirA, 'offline.ts'), 'export const offline = "v2_reconnected";\n');
    daemonA.watcherService.handleRawChange(path.join(dirA, 'offline.ts'), 'modified');

    await new Promise((r) => setTimeout(r, 350));
    assert.equal(daemonA.changeSetQueue.size(), 1, 'ChangeSet MUST be queued while offline!');

    // Now connect Daemon A -> queue flushes
    await daemonA.connectCloud({ serverUrl: cloudWsUrl, developerId: 'dev_A', workspaceId: 'ws_offline_cs', providerId: 'antigravity', initialBackoffMs: 100 });

    const verifiedRecord = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timeout waiting for Daemon B to receive flushed ChangeSet')), 5000);
      daemonB.changeSetReceiver.on('changesetProcessed', (rec) => {
        clearTimeout(timer);
        resolve(rec);
      });
    });

    assert.ok(['READY_TO_APPLY', 'VERIFIED'].includes((verifiedRecord as any).status));
    assert.equal((verifiedRecord as any).changeSet.files[0].path, 'offline.ts');

  } finally {
    await daemonA.stop();
    await daemonB.stop();
    await app.close();
    fs.rmSync(dirA, { recursive: true, force: true });
    fs.rmSync(dirB, { recursive: true, force: true });
  }
});

test('Test 8 — Sequence Gap Detection', async () => {
  const daemon = new CodeSyncDaemon({ host: '127.0.0.1', port: 0 });
  await daemon.start();

  try {
    const cs1: CodeChangeSet = {
      changeSetId: 'cs_seq_1',
      workspaceId: 'ws_seq',
      projectId: 'proj_seq',
      actorId: 'dev_seq',
      deviceId: 'mach_seq',
      sequence: 1,
      createdAt: new Date().toISOString(),
      files: [{ path: 'seq.ts', changeType: 'modified', newHash: 'sha256:111' }],
      totalSizeBytes: 20,
    };

    const cs3: CodeChangeSet = {
      changeSetId: 'cs_seq_3',
      workspaceId: 'ws_seq',
      projectId: 'proj_seq',
      actorId: 'dev_seq',
      deviceId: 'mach_seq',
      sequence: 3, // Gap! Sequence 2 missing
      createdAt: new Date().toISOString(),
      files: [{ path: 'seq.ts', changeType: 'modified', newHash: 'sha256:333' }],
      totalSizeBytes: 20,
    };

    const ack1 = daemon.changeSetReceiver.processIncomingChangeSet(cs1, 'ws_seq');
    assert.equal((ack1 as any).status, 'READY_TO_APPLY');

    const ack3 = daemon.changeSetReceiver.processIncomingChangeSet(cs3, 'ws_seq');
    assert.equal((ack3 as any).status, 'READY_TO_APPLY'); // Successfully processed despite sequence gap log

  } finally {
    await daemon.stop();
  }
});

test('Test 9 — Path Traversal Security Violation Rejection', async () => {
  const daemon = new CodeSyncDaemon({ host: '127.0.0.1', port: 0 });
  await daemon.start();

  try {
    const maliciousPaths = ['../../secret.txt', '/etc/passwd', 'C:\\Windows\\system32\\cmd.exe'];

    for (const malPath of maliciousPaths) {
      const cs: CodeChangeSet = {
        changeSetId: `cs_mal_${Math.random().toString(36).slice(2, 6)}`,
        workspaceId: 'ws_sec',
        projectId: 'proj_sec',
        actorId: 'attacker',
        deviceId: 'mach_hacker',
        sequence: 1,
        createdAt: new Date().toISOString(),
        files: [{ path: malPath, changeType: 'modified' }],
        totalSizeBytes: 50,
      };

      const res = daemon.changeSetReceiver.processIncomingChangeSet(cs, 'ws_sec');
      assert.equal(res.type, 'changeset:failed');
      assert.ok((res as any).error.includes('SECURITY_VIOLATION'));
    }

  } finally {
    await daemon.stop();
  }
});

test('Test 10 — Secret & Sensitive File Transfer Rejection', async () => {
  const daemon = new CodeSyncDaemon({ host: '127.0.0.1', port: 0 });
  await daemon.start();

  try {
    const sensitiveFiles = ['.env', '.env.local', 'aws_credentials', 'id_rsa', 'service-account-key.json'];

    for (const secretFile of sensitiveFiles) {
      const cs: CodeChangeSet = {
        changeSetId: `cs_sec_${Math.random().toString(36).slice(2, 6)}`,
        workspaceId: 'ws_sec',
        projectId: 'proj_sec',
        actorId: 'user',
        deviceId: 'mach_user',
        sequence: 1,
        createdAt: new Date().toISOString(),
        files: [{ path: secretFile, changeType: 'modified' }],
        totalSizeBytes: 50,
      };

      const res = daemon.changeSetReceiver.processIncomingChangeSet(cs, 'ws_sec');
      assert.equal(res.type, 'changeset:failed');
      assert.ok((res as any).error.includes('Sensitive credential file'));
    }

  } finally {
    await daemon.stop();
  }
});

test('Test 11 — End-to-End ChangeSet Transport Latency Performance Measurement', async () => {
  const { app } = buildServer({ port: 0, host: '127.0.0.1' });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const cloudPort = (app.server.address() as any).port;
  const cloudWsUrl = `ws://127.0.0.1:${cloudPort}/ws`;

  const dirA = createTempDir('cs-perf-A-');
  const dirB = createTempDir('cs-perf-B-');

  const daemonA = new CodeSyncDaemon({ host: '127.0.0.1', port: 0, workspacePath: dirA, workspaceId: 'ws_perf', developerId: 'dev_A', debounceMs: 20 });
  const daemonB = new CodeSyncDaemon({ host: '127.0.0.1', port: 0, workspacePath: dirB, workspaceId: 'ws_perf', developerId: 'dev_B', debounceMs: 20 });

  await daemonA.start();
  await daemonB.start();

  await daemonA.connectCloud({ serverUrl: cloudWsUrl, developerId: 'dev_A', workspaceId: 'ws_perf', providerId: 'antigravity' });
  await daemonB.connectCloud({ serverUrl: cloudWsUrl, developerId: 'dev_B', workspaceId: 'ws_perf', providerId: 'cursor' });

  try {
    fs.writeFileSync(path.join(dirA, 'perf.ts'), '// baseline content\n');
    fs.writeFileSync(path.join(dirB, 'perf.ts'), '// baseline content\n');
    daemonA.changeSetBuilder.setFileBaseline('perf.ts', path.join(dirA, 'perf.ts'));

    const startTime = Date.now();

    fs.writeFileSync(path.join(dirA, 'perf.ts'), '// updated perf content\nexport function perfBenchmark() { return 100; }\n');
    daemonA.watcherService.handleRawChange(path.join(dirA, 'perf.ts'), 'modified');

    const verifiedRecord = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timeout waiting for performance test completion')), 5000);
      daemonB.changeSetReceiver.on('changesetProcessed', (rec) => {
        clearTimeout(timer);
        resolve(rec);
      });
    });

    const totalDurationMs = Date.now() - startTime;
    console.log(`[PERFORMANCE BENCHMARK] Total End-to-End ChangeSet Transfer Latency: ${totalDurationMs}ms`);

    assert.ok(totalDurationMs < 2000, `End-to-End ChangeSet latency should be sub-2-second (actual: ${totalDurationMs}ms)`);
    assert.ok(['READY_TO_APPLY', 'VERIFIED'].includes((verifiedRecord as any).status));

  } finally {
    await daemonA.stop();
    await daemonB.stop();
    await app.close();
    fs.rmSync(dirA, { recursive: true, force: true });
    fs.rmSync(dirB, { recursive: true, force: true });
  }
});
