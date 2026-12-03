import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { getPlatformAdapter } from '@codesync/platform';
import { decryptPayload, deriveWorkspaceKey } from '@codesync/crdt-engine';
import { DesktopServer } from '../src/server/desktop.server.js';
import { DaemonManagerService } from '../src/services/daemon-manager.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codiwi-collaboration-'));
process.env.CODESYNC_CONFIG_DIR = root;
process.env.NODE_ENV = 'test';
for (const key of ['DATABASE_URL', 'CODIWI_DB_FILE', 'CODIWI_API_URL', 'CODESYNC_RELAY_URL', 'ADMIN_API_KEY']) {
  delete process.env[key];
}
process.env.WIN_DOWNLOAD_URL = 'https://example.test/Codiwi-Setup.exe';
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function repository(name: string): string {
  const folder = path.join(root, name);
  fs.mkdirSync(folder);
  git(folder, 'init', '-b', 'main');
  git(folder, 'config', 'user.name', 'Codiwi Test');
  git(folder, 'config', 'user.email', 'test@example.test');
  fs.writeFileSync(path.join(folder, 'README.md'), '# Project');
  git(folder, 'add', 'README.md');
  git(folder, 'commit', '-m', 'Initial commit');
  return folder;
}

async function eventually(check: () => unknown | Promise<unknown>, label: string): Promise<void> {
  const deadline = Date.now() + 60000;
  do {
    if (await check()) return;
    await delay(100);
  } while (Date.now() < deadline);
  assert.fail('Timed out waiting for ' + label);
}

function hasText(folder: string, relative: string, text: string): boolean {
  try { return fs.readFileSync(path.join(folder, relative), 'utf-8') === text; } catch { return false; }
}

