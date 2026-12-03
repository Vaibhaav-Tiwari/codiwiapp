import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { GitWorktreeService } from '@codesync/git-worktree';
import { ConflictFinding } from '@codesync/protocol';
import { ConflictAnalysisService } from '../src/services/conflict-analysis.service.js';
import { ValidationPipelineService } from '../src/services/validation-pipeline.service.js';
import { WorkspaceService } from '../src/services/workspace.service.js';
import { WatcherService } from '../src/services/watcher.service.js';
import { AdapterRegistry } from '../src/services/adapter-registry.js';
import { DaemonPairingService } from '../src/services/pairing.service.js';
import { DaemonLeaseService } from '../src/services/lease.service.js';
import { HttpServer } from '../src/server/http.server.js';

const execFileAsync = promisify(execFile);

async function initGitRepo(tmpDir: string): Promise<void> {
  await execFileAsync('git', ['init'], { cwd: tmpDir });
  await execFileAsync('git', ['config', 'user.name', 'CodeSync Test'], { cwd: tmpDir });
  await execFileAsync('git', ['config', 'user.email', 'test@codesync.dev'], { cwd: tmpDir });
  fs.writeFileSync(path.join(tmpDir, 'package.json'), JSON.stringify({
    name: 'test-project',
    version: '1.0.0',
    scripts: {
      'typecheck': 'node -e "process.exit(0)"',
      'build': 'node -e "process.exit(0)"',
      'test': 'node -e "process.exit(0)"',
      'lint': 'node -e "process.exit(0)"'
    }
  }, null, 2));
  fs.writeFileSync(path.join(tmpDir, 'README.md'), '# Initial README\nLine 1\nLine 2\n');
  await execFileAsync('git', ['add', '.'], { cwd: tmpDir });
  await execFileAsync('git', ['commit', '-m', 'Initial commit'], { cwd: tmpDir });
  try {
    await execFileAsync('git', ['branch', '-M', 'main'], { cwd: tmpDir });
  } catch {
    // Ignore if already main
  }
}

