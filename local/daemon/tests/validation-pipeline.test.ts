import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { GitWorktreeService } from '@codesync/git-worktree';
import { ValidationPipelineService } from '../src/services/validation-pipeline.service.js';
import { WorkspaceService } from '../src/services/workspace.service.js';
import { WatcherService } from '../src/services/watcher.service.js';
import { AdapterRegistry } from '../src/services/adapter-registry.js';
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
  await execFileAsync('git', ['add', '.'], { cwd: tmpDir });
  await execFileAsync('git', ['commit', '-m', 'Initial commit'], { cwd: tmpDir });
}

test('ValidationPipelineService - Output Sanitization & Bounding', () => {
  const wtService = new GitWorktreeService();
  const valService = new ValidationPipelineService(wtService);

  const sensitive = 'Log output Bearer secret_token_12345 password=my_secret_pass sk-123456789012345678901234567890';
  const sanitized = valService.sanitizeOutput(sensitive);
  assert.ok(!sanitized.includes('secret_token_12345'));
  assert.ok(!sanitized.includes('my_secret_pass'));
  assert.ok(sanitized.includes('Bearer [REDACTED]'));

  const longStr = 'A'.repeat(5000);
  const bounded = valService.boundOutput(longStr, 1000);
  assert.ok(bounded.length < 2000);
  assert.ok(bounded.includes('[TRUNCATED'));
});

