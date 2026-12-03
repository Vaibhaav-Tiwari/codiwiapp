import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { buildServer } from '../src/server.js';

test('analytics is private, deduplicates connected teammates, and records daily activity', async context => {
  const previous = process.env.ADMIN_API_KEY;
  const key = 'local-analytics-test-key';
  process.env.ADMIN_API_KEY = key;
  const { app, services } = buildServer({ port: 0, host: '127.0.0.1' });
  const sockets: WebSocket[] = [];
  context.after(async () => {
    for (const socket of sockets) socket.terminate();
    await app.close();
    if (previous === undefined) delete process.env.ADMIN_API_KEY;
    else process.env.ADMIN_API_KEY = previous;
  });
  const url = await app.listen({ port: 0, host: '127.0.0.1' });
  const summaryPath = '/api/analytics/summary';
  assert.equal((await app.inject({ method: 'GET', url: summaryPath })).statusCode, 401);
  assert.equal((await app.inject({ method: 'GET', url: summaryPath + '?key=' + key })).statusCode, 401);
  const page = await app.inject({ method: 'GET', url: '/admin/analytics' });
  assert.equal(page.statusCode, 200);
  assert.match(page.body, /Codiwi Analytics/);
  assert.match(String(page.headers['content-security-policy']), /frame-ancestors 'none'/);
  assert.ok(!page.body.includes(key));
  assert.equal((await app.inject({
    method: 'POST', url: '/admin/analytics/session', payload: { key },
  })).statusCode, 403);
  const login = await app.inject({
    method: 'POST', url: '/admin/analytics/session', headers: { 'x-codiwi-dashboard': '1' }, payload: { key },
  });
  assert.equal(login.statusCode, 200);
  const header = String(login.headers['set-cookie']);
  assert.match(header, /^__Host-codiwi-analytics=/);
  assert.match(header, /HttpOnly; Secure; SameSite=Strict/);
  const cookie = header.split(';')[0];

  const userId = 'usr_gh_analytics-lead';
  const workspaceId = 'analytics-workspace';
  const accessKey = 'f'.repeat(64);
  await services.database.upsertUser({ userId, displayName: 'Analytics test user' });
  const policy = await app.inject({
    method: 'POST', url: '/api/workspaces/' + workspaceId + '/policy',
    headers: { authorization: 'Bearer ' + accessKey },
    payload: { ownerId: userId, requireApproval: true },
  });
  assert.equal(policy.statusCode, 200);

  async function connect(): Promise<WebSocket> {
    const socket = new WebSocket(url.replace(/^http/, 'ws') + '/ws');
    sockets.push(socket);
    await once(socket, 'open');
    const acknowledged = once(socket, 'message');
    socket.send(JSON.stringify({
      type: 'connection:hello', workspaceId, developerId: userId, accessKey,
      providerId: 'codesync', timestamp: new Date().toISOString(),
    }));
    const [message] = await acknowledged;
    assert.equal(JSON.parse(String(message)).type, 'connection:ack');
    return socket;
  }
  await connect();
  await connect();
  const result = await app.inject({ method: 'GET', url: summaryPath, headers: { cookie } });
  assert.equal(result.statusCode, 200);
  const data = result.json().summary;
  assert.equal(data.onlineNow, 1);
  assert.equal(data.totalUsers, 1);
  assert.equal(data.activeToday, 1);
  assert.equal(data.dailyActivity.length, 14);
  assert.equal(data.dailyActivity.at(-1).newAccounts, 1);
  assert.equal(data.recentUsers, undefined);
  assert.ok(!result.body.includes(userId));
  const signedOut = await app.inject({
    method: 'DELETE', url: '/admin/analytics/session', headers: { 'x-codiwi-dashboard': '1', cookie },
  });
  assert.equal(signedOut.statusCode, 200);
  assert.equal((await app.inject({ method: 'GET', url: summaryPath, headers: { cookie } })).statusCode, 401);
});
