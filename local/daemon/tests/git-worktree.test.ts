import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { GitWorktreeService } from '@codesync/git-worktree';
import { FileLeaseService } from '@codesync/cloud-server';
import { HttpServer } from '../src/server/http.server.js';
import { WorkspaceService } from '../src/services/workspace.service.js';
import { WatcherService } from '../src/services/watcher.service.js';
import { AdapterRegistry } from '../src/services/adapter-registry.js';
import { DaemonPairingService } from '../src/services/pairing.service.js';
import { DaemonLeaseService } from '../src/services/lease.service.js';

const execFileAsync = promisify(execFile);

function createTempGitRepo(): string {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-wt-test-'));
  fs.writeFileSync(path.join(tmpDir, 'README.md'), '# Test Repo\n');
  execFileAsync('git', ['init'], { cwd: tmpDir }).then(() => {
    execFileAsync('git', ['config', 'user.name', 'CodeSync Test'], { cwd: tmpDir });
    execFileAsync('git', ['config', 'user.email', 'test@codesync.dev'], { cwd: tmpDir });
    execFileAsync('git', ['add', '.'], { cwd: tmpDir }).then(() => {
      execFileAsync('git', ['commit', '-m', 'Initial commit'], { cwd: tmpDir });
    });
  });
  return tmpDir;
}

async function initGitRepoAsync(tmpDir: string): Promise<void> {
  await execFileAsync('git', ['init'], { cwd: tmpDir });
  await execFileAsync('git', ['config', 'user.name', 'CodeSync Test'], { cwd: tmpDir });
  await execFileAsync('git', ['config', 'user.email', 'test@codesync.dev'], { cwd: tmpDir });
  await execFileAsync('git', ['add', '.'], { cwd: tmpDir });
  await execFileAsync('git', ['commit', '-m', 'Initial commit'], { cwd: tmpDir });
}

test('GitWorktreeService - Repository & Head Detection', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-wt-detect-'));
  const service = new GitWorktreeService();

  assert.equal(await service.isGitRepository(tmpDir), false);

  fs.writeFileSync(path.join(tmpDir, 'file.txt'), 'hello');
  await initGitRepoAsync(tmpDir);

  assert.equal(await service.isGitRepository(tmpDir), true);
  const head = await service.getCurrentHead(tmpDir);
  assert.ok(head && head.length === 40);

  const branch = await service.getCurrentBranch(tmpDir);
  assert.ok(branch.length > 0);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('GitWorktreeService - Input Sanitization & Security Boundary', () => {
  const service = new GitWorktreeService();

  assert.throws(() => service.sanitizeId('wt-1; rm -rf /'), /forbidden/i);
  assert.throws(() => service.sanitizeId('../outside'), /forbidden/i);
  assert.throws(() => service.sanitizeBranchName('-b master'), /Invalid branch/i);
  assert.throws(() => service.sanitizeBranchName('branch; calc'), /Invalid branch/i);

  assert.throws(
    () => service.resolveWorktreePath('C:/project', '../outside'),
    /forbidden|Security Violation/i
  );
});

test('GitWorktreeService - Lifecycle (Create, Status, List, Remove)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-wt-life-'));
  fs.writeFileSync(path.join(tmpDir, 'app.js'), 'console.log("main");\n');
  await initGitRepoAsync(tmpDir);

  const service = new GitWorktreeService();
  const taskId = 'task-101';

  // 1. Create Worktree
  const { metadata, snapshot } = await service.createWorktree({
    projectPath: tmpDir,
    taskId,
  });

  assert.equal(metadata.taskId, 'task-101');
  assert.equal(metadata.worktreeId, 'wt-task-101');
  assert.equal(metadata.branchName, 'codesync/task-task-101');
  assert.equal(metadata.path, '.codesync/worktrees/wt-task-task-101'.replace('wt-task-task-101', 'wt-task-101'));
  assert.equal(metadata.status, 'CLEAN');

  assert.equal(snapshot.taskId, 'task-101');
  assert.equal(snapshot.worktreeId, 'wt-task-101');
  assert.equal(snapshot.initialStatus, 'CLEAN');

  // Verify Worktree folder exists on disk
  const wtDir = path.join(tmpDir, '.codesync', 'worktrees', 'wt-task-101');
  assert.ok(fs.existsSync(wtDir));

  // Verify Non-destructive guarantee: Main repo files intact
  assert.ok(fs.existsSync(path.join(tmpDir, 'app.js')));

  // 2. Check Status (Make dirty)
  fs.writeFileSync(path.join(wtDir, 'feature.js'), 'console.log("feature");\n');
  const dirtyStatus = await service.getWorktreeStatus(tmpDir, 'wt-task-101');
  assert.equal(dirtyStatus.status, 'DIRTY');
  assert.equal(dirtyStatus.dirtyFileCount, 1);

  // 3. List Worktrees
  const list = await service.listWorktrees(tmpDir);
  assert.equal(list.length, 1);
  assert.equal(list[0].worktreeId, 'wt-task-101');
  assert.equal(list[0].status, 'DIRTY');

  // 4. Remove Worktree
  await service.removeWorktree({ projectPath: tmpDir, worktreeId: 'wt-task-101', force: true });
  assert.equal(fs.existsSync(wtDir), false);

  const missingStatus = await service.getWorktreeStatus(tmpDir, 'wt-task-101');
  assert.equal(missingStatus.status, 'MISSING');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Lease Collision Classification - Hard Collision vs Isolated Worktree', () => {
  const leaseService = new FileLeaseService();
  const wsId = 'ws_test_collision';

  // 1. Acquire lease in main worktree by User A
  const resA = leaseService.acquireLease({
    workspaceId: wsId,
    filePath: 'src/config.ts',
    ownerId: 'user_a',
    ownerType: 'agent',
    providerId: 'antigravity',
  });
  assert.equal(resA.status, 'acquired');

  // 2. User B tries to lease same file in main worktree -> HARD_COLLISION
  const resB = leaseService.acquireLease({
    workspaceId: wsId,
    filePath: 'src/config.ts',
    ownerId: 'user_b',
    ownerType: 'human',
    providerId: 'cursor',
  });
  assert.equal(resB.status, 'conflict');
  if (resB.status === 'conflict') {
    assert.equal(resB.conflictLevel, 'HARD_COLLISION');
  }

  // 3. Acquire lease in worktree-1 by User C
  const resC = leaseService.acquireLease({
    workspaceId: wsId,
    filePath: 'src/feature.ts',
    ownerId: 'user_c',
    ownerType: 'agent',
    providerId: 'antigravity',
    worktreeId: 'wt-task-1',
  });
  assert.equal(resC.status, 'acquired');

  // 4. User D tries to lease src/feature.ts in worktree-2 -> ISOLATED_WORKTREE
  const resD = leaseService.acquireLease({
    workspaceId: wsId,
    filePath: 'src/feature.ts',
    ownerId: 'user_d',
    ownerType: 'agent',
    providerId: 'codex',
    worktreeId: 'wt-task-2',
  });
  assert.equal(resD.status, 'conflict');
  if (resD.status === 'conflict') {
    assert.equal(resD.conflictLevel, 'ISOLATED_WORKTREE');
  }
});

