import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { GitWorktreeService } from '@codesync/git-worktree';
import { WindowsPlatformAdapter, MacOSPlatformAdapter } from '@codesync/platform';
import { DaemonManagerService } from '../src/services/daemon-manager.js';
import { DesktopPairingService } from '../src/services/desktop-pairing.js';
import { ProjectAuthorizationService } from '../src/services/project-auth.js';
import { DesktopStatusManager } from '../src/services/desktop-status.js';
import { DesktopServer } from '../src/server/desktop.server.js';
import { GitHubAuthService } from '../src/services/github-auth.js';

const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codiwi-desktop-test-'));
process.env.CODESYNC_CONFIG_DIR = configDir;
process.env.NODE_ENV = 'test';
for (const key of ['DATABASE_URL', 'CODIWI_DB_FILE', 'CODIWI_API_URL', 'CODESYNC_RELAY_URL']) delete process.env[key];
test.after(() => fs.rmSync(configDir, { recursive: true, force: true }));

const execFileAsync = promisify(execFile);

test('Signing out cancels a GitHub session that is still being saved', async context => {
  const folder = path.join(configDir, 'credential-race');
  const platform = new WindowsPlatformAdapter();
  platform.getConfigDir = () => folder;
  let beginSave!: () => void;
  let finishEncryption!: (value: string) => void;
  const saving = new Promise<void>(resolve => { beginSave = () => resolve(); });
  const encrypted = new Promise<string>(resolve => { finishEncryption = resolve; });
  platform.encryptSecret = () => {
    beginSave();
    return encrypted;
  };
  context.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ login: 'old-account', id: 123 }), { status: 200 }));
  const auth = new GitHubAuthService(platform);
  const signIn = auth.authenticateWithToken('test-token');
  await saving;
  auth.disconnect();
  finishEncryption('protected-token');
  await assert.rejects(signIn, /sign-in was cancelled/);
  assert.equal(auth.getSavedUser(), null);
  assert.equal(auth.getToken(), null);
  assert.equal(fs.existsSync(path.join(folder, 'github-token.json')), false);
});

async function initGitRepo(tmpDir: string): Promise<void> {
  await execFileAsync('git', ['init'], { cwd: tmpDir });
  await execFileAsync('git', ['config', 'user.name', 'CodeSync Test'], { cwd: tmpDir });
  await execFileAsync('git', ['config', 'user.email', 'test@codesync.dev'], { cwd: tmpDir });
  fs.writeFileSync(path.join(tmpDir, 'README.md'), '# Desktop Test Repo\n');
  await execFileAsync('git', ['add', '.'], { cwd: tmpDir });
  await execFileAsync('git', ['commit', '-m', 'Initial commit'], { cwd: tmpDir });
}

test('DesktopPairingService - Authorize & Computer Registration', async () => {
  const pairingService = new DesktopPairingService();
  pairingService.disconnectComputer();

  assert.equal(pairingService.isConnected(), false);
  assert.equal(pairingService.getSession(), null);

  const session = await pairingService.authorizeComputer({
    pairingCode: 'code_123',
    userId: 'usr_hitesh_77',
    displayName: 'Hitesh',
    userEmail: 'hitesh@skyops.dev',
    workspaceId: 'ws_skyops',
    workspaceName: 'SkyOps',
  });

  assert.equal(pairingService.isConnected(), true);
  assert.ok(session.computerId.startsWith('comp_'));
  assert.equal(session.displayName, 'Hitesh');
  assert.equal(session.workspaceName, 'SkyOps');
  assert.ok(session.authToken.startsWith('sec_token_'));

  pairingService.disconnectComputer();
  assert.equal(pairingService.isConnected(), false);
});

test('ProjectAuthorizationService - Valid Repo vs Invalid Folder vs Unauthorized Project', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-dt-proj-'));
  await initGitRepo(tmpDir);

  const wtService = new GitWorktreeService();
  const projAuth = new ProjectAuthorizationService(wtService);

  // 1. Valid Git Repo
  const record = await projAuth.authorizeAndConnectProject({
    projectId: 'proj_ecommerce',
    projectName: 'E-Commerce',
    localPath: tmpDir,
    userId: 'usr_1',
    workspaceId: 'ws_1',
  });

  assert.equal(record.projectId, 'proj_ecommerce');
  assert.equal(record.gitRoot.replace(/\\/g, '/'), tmpDir.replace(/\\/g, '/'));
  assert.ok(record.currentBranch.length > 0);

  // 2. Non-existent Directory Rejection
  await assert.rejects(async () => {
    await projAuth.authorizeAndConnectProject({
      projectId: 'proj_ecommerce',
      projectName: 'E-Commerce',
      localPath: path.join(tmpDir, 'non_existent_folder'),
      userId: 'usr_1',
      workspaceId: 'ws_1',
    });
  }, (err: any) => err.message.includes('DIRECTORY_NOT_FOUND'));

  // 3. Non-Git Directory Rejection
  const nonGitDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-dt-nongit-'));
  await assert.rejects(async () => {
    await projAuth.authorizeAndConnectProject({
      projectId: 'proj_ecommerce',
      projectName: 'E-Commerce',
      localPath: nonGitDir,
      userId: 'usr_1',
      workspaceId: 'ws_1',
    });
  }, (err: any) => err.message.includes('NOT_A_GIT_REPOSITORY'));

  // 4. Unauthorized Project Membership Rejection
  await assert.rejects(async () => {
    await projAuth.authorizeAndConnectProject({
      projectId: 'proj_secret_unauthorized',
      projectName: 'Secret Project',
      localPath: tmpDir,
      userId: 'usr_unauthorized',
      workspaceId: 'ws_1',
      authorizedProjectIds: ['proj_ecommerce', 'proj_allowed_2'],
    });
  }, (err: any) => err.message.includes('ACCESS_DENIED'));

  fs.rmSync(tmpDir, { recursive: true, force: true });
  fs.rmSync(nonGitDir, { recursive: true, force: true });
});

