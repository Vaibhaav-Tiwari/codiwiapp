import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OnboardingStateMachine } from '../src/state-machine/onboarding.js';
import { WebServer } from '../src/server.js';
import { buildServer as buildCloudServer } from '@codesync/cloud-server';
import { HttpServer as DaemonHttpServer, WorkspaceService, WatcherService, AdapterRegistry, DaemonPairingService } from '@codesync/daemon';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

test('Web App - Onboarding Journey State Machine & Realtime Status', async () => {
  // 1. Build Cloud Server on port 8096
  const { app: cloudApp, services: cloudServices } = buildCloudServer({ port: 8096, host: '127.0.0.1' });
  await cloudApp.listen({ port: 8096, host: '127.0.0.1' });

  // 2. Build Daemon HTTP Server on port 7996
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-web-test-'));
  fs.mkdirSync(path.join(tmpDir, '.git'));

  const workspaceService = new WorkspaceService();
  const watcherService = new WatcherService(workspaceService);
  const adapterRegistry = new AdapterRegistry();
  const daemonPairingService = new DaemonPairingService({ cloudUrl: 'http://127.0.0.1:8096' });

  const daemonHttpServer = new DaemonHttpServer(
    { host: '127.0.0.1', port: 7996 },
    workspaceService,
    watcherService,
    adapterRegistry,
    daemonPairingService
  );
  await daemonHttpServer.start();

  // 3. Build Web Server on port 3096
  const webServer = new WebServer({
    host: '127.0.0.1',
    port: 3096,
    cloudUrl: 'http://127.0.0.1:8096',
    daemonUrl: 'http://127.0.0.1:7996',
  });
  await webServer.start();

  try {
    const sm = webServer.stateMachine;

    // Step 1: LANDING
    assert.equal(sm.currentStep, 'LANDING');

    // Step 2: CREATE_WORKSPACE
    await sm.startCreateWorkspace();
    assert.equal(sm.currentStep, 'CREATE_WORKSPACE');

    const ws = await sm.submitCreateWorkspace('SkyOps Project');
    assert.equal(ws.name, 'SkyOps Project');
    assert.equal(sm.currentStep, 'CONNECT_COMPUTER');

    // Step 3: CONNECT_COMPUTER & WAITING_FOR_AGENT
    const pairing = await sm.initiateComputerConnection();
    assert.ok(pairing.pairingToken);
    assert.equal(sm.currentStep, 'WAITING_FOR_AGENT');

    // Step 4: Check Agent Pairing (Auto-claim via local daemon)
    const paired = await sm.checkAgentPairing();
    assert.equal(paired, true);
    assert.equal(sm.currentStep, 'CONNECTED');
    assert.equal(sm.statusIndicators.computerStatus, 'connected');

    // Step 5: SELECT_PROJECT
    await sm.proceedToProjectSelection();
    assert.equal(sm.currentStep, 'SELECT_PROJECT');

    const projMeta = await sm.selectProject(tmpDir);
    assert.equal(projMeta.gitDetected, true);
    assert.equal(sm.currentStep, 'PROJECT_CONNECTED');
    assert.equal(sm.statusIndicators.projectStatus, 'connected');

    // Step 6: DETECT_ENVIRONMENT
    await sm.detectEnvironments();
    assert.equal(sm.currentStep, 'DETECT_ENVIRONMENT');

    // Step 7: ENVIRONMENT_SELECTED
    sm.selectEnvironment('antigravity');
    assert.equal(sm.currentStep, 'ENVIRONMENT_SELECTED');
    assert.equal(sm.selectedEnvironment, 'antigravity');

    // Step 8: DASHBOARD
    sm.openWorkspaceDashboard();
    assert.equal(sm.currentStep, 'DASHBOARD');
    assert.equal(sm.statusIndicators.codeSyncStatus, 'live');

    // 12. Offline / Reconnect UI State Test
    sm.setOffline();
    assert.equal(sm.statusIndicators.codeSyncStatus, 'offline');
    assert.equal(sm.statusIndicators.realtimeStatus, 'disconnected');
    assert.match(sm.statusIndicators.reconnectMessage!, /reconnect automatically/i);

    sm.setOnline();
    assert.equal(sm.statusIndicators.codeSyncStatus, 'live');
    assert.equal(sm.statusIndicators.realtimeStatus, 'connected');
    assert.match(sm.statusIndicators.reconnectMessage!, /restored/i);

    // Verify HTML rendering contains dashboard details
    const resHtml = await fetch('http://127.0.0.1:3096/');
    assert.equal(resHtml.status, 200);
    const htmlText = await resHtml.text();
    assert.match(htmlText, /CodeSync/i);
  } finally {
    await webServer.stop();
    await daemonHttpServer.stop();
    await watcherService.stopWatching();
    await cloudApp.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
