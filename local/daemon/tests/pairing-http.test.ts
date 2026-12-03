import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { HttpServer } from '../src/server/http.server.js';
import { WorkspaceService } from '../src/services/workspace.service.js';
import { WatcherService } from '../src/services/watcher.service.js';
import { AdapterRegistry } from '../src/services/adapter-registry.js';
import { DaemonPairingService } from '../src/services/pairing.service.js';
import { CodingEnvironmentAdapter, AdapterCapabilities, EnvironmentInfo } from '@codesync/adapter-sdk';

class MockAntigravityAdapter implements CodingEnvironmentAdapter {
  public providerId = 'antigravity';

  public getCapabilities(): AdapterCapabilities {
    return {
      canDetectProjectPath: true,
      canDeclareTask: true,
      canObserveFileActivity: true,
      canReceiveProjectContext: false,
      canReceiveCollisionWarnings: true,
      canReportTaskStatus: true,
      canDetectIntent: false,
    };
  }

  public async getProjectPath(): Promise<string | null> {
    return null;
  }

  public async getEnvironmentInfo(): Promise<EnvironmentInfo> {
    const caps = this.getCapabilities();
    return {
      environmentId: 'antigravity_mock',
      providerId: 'antigravity',
      displayName: 'Google Antigravity',
      capabilities: caps,
    };
  }

  public async declareTask(): Promise<void> {}
  public async reportTaskStatus(): Promise<void> {}
  public async start(): Promise<void> {}
  public async stop(): Promise<void> {}
}

test('Daemon HTTP Server - Pairing Status & Claim Endpoints', async () => {
  const workspaceService = new WorkspaceService();
  const watcherService = new WatcherService(workspaceService);
  const adapterRegistry = new AdapterRegistry();
  const pairingService = new DaemonPairingService({ machineId: 'mach_test_123' });

  const httpServer = new HttpServer(
    { host: '127.0.0.1', port: 7992 },
    workspaceService,
    watcherService,
    adapterRegistry,
    pairingService
  );
  await httpServer.start();

  try {
    // 11. Agent Connection Status Initial Check
    const resStatus = await fetch('http://127.0.0.1:7992/pairing/status');
    assert.equal(resStatus.status, 200);
    const statusData = (await resStatus.json()) as any;
    assert.equal(statusData.status, 'unpaired');
    assert.equal(statusData.machineId, 'mach_test_123');
    assert.equal(statusData.workspaceId, null);

    // 14. No Provider Credentials Transmitted Check
    assert.equal(statusData.password, undefined);
    assert.equal(statusData.cookie, undefined);
    assert.equal(statusData.token, undefined);

    // Manually set paired workspace
    pairingService.setWorkspaceId('ws_claim_999');

    const resStatusPaired = await fetch('http://127.0.0.1:7992/pairing/status');
    const pairedData = (await resStatusPaired.json()) as any;
    assert.equal(pairedData.status, 'paired');
    assert.equal(pairedData.workspaceId, 'ws_claim_999');
  } finally {
    await httpServer.stop();
  }
});

test('Daemon HTTP Server - Project Selection Abstraction, Git Detection, & Adapter Detection', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-project-test-'));
  const gitDir = path.join(tmpDir, '.git');
  fs.mkdirSync(gitDir);

  const workspaceService = new WorkspaceService();
  const watcherService = new WatcherService(workspaceService);
  const adapterRegistry = new AdapterRegistry();
  const pairingService = new DaemonPairingService();

  // 10. Register Antigravity adapter in AdapterRegistry
  const mockAdapter = new MockAntigravityAdapter();
  adapterRegistry.registerAdapter(mockAdapter);

  const httpServer = new HttpServer(
    { host: '127.0.0.1', port: 7993 },
    workspaceService,
    watcherService,
    adapterRegistry,
    pairingService
  );
  await httpServer.start();

  try {
    // 8. Project selection abstraction & 9. Git detection
    const resDetect = await fetch(`http://127.0.0.1:7993/projects/detect?path=${encodeURIComponent(tmpDir)}`);
    assert.equal(resDetect.status, 200);
    const meta = (await resDetect.json()) as any;
    assert.equal(meta.gitDetected, true);
    assert.equal(meta.environmentsDetected.includes('antigravity'), true);
    assert.equal(meta.ready, true);

    // Select Project
    const resSelect = await fetch('http://127.0.0.1:7993/project/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectPath: tmpDir }),
    });
    assert.equal(resSelect.status, 200);
    const selectData = (await resSelect.json()) as any;
    assert.equal(selectData.success, true);
    assert.equal(selectData.metadata.gitDetected, true);
    assert.equal(selectData.metadata.environmentsDetected.includes('antigravity'), true);

    // Verify workspace was registered in WorkspaceService
    const current = workspaceService.getCurrentWorkspace();
    assert.ok(current);
    assert.equal(current?.projectPath, fs.realpathSync(tmpDir));
  } finally {
    await httpServer.stop();
    await watcherService.stopWatching();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