async function runDesktop(name: string, cloudPort = 0, settings?: Record<string, string>) {
  const config = path.join(root, name);
  fs.mkdirSync(config, { recursive: true });
  if (settings) fs.writeFileSync(path.join(config, 'codiwi.config.json'), JSON.stringify(settings));
  const platform = getPlatformAdapter();
  platform.getConfigDir = () => config;
  const manager = new DaemonManagerService({ daemonPort: 0, cloudPort, cloudHost: '127.0.0.1' }, platform);
  const server = new DesktopServer({ port: 0 }, manager, undefined, undefined, platform);
  await server.start();
  await eventually(() => manager.getStatus().cloudRunning, 'the isolated relay');
  const base = 'http://127.0.0.1:' + server.getPort();
  async function api(route: string, body?: unknown, expectedStatus = 200): Promise<any> {
    const response = await fetch(base + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', Connection: 'close' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).catch(error => { throw new Error('Request failed at ' + route, { cause: error }); });
    const result = await response.json();
    assert.equal(response.status, expectedStatus, JSON.stringify(result));
    return result;
  }
  return { server, api, manager, config, base };
}

async function socketProbe(relay: string, workspaceId: string, user: string, accessKey?: string) {
  const socket = new WebSocket(relay);
  const received: any[] = [];
  socket.addEventListener('message', message => received.push(JSON.parse(String(message.data))));
  socket.addEventListener('open', () => socket.send(JSON.stringify({
    type: 'connection:hello', sessionId: 'test', workspaceId, accessKey, developerId: user, providerId: 'codesync',
    clientVersion: '0.1.0', timestamp: new Date().toISOString(),
  })), { once: true });
  return { socket, received };
}

test('Launch build uses its GitHub app and keeps the hosted relay when it is warming up', async context => {
  const warmingRelay = http.createServer((_, response) => response.writeHead(503).end('Starting'));
  await new Promise<void>(resolve => warmingRelay.listen(0, '127.0.0.1', resolve));
  context.after(() => warmingRelay.close());
  const address = warmingRelay.address();
  assert.ok(address && typeof address !== 'string');
  const publicRelayUrl = 'ws://127.0.0.1:' + address.port + '/ws';
  const githubDeviceClientId = 'test_codiwi_client';
  const desktop = await runDesktop('launch-settings', 0, { publicRelayUrl, githubDeviceClientId });
  context.after(() => desktop.server.stop());
  assert.deepEqual(await desktop.api('/api/github/auth-url'), { configured: true, mode: 'device_flow' });
  context.mock.method(desktop.server.githubAuthService, 'requestDeviceCode', async (clientId: string) => {
    assert.equal(clientId, githubDeviceClientId);
    return { device_code: 'test-device', user_code: 'TEST-CODE', verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 5, client_id: clientId };
  });
  assert.equal((await desktop.api('/api/github/device-code', {})).client_id, githubDeviceClientId);
  await desktop.api('/api/auth/login', { email: 'release-test@example.test' });
  const project = await desktop.api('/api/connect-project', {
    projectId: 'warming', projectName: 'Warming', localPath: repository('warming'),
  });
  assert.equal(project.project.relayUrl, publicRelayUrl);
  const saved = (await desktop.api('/api/projects')).projects[0];
  assert.equal(saved.relayUrl, publicRelayUrl);
  assert.equal(saved.live, false);
});

test('GitHub sign-in updates the profile and sign-out clears it before a different account signs in', async context => {
  let desktop = await runDesktop('github-account-switch');
  context.after(() => desktop.server.stop());
  const request = globalThis.fetch;
  context.mock.method(globalThis, 'fetch', async (url: string | URL | Request, options?: RequestInit) => {
    const headers = new Headers(options?.headers);
    const username = headers.get('Authorization') === 'Bearer first-account' ? 'first-account' : 'other-account';
    if (String(url) === 'https://api.github.com/user') {
      return Response.json({ login: username, id: username === 'first-account' ? 1 : 2, name: username, email: username + '@example.test' });
    }
    if (String(url).startsWith('https://api.github.com/user/repos?')) {
      return Response.json([{ id: 11, name: 'project', full_name: username + '/project' }]);
    }
    return request(url, options);
  });

  const first = await desktop.api('/api/auth/github', { token: 'first-account' });
  assert.equal(first.user.githubUsername, 'first-account');
  assert.equal((await desktop.api('/api/status?light=1')).githubUser.login, 'first-account');
  assert.equal((await desktop.api('/api/github/repos')).repos[0].full_name, 'first-account/project');
  const signedOut = await desktop.api('/api/auth/logout', {});
  assert.equal(signedOut.step, 'AUTH');
  assert.equal(signedOut.user, null);
  assert.equal((await desktop.api('/api/status?light=1')).githubUser, null);
  await desktop.api('/api/github/repos', undefined, 401);

  const second = await desktop.api('/api/protocol-handler', { url: 'codiwi://auth?token=other-account' });
  assert.equal(second.action, 'authenticated');
  const status = await desktop.api('/api/status?light=1');
  assert.equal(status.user.githubUsername, 'other-account');
  assert.equal(status.githubUser.login, 'other-account');
  assert.equal((await desktop.api('/api/github/repos')).repos[0].full_name, 'other-account/project');

  // A saved computer pairing by itself cannot restore a GitHub account.
  desktop.server.githubAuthService.disconnect();
  await desktop.server.stop();
  desktop = await runDesktop('github-account-switch');
  const restored = await desktop.api('/api/status?light=1');
  assert.equal(restored.user, null);
  assert.equal(restored.githubUser, null);
  await desktop.api('/api/github/repos', undefined, 401);
});

test('Two desktops isolate projects, gate invites and transfer encrypted snapshots and edits', { timeout: 240000 }, async context => {
  let leader = await runDesktop('leader-config');
  let member = await runDesktop('member-config');
  context.after(async () => { await Promise.all([leader.server.stop(), member.server.stop()]); });
  const owner = (await leader.api('/api/auth/login', { email: 'leader@example.test' })).user;
  const editor = (await member.api('/api/auth/login', { email: 'editor@example.test' })).user;
  const source = repository('source');
  const other = repository('other');
  const target = repository('target');
  fs.mkdirSync(path.join(source, 'src'));
  for (let i = 0; i < 1050; i++) fs.writeFileSync(path.join(source, 'src', i + '.txt'), 'file ' + i);
  fs.mkdirSync(path.join(source, 'deep', 'empty'), { recursive: true });
  fs.mkdirSync(path.join(source, 'ignored'));
  fs.writeFileSync(path.join(source, '.codesyncignore'), 'ignored/\n');
  fs.writeFileSync(path.join(source, '.env'), 'test-only secret');
  fs.writeFileSync(path.join(source, 'large.bin'), Buffer.alloc(2 * 1024 * 1024 + 1));
  const asset = Buffer.from([0, 3, 7, 255]);
  fs.writeFileSync(path.join(source, 'asset.bin'), asset);

  const project = (await leader.api('/api/connect-project', { projectId: 'first', projectName: 'First', localPath: source })).project;
  const invite = await leader.api('/api/project/generate-invite', {});
  const link = new URL(invite.inviteUrl);
  const relay = link.searchParams.get('relay')!;
  const workspaceSecret = new URLSearchParams(link.hash.slice(1)).get('key');
  assert.match(workspaceSecret || '', /^[a-f0-9]{64}$/);
  const join = { token: link.searchParams.get('token'), relayUrl: relay, workspaceId: project.workspaceId, localPath: target, workspaceSecret };
  const pending = await member.api('/api/project/join', join);
  assert.equal(pending.status, 'pending');
  assert.equal(fs.existsSync(path.join(target, 'src')), false);
  const blocked = await socketProbe(relay, project.workspaceId, editor.userId);
  await eventually(() => blocked.received.some(event => event.error?.code === 'ERR_APPROVAL_REQUIRED'), 'the approval gate');
  blocked.socket.close();
  await leader.api('/api/project/access-requests/decide', { requestId: pending.requestId, decision: 'approved' });

  const leaderKey = crypto.createHmac('sha256', fs.readFileSync(path.join(leader.config, 'device.key')))
    .update('owner:' + project.workspaceId).digest('hex');
  const monitor = await socketProbe(relay, project.workspaceId, owner.userId, leaderKey);
  context.after(() => monitor.socket.close());
  await eventually(() => monitor.received.some(event => event.type === 'connection:ack'), 'the owner connection');
  await eventually(async () => (await member.api('/api/projects')).projects.some((record: any) => record.role === 'editor'), 'background approval without the join page');
  await eventually(() => hasText(target, 'src/1049.txt', 'file 1049')
    && fs.readdirSync(path.join(target, 'src')).length === 1050
    && fs.existsSync(path.join(target, 'deep/empty/.gitkeep'))
    && fs.existsSync(path.join(target, 'asset.bin')), 'the initial snapshot');
  assert.deepEqual(fs.readFileSync(path.join(target, 'asset.bin')), asset);
  assert.equal(fs.existsSync(path.join(target, '.env')), false);
  assert.equal(fs.existsSync(path.join(source, 'ignored/.gitkeep')), false);
  assert.equal(fs.existsSync(path.join(target, 'large.bin')), false);
  assert.ok((await leader.api('/api/status')).skippedFiles.includes('large.bin'));
  const cloudState = fs.readFileSync(path.join(leader.config, 'cloud-state.json'), 'utf-8');
  assert.ok(!cloudState.includes(workspaceSecret!));

  await leader.api('/api/connect-project', { projectId: 'second', projectName: 'Second', localPath: other });
  await leader.api('/api/project/policy', { requireApproval: false });
  assert.equal((await leader.api('/api/status')).requireApproval, false);
  fs.writeFileSync(path.join(source, 'background.txt'), 'from leader');
  fs.writeFileSync(path.join(other, 'only-other.txt'), 'different project');
  await eventually(() => hasText(target, 'background.txt', 'from leader'), 'an edit in the unselected project');
  const encrypted = monitor.received.filter(event => event.type === 'changeset:created');
  assert.ok(encrypted.length >= 1);
  assert.ok(encrypted.every(event => !event.changeSet.files.length && event.changeSet.encryptedFiles));
  const sample = encrypted[0].changeSet.encryptedFiles;
  assert.throws(() => decryptPayload(sample, deriveWorkspaceKey(project.workspaceId)));
  assert.ok(JSON.parse(Buffer.from(decryptPayload(sample, deriveWorkspaceKey(workspaceSecret!))).toString()).length);
  assert.equal(fs.existsSync(path.join(target, 'only-other.txt')), false);
  fs.writeFileSync(path.join(target, 'background.txt'), 'from teammate');
  await eventually(() => hasText(source, 'background.txt', 'from teammate'), 'an edit back from the teammate');
  fs.unlinkSync(path.join(source, 'deep/empty/.gitkeep'));
  fs.rmdirSync(path.join(source, 'deep/empty'));
  await eventually(() => !fs.existsSync(path.join(target, 'deep/empty')), 'empty-folder removal');

  await leader.api('/api/projects/select', { projectId: 'first' });
  assert.equal((await leader.api('/api/status')).requireApproval, true);
  fs.writeFileSync(path.join(source, 'background.txt'), 'leader version');
  fs.writeFileSync(path.join(source, 'independent.txt'), 'sync despite another file conflicting');
  fs.writeFileSync(path.join(target, 'background.txt'), 'teammate version');
  let leaderConflict: any;
  let memberConflict: any;
  await eventually(async () => {
    leaderConflict = (await leader.api('/api/status')).conflicts.find((item: any) => item.files.includes('background.txt'));
    memberConflict = (await member.api('/api/status')).conflicts.find((item: any) => item.files.includes('background.txt'));
    return leaderConflict && memberConflict;
  }, 'both sides to preserve conflicting edits');
  assert.equal(leaderConflict.previews[0].local, 'leader version');
  assert.equal(leaderConflict.previews[0].teammate, 'teammate version');
  await eventually(() => hasText(target, 'independent.txt', 'sync despite another file conflicting'), 'independent edits to sync despite a conflict');
  await leader.api('/api/conflicts/resolve', { changeSetId: leaderConflict.changeSetId, action: 'keep-local' });
  await member.api('/api/conflicts/resolve', { changeSetId: memberConflict.changeSetId, action: 'accept-remote' });
  assert.equal(fs.readFileSync(path.join(source, 'background.txt'), 'utf-8'), 'leader version');
  assert.equal(fs.readFileSync(path.join(target, 'background.txt'), 'utf-8'), 'leader version');
  const fileHistory = await member.api('/api/project/file-history?file=background.txt');
  const version = fileHistory.versions.find((item: any) => item.sha.startsWith('local-'));
  assert.ok(version);
  const preview = await member.api('/api/project/file-history?file=background.txt&sha=' + version.sha);
  assert.equal(preview.preview, 'teammate version');
  await member.api('/api/project/file-history', { file: 'background.txt', sha: version.sha });
  await eventually(() => hasText(source, 'background.txt', 'teammate version'), 'a restored checkpoint to sync automatically');
  assert.equal((await leader.api('/api/status')).activities.filter((event: any) => event.type === 'Workspace ready').length, 1);
  const viewerInvite = await leader.api('/api/project/generate-invite', {});
  const viewerLink = new URL(viewerInvite.inviteUrl);
  const cloudPort = leader.manager.getCloudPort();
  const cloud = 'http://127.0.0.1:' + cloudPort;
  async function cloudPost(route: string, body: unknown, status = 200, accessKey = '') {
    const response = await fetch(cloud + route, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Connection: 'close', Authorization: 'Bearer ' + accessKey }, body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  }
  const access = '/api/workspaces/' + encodeURIComponent(project.workspaceId);
  const viewerKey = crypto.randomBytes(32).toString('hex');
  const declinedKey = crypto.randomBytes(32).toString('hex');
  const viewer = await cloudPost(access + '/join-request', { userId: 'test-viewer', inviteToken: viewerLink.searchParams.get('token') }, 200, viewerKey);
  await cloudPost(access + '/access-requests/' + viewer.request.id + '/decide', { decision: 'approved', decidedBy: 'another-user' }, 403);
  await cloudPost(access + '/access-requests/' + viewer.request.id + '/decide', { decision: 'approved', decidedBy: owner.userId }, 403);
  await leader.api('/api/project/access-requests/decide', { requestId: viewer.request.id, decision: 'approved', role: 'viewer' });
  const declined = await cloudPost(access + '/join-request', { userId: 'test-declined', inviteToken: viewerLink.searchParams.get('token') }, 200, declinedKey);
  await leader.api('/api/project/access-requests/decide', { requestId: declined.request.id, decision: 'rejected' });
  const rejected = await socketProbe(relay, project.workspaceId, 'test-declined', declinedKey);
  await eventually(() => rejected.received.some(event => event.error?.code === 'ERR_APPROVAL_REQUIRED'), 'declined access');
  rejected.socket.close();

  await leader.api('/api/project/revoke-invites', {});
  await cloudPost(access + '/join-request', { userId: 'new-user', inviteToken: viewerLink.searchParams.get('token') }, 403);
  await leader.api('/api/project/policy', { autoSyncGithub: false });
  await leader.api('/api/settings/windows-startup', { startInTray: true });
  await leader.api('/api/relay/configure', { relayUrl: 'wss://example.test/ws' });
  monitor.socket.close();
  await leader.server.stop();
  await delay(400);
  fs.writeFileSync(path.join(target, 'offline.txt'), 'queued while offline');
  await eventually(async () => (await member.api('/api/status')).transfer.outgoing > 0, 'the persisted outgoing queue');
  await member.server.stop();
  fs.writeFileSync(path.join(target, 'while-closed.txt'), 'saved while Codiwi was closed');
  fs.unlinkSync(path.join(target, 'asset.bin'));

  leader = await runDesktop('leader-config', cloudPort);
  await eventually(async () => (await leader.api('/api/projects')).projects.filter((p: any) => p.live).length === 2, 'all saved projects after restart');
  fs.writeFileSync(path.join(source, 'missed-by-member.txt'), 'relay stores while member is offline');
  await eventually(async () => {
    const status = await leader.api('/api/status');
    return status.transfer.durableRelay && status.activities.some((item: any) => item.file === 'missed-by-member.txt') && status.transfer.outgoing === 0;
  }, 'the relay to accept saved changes without any receiving teammate');
  member = await runDesktop('member-config');
  assert.equal((await leader.api('/api/status')).autoSyncGithub, false);
  assert.equal((await leader.api('/api/status')).startInTray, true);
  assert.equal((await leader.api('/api/relay/status')).publicRelayUrl, 'wss://example.test/ws');
  assert.ok(fs.existsSync(path.join(leader.config, 'cloud-state.json.sync.sqlite')));
  await eventually(() => hasText(source, 'offline.txt', 'queued while offline'), 'outgoing replay after the sender and relay restart');
  await eventually(() => hasText(source, 'while-closed.txt', 'saved while Codiwi was closed')
    && !fs.existsSync(path.join(source, 'asset.bin')), 'edits and deletions made while the sender was closed');
  await eventually(() => hasText(target, 'missed-by-member.txt', 'relay stores while member is offline'), 'relay replay to a returning teammate');
  const readOnly = await socketProbe(relay, project.workspaceId, 'test-viewer', viewerKey);
  context.after(() => readOnly.socket.close());
  await eventually(() => readOnly.received.some(event => event.type === 'connection:ack'), 'persisted viewer access');
  readOnly.socket.send(JSON.stringify({
    type: 'changeset:created', changeSet: { changeSetId: 'viewer-test', workspaceId: project.workspaceId, files: [] },
  }));
  await eventually(() => readOnly.received.some(event => event.error?.code === 'ERR_READ_ONLY'), 'viewer write rejection');
  readOnly.socket.close();

  const analytics = await fetch(cloud + '/api/analytics/summary');
  assert.equal(analytics.status, 200);
  assert.equal((await cloudPost('/api/users/upsert', { userId: owner.userId, displayName: owner.displayName })).success, true);
  const download = await fetch(cloud + '/download/windows', { redirect: 'manual' });
  assert.equal(download.status, 302);
  assert.equal(download.headers.get('location'), process.env.WIN_DOWNLOAD_URL);
});

test('Switching accounts cannot inherit leader access and pending joins finish after restart', { timeout: 120000 }, async context => {
  let desktop = await runDesktop('shared-computer');
  context.after(() => desktop.server.stop());
  const owner = (await desktop.api('/api/auth/login', { email: 'shared-leader@example.test' })).user;
  const source = repository('leader-folder-name');
  const parent = path.join(root, 'second-account');
  const project = (await desktop.api('/api/connect-project', { projectId: 'shared-test', projectName: 'Different display title', localPath: source })).project;
  const link = new URL((await desktop.api('/api/project/generate-invite', {})).inviteUrl);
  assert.equal(link.searchParams.get('folder'), path.basename(source));
  const folder = path.join(parent, link.searchParams.get('folder')!);
  const cloudPort = desktop.manager.getCloudPort();
  const relay = 'http://127.0.0.1:' + cloudPort;
  const key = crypto.createHmac('sha256', fs.readFileSync(path.join(desktop.config, 'device.key'))).update('owner:' + project.workspaceId).digest('hex');
  const workspaceUrl = relay + '/api/workspaces/' + encodeURIComponent(project.workspaceId);
  await desktop.api('/api/auth/logout', {});
  assert.equal((await desktop.api('/api/status?light=1')).user, null);
  assert.equal((await desktop.api('/api/status?light=1')).githubUser, null);
  const member = (await desktop.api('/api/auth/login', { email: 'shared-member@example.test' })).user;
  assert.deepEqual((await desktop.api('/api/projects')).projects, []);
  await desktop.api('/api/projects/select', { projectId: project.projectId }, 400);
  const pending = await desktop.api('/api/project/join', {
    token: link.searchParams.get('token'), workspaceId: project.workspaceId, relayUrl: link.searchParams.get('relay'),
    workspaceSecret: new URLSearchParams(link.hash.slice(1)).get('key'), basePath: parent, folderName: path.basename(folder),
  });
  assert.equal(pending.status, 'pending');
  assert.equal(fs.existsSync(folder), false);
  assert.equal((await desktop.api('/api/projects')).joinRequests[0].status, 'pending');

  await desktop.server.stop();
  const projectsFile = path.join(desktop.config, 'projects.json');
  const legacy = JSON.parse(fs.readFileSync(projectsFile, 'utf8'));
  delete legacy[0].userId;
  fs.writeFileSync(projectsFile, JSON.stringify(legacy));
  desktop = await runDesktop('shared-computer', cloudPort);
  assert.equal((await desktop.api('/api/status?light=1')).user.userId, member.userId);
  assert.deepEqual((await desktop.api('/api/projects')).projects, []);
  await desktop.api('/api/project/access-requests/decide', { requestId: pending.requestId, decision: 'approved' }, 403);
  const approvalRoute = workspaceUrl + '/access-requests/' + pending.requestId + '/decide';
  const decide = (decidedBy: string) => fetch(approvalRoute, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify({ decidedBy, decision: 'approved', role: 'editor' }),
  });
  assert.equal((await decide(member.userId)).status, 403);
  assert.equal((await decide(owner.userId)).status, 200);
  await eventually(async () => {
    const status = await desktop.api('/api/projects');
    return status.joinRequests.some((request: any) => request.status === 'approved')
      && status.projects.some((record: any) => record.role === 'editor' && record.canManage === false)
      && fs.existsSync(folder);
  }, 'folder creation and membership after approval without the join screen');
  assert.equal((await desktop.api('/api/projects')).projects[0].projectName, 'Different display title');
  await desktop.api('/api/auth/logout', {});
  await desktop.api('/api/auth/login', { email: 'shared-leader@example.test' });
  const ownerProject = (await desktop.api('/api/projects')).projects[0];
  assert.equal(path.resolve(ownerProject.localPath), path.resolve(source));
  assert.equal(ownerProject.role, 'owner');
});

