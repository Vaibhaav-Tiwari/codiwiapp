import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DesktopUpdates } from '../src/services/desktop-updates.js';

test('checks for newer releases and remembers which update already had a notification', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'codiwi-update-test-'));
  const notificationPath = path.join(directory, 'notified');
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  let manifest = { version: '0.9.9', url: 'https://example.test/' };
  let status = 200;
  const server = http.createServer((_req, res) => res.writeHead(status).end(JSON.stringify(manifest)));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const address = server.address();
  assert(address && typeof address !== 'string');
  const notified: string[] = [];
  const check = () => new DesktopUpdates(`http://127.0.0.1:${address.port}/latest.json`, '0.9.9', notificationPath, async version => {
    notified.push(version);
    return true;
  });
  const updates = check();
  const available = () => updates.available;
  await updates.check();
  assert.equal(available(), undefined);

  manifest.version = '0.10.0';
  await updates.check();
  assert.deepEqual(available(), { version: '0.10.0', url: 'https://www.codiwi.com/#download' });
  await updates.check();
  await check().check();
  assert.deepEqual(notified, ['0.10.0']);

  status = 503;
  await updates.check();
  assert.equal(available()?.version, '0.10.0');
  status = 200;
  manifest.version = '0.11.0-preview';
  await updates.check();
  assert.equal(available()?.version, '0.10.0');
  manifest.version = '0.11.0';
  await updates.check();
  assert.deepEqual(notified, ['0.10.0', '0.11.0']);
  manifest.version = '0.9.8';
  await updates.check();
  assert.equal(available(), undefined);
});