test('Daemon HTTP API - Worktree Orchestration Endpoints', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-daemon-wt-'));
  fs.writeFileSync(path.join(tmpDir, 'index.js'), 'console.log("root");\n');
  await initGitRepoAsync(tmpDir);

  const wsService = new WorkspaceService();
  wsService.registerWorkspace(tmpDir);
  const watcherService = new WatcherService(wsService);
  const adapterRegistry = new AdapterRegistry();

  const pairingService = new DaemonPairingService();
  const leaseService = new DaemonLeaseService(pairingService, wsService);

  const serverPort = 7999;
  const httpServer = new HttpServer(
    { host: '127.0.0.1', port: serverPort },
    wsService,
    watcherService,
    adapterRegistry,
    pairingService,
    leaseService
  );

  await httpServer.start();

  // 1. Create Worktree via POST /worktrees/create
  const createRes = await fetch(`http://127.0.0.1:${serverPort}/worktrees/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ taskId: 't-200', worktreeId: 'wt-200' }),
  });
  assert.equal(createRes.status, 200);
  const createData = (await createRes.json()) as any;
  assert.equal(createData.metadata.worktreeId, 'wt-200');
  assert.equal(createData.snapshot.taskId, 't-200');

  // 2. List Worktrees via GET /worktrees
  const listRes = await fetch(`http://127.0.0.1:${serverPort}/worktrees`);
  assert.equal(listRes.status, 200);
  const listData = (await listRes.json()) as any;
  assert.equal(listData.worktrees.length, 1);
  assert.equal(listData.worktrees[0].worktreeId, 'wt-200');

  // 3. Get Status via GET /worktrees/wt-200/status
  const statusRes = await fetch(`http://127.0.0.1:${serverPort}/worktrees/wt-200/status`);
  assert.equal(statusRes.status, 200);
  const statusData = (await statusRes.json()) as any;
  assert.equal(statusData.status, 'CLEAN');

  // 4. Delete Worktree via DELETE /worktrees/wt-200
  const delRes = await fetch(`http://127.0.0.1:${serverPort}/worktrees/wt-200?force=true`, {
    method: 'DELETE',
  });
  assert.equal(delRes.status, 200);

  await httpServer.stop();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