test('ConflictAnalysisService - Clean Worktree Merge Ready', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-ca-clean-'));
  await initGitRepo(tmpDir);

  const wtService = new GitWorktreeService();
  await wtService.createWorktree({ projectPath: tmpDir, taskId: 'clean-1' });
  const wtDir = path.join(tmpDir, '.codesync', 'worktrees', 'wt-clean-1');

  // Add non-conflicting file in worktree and commit it
  fs.writeFileSync(path.join(wtDir, 'feature.js'), 'console.log("feature");\n');
  await execFileAsync('git', ['add', '.'], { cwd: wtDir });
  await execFileAsync('git', ['commit', '-m', 'Add feature'], { cwd: wtDir });

  // Run validation pipeline first so validation passes
  const valService = new ValidationPipelineService(wtService);
  const valRun = await valService.runValidation({
    projectPath: tmpDir,
    workspaceId: 'ws_ca_1',
    taskId: 'clean-1',
    worktreeId: 'wt-clean-1',
  });

  const caService = new ConflictAnalysisService(wtService);
  const result = await caService.runConflictAnalysis({
    projectPath: tmpDir,
    workspaceId: 'ws_ca_1',
    taskId: 'clean-1',
    worktreeId: 'wt-clean-1',
    targetBranch: 'main',
    latestValidation: valRun,
  });

  assert.equal(result.worktreeId, 'wt-clean-1');
  assert.equal(result.mergeReadiness, 'merge_ready');
  assert.ok(result.changedFiles.length > 0);
  assert.equal(result.conflicts.length, 0);

  // Safety check: ensure main working directory was NOT modified or merged
  assert.ok(!fs.existsSync(path.join(tmpDir, 'feature.js')));

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('ConflictAnalysisService - Validation Blocked when Validation Missing or Stale', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-ca-unval-'));
  await initGitRepo(tmpDir);

  const wtService = new GitWorktreeService();
  await wtService.createWorktree({ projectPath: tmpDir, taskId: 'unval-1' });
  const wtDir = path.join(tmpDir, '.codesync', 'worktrees', 'wt-unval-1');

  fs.writeFileSync(path.join(wtDir, 'feature.js'), 'console.log("feature");\n');
  await execFileAsync('git', ['add', '.'], { cwd: wtDir });
  await execFileAsync('git', ['commit', '-m', 'Add feature'], { cwd: wtDir });

  const caService = new ConflictAnalysisService(wtService);

  // Without passing validation:
  const result = await caService.runConflictAnalysis({
    projectPath: tmpDir,
    workspaceId: 'ws_ca_2',
    taskId: 'unval-1',
    worktreeId: 'wt-unval-1',
    targetBranch: 'main',
  });

  assert.equal(result.mergeReadiness, 'validation_blocked');
  assert.equal(result.validationState?.isFresh, false);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('ConflictAnalysisService - Content Conflict Detection', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-ca-conflict-'));
  await initGitRepo(tmpDir);

  const wtService = new GitWorktreeService();
  await wtService.createWorktree({ projectPath: tmpDir, taskId: 'conf-1' });
  const wtDir = path.join(tmpDir, '.codesync', 'worktrees', 'wt-conf-1');

  // Modify README in worktree and commit
  fs.writeFileSync(path.join(wtDir, 'README.md'), '# Worktree README\nLine 1 modified by worktree\n');
  await execFileAsync('git', ['add', '.'], { cwd: wtDir });
  await execFileAsync('git', ['commit', '-m', 'Worktree README edit'], { cwd: wtDir });

  // Run validation so validation passes
  const valService = new ValidationPipelineService(wtService);
  const valRun = await valService.runValidation({
    projectPath: tmpDir,
    workspaceId: 'ws_ca_3',
    taskId: 'conf-1',
    worktreeId: 'wt-conf-1',
  });

  // Modify README in main repo target branch independently
  fs.writeFileSync(path.join(tmpDir, 'README.md'), '# Target README\nLine 1 modified by target branch\n');
  await execFileAsync('git', ['add', '.'], { cwd: tmpDir });
  await execFileAsync('git', ['commit', '-m', 'Target README edit'], { cwd: tmpDir });

  const caService = new ConflictAnalysisService(wtService);
  const result = await caService.runConflictAnalysis({
    projectPath: tmpDir,
    workspaceId: 'ws_ca_3',
    taskId: 'conf-1',
    worktreeId: 'wt-conf-1',
    targetBranch: 'main',
    latestValidation: valRun,
  });

  assert.equal(result.mergeReadiness, 'conflict_blocked');
  assert.ok(result.conflicts.some((f: ConflictFinding) => f.files.includes('README.md')));

  // Safety check: ensure main repo file is preserved and not merged
  const mainReadme = fs.readFileSync(path.join(tmpDir, 'README.md'), 'utf-8');
  assert.ok(mainReadme.includes('Target README'));

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('ConflictAnalysisService - Dependency Drift & Lockfile Conflict', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-ca-dep-'));
  await initGitRepo(tmpDir);

  const wtService = new GitWorktreeService();
  await wtService.createWorktree({ projectPath: tmpDir, taskId: 'dep-1' });
  const wtDir = path.join(tmpDir, '.codesync', 'worktrees', 'wt-dep-1');

  // Modify package.json in worktree
  fs.writeFileSync(path.join(wtDir, 'package.json'), JSON.stringify({
    name: 'test-project',
    version: '1.0.1',
    dependencies: { 'lodash': '^4.17.21' },
    scripts: {
      'typecheck': 'node -e "process.exit(0)"',
      'build': 'node -e "process.exit(0)"',
      'test': 'node -e "process.exit(0)"',
      'lint': 'node -e "process.exit(0)"'
    }
  }, null, 2));
  await execFileAsync('git', ['add', '.'], { cwd: wtDir });
  await execFileAsync('git', ['commit', '-m', 'Add lodash dep in worktree'], { cwd: wtDir });

  // Modify package.json on target branch too so dependency conflict triggers
  fs.writeFileSync(path.join(tmpDir, 'package.json'), JSON.stringify({
    name: 'test-project',
    version: '1.0.2',
    dependencies: { 'express': '^4.18.0' },
    scripts: {
      'typecheck': 'node -e "process.exit(0)"',
      'build': 'node -e "process.exit(0)"',
      'test': 'node -e "process.exit(0)"',
      'lint': 'node -e "process.exit(0)"'
    }
  }, null, 2));
  await execFileAsync('git', ['add', '.'], { cwd: tmpDir });
  await execFileAsync('git', ['commit', '-m', 'Add express dep in main'], { cwd: tmpDir });

  const valService = new ValidationPipelineService(wtService);
  const valRun = await valService.runValidation({
    projectPath: tmpDir,
    workspaceId: 'ws_ca_4',
    taskId: 'dep-1',
    worktreeId: 'wt-dep-1',
  });

  const caService = new ConflictAnalysisService(wtService);
  const result = await caService.runConflictAnalysis({
    projectPath: tmpDir,
    workspaceId: 'ws_ca_4',
    taskId: 'dep-1',
    worktreeId: 'wt-dep-1',
    targetBranch: 'main',
    latestValidation: valRun,
  });

  assert.equal(result.mergeReadiness, 'conflict_blocked');
  assert.ok(result.conflicts.some((f: ConflictFinding) => f.files.includes('package.json')));

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('ConflictAnalysisService - Concurrency Protection', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-ca-conc-'));
  await initGitRepo(tmpDir);

  const wtService = new GitWorktreeService();
  await wtService.createWorktree({ projectPath: tmpDir, taskId: 'conc-1' });
  const wtDir = path.join(tmpDir, '.codesync', 'worktrees', 'wt-conc-1');

  fs.writeFileSync(path.join(wtDir, 'file.js'), 'console.log("conc");\n');
  await execFileAsync('git', ['add', '.'], { cwd: wtDir });
  await execFileAsync('git', ['commit', '-m', 'commit'], { cwd: wtDir });

  const caService = new ConflictAnalysisService(wtService);

  const p1 = caService.runConflictAnalysis({
    projectPath: tmpDir,
    workspaceId: 'ws_ca_5',
    taskId: 'conc-1',
    worktreeId: 'wt-conc-1',
    targetBranch: 'main',
  });

  await assert.rejects(async () => {
    await caService.runConflictAnalysis({
      projectPath: tmpDir,
      workspaceId: 'ws_ca_5',
      taskId: 'conc-1',
      worktreeId: 'wt-conc-1',
      targetBranch: 'main',
    });
  }, (err: any) => err.message.includes('ANALYSIS_ALREADY_RUNNING'));

  await p1;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('HttpServer REST API - Conflict Analysis Endpoints', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-ca-http-'));
  await initGitRepo(tmpDir);

  const wtService = new GitWorktreeService();
  await wtService.createWorktree({ projectPath: tmpDir, taskId: 'http-1' });
  const wtDir = path.join(tmpDir, '.codesync', 'worktrees', 'wt-http-1');

  fs.writeFileSync(path.join(wtDir, 'api.js'), 'console.log("api");\n');
  await execFileAsync('git', ['add', '.'], { cwd: wtDir });
  await execFileAsync('git', ['commit', '-m', 'Add api.js'], { cwd: wtDir });

  const valService = new ValidationPipelineService(wtService);
  await valService.runValidation({
    projectPath: tmpDir,
    workspaceId: 'ws_http_1',
    taskId: 'http-1',
    worktreeId: 'wt-http-1',
  });

  const caService = new ConflictAnalysisService(wtService);
  const wsService = new WorkspaceService();
  const watcherService = new WatcherService(wsService);
  const adapterRegistry = new AdapterRegistry();
  const pairingService = new DaemonPairingService();
  const leaseService = new DaemonLeaseService(pairingService, wsService);

  const httpServer = new HttpServer(
    { port: 0, host: '127.0.0.1' },
    wsService,
    watcherService,
    adapterRegistry,
    pairingService,
    leaseService,
    wtService,
    valService,
    caService
  );

  await httpServer.start();
  const port = httpServer.getPort();
  const baseUrl = `http://127.0.0.1:${port}`;

  // Register workspace in wsService
  const ws = wsService.registerWorkspace(tmpDir);

  // 1. POST /worktrees/wt-http-1/conflict-analysis
  const postRes = await fetch(`${baseUrl}/worktrees/wt-http-1/conflict-analysis`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workspaceId: ws.workspaceId, taskId: 'http-1', targetBranch: 'main' }),
  });

  assert.equal(postRes.status, 200);
  const postData = await postRes.json() as any;
  assert.equal(postData.worktreeId, 'wt-http-1');
  assert.equal(postData.mergeReadiness, 'merge_ready');

  // 2. GET /worktrees/wt-http-1/conflict-analysis
  const getRes = await fetch(`${baseUrl}/worktrees/wt-http-1/conflict-analysis`);
  assert.equal(getRes.status, 200);
  const getData = await getRes.json() as any;
  assert.equal(getData.worktreeId, 'wt-http-1');

  // 3. GET /workspaces/:workspaceId/conflict-analyses
  const listRes = await fetch(`${baseUrl}/workspaces/${ws.workspaceId}/conflict-analyses`);
  assert.equal(listRes.status, 200);
  const listData = await listRes.json() as any;
  assert.ok(Array.isArray(listData.analyses));
  assert.equal(listData.analyses.length, 1);

  await httpServer.stop();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