test('Platform Abstraction - Windows vs macOS Path & Config Handling', () => {
  const winAdapter = new WindowsPlatformAdapter();
  const macAdapter = new MacOSPlatformAdapter();

  assert.equal(winAdapter.platform, 'win32');
  assert.equal(macAdapter.platform, 'darwin');

  const winPath = winAdapter.sanitizePath('C:\\Users\\Hitesh\\Project\\app.ts');
  assert.equal(winPath, 'C:/Users/Hitesh/Project/app.ts');

  const macPath = macAdapter.sanitizePath('/Users/hitesh/Project/app.ts');
  assert.equal(macPath, '/Users/hitesh/Project/app.ts');
});

test('DaemonManagerService & DesktopStatusManager', async (context) => {
  const daemonMgr = new DaemonManagerService({ autoStartDaemon: false, daemonPort: 0, cloudPort: 0, cloudHost: '127.0.0.1' });
  const pairingSvc = new DesktopPairingService();
  const projAuth = new ProjectAuthorizationService();
  const statusMgr = new DesktopStatusManager(daemonMgr, pairingSvc, projAuth);

  const status1 = await statusMgr.getFullStatus();
  assert.ok(status1.computer.computerName);
  assert.ok(status1.agent.memoryMb >= 0);

  context.after(() => daemonMgr.stopDaemon());
  await daemonMgr.startDaemon();
  const status2 = daemonMgr.getStatus();
  assert.equal(status2.running, true);

  await daemonMgr.stopDaemon();
  const status3 = daemonMgr.getStatus();
  assert.equal(status3.running, false);
});

test('DesktopServer HTTP IPC API Endpoints', async (context) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-dt-http-'));
  await initGitRepo(tmpDir);

  const daemonMgr = new DaemonManagerService({ autoStartDaemon: false, daemonPort: 0, cloudPort: 0, cloudHost: '127.0.0.1' });
  const pairingSvc = new DesktopPairingService();
  const projAuth = new ProjectAuthorizationService();

  const server = new DesktopServer(
    { port: 0, host: '127.0.0.1' },
    daemonMgr,
    pairingSvc,
    projAuth
  );

  context.after(async () => {
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
  await server.start();
  const port = server.getPort();
  const baseUrl = `http://127.0.0.1:${port}`;

  // 1. GET /api/status
  const statusRes = await fetch(`${baseUrl}/api/status`);
  assert.equal(statusRes.status, 200);
  const statusData = await statusRes.json() as any;
  assert.ok(statusData.computer || statusData.fullStatus?.computer);

  // 2. POST /api/pairing/authorize
  const authRes = await fetch(`${baseUrl}/api/pairing/authorize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pairingCode: 'test_code_99',
      userId: 'usr_hitesh',
      displayName: 'Hitesh',
      workspaceId: 'ws_skyops',
      workspaceName: 'SkyOps',
    }),
  });
  assert.equal(authRes.status, 200);

  // 3. POST /api/connect-project
  const connRes = await fetch(`${baseUrl}/api/connect-project`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      projectId: 'proj_ecommerce',
      projectName: 'E-Commerce',
      localPath: tmpDir,
    }),
  });
  assert.equal(connRes.status, 200);
  // 4. GET /api/github/auth-url
  const ghUrlRes = await fetch(`${baseUrl}/api/github/auth-url`);
  assert.equal(ghUrlRes.status, 200);
  const ghUrlData = await ghUrlRes.json() as any;
  assert.ok(
    ghUrlData.authUrl.includes('github.com/login/oauth/authorize') ||
    ghUrlData.authUrl.includes('codiwi.com/api/auth/github')
  );

  // 5. POST /api/auth/github - Validation
  const ghAuthBadRes = await fetch(`${baseUrl}/api/auth/github`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(ghAuthBadRes.status, 400);

  // 6. POST /api/github/create-repo - Auth Guard
  const createRepoUnauth = await fetch(`${baseUrl}/api/github/create-repo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'my-new-repo' }),
  });
  assert.equal(createRepoUnauth.status, 401);

  const page = await (await fetch(baseUrl + '/')).text();
  const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length);
  for (const [index, script] of scripts.entries()) {
    const file = path.join(tmpDir, 'generated-' + index + '.js');
    fs.writeFileSync(file, script[1]);
    await execFileAsync(process.execPath, ['--check', file]);
  }

  await server.stop();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
