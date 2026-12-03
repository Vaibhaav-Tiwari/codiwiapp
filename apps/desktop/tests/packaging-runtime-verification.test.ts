import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DesktopServer } from '../src/server/desktop.server.js';
import { DaemonManagerService } from '../src/services/daemon-manager.js';
import { DesktopPairingService } from '../src/services/desktop-pairing.js';
import { ProjectAuthorizationService } from '../src/services/project-auth.js';

const execFileAsync = promisify(execFile);

async function initGitRepo(tmpDir: string): Promise<void> {
  await execFileAsync('git', ['init'], { cwd: tmpDir });
  await execFileAsync('git', ['config', 'user.name', 'CodeSync Package Test'], { cwd: tmpDir });
  await execFileAsync('git', ['config', 'user.email', 'test@codesync.dev'], { cwd: tmpDir });
  fs.writeFileSync(path.join(tmpDir, 'main.ts'), '// CodeSync Test\nconsole.log("Hello");\n');
  await execFileAsync('git', ['add', '.'], { cwd: tmpDir });
  await execFileAsync('git', ['commit', '-m', 'Initial commit'], { cwd: tmpDir });
}

test('Packaged desktop runtime connects an isolated project', async (context) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codiwi-packaging-test-'));
  process.env.CODESYNC_CONFIG_DIR = path.join(root, 'config');
  process.env.NODE_ENV = 'test';
  for (const key of ['DATABASE_URL', 'CODIWI_DB_FILE', 'CODIWI_API_URL', 'CODESYNC_RELAY_URL']) delete process.env[key];
  const tmpRepoDir = path.join(root, 'project');
  fs.mkdirSync(tmpRepoDir);
  const daemonMgr = new DaemonManagerService({ daemonPort: 0, cloudPort: 0, cloudHost: '127.0.0.1' });
  const server = new DesktopServer(
    { port: 0, host: '127.0.0.1' }, daemonMgr, new DesktopPairingService(),
    new ProjectAuthorizationService()
  );
  context.after(async () => {
    await server.stop();
    fs.rmSync(root, { recursive: true, force: true });
  });
  await initGitRepo(tmpRepoDir);
    // 4. Launch Desktop Application Server & Daemon
    await server.start();
    const port = server.getPort();
    const baseUrl = `http://127.0.0.1:${port}`;

    assert.ok(port > 0, 'Desktop Control Server must bind to an open port');

    // 5. Verify Desktop -> Daemon Communication & Initial Status
    for (let i = 0; i < 100 && !daemonMgr.getStatus().running; i++) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const statusRes = await fetch(`${baseUrl}/api/status`);
    assert.equal(statusRes.status, 200);
    const status = await statusRes.json() as any;

    assert.ok(status.computer.computerName, 'Computer name reported');
    assert.equal(Boolean(status.daemon?.running || status.fullStatus?.agent?.running), true, 'Daemon agent must report running state');

    // 6. Verify Authentication & Computer Pairing Flow
    const authRes = await fetch(`${baseUrl}/api/pairing/authorize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairingCode: 'PAIR-8899-TEST',
        userId: 'usr_beta_tester',
        displayName: 'Beta Tester',
        userEmail: 'tester@codesync.dev',
        workspaceId: 'ws_beta_team',
        workspaceName: 'Beta Workspace',
      }),
    });
    assert.equal(authRes.status, 200);
    const authData = await authRes.json() as any;
    assert.equal(authData.success, true);
    assert.equal(authData.session.displayName, 'Beta Tester');

    // 7. Verify Local Project Connection Flow
    const connRes = await fetch(`${baseUrl}/api/connect-project`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: 'proj_beta_app',
        projectName: 'Beta Application',
        localPath: tmpRepoDir,
      }),
    });
    assert.equal(connRes.status, 200);
    const connData = await connRes.json() as any;
    assert.equal(connData.success, true);

});