test('GitHub backup is automatic and keeps the working branch and index intact', { timeout: 130000 }, async context => {
  const desktop = await runDesktop('git-config');
  context.after(() => desktop.server.stop());
  const auth = desktop.server.githubAuthService;
  const account = { login: 'test-owner', id: 1, name: 'Test Owner', avatar_url: '', email: 'owner@example.test', html_url: '' };
  let expired = false;
  auth.authenticateWithToken = async () => { expired = false; return account; };
  auth.getSavedUser = () => account;
  auth.getToken = () => 'isolated-test-token';
  auth.isTokenExpired = () => expired;
  auth.validateTokenOnline = async () => ({ valid: !expired, expired });
  await desktop.api('/api/auth/github', { token: 'isolated-test-token' });

  const source = repository('git-source');
  const remote = path.join(root, 'git-remote.git');
  fs.mkdirSync(remote);
  git(remote, 'init', '--bare', '-b', 'main');
  git(source, 'remote', 'add', 'origin', remote);
  git(source, 'push', '-u', 'origin', 'main');
  const peer = path.join(root, 'git-peer');
  git(root, 'clone', remote, peer);
  git(peer, 'config', 'user.name', 'Peer');
  git(peer, 'config', 'user.email', 'peer@example.test');
  const main = git(source, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(source, 'staged.txt'), 'user index');
  git(source, 'add', 'staged.txt');
  const staged = git(source, 'diff', '--cached', '--name-status');

  const connected = await desktop.api('/api/connect-project', { projectId: 'git-test', projectName: 'Git test', localPath: source });
  const branch = 'codiwi/sync-' + crypto.createHash('sha256').update(connected.project.workspaceId).digest('hex').slice(0, 16);
  fs.writeFileSync(path.join(source, 'local.txt'), 'automatic backup');
  fs.writeFileSync(path.join(source, '.env'), 'test-only secret');
  await eventually(() => {
    try { return git(remote, 'show', branch + ':local.txt') === 'automatic backup'; } catch { return false; }
  }, 'GitHub backup without a Push click');
  assert.equal(git(source, 'rev-parse', 'HEAD'), main);
  assert.equal(git(source, 'diff', '--cached', '--name-status'), staged);
  assert.equal(git(remote, 'ls-tree', '--name-only', branch, '.env'), '');

  fs.writeFileSync(path.join(source, 'README.md'), '# Local version');
  fs.writeFileSync(path.join(peer, 'README.md'), '# Remote version');
  fs.writeFileSync(path.join(peer, 'upstream.txt'), 'automatic import');
  git(peer, 'add', 'README.md', 'upstream.txt');
  git(peer, 'commit', '-m', 'Teammate edit');
  git(peer, 'push');
  await eventually(() => hasText(source, 'upstream.txt', 'automatic import'), 'a GitHub update without a Pull click');
  assert.equal(fs.readFileSync(path.join(source, 'README.md'), 'utf-8'), '# Local version');
  const state = await desktop.api('/api/status');
  const conflict = state.conflicts.find((entry: any) => entry.files.includes('README.md'));
  assert.ok(conflict);
  assert.equal(git(remote, 'show', 'main:README.md'), '# Remote version');
  const invite = await desktop.api('/api/project/generate-invite', {});
  const link = new URL(invite.inviteUrl);
  const workspaceId = connected.project.workspaceId;
  const key = crypto.createHmac('sha256', fs.readFileSync(path.join(desktop.config, 'device.key'))).update('owner:' + workspaceId).digest('hex');
  const monitor = await socketProbe(link.searchParams.get('relay')!, workspaceId, state.user.userId, key);
  context.after(() => monitor.socket.close());
  await eventually(() => monitor.received.some(event => event.type === 'connection:ack'), 'the GitHub conflict monitor');
  const accepted = await desktop.api('/api/conflicts/resolve', { changeSetId: conflict.changeSetId, action: 'accept-remote' });
  assert.equal(accepted.success, true);
  assert.ok(hasText(source, 'README.md', '# Remote version'));
  await eventually(() => monitor.received.some(event => event.changeSet?.changeSetId.startsWith('github-resolution_')), 'an accepted GitHub version to reach the relay');
  monitor.socket.close();

  expired = true;
  fs.writeFileSync(path.join(source, 'reconnect.txt'), 'back up when authorized again');
  await desktop.api('/api/auth/github', { token: 'isolated-test-token' });
  await eventually(() => {
    try { return git(remote, 'show', branch + ':reconnect.txt') === 'back up when authorized again'; } catch { return false; }
  }, 'an immediate automatic backup after GitHub sign-in');
});
