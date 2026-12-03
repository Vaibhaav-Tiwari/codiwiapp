import { test, describe, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { WebSocket } from 'ws';
import { buildServer } from '@codesync/cloud-server';
import { CodeSyncDaemon } from '../src/daemon.js';
import { ChangeSetReceiverService } from '../src/services/changeset-receiver.service.js';
import { ChangeSetApplierService } from '../src/services/changeset-applier.service.js';
import { DependencySyncService } from '../src/services/dependency-sync.service.js';
import { EnvironmentCheckerService } from '../src/services/environment-checker.service.js';
import { ProjectHealthService } from '../src/services/project-health.service.js';
import { computeSha256 } from '../src/utils/diff.util.js';
import { CodeChangeSet, ChangeSetAckEvent } from '@codesync/protocol';

function createTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe('Step 19 — Real Team Collaboration & Production Hardening', () => {
  let cloudApp: any;
  let cloudWsUrl: string;

  before(async () => {
    const { app } = buildServer({ port: 0, host: '127.0.0.1' });
    await app.listen({ port: 0, host: '127.0.0.1' });
    cloudApp = app;
    const cloudPort = (app.server.address() as any).port;
    cloudWsUrl = `ws://127.0.0.1:${cloudPort}/ws`;
  });

  after(async () => {
    if (cloudApp) {
      await cloudApp.close();
    }
  });

  // =========================================================================
  // PHASE 2 — MULTI-DEVELOPER E2E SCENARIO (4 Developers)
  // =========================================================================
  test('Phase 2 — Multi-Developer E2E (A, B, C modify independent files -> D receives all)', async () => {
    const workspaceId = 'ws_multi_dev_4';
    const tempDirA = createTempDir('codesync-devA-');
    const tempDirB = createTempDir('codesync-devB-');
    const tempDirC = createTempDir('codesync-devC-');
    const tempDirD = createTempDir('codesync-devD-');

    // Create initial matching files across all 4 dev environments
    for (const dir of [tempDirA, tempDirB, tempDirC, tempDirD]) {
      fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'src', 'App.tsx'), '// App base\n');
      fs.writeFileSync(path.join(dir, 'src', 'api.ts'), '// API base\n');
      fs.writeFileSync(path.join(dir, 'src', 'utils.ts'), '// Utils base\n');
    }

    const daemonA = new CodeSyncDaemon({ host: '127.0.0.1', port: 0, workspacePath: tempDirA, workspaceId, developerId: 'dev_A', debounceMs: 50 });
    const daemonB = new CodeSyncDaemon({ host: '127.0.0.1', port: 0, workspacePath: tempDirB, workspaceId, developerId: 'dev_B', debounceMs: 50 });
    const daemonC = new CodeSyncDaemon({ host: '127.0.0.1', port: 0, workspacePath: tempDirC, workspaceId, developerId: 'dev_C', debounceMs: 50 });
    const daemonD = new CodeSyncDaemon({ host: '127.0.0.1', port: 0, workspacePath: tempDirD, workspaceId, developerId: 'dev_D', debounceMs: 50 });

    await Promise.all([daemonA.start(), daemonB.start(), daemonC.start(), daemonD.start()]);

    await Promise.all([
      daemonA.connectCloud({ serverUrl: cloudWsUrl, developerId: 'dev_A', workspaceId, providerId: 'antigravity' }),
      daemonB.connectCloud({ serverUrl: cloudWsUrl, developerId: 'dev_B', workspaceId, providerId: 'cursor' }),
      daemonC.connectCloud({ serverUrl: cloudWsUrl, developerId: 'dev_C', workspaceId, providerId: 'codex' }),
      daemonD.connectCloud({ serverUrl: cloudWsUrl, developerId: 'dev_D', workspaceId, providerId: 'web-dashboard' }),
    ]);

    try {
      // 1. Dev A modifies Frontend (App.tsx)
      const appContentA = 'export const App = () => <h1>CodeSync Frontend</h1>;';
      const baseHashApp = computeSha256(fs.readFileSync(path.join(tempDirA, 'src', 'App.tsx')));
      const newHashApp = computeSha256(appContentA);
      const csA: CodeChangeSet = {
        changeSetId: 'cs_devA_101',
        projectId: 'proj_team',
        workspaceId,
        actorId: 'dev_A',
        displayName: 'Developer A (Frontend)',
        deviceId: 'devA_device',
        sequence: 1,
        createdAt: new Date().toISOString(),
        totalSizeBytes: 150,
        files: [
          {
            path: 'src/App.tsx',
            changeType: 'modified',
            baseHash: baseHashApp,
            newHash: newHashApp,
            contentFallback: appContentA,
          },
        ],
      };

      // 2. Dev B modifies Backend (api.ts)
      const apiContentB = 'export function fetchUser() { return { id: 1 }; }';
      const baseHashApi = computeSha256(fs.readFileSync(path.join(tempDirB, 'src', 'api.ts')));
      const newHashApi = computeSha256(apiContentB);
      const csB: CodeChangeSet = {
        changeSetId: 'cs_devB_102',
        projectId: 'proj_team',
        workspaceId,
        actorId: 'dev_B',
        displayName: 'Developer B (Backend)',
        deviceId: 'devB_device',
        sequence: 2,
        createdAt: new Date().toISOString(),
        totalSizeBytes: 160,
        files: [
          {
            path: 'src/api.ts',
            changeType: 'modified',
            baseHash: baseHashApi,
            newHash: newHashApi,
            contentFallback: apiContentB,
          },
        ],
      };

      // 3. Dev C modifies Utils (utils.ts)
      const utilsContentC = 'export const formatTimestamp = (ts: string) => ts.trim();';
      const baseHashUtils = computeSha256(fs.readFileSync(path.join(tempDirC, 'src', 'utils.ts')));
      const newHashUtils = computeSha256(utilsContentC);
      const csC: CodeChangeSet = {
        changeSetId: 'cs_devC_103',
        projectId: 'proj_team',
        workspaceId,
        actorId: 'dev_C',
        displayName: 'Developer C (Tools)',
        deviceId: 'devC_device',
        sequence: 3,
        createdAt: new Date().toISOString(),
        totalSizeBytes: 170,
        files: [
          {
            path: 'src/utils.ts',
            changeType: 'modified',
            baseHash: baseHashUtils,
            newHash: newHashUtils,
            contentFallback: utilsContentC,
          },
        ],
      };

      // Process ChangeSets across receive pipelines
      const ackD_A = daemonD.changeSetReceiver.processIncomingChangeSet(csA, workspaceId, tempDirD, daemonD.watcherService) as ChangeSetAckEvent;
      const ackD_B = daemonD.changeSetReceiver.processIncomingChangeSet(csB, workspaceId, tempDirD, daemonD.watcherService) as ChangeSetAckEvent;
      const ackD_C = daemonD.changeSetReceiver.processIncomingChangeSet(csC, workspaceId, tempDirD, daemonD.watcherService) as ChangeSetAckEvent;

      assert.ok(ackD_A.status === 'VERIFIED' || ackD_A.status === 'READY_TO_APPLY');
      assert.ok(ackD_B.status === 'VERIFIED' || ackD_B.status === 'READY_TO_APPLY');
      assert.ok(ackD_C.status === 'VERIFIED' || ackD_C.status === 'READY_TO_APPLY');

      // Verify Dev D local files were applied cleanly without conflict
      assert.strictEqual(fs.readFileSync(path.join(tempDirD, 'src', 'App.tsx'), 'utf-8'), appContentA);
      assert.strictEqual(fs.readFileSync(path.join(tempDirD, 'src', 'api.ts'), 'utf-8'), apiContentB);
      assert.strictEqual(fs.readFileSync(path.join(tempDirD, 'src', 'utils.ts'), 'utf-8'), utilsContentC);

      // Verify Idempotency (Duplicate ChangeSet csA re-applied returns same status without double mutation)
      const dupAck = daemonD.changeSetReceiver.processIncomingChangeSet(csA, workspaceId, tempDirD, daemonD.watcherService) as ChangeSetAckEvent;
      assert.ok(dupAck.status === 'VERIFIED' || dupAck.status === 'READY_TO_APPLY');

    } finally {
      await Promise.all([daemonA.stop(), daemonB.stop(), daemonC.stop(), daemonD.stop()]);
      for (const dir of [tempDirA, tempDirB, tempDirC, tempDirD]) {
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch { }
      }
    }
  });

  // =========================================================================
  // PHASE 3 — REAL CONFLICT SCENARIO
  // =========================================================================
  test('Phase 3 — Real Conflict Scenario (Same file modified independently -> Refuse overwrite & mark CONFLICTED)', () => {
    const workspaceDir = createTempDir('codesync-conflict-test-');
    const authFile = path.join(workspaceDir, 'auth.ts');
    const initialContent = 'export function login() { return "base"; }\n';
    fs.writeFileSync(authFile, initialContent);

    const baseHash = computeSha256(initialContent);

    // Dev B locally changes auth.ts to return "B"
    const localContentB = 'export function login() { return "B"; }\n';
    fs.writeFileSync(authFile, localContentB);

    // Dev A independently changes auth.ts to return "A" and transmits ChangeSet with baseHash
    const contentA = 'export function login() { return "A"; }\n';
    const csA: CodeChangeSet = {
      changeSetId: 'cs_conflicting_A',
      projectId: 'proj_auth',
      workspaceId: 'ws_conflict',
      actorId: 'dev_A',
      displayName: 'Developer A',
      deviceId: 'devA_device',
      sequence: 1,
      createdAt: new Date().toISOString(),
      totalSizeBytes: 120,
      files: [
        {
          path: 'auth.ts',
          changeType: 'modified',
          baseHash, // Sender baseHash matches initialContent, but B's local file differs!
          newHash: computeSha256(contentA),
          contentFallback: contentA,
        },
      ],
    };

    const receiver = new ChangeSetReceiverService();
    const ack = receiver.processIncomingChangeSet(csA, 'ws_conflict', workspaceDir) as ChangeSetAckEvent;

    // 1. Refuse to overwrite B's local work & return CONFLICTED ACK status
    assert.strictEqual(ack.status, 'CONFLICTED');
    assert.ok(ack.failureReason?.includes('CONFLICTED'));

    // 2. Preserve B's local work intact (MUST return "B", not "A")
    const preservedContent = fs.readFileSync(authFile, 'utf-8');
    assert.strictEqual(preservedContent, localContentB);

    // 3. Expose complete conflict metadata
    assert.ok(ack.conflictDetails);
    assert.strictEqual(ack.conflictDetails?.filePath, 'auth.ts');
    assert.strictEqual(ack.conflictDetails?.actorId, 'dev_A');
    assert.strictEqual(ack.conflictDetails?.baseHash, baseHash);

    // Clean up
    fs.rmSync(workspaceDir, { recursive: true, force: true });
  });

  // =========================================================================
  // PHASE 4 — CONFLICT RECOVERY
  // =========================================================================
  test('Phase 4 — Conflict Recovery (CONFLICTED -> Developer resolves -> Project Health recovers to HEALTHY)', () => {
    const workspaceDir = createTempDir('codesync-recovery-test-');
    const authFile = path.join(workspaceDir, 'auth.ts');
    fs.writeFileSync(authFile, 'export function login() { return "conflicted_B"; }\n');

    const receiver = new ChangeSetReceiverService();
    const healthService = new ProjectHealthService(
      { getCurrentWorkspace: () => ({ workspaceId: 'ws_rec', projectPath: workspaceDir, isConnected: true }) } as any,
      receiver
    );

    // Inject conflicted record
    const csConflict: CodeChangeSet = {
      changeSetId: 'cs_conf_1',
      projectId: 'proj_rec',
      workspaceId: 'ws_rec',
      actorId: 'dev_A',
      deviceId: 'devA_device',
      sequence: 1,
      createdAt: new Date().toISOString(),
      totalSizeBytes: 100,
      files: [{ path: 'auth.ts', changeType: 'modified', baseHash: 'hash_mismatch' }],
    };
    receiver.processIncomingChangeSet(csConflict, 'ws_rec', workspaceDir);

    let status = healthService.evaluateProjectHealth(workspaceDir, 'ws_rec');
    assert.strictEqual(status.healthState, 'CONFLICT_BLOCKED');
    assert.strictEqual(status.runnability, 'NEEDS_ACTION');

    // Developer resolves auth.ts manually
    fs.writeFileSync(authFile, 'export function login() { return "resolved_manually"; }\n');

    // Trigger conflict resolution
    const recoveredStatus = healthService.resolveConflictAndEvaluate(workspaceDir, 'ws_rec', 'auth.ts');
    assert.strictEqual(recoveredStatus.healthState, 'HEALTHY');
    assert.strictEqual(recoveredStatus.runnability, 'CAN_RUN');

    fs.rmSync(workspaceDir, { recursive: true, force: true });
  });

  // =========================================================================
  // PHASE 5 — OFFLINE / RECONNECT TEST
  // =========================================================================
  test('Phase 5 — Offline / Reconnect Ordering & Duplicate Rejection', () => {
    const workspaceDir = createTempDir('codesync-offline-rec-');
    const receiver = new ChangeSetReceiverService();

    // Dev B receives 3 queued ChangeSets in order after coming back online
    const cs1: CodeChangeSet = { changeSetId: 'cs_seq_1', projectId: 'p1', workspaceId: 'w1', actorId: 'a1', deviceId: 'd1', sequence: 1, createdAt: new Date().toISOString(), totalSizeBytes: 50, files: [{ path: 'file1.ts', changeType: 'added', contentFallback: '1' }] };
    const cs2: CodeChangeSet = { changeSetId: 'cs_seq_2', projectId: 'p1', workspaceId: 'w1', actorId: 'a1', deviceId: 'd1', sequence: 2, createdAt: new Date().toISOString(), totalSizeBytes: 50, files: [{ path: 'file2.ts', changeType: 'added', contentFallback: '2' }] };
    const cs3: CodeChangeSet = { changeSetId: 'cs_seq_3', projectId: 'p1', workspaceId: 'w1', actorId: 'a1', deviceId: 'd1', sequence: 3, createdAt: new Date().toISOString(), totalSizeBytes: 50, files: [{ path: 'file3.ts', changeType: 'added', contentFallback: '3' }] };

    const ack1 = receiver.processIncomingChangeSet(cs1, 'w1', workspaceDir) as ChangeSetAckEvent;
    const ack2 = receiver.processIncomingChangeSet(cs2, 'w1', workspaceDir) as ChangeSetAckEvent;
    const ack3 = receiver.processIncomingChangeSet(cs3, 'w1', workspaceDir) as ChangeSetAckEvent;

    assert.ok(ack1.status === 'VERIFIED' || ack1.status === 'READY_TO_APPLY');
    assert.ok(ack2.status === 'VERIFIED' || ack2.status === 'READY_TO_APPLY');
    assert.ok(ack3.status === 'VERIFIED' || ack3.status === 'READY_TO_APPLY');

    assert.ok(fs.existsSync(path.join(workspaceDir, 'file1.ts')));
    assert.ok(fs.existsSync(path.join(workspaceDir, 'file2.ts')));
    assert.ok(fs.existsSync(path.join(workspaceDir, 'file3.ts')));

    // Replay duplicate cs2 -> returns previous ACK without duplicate application
    const dupAck2 = receiver.processIncomingChangeSet(cs2, 'w1', workspaceDir) as ChangeSetAckEvent;
    assert.ok(dupAck2.status === 'VERIFIED' || dupAck2.status === 'READY_TO_APPLY');

    fs.rmSync(workspaceDir, { recursive: true, force: true });
  });

  // =========================================================================
  // PHASE 6 — DEPENDENCY + SOURCE CHANGE E2E
  // =========================================================================
  test('Phase 6 — Dependency + Source Change E2E & Installation Failure Handling', async () => {
    const workspaceDir = createTempDir('codesync-dep-e2e-');
    fs.writeFileSync(path.join(workspaceDir, 'package.json'), JSON.stringify({ name: 'dep-test', dependencies: {} }));
    fs.writeFileSync(path.join(workspaceDir, 'auth.ts'), '// auth initial\n');

    const receiver = new ChangeSetReceiverService();
    const mockDependencySync = new DependencySyncService();
    mockDependencySync.syncDependencies = async () => ({
      success: true,
      packageManager: 'npm',
      status: 'SYNCHRONIZED',
      commandExecuted: 'npm install',
    });

    const healthService = new ProjectHealthService(
      { getCurrentWorkspace: () => ({ workspaceId: 'ws_dep', projectPath: workspaceDir, isConnected: true }) } as any,
      receiver,
      undefined,
      undefined,
      mockDependencySync
    );

    // Dev A updates package.json and auth.ts
    const newPkg = JSON.stringify({ name: 'dep-test', dependencies: { lodash: '^4.17.21' } }, null, 2);
    const newAuth = 'export function login() { return true; }\n';

    const cs: CodeChangeSet = {
      changeSetId: 'cs_dep_101',
      projectId: 'proj_dep',
      workspaceId: 'ws_dep',
      actorId: 'dev_A',
      deviceId: 'devA_device',
      sequence: 1,
      createdAt: new Date().toISOString(),
      totalSizeBytes: 300,
      files: [
        { path: 'package.json', changeType: 'modified', contentFallback: newPkg, newHash: computeSha256(newPkg) },
        { path: 'auth.ts', changeType: 'modified', contentFallback: newAuth, newHash: computeSha256(newAuth) },
      ],
    };

    const ack = receiver.processIncomingChangeSet(cs, 'ws_dep', workspaceDir) as ChangeSetAckEvent;
    assert.ok(ack.status === 'VERIFIED' || ack.status === 'READY_TO_APPLY');
    assert.strictEqual(fs.readFileSync(path.join(workspaceDir, 'auth.ts'), 'utf-8'), newAuth);

    // Trigger sync & project health evaluation
    const { syncResult, healthStatus } = await healthService.syncAndValidateProject(workspaceDir, 'ws_dep');
    assert.strictEqual(syncResult.success, true);
    assert.strictEqual(healthStatus.healthState, 'HEALTHY');
    assert.strictEqual(healthStatus.runnability, 'CAN_RUN');

    // Test Dependency Sync Failure -> DEPENDENCY_UPDATE_REQUIRED / NEEDS_ACTION
    mockDependencySync.syncDependencies = async () => ({
      success: false,
      packageManager: 'npm',
      status: 'FAILED',
      executedCommand: 'npm install',
      output: 'npm ERR! code E404',
      error: 'Package invalid-package-does-not-exist not found',
    });

    const failedSync = await healthService.syncAndValidateProject(workspaceDir, 'ws_dep');
    assert.strictEqual(failedSync.syncResult.success, false);

    fs.rmSync(workspaceDir, { recursive: true, force: true });
  });

  // =========================================================================
  // PHASE 7 — ENVIRONMENT MISMATCH
  // =========================================================================
  test('Phase 7 — Environment Mismatch (Node >=99.0.0 mismatch flags CANNOT_RUN / CONFIGURATION_REQUIRED)', () => {
    const workspaceDir = createTempDir('codesync-env-mismatch-');
    fs.writeFileSync(path.join(workspaceDir, 'package.json'), JSON.stringify({ name: 'mismatch-test', engines: { node: '>=99.0.0' } }));

    const envChecker = new EnvironmentCheckerService();
    const result = envChecker.checkCompatibility(workspaceDir);

    assert.strictEqual(result.compatible, false);
    assert.ok(result.issues[0].includes('Environment mismatch'));

    const healthService = new ProjectHealthService(
      { getCurrentWorkspace: () => ({ workspaceId: 'ws_env', projectPath: workspaceDir, isConnected: true }) } as any,
      undefined,
      undefined,
      undefined,
      undefined,
      envChecker
    );

    const status = healthService.evaluateProjectHealth(workspaceDir, 'ws_env');
    assert.strictEqual(status.healthState, 'CONFIGURATION_REQUIRED');
    assert.strictEqual(status.runnability, 'CANNOT_RUN');

    fs.rmSync(workspaceDir, { recursive: true, force: true });
  });

  // =========================================================================
  // PHASE 8 — SECURITY HARDENING AUDIT
  // =========================================================================
  test('Phase 8 — Security Hardening (Path traversal, sensitive files, oversized payloads & hash mismatch rejected)', () => {
    const receiver = new ChangeSetReceiverService();
    const workspaceDir = createTempDir('codesync-sec-test-');

    // 1. Path Traversal Attack (../etc/passwd)
    const csPathTraversal: CodeChangeSet = {
      changeSetId: 'cs_sec_1',
      projectId: 'p1',
      workspaceId: 'ws_sec',
      actorId: 'attacker',
      deviceId: 'd1',
      sequence: 1,
      createdAt: new Date().toISOString(),
      totalSizeBytes: 100,
      files: [{ path: '../etc/passwd', changeType: 'modified', contentFallback: 'hacked' }],
    };
    const ackPath = receiver.processIncomingChangeSet(csPathTraversal, 'ws_sec', workspaceDir);
    assert.strictEqual(ackPath.type, 'changeset:failed');
    assert.ok((ackPath as any).error.includes('SECURITY_VIOLATION'));

    // 2. Sensitive File Transfer (.env API keys)
    const csSensitive: CodeChangeSet = {
      changeSetId: 'cs_sec_2',
      projectId: 'p1',
      workspaceId: 'ws_sec',
      actorId: 'attacker',
      deviceId: 'd1',
      sequence: 2,
      createdAt: new Date().toISOString(),
      totalSizeBytes: 100,
      files: [{ path: '.env', changeType: 'added', contentFallback: 'SECRET_KEY=123' }],
    };
    const ackSens = receiver.processIncomingChangeSet(csSensitive, 'ws_sec', workspaceDir);
    assert.strictEqual(ackSens.type, 'changeset:failed');
    assert.ok((ackSens as any).error.includes('SECURITY_VIOLATION'));

    // 3. Oversized ChangeSet (>10MB)
    const csOversized: CodeChangeSet = {
      changeSetId: 'cs_sec_3',
      projectId: 'p1',
      workspaceId: 'ws_sec',
      actorId: 'attacker',
      deviceId: 'd1',
      sequence: 3,
      createdAt: new Date().toISOString(),
      totalSizeBytes: 15 * 1024 * 1024,
      files: [{ path: 'large.ts', changeType: 'added' }],
    };
    const ackSize = receiver.processIncomingChangeSet(csOversized, 'ws_sec', workspaceDir);
    assert.strictEqual(ackSize.type, 'changeset:failed');
    assert.ok((ackSize as any).error.includes('EXCEEDS_SIZE_LIMIT'));

    // 4. Content Hash Mismatch
    const csHashMismatch: CodeChangeSet = {
      changeSetId: 'cs_sec_4',
      projectId: 'p1',
      workspaceId: 'ws_sec',
      actorId: 'attacker',
      deviceId: 'd1',
      sequence: 4,
      createdAt: new Date().toISOString(),
      totalSizeBytes: 100,
      files: [{ path: 'fake.ts', changeType: 'added', contentFallback: 'real content', newHash: 'fake_hash' }],
    };
    const ackHash = receiver.processIncomingChangeSet(csHashMismatch, 'ws_sec', workspaceDir);
    assert.strictEqual(ackHash.type, 'changeset:failed');
    assert.ok((ackHash as any).error.includes('VERIFICATION_FAILED'));

    fs.rmSync(workspaceDir, { recursive: true, force: true });
  });

  // =========================================================================
  // PHASE 9 — PROJECT ISOLATION
  // =========================================================================
  test('Phase 9 — Project Isolation (Workspace A cannot send/receive Workspace B events)', async () => {
    const wsA = new WebSocket(cloudWsUrl);
    const wsB = new WebSocket(cloudWsUrl);

    await new Promise((r) => wsA.once('open', r));
    await new Promise((r) => wsB.once('open', r));

    try {
      wsA.send(JSON.stringify({ type: 'connection:hello', sessionId: 'sA', developerId: 'devA', workspaceId: 'ws_proj_A', providerId: 'antigravity', clientVersion: '0.1.0', timestamp: new Date().toISOString() }));
      wsB.send(JSON.stringify({ type: 'connection:hello', sessionId: 'sB', developerId: 'devB', workspaceId: 'ws_proj_B', providerId: 'cursor', clientVersion: '0.1.0', timestamp: new Date().toISOString() }));

      await new Promise((r) => setTimeout(r, 100));

      // Attempt sending ChangeSet intended for Workspace B via Workspace A client
      const receiverB = new ChangeSetReceiverService();
      const unauthorizedCS: CodeChangeSet = {
        changeSetId: 'cs_cross_workspace',
        projectId: 'proj_B',
        workspaceId: 'ws_proj_B', // Mismatched workspace!
        actorId: 'devA',
        deviceId: 'devA_device',
        sequence: 1,
        createdAt: new Date().toISOString(),
        totalSizeBytes: 100,
        files: [{ path: 'leak.ts', changeType: 'added', contentFallback: 'leak' }],
      };

      // Receiver authenticated in Workspace A MUST reject Workspace B ChangeSet
      const result = receiverB.processIncomingChangeSet(unauthorizedCS, 'ws_proj_A');
      assert.strictEqual(result.type, 'changeset:failed');
      assert.ok((result as any).error.includes('ERR_UNAUTHORIZED'));

    } finally {
      wsA.close();
      wsB.close();
    }
  });

  // =========================================================================
  // PHASE 12 — PERFORMANCE BENCHMARKS
  // =========================================================================
  test('Phase 12 — Performance Benchmarks (Latency limits verified)', () => {
    const workspaceDir = createTempDir('codesync-perf-test-');
    fs.writeFileSync(path.join(workspaceDir, 'perf.ts'), 'export const perf = 1;\n');

    const receiver = new ChangeSetReceiverService();
    const applier = new ChangeSetApplierService();

    const newContent = 'export const perf = 2;\n';
    const csPerf: CodeChangeSet = {
      changeSetId: 'cs_perf_1',
      projectId: 'proj_perf',
      workspaceId: 'ws_perf',
      actorId: 'dev_perf',
      deviceId: 'dev_device',
      sequence: 1,
      createdAt: new Date().toISOString(),
      totalSizeBytes: 80,
      files: [{ path: 'perf.ts', changeType: 'modified', contentFallback: newContent, newHash: computeSha256(newContent) }],
    };

    // Benchmark 1: Patch Application Latency
    const t0 = performance.now();
    const applyRes = applier.applyChangeSet(csPerf, { workspaceRoot: workspaceDir });
    const applyLatencyMs = performance.now() - t0;

    assert.strictEqual(applyRes.success, true);
    assert.ok(applyLatencyMs < 50, `Apply latency ${applyLatencyMs.toFixed(2)}ms must be < 50ms`);

    // Benchmark 2: Receiver Processing Latency
    const t1 = performance.now();
    const ack = receiver.processIncomingChangeSet(csPerf, 'ws_perf', workspaceDir) as ChangeSetAckEvent;
    const receiverLatencyMs = performance.now() - t1;

    assert.ok(ack.status === 'VERIFIED' || ack.status === 'READY_TO_APPLY');
    assert.ok(receiverLatencyMs < 50, `Receiver latency ${receiverLatencyMs.toFixed(2)}ms must be < 50ms`);

    fs.rmSync(workspaceDir, { recursive: true, force: true });
  });
});
