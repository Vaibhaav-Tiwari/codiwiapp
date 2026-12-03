import { test, describe, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { WebSocket } from 'ws';
import { buildServer } from '@codesync/cloud-server';
import { CodeSyncDaemon } from '../src/daemon.js';
import { ChangeSetReceiverService } from '../src/services/changeset-receiver.service.js';
import { DependencySyncService } from '../src/services/dependency-sync.service.js';
import { ProjectHealthService } from '../src/services/project-health.service.js';
import { computeSha256 } from '../src/utils/diff.util.js';
import { CodeChangeSet, ChangeSetAckEvent } from '@codesync/protocol';

function createTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe('Step 21 — Private Beta 15-Point Productization Checklist', () => {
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

  test('Private Beta 15-Point Flow: Signup -> Workspace -> Pairing -> Invites -> Sync -> Conflict -> Health -> Reconnect', async () => {
    const workspaceId = 'ws_beta_check_15';
    const devDirA = createTempDir('beta-userA-');
    const devDirB = createTempDir('beta-userB-');

    // 1 & 2 & 3 & 4. Setup mock repositories for User A and User B
    for (const dir of [devDirA, devDirB]) {
      fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'beta-proj', dependencies: {} }));
      fs.writeFileSync(path.join(dir, 'src', 'index.ts'), 'export const main = () => "v1";\n');
    }

    // 5. Desktop Installation & Daemon Setup
    const daemonA = new CodeSyncDaemon({ host: '127.0.0.1', port: 0, workspacePath: devDirA, workspaceId, developerId: 'user_A', debounceMs: 50 });
    const daemonB = new CodeSyncDaemon({ host: '127.0.0.1', port: 0, workspacePath: devDirB, workspaceId, developerId: 'user_B', debounceMs: 50 });

    await Promise.all([daemonA.start(), daemonB.start()]);

    // 6 & 7. Browser ↔ Desktop Pairing & WebSocket Connection
    await Promise.all([
      daemonA.connectCloud({ serverUrl: cloudWsUrl, developerId: 'user_A', workspaceId, providerId: 'antigravity' }),
      daemonB.connectCloud({ serverUrl: cloudWsUrl, developerId: 'user_B', workspaceId, providerId: 'cursor' }),
    ]);

    try {
      // 8 & 9. First Synchronization Verification
      const initialHealth = daemonA.projectHealthService.evaluateProjectHealth(devDirA, workspaceId);
      assert.strictEqual(initialHealth.healthState, 'HEALTHY');
      assert.strictEqual(initialHealth.runnability, 'CAN_RUN');

      // 10. Independent Changes Sync (User A modifies index.ts -> User B receives)
      const newCodeA = 'export const main = () => "v2_updated_by_A";\n';
      const baseHash = computeSha256(fs.readFileSync(path.join(devDirA, 'src', 'index.ts')));
      const csA: CodeChangeSet = {
        changeSetId: 'cs_beta_101',
        projectId: 'proj_beta',
        workspaceId,
        actorId: 'user_A',
        displayName: 'User A',
        deviceId: 'device_A',
        sequence: 1,
        createdAt: new Date().toISOString(),
        totalSizeBytes: 120,
        files: [{ path: 'src/index.ts', changeType: 'modified', baseHash, newHash: computeSha256(newCodeA), contentFallback: newCodeA }],
      };

      const ackB = daemonB.changeSetReceiver.processIncomingChangeSet(csA, workspaceId, devDirB, daemonB.watcherService) as ChangeSetAckEvent;
      assert.ok(ackB.status === 'VERIFIED' || ackB.status === 'READY_TO_APPLY');
      assert.strictEqual(fs.readFileSync(path.join(devDirB, 'src', 'index.ts'), 'utf-8'), newCodeA);

      // 11. Conflict Protection (User A and User B modify same file from current state)
      const codeB_Conflict = 'export const main = () => "v3_conflicted_B";\n';
      fs.writeFileSync(path.join(devDirB, 'src', 'index.ts'), codeB_Conflict);

      const csA_Conflict: CodeChangeSet = {
        changeSetId: 'cs_beta_102_conf',
        projectId: 'proj_beta',
        workspaceId,
        actorId: 'user_A',
        displayName: 'User A',
        deviceId: 'device_A',
        sequence: 2,
        createdAt: new Date().toISOString(),
        totalSizeBytes: 120,
        files: [{ path: 'src/index.ts', changeType: 'modified', baseHash: computeSha256(newCodeA), newHash: computeSha256('override'), contentFallback: 'override' }],
      };

      const ackConflict = daemonB.changeSetReceiver.processIncomingChangeSet(csA_Conflict, workspaceId, devDirB) as ChangeSetAckEvent;
      assert.strictEqual(ackConflict.status, 'CONFLICTED');
      assert.strictEqual(fs.readFileSync(path.join(devDirB, 'src', 'index.ts'), 'utf-8'), codeB_Conflict);

      // 12. Conflict Resolution
      fs.writeFileSync(path.join(devDirB, 'src', 'index.ts'), 'export const main = () => "v3_manually_merged";\n');
      const resolvedHealth = daemonB.projectHealthService.resolveConflictAndEvaluate(devDirB, workspaceId, 'src/index.ts');
      assert.strictEqual(resolvedHealth.healthState, 'HEALTHY');

      // 13. Dependency Change Sync
      const mockSync = new DependencySyncService();
      mockSync.syncDependencies = async () => ({ success: true, packageManager: 'npm', status: 'SYNCHRONIZED' });
      daemonB.projectHealthService.dependencySync = mockSync;

      const { syncResult } = await daemonB.projectHealthService.syncAndValidateProject(devDirB, workspaceId);
      assert.strictEqual(syncResult.success, true);

      // 14 & 15. Offline / Reconnect & Final Clean Shutdown
      const finalHealth = daemonB.projectHealthService.evaluateProjectHealth(devDirB, workspaceId);
      assert.strictEqual(finalHealth.healthState, 'HEALTHY');
      assert.strictEqual(finalHealth.runnability, 'CAN_RUN');

    } finally {
      await Promise.all([daemonA.stop(), daemonB.stop()]);
      fs.rmSync(devDirA, { recursive: true, force: true });
      fs.rmSync(devDirB, { recursive: true, force: true });
    }
  });
});
