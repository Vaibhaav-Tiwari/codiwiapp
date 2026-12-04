import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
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
  assert.match(page.body, /View exact time buckets/);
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
  const ingest = '/api/analytics/desktop-launches';
  const firstInstallation = randomUUID();
  const now = Date.now();
  const launches = [5, 42, 120, 600, 2880].map(minutes => ({
    id: randomUUID(), openedAt: new Date(now - minutes * 60000).toISOString(), platform: 'win32', version: '0.1.13',
  }));
  const firstPayload = { installationId: firstInstallation, launches: launches.slice(0, 2) };
  const secondPayload = { installationId: randomUUID(), launches: launches.slice(2) };
  for (const payload of [firstPayload, firstPayload, secondPayload]) {
    assert.equal((await app.inject({ method: 'POST', url: ingest, payload })).statusCode, 204);
  }
  assert.equal((await app.inject({ method: 'POST', url: ingest, payload: { ...firstPayload, installationId: 'user@example.test' } })).statusCode, 400);
  const result = await app.inject({ method: 'GET', url: summaryPath + '?range=30', headers: { cookie } });
  assert.equal(result.statusCode, 200);
  const data = result.json().summary;
  assert.equal(data.onlineNow, 1);
  assert.equal(data.totalUsers, 1);
  assert.equal(data.activeToday, 1);
  assert.equal(data.dailyActivity.length, 14);
  assert.equal(data.dailyActivity.at(-1).newAccounts, 1);
  assert.deepEqual(data.launches.windows.map(({ opens, installations }: { opens: number; installations: number }) =>
    [opens, installations]), [[1, 1], [2, 1], [3, 2], [4, 2], [5, 2]]);
  assert.equal(data.launches.hourly.reduce((total: number, hour: { opens: number }) => total + hour.opens, 0), 4);
  const report = data.launchReport;
  assert.equal(report.bucketMinutes, 1);
  assert.equal(report.opens, 1);
  assert.equal(report.installations, 1);
  assert.equal(report.buckets.filter((bucket: { opens: number }) => bucket.opens).length, 1);
  assert.deepEqual(report.breakdowns.platform, [{ key: 'win32', opens: 1, installations: 1 }]);
  assert.deepEqual(report.breakdowns.version, [{ key: '0.1.13', opens: 1, installations: 1 }]);
  assert.equal((await app.inject({ method: 'GET', url: summaryPath + '?range=31', headers: { cookie } })).statusCode, 400);
  assert.ok(!result.body.includes(firstInstallation));
  assert.equal(data.recentUsers, undefined);
  assert.ok(!result.body.includes(userId));
  const signedOut = await app.inject({
    method: 'DELETE', url: '/admin/analytics/session', headers: { 'x-codiwi-dashboard': '1', cookie },
  });
  assert.equal(signedOut.statusCode, 200);
  assert.equal((await app.inject({ method: 'GET', url: summaryPath, headers: { cookie } })).statusCode, 401);
});

test('desktop launch report deduplicates across minutes and groups daily opens at India midnight', async () => {
  const { services, app } = buildServer({ port: 0, host: '127.0.0.1' });
  try {
    const minute = 60000;
    const day = minute * 1440;
    const offset = minute * 330;
    const midnight = Math.floor((Date.now() + offset) / day) * day - offset;
    const now = midnight + 10 * minute;
    const installationId = randomUUID();
    const newInstallation = randomUUID();
    const event = (at: number, installation: string, country: string | null) => ({
      id: randomUUID(), installationId: installation, openedAt: new Date(at).toISOString(),
      platform: 'darwin' as const, version: '0.1.13', country,
    });
    const before = event(midnight - 2 * minute, installationId, 'IN');
    const after = event(midnight + 2 * minute, installationId, 'IN');
    const other = event(midnight + 3 * minute, newInstallation, null);
    const earlier = event(midnight - 9 * day, newInstallation, 'GB');
    await services.database.recordDesktopLaunches([before, after, other, earlier, after]);
    const live = await services.database.getDesktopLaunchReport(30, now, 330);
    assert.equal(live.opens, 3);
    assert.equal(live.installations, 2);
    assert.deepEqual(live.breakdowns.country, [
      { key: 'IN', opens: 2, installations: 1 }, { key: null, opens: 1, installations: 1 },
    ]);
    const monthly = await services.database.getDesktopLaunchReport(43200, now, 330);
    assert.equal(monthly.opens, 4);
    assert.equal(monthly.bucketMinutes, 1440);
    assert.equal(monthly.buckets.at(-1)?.from, new Date(midnight).toISOString());
    assert.equal(monthly.buckets.at(-1)?.opens, 2);
    assert.equal(monthly.buckets.at(-2)?.opens, 1);
    assert.deepEqual(live.today, { opens: 2, installations: 2 });
  } finally {
    await app.close();
  }
});

test('analytics history retains aged launches, legacy reports and exportable breakdowns', async context => {
  const previous = process.env.ADMIN_API_KEY;
  process.env.ADMIN_API_KEY = 'history-test-key';
  const { app, services: { database } } = buildServer({ port: 0, host: '127.0.0.1' });
  context.after(async () => {
    await app.close();
    if (previous === undefined) delete process.env.ADMIN_API_KEY;
    else process.env.ADMIN_API_KEY = previous;
  });
  const now = Date.now();
  const day = 86400000;
  const installationId = randomUUID();
  const launch = (age: number) => ({
    id: randomUUID(), openedAt: new Date(now - age * day).toISOString(), installationId,
    platform: 'darwin' as const, version: '0.1.13', country: 'IN',
  });
  const old = launch(400);
  const oldest = launch(800);
  await database.recordDesktopLaunches([launch(0), old, { ...old, id: randomUUID() }, old, oldest], now);
  await database.recordDesktopLaunches([], now + 2 * day);
  await database.upsertUser({ userId: 'history-fixture-account' });
  await database.trackEvent({ eventName: 'app_launch', userId: 'history-fixture-account', appVersion: '0.1.1' });
  const url = '/api/analytics/history';
  const headers = { 'x-admin-key': 'history-test-key' };
  assert.equal((await app.inject({ url })).statusCode, 401);
  assert.equal((await app.inject({ url: url + '.csv' })).statusCode, 401);
  assert.equal((await app.inject({ url: url + '?period=unknown', headers })).statusCode, 400);
  const history = async (period: string) => (await app.inject({ url: url + '?period=' + period, headers })).json().history;
  assert.equal((await history('12m')).totals.opens, 1);
  assert.equal((await history('24m')).totals.opens, 3);
  const all = await history('all');
  assert.deepEqual(all.totals, { opens: 4, installationDays: 3, signedInReports: 1, newAccounts: 1 });
  assert.equal((await database.getDesktopLaunchReport(30, Date.parse(old.openedAt) + 1)).opens, 0);
  const exported = await app.inject({ url: url + '.csv?period=all', headers });
  assert.equal(exported.statusCode, 200);
  assert.match(String(exported.headers['content-disposition']), /codiwi-analytics-all-.*\.csv/);
  assert.match(exported.body, /"country","IN",2,1/);
  assert.ok(!exported.body.includes(installationId));
  assert.ok(!exported.body.includes('history-fixture-account'));
});
