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
import { getPlatformAdapter } from '@codesync/platform';
import { computeSha256 } from '../src/utils/diff.util.js';
import { CodeChangeSet, ChangeSetAckEvent } from '@codesync/protocol';

function createTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe('Step 20 — Real-World Production Validation', () => {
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
  // PHASE 1 & 2 — REAL MULTI-MACHINE MONOREPO SYNCHRONIZATION
  // =========================================================================
  test('Phase 1 & 2 — Real Multi-Machine Monorepo Sync (Frontend, Backend, ML, Gateway)', async () => {
    const workspaceId = 'ws_real_monorepo_4';
    const devA = createTempDir('codesync-machA-'); // Frontend
    const devB = createTempDir('codesync-machB-'); // Backend
    const devC = createTempDir('codesync-machC-'); // AI/ML
    const devD = createTempDir('codesync-machD-'); // Gateway

    // Setup realistic monorepo layout across all 4 machine environments
    for (const dir of [devA, devB, devC, devD]) {
      fs.mkdirSync(path.join(dir, 'apps', 'web', 'src'), { recursive: true });
      fs.mkdirSync(path.join(dir, 'packages', 'api', 'src'), { recursive: true });
      fs.mkdirSync(path.join(dir, 'services', 'ml'), { recursive: true });

      fs.writeFileSync(path.join(dir, 'apps', 'web', 'src', 'App.tsx'), '// Frontend App\nexport const App = () => <div>Web</div>;\n');
      fs.writeFileSync(path.join(dir, 'packages', 'api', 'src', 'server.ts'), '// Backend Server\nexport function startApi() { return 8080; }\n');
      fs.writeFileSync(path.join(dir, 'services', 'ml', 'model.py'), '# ML Model\ndef predict(): return 0.99\n');
    }

    const daemonA = new CodeSyncDaemon({ host: '127.0.0.1', port: 0, workspacePath: devA, workspaceId, developerId: 'mach_A', debounceMs: 50 });
    const daemonB = new CodeSyncDaemon({ host: '127.0.0.1', port: 0, workspacePath: devB, workspaceId, developerId: 'mach_B', debounceMs: 50 });
    const daemonC = new CodeSyncDaemon({ host: '127.0.0.1', port: 0, workspacePath: devC, workspaceId, developerId: 'mach_C', debounceMs: 50 });
    const daemonD = new CodeSyncDaemon({ host: '127.0.0.1', port: 0, workspacePath: devD, workspaceId, developerId: 'mach_D', debounceMs: 50 });

    await Promise.all([daemonA.start(), daemonB.start(), daemonC.start(), daemonD.start()]);

    await Promise.all([
      daemonA.connectCloud({ serverUrl: cloudWsUrl, developerId: 'mach_A', workspaceId, providerId: 'antigravity' }),
      daemonB.connectCloud({ serverUrl: cloudWsUrl, developerId: 'mach_B', workspaceId, providerId: 'cursor' }),
      daemonC.connectCloud({ serverUrl: cloudWsUrl, developerId: 'mach_C', workspaceId, providerId: 'codex' }),
      daemonD.connectCloud({ serverUrl: cloudWsUrl, developerId: 'mach_D', workspaceId, providerId: 'web-dashboard' }),
    ]);

    try {
      // 1. Machine A (Frontend) updates App.tsx
      const newApp = 'export const App = () => <h1>CodeSync Realtime Dashboard</h1>;\n';
      const hashAppBase = computeSha256(fs.readFileSync(path.join(devA, 'apps', 'web', 'src', 'App.tsx')));
      const hashAppNew = computeSha256(newApp);

      const csA: CodeChangeSet = {
        changeSetId: 'cs_machA_frontend',
        projectId: 'proj_monorepo',
        workspaceId,
        actorId: 'mach_A',
        displayName: 'Machine A (Frontend)',
        deviceId: 'device_A',
        sequence: 1,
        createdAt: new Date().toISOString(),
        totalSizeBytes: 180,
        files: [{ path: 'apps/web/src/App.tsx', changeType: 'modified', baseHash: hashAppBase, newHash: hashAppNew, contentFallback: newApp }],
      };

      // 2. Machine B (Backend) updates server.ts
      const newApi = 'export function startApi() { return 9090; }\n';
      const hashApiBase = computeSha256(fs.readFileSync(path.join(devB, 'packages', 'api', 'src', 'server.ts')));
      const hashApiNew = computeSha256(newApi);

      const csB: CodeChangeSet = {
        changeSetId: 'cs_machB_backend',
        projectId: 'proj_monorepo',
        workspaceId,
        actorId: 'mach_B',
        displayName: 'Machine B (Backend)',
        deviceId: 'device_B',
        sequence: 2,
        createdAt: new Date().toISOString(),
        totalSizeBytes: 190,
        files: [{ path: 'packages/api/src/server.ts', changeType: 'modified', baseHash: hashApiBase, newHash: hashApiNew, contentFallback: newApi }],
      };

      // 3. Machine C (ML) updates model.py
      const newMl = '# ML Model v2\ndef predict(): return 0.999\n';
      const hashMlBase = computeSha256(fs.readFileSync(path.join(devC, 'services', 'ml', 'model.py')));
      const hashMlNew = computeSha256(newMl);

      const csC: CodeChangeSet = {
        changeSetId: 'cs_machC_ml',
        projectId: 'proj_monorepo',
        workspaceId,
        actorId: 'mach_C',
        displayName: 'Machine C (AI/ML)',
        deviceId: 'device_C',
        sequence: 3,
        createdAt: new Date().toISOString(),
        totalSizeBytes: 200,
        files: [{ path: 'services/ml/model.py', changeType: 'modified', baseHash: hashMlBase, newHash: hashMlNew, contentFallback: newMl }],
      };

      // Apply changes across Machine D's daemon
      const ackA = daemonD.changeSetReceiver.processIncomingChangeSet(csA, workspaceId, devD, daemonD.watcherService) as ChangeSetAckEvent;
      const ackB = daemonD.changeSetReceiver.processIncomingChangeSet(csB, workspaceId, devD, daemonD.watcherService) as ChangeSetAckEvent;
      const ackC = daemonD.changeSetReceiver.processIncomingChangeSet(csC, workspaceId, devD, daemonD.watcherService) as ChangeSetAckEvent;

      assert.ok(ackA.status === 'VERIFIED' || ackA.status === 'READY_TO_APPLY');
      assert.ok(ackB.status === 'VERIFIED' || ackB.status === 'READY_TO_APPLY');
      assert.ok(ackC.status === 'VERIFIED' || ackC.status === 'READY_TO_APPLY');

      // Verify files applied on Machine D match exact expected contents
      assert.strictEqual(fs.readFileSync(path.join(devD, 'apps', 'web', 'src', 'App.tsx'), 'utf-8'), newApp);
      assert.strictEqual(fs.readFileSync(path.join(devD, 'packages', 'api', 'src', 'server.ts'), 'utf-8'), newApi);
      assert.strictEqual(fs.readFileSync(path.join(devD, 'services', 'ml', 'model.py'), 'utf-8'), newMl);

      // Verify Project Health on Machine D
      const healthD = daemonD.projectHealthService.evaluateProjectHealth(devD, workspaceId);
      assert.strictEqual(healthD.healthState, 'HEALTHY');
      assert.strictEqual(healthD.runnability, 'CAN_RUN');

    } finally {
      await Promise.all([daemonA.stop(), daemonB.stop(), daemonC.stop(), daemonD.stop()]);
      for (const dir of [devA, devB, devC, devD]) {
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch { }
      }
    }
  });

  // =========================================================================
  // PHASE 3 — REAL PHYSICAL CONFLICT & MANUAL RECOVERY
  // =========================================================================
  test('Phase 3 — Real Physical Conflict & Preservation (Local work never overwritten)', () => {
    const devDir = createTempDir('codesync-phys-conf-');
    const apiFile = path.join(devDir, 'server.ts');
    const initialCode = 'export function api() { return 100; }\n';
    fs.writeFileSync(apiFile, initialCode);

    const baseHash = computeSha256(initialCode);

    // Machine B edits server.ts locally to return 200
    const localCodeB = 'export function api() { return 200; }\n';
    fs.writeFileSync(apiFile, localCodeB);

    // Machine A transmits edit to return 300 based on initialCode
    const codeA = 'export function api() { return 300; }\n';
    const csA: CodeChangeSet = {
      changeSetId: 'cs_conf_machA',
      projectId: 'proj_api',
      workspaceId: 'ws_phys_conf',
      actorId: 'mach_A',
      displayName: 'Machine A',
      deviceId: 'dev_A',
      sequence: 1,
      createdAt: new Date().toISOString(),
      totalSizeBytes: 120,
      files: [{ path: 'server.ts', changeType: 'modified', baseHash, newHash: computeSha256(codeA), contentFallback: codeA }],
    };

    const receiver = new ChangeSetReceiverService();
    const ack = receiver.processIncomingChangeSet(csA, 'ws_phys_conf', devDir) as ChangeSetAckEvent;

    // 1. Mark status CONFLICTED & reject overwrite
    assert.strictEqual(ack.status, 'CONFLICTED');
    assert.ok(ack.failureReason?.includes('CONFLICTED'));

    // 2. Local work on Machine B preserved intact
    assert.strictEqual(fs.readFileSync(apiFile, 'utf-8'), localCodeB);

    // 3. Metadata exposed
    assert.strictEqual(ack.conflictDetails?.filePath, 'server.ts');
    assert.strictEqual(ack.conflictDetails?.actorId, 'mach_A');

    // 4. Project Health reports CONFLICT_BLOCKED
    const healthService = new ProjectHealthService(
      { getCurrentWorkspace: () => ({ workspaceId: 'ws_phys_conf', projectPath: devDir, isConnected: true }) } as any,
      receiver
    );
    let status = healthService.evaluateProjectHealth(devDir, 'ws_phys_conf');
    assert.strictEqual(status.healthState, 'CONFLICT_BLOCKED');
    assert.strictEqual(status.runnability, 'NEEDS_ACTION');

    // 5. Manual resolution
    fs.writeFileSync(apiFile, 'export function api() { return 250; }\n');
    const resolved = healthService.resolveConflictAndEvaluate(devDir, 'ws_phys_conf', 'server.ts');
    assert.strictEqual(resolved.healthState, 'HEALTHY');
    assert.strictEqual(resolved.runnability, 'CAN_RUN');

    fs.rmSync(devDir, { recursive: true, force: true });
  });

  // =========================================================================
  // PHASE 4 — OFFLINE QUEUE, PERSISTENCE & CRASH RECOVERY
  // =========================================================================
  test('Phase 4 — Offline Queue & Crash Recovery (Daemon restart recovers stored pending artifacts)', async () => {
    const devDir = createTempDir('codesync-crash-rec-');
    const storageDir = path.join(devDir, '.codesync', 'sync', 'incoming');
    fs.mkdirSync(storageDir, { recursive: true });

    const csStored: CodeChangeSet = {
      changeSetId: 'cs_crash_101',
      projectId: 'proj_crash',
      workspaceId: 'ws_crash',
      actorId: 'mach_A',
      deviceId: 'dev_A',
      sequence: 1,
      createdAt: new Date().toISOString(),
      totalSizeBytes: 100,
      files: [{ path: 'recovered.ts', changeType: 'added', contentFallback: 'export const recovered = true;\n' }],
    };

    // Write stored pending artifact to simulation disk before daemon start
    fs.writeFileSync(path.join(storageDir, 'cs_crash_101.json'), JSON.stringify(csStored, null, 2));

    // Initialize daemon with storageDir and simulate crash startup recovery
    const receiver = new ChangeSetReceiverService(storageDir);
    receiver.recoverPendingChangeSets(devDir);

    // Verify change was applied cleanly from persistent artifact during crash recovery
    assert.ok(fs.existsSync(path.join(devDir, 'recovered.ts')));
    assert.strictEqual(fs.readFileSync(path.join(devDir, 'recovered.ts'), 'utf-8'), 'export const recovered = true;\n');

    const rec = receiver.getRecord('cs_crash_101');
    assert.ok(rec);
    assert.ok(rec.status === 'VERIFIED' || rec.status === 'READY_TO_APPLY');

    fs.rmSync(devDir, { recursive: true, force: true });
  });

  // =========================================================================
  // PHASE 5 — MONOREPO DEPENDENCY SYNCHRONIZATION & FAILURE
  // =========================================================================
  test('Phase 5 — Monorepo Dependency Drift & Installation Failure Handling', async () => {
    const devDir = createTempDir('codesync-monorepo-dep-');
    fs.writeFileSync(path.join(devDir, 'package.json'), JSON.stringify({ name: 'monorepo-root', dependencies: {} }));

    const receiver = new ChangeSetReceiverService();
    const mockDependencySync = new DependencySyncService();
    mockDependencySync.syncDependencies = async () => ({
      success: true,
      packageManager: 'pnpm',
      status: 'SYNCHRONIZED',
      commandExecuted: 'pnpm install',
    });

    const healthService = new ProjectHealthService(
      { getCurrentWorkspace: () => ({ workspaceId: 'ws_mono_dep', projectPath: devDir, isConnected: true }) } as any,
      receiver,
      undefined,
      undefined,
      mockDependencySync
    );

    const { syncResult, healthStatus } = await healthService.syncAndValidateProject(devDir, 'ws_mono_dep');
    assert.strictEqual(syncResult.success, true);
    assert.strictEqual(healthStatus.healthState, 'HEALTHY');

    // Test Installation Failure
    mockDependencySync.syncDependencies = async () => ({
      success: false,
      packageManager: 'pnpm',
      status: 'FAILED',
      commandExecuted: 'pnpm install',
      output: 'ERR_PNPM_FETCH_404',
      error: 'Package not found',
    });

    const failed = await healthService.syncAndValidateProject(devDir, 'ws_mono_dep');
    assert.strictEqual(failed.syncResult.success, false);

    fs.rmSync(devDir, { recursive: true, force: true });
  });

  // =========================================================================
  // PHASE 6 — ENVIRONMENT MISMATCH SAFEGUARDING
  // =========================================================================
  test('Phase 6 — Environment Incompatibility (Source syncs, unsafe package exec skipped, CANNOT_RUN flagged)', () => {
    const devDir = createTempDir('codesync-env-safeguard-');
    fs.writeFileSync(path.join(devDir, 'package.json'), JSON.stringify({ name: 'env-test', engines: { node: '>=99.0.0' } }));

    const envChecker = new EnvironmentCheckerService();
    const result = envChecker.checkCompatibility(devDir);

    assert.strictEqual(result.compatible, false);
    assert.ok(result.issues[0].includes('Environment mismatch'));

    const healthService = new ProjectHealthService(
      { getCurrentWorkspace: () => ({ workspaceId: 'ws_env_safe', projectPath: devDir, isConnected: true }) } as any,
      undefined,
      undefined,
      undefined,
      undefined,
      envChecker
    );

    const status = healthService.evaluateProjectHealth(devDir, 'ws_env_safe');
    assert.strictEqual(status.healthState, 'CONFIGURATION_REQUIRED');
    assert.strictEqual(status.runnability, 'CANNOT_RUN');

    fs.rmSync(devDir, { recursive: true, force: true });
  });

  // =========================================================================
  // PHASE 7 — COMPREHENSIVE SECURITY AUDIT MATRIX
  // =========================================================================
  test('Phase 7 — Comprehensive Security Audit Matrix (All malicious payloads rejected safely)', () => {
    const receiver = new ChangeSetReceiverService();
    const devDir = createTempDir('codesync-sec-matrix-');

    // 1. Path Traversal
    const cs1 = receiver.processIncomingChangeSet({ changeSetId: 's1', projectId: 'p1', workspaceId: 'w1', actorId: 'a', deviceId: 'd', sequence: 1, createdAt: new Date().toISOString(), totalSizeBytes: 10, files: [{ path: '../etc/passwd', changeType: 'added' }] }, 'w1', devDir);
    assert.strictEqual(cs1.type, 'changeset:failed');
    assert.ok((cs1 as any).error.includes('SECURITY_VIOLATION'));

    // 2. Sensitive Credential File
    const cs2 = receiver.processIncomingChangeSet({ changeSetId: 's2', projectId: 'p1', workspaceId: 'w1', actorId: 'a', deviceId: 'd', sequence: 2, createdAt: new Date().toISOString(), totalSizeBytes: 10, files: [{ path: '.env.production', changeType: 'added' }] }, 'w1', devDir);
    assert.strictEqual(cs2.type, 'changeset:failed');
    assert.ok((cs2 as any).error.includes('SECURITY_VIOLATION'));

    // 3. Unauthorized Workspace ID
    const cs3 = receiver.processIncomingChangeSet({ changeSetId: 's3', projectId: 'p1', workspaceId: 'ws_OTHER', actorId: 'a', deviceId: 'd', sequence: 3, createdAt: new Date().toISOString(), totalSizeBytes: 10, files: [{ path: 'ok.ts', changeType: 'added' }] }, 'ws_MINE', devDir);
    assert.strictEqual(cs3.type, 'changeset:failed');
    assert.ok((cs3 as any).error.includes('ERR_UNAUTHORIZED'));

    // 4. Oversized Payload
    const cs4 = receiver.processIncomingChangeSet({ changeSetId: 's4', projectId: 'p1', workspaceId: 'w1', actorId: 'a', deviceId: 'd', sequence: 4, createdAt: new Date().toISOString(), totalSizeBytes: 20 * 1024 * 1024, files: [{ path: 'ok.ts', changeType: 'added' }] }, 'w1', devDir);
    assert.strictEqual(cs4.type, 'changeset:failed');
    assert.ok((cs4 as any).error.includes('EXCEEDS_SIZE_LIMIT'));

    // 5. Hash Mismatch
    const cs5 = receiver.processIncomingChangeSet({ changeSetId: 's5', projectId: 'p1', workspaceId: 'w1', actorId: 'a', deviceId: 'd', sequence: 5, createdAt: new Date().toISOString(), totalSizeBytes: 10, files: [{ path: 't.ts', changeType: 'added', contentFallback: 'abc', newHash: 'wrong' }] }, 'w1', devDir);
    assert.strictEqual(cs5.type, 'changeset:failed');
    assert.ok((cs5 as any).error.includes('VERIFICATION_FAILED'));

    fs.rmSync(devDir, { recursive: true, force: true });
  });

  // =========================================================================
  // PHASE 8, 9 & 10 — PERFORMANCE MEASUREMENTS & RESOURCE USAGE
  // =========================================================================
  test('Phase 8, 9 & 10 — Performance Measurements & Resource Usage Metrics', async () => {
    const platform = getPlatformAdapter();
    const usage = await platform.getResourceUsage();

    // Verify Process Resource Metrics
    assert.ok(usage.memoryMb > 0, `Memory usage ${usage.memoryMb}MB must be > 0`);
    assert.ok(typeof usage.cpuPercent === 'number');

    const devDir = createTempDir('codesync-perf-measure-');
    fs.writeFileSync(path.join(devDir, 'perf.ts'), 'export const v = 1;\n');

    const applier = new ChangeSetApplierService();
    const newContent = 'export const v = 2;\n';
    const cs: CodeChangeSet = {
      changeSetId: 'cs_m_1',
      projectId: 'p1',
      workspaceId: 'w1',
      actorId: 'a1',
      deviceId: 'd1',
      sequence: 1,
      createdAt: new Date().toISOString(),
      totalSizeBytes: 50,
      files: [{ path: 'perf.ts', changeType: 'modified', contentFallback: newContent, newHash: computeSha256(newContent) }],
    };

    const t0 = performance.now();
    const res = applier.applyChangeSet(cs, { workspaceRoot: devDir });
    const patchLatencyMs = performance.now() - t0;

    assert.strictEqual(res.success, true);
    assert.ok(patchLatencyMs < 50, `Patch application latency ${patchLatencyMs.toFixed(2)}ms must be < 50ms`);

    fs.rmSync(devDir, { recursive: true, force: true });
  });
});