test('ValidationPipelineService - Full Validation Run (PASSED & READY_FOR_REVIEW)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-val-pass-'));
  await initGitRepo(tmpDir);

  const wtService = new GitWorktreeService();
  const { metadata } = await wtService.createWorktree({ projectPath: tmpDir, taskId: 'auth-100' });
  const wtDir = path.join(tmpDir, '.codesync', 'worktrees', 'wt-auth-100');

  // Add dirty modification in worktree
  fs.writeFileSync(path.join(wtDir, 'src_auth.js'), 'console.log("auth");\n');

  const valService = new ValidationPipelineService(wtService);
  const run = await valService.runValidation({
    projectPath: tmpDir,
    workspaceId: 'ws_val_100',
    taskId: 'auth-100',
    worktreeId: 'wt-auth-100',
  });

  assert.equal(run.status, 'PASSED');
  assert.equal(run.overallResult, 'PASSED');
  assert.equal(run.worktreeId, 'wt-auth-100');

  // Verify checks
  const statusCheck = run.checks.find(c => c.type === 'GIT_STATUS');
  assert.ok(statusCheck && statusCheck.status === 'PASSED');

  const diffCheck = run.checks.find(c => c.type === 'GIT_DIFF');
  assert.ok(diffCheck && diffCheck.status === 'PASSED');

  const typecheckCheck = run.checks.find(c => c.type === 'TYPECHECK');
  assert.ok(typecheckCheck && typecheckCheck.status === 'PASSED');

  const buildCheck = run.checks.find(c => c.type === 'BUILD');
  assert.ok(buildCheck && buildCheck.status === 'PASSED');

  // Verify main worktree was NOT altered or modified
  assert.ok(fs.existsSync(path.join(tmpDir, 'package.json')));
  assert.ok(!fs.existsSync(path.join(tmpDir, 'src_auth.js')));

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('ValidationPipelineService - Script Failure & Fail-Fast Behavior', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-val-fail-'));
  await initGitRepo(tmpDir);

  const wtService = new GitWorktreeService();
  await wtService.createWorktree({ projectPath: tmpDir, taskId: 'fail-task' });
  const wtDir = path.join(tmpDir, '.codesync', 'worktrees', 'wt-fail-task');

  // Modify package.json in worktree to fail test script
  fs.writeFileSync(path.join(wtDir, 'package.json'), JSON.stringify({
    name: 'test-failing',
    scripts: {
      'typecheck': 'node -e "process.exit(1)"', // FAILS
      'build': 'node -e "process.exit(0)"',
      'test': 'node -e "process.exit(0)"',
    }
  }, null, 2));

  const valService = new ValidationPipelineService(wtService);

  // 1. Run with failFast = true
  const runFailFast = await valService.runValidation({
    projectPath: tmpDir,
    workspaceId: 'ws_val_fail',
    taskId: 'fail-task',
    worktreeId: 'wt-fail-task',
    policy: { failFast: true },
  });

  assert.equal(runFailFast.status, 'FAILED');
  assert.equal(runFailFast.overallResult, 'FAILED');

  const tcCheck = runFailFast.checks.find(c => c.type === 'TYPECHECK');
  assert.equal(tcCheck?.status, 'FAILED');

  const buildCheckSkipped = runFailFast.checks.find(c => c.type === 'BUILD');
  assert.equal(buildCheckSkipped?.status, 'SKIPPED');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('ValidationPipelineService - Missing Script & Strict Policy Guarantee', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-val-noscript-'));
  await initGitRepo(tmpDir);

  const wtService = new GitWorktreeService();
  await wtService.createWorktree({ projectPath: tmpDir, taskId: 'no-script-task' });
  const wtDir = path.join(tmpDir, '.codesync', 'worktrees', 'wt-no-script-task');

  // Remove test script from package.json
  fs.writeFileSync(path.join(wtDir, 'package.json'), JSON.stringify({
    name: 'no-test-script',
    scripts: {
      'typecheck': 'node -e "process.exit(0)"',
    }
  }, null, 2));

  const valService = new ValidationPipelineService(wtService);

  // Policy requires test = true, but package.json has no test script -> Must NOT falsely pass!
  const run = await valService.runValidation({
    projectPath: tmpDir,
    workspaceId: 'ws_val_noscript',
    taskId: 'no-script-task',
    worktreeId: 'wt-no-script-task',
    policy: { build: false, lint: false, test: true },
  });

  assert.equal(run.overallResult, 'FAILED');
  assert.ok(run.failureSummary?.includes('Required check "TEST" was not performed'));

  const testCheck = run.checks.find(c => c.type === 'TEST');
  assert.equal(testCheck?.status, 'SKIPPED');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('ValidationPipelineService - Concurrency Protection', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-val-concur-'));
  await initGitRepo(tmpDir);

  const wtService = new GitWorktreeService();
  await wtService.createWorktree({ projectPath: tmpDir, taskId: 'concur-task' });

  const valService = new ValidationPipelineService(wtService);

  // Start validation 1
  const promise1 = valService.runValidation({
    projectPath: tmpDir,
    workspaceId: 'ws_concur',
    taskId: 'concur-task',
    worktreeId: 'wt-concur-task',
  });

  // Attempt duplicate validation 2 concurrently -> Throws VALIDATION_ALREADY_RUNNING
  await assert.rejects(
    async () => {
      await valService.runValidation({
        projectPath: tmpDir,
        workspaceId: 'ws_concur',
        taskId: 'concur-task',
        worktreeId: 'wt-concur-task',
      });
    },
    /VALIDATION_ALREADY_RUNNING/
  );

  await promise1;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Daemon HTTP API - Validation Endpoints', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-api-val-'));
  await initGitRepo(tmpDir);

  const wsService = new WorkspaceService();
  wsService.registerWorkspace(tmpDir);
  const watcherService = new WatcherService(wsService);
  const adapterRegistry = new AdapterRegistry();

  const wtService = new GitWorktreeService();
  await wtService.createWorktree({ projectPath: tmpDir, taskId: 'api-task' });

  const httpServer = new HttpServer(
    { host: '127.0.0.1', port: 0 },
    wsService,
    watcherService,
    adapterRegistry,
    undefined,
    undefined,
    wtService
  );

  await httpServer.start();
  const serverPort = httpServer.getPort();

  // 1. POST /worktrees/wt-api-task/validate
  const validateRes = await fetch(`http://127.0.0.1:${serverPort}/worktrees/wt-api-task/validate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ taskId: 'api-task' }),
  });
  assert.equal(validateRes.status, 200);
  const valData = (await validateRes.json()) as any;
  assert.equal(valData.overallResult, 'PASSED');
  assert.equal(valData.worktreeId, 'wt-api-task');

  // 2. GET /worktrees/wt-api-task/validation
  const getValRes = await fetch(`http://127.0.0.1:${serverPort}/worktrees/wt-api-task/validation`);
  assert.equal(getValRes.status, 200);
  const getValData = (await getValRes.json()) as any;
  assert.equal(getValData.validationRunId, valData.validationRunId);

  // 3. GET /workspaces/:wsId/validations
  const getWsValRes = await fetch(`http://127.0.0.1:${serverPort}/workspaces/${wsService.getCurrentWorkspace()?.workspaceId}/validations`);
  assert.equal(getWsValRes.status, 200);
  const wsValData = (await getWsValRes.json()) as any;
  assert.ok(wsValData.validations.length > 0);

  await httpServer.stop();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
