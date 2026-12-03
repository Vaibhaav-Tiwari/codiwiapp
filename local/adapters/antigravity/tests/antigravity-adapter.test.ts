import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { AntigravityAdapter } from '../src/adapter.js';
import { LocalAntigravityBridge } from '../src/bridge/local-bridge.js';
import { AntigravityBridge } from '../src/bridge/bridge.interface.js';
import { TaskDeclaration, TaskStatusUpdate, CodingEnvironmentAdapter } from '@codesync/adapter-sdk';

test('AntigravityAdapter - Provider ID & Capability Reporting', async () => {
  const adapter = new AntigravityAdapter();
  assert.equal(adapter.providerId, 'antigravity');

  const caps = adapter.getCapabilities();
  assert.equal(caps.canDetectProjectPath, true);
  assert.equal(caps.canDeclareTask, true);
  assert.equal(caps.canObserveFileActivity, true);
  assert.equal(caps.canDetectIntent, true);

  const envInfo = await adapter.getEnvironmentInfo();
  assert.equal(envInfo.providerId, 'antigravity');
  assert.equal(envInfo.displayName, 'Google Antigravity');
});

test('AntigravityAdapter - Workspace Detection & Path Retrieval', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-test-ws-'));
  try {
    const bridge = new LocalAntigravityBridge(tmpDir);
    const adapter = new AntigravityAdapter(bridge);

    const detected = await bridge.detect();
    assert.equal(detected, true);

    const projectPath = await adapter.getProjectPath();
    assert.equal(projectPath, path.resolve(tmpDir));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AntigravityAdapter - Safe Lifecycle (Idempotent start & stop)', async () => {
  const adapter = new AntigravityAdapter();

  await adapter.start();
  await adapter.start(); // Repeated start should be safe

  await adapter.stop();
  await adapter.stop(); // Repeated stop should be safe
});

test('AntigravityAdapter - Graceful Handling when Bridge Throws Error', async () => {
  const throwingBridge: AntigravityBridge = {
    detect: async () => { throw new Error('Bridge error'); },
    getEnvironmentInfo: async () => { throw new Error('Bridge error'); },
    getWorkspacePath: async () => { throw new Error('Bridge error'); },
    getCapabilities: async () => { throw new Error('Bridge error'); },
    start: async () => { throw new Error('Bridge error'); },
    stop: async () => { throw new Error('Bridge error'); },
  };

  const adapter = new AntigravityAdapter(throwingBridge);

  // Failure in bridge should be handled gracefully without crashing
  const envInfo = await adapter.getEnvironmentInfo();
  assert.equal(envInfo.environmentId, 'env_antigravity_unavailable');
  assert.equal(envInfo.capabilities.canDetectProjectPath, false);

  const projectPath = await adapter.getProjectPath();
  assert.equal(projectPath, null);

  await adapter.start(); // Does not crash
  await adapter.stop();  // Does not crash
});

test('AntigravityAdapter - AdapterRegistry Structure Integration', () => {
  const registryMap = new Map<string, CodingEnvironmentAdapter>();
  const adapter = new AntigravityAdapter();

  registryMap.set(adapter.providerId, adapter);

  const retrieved = registryMap.get('antigravity');
  assert.equal(retrieved, adapter);
  assert.equal(retrieved?.providerId, 'antigravity');
});

test('AntigravityAdapter - Task Declaration and Status Update Lifecycle', async () => {
  const adapter = new AntigravityAdapter();

  const taskDecl: TaskDeclaration = {
    taskId: 'task_ag_1',
    developerId: 'dev_hitesh',
    providerId: 'antigravity',
    description: 'Refactor database connection pool',
    intendedFiles: ['src/db.ts', 'src/pool.ts'],
    baseRevision: 'main@001',
    createdAt: new Date().toISOString(),
  };

  await adapter.declareTask(taskDecl);
  assert.equal(adapter.getActiveTask('task_ag_1'), taskDecl);

  const statusUpdate: TaskStatusUpdate = {
    taskId: 'task_ag_1',
    status: 'completed',
    observedFiles: ['src/db.ts', 'src/pool.ts', 'src/types.ts'],
    updatedAt: new Date().toISOString(),
  };

  await adapter.reportTaskStatus(statusUpdate);
  assert.equal(adapter.getActiveTask('task_ag_1'), undefined);
});
