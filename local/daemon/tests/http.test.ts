import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { CodeSyncDaemon } from '../src/daemon.js';

function makeRequest(url: string, options: http.RequestOptions = {}): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const req = http.request(url, options, (res) => {
      let data = '';
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        try {
          const body = JSON.parse(data || '{}');
          resolve({ status: res.statusCode || 500, body });
        } catch {
          resolve({ status: res.statusCode || 500, body: data });
        }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

test('HTTP Server - GET /health and GET /info', async () => {
  const daemon = new CodeSyncDaemon({ port: 7991, host: '127.0.0.1' });
  await daemon.start();

  try {
    const health = await makeRequest('http://127.0.0.1:7991/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.status, 'ok');

    const info = await makeRequest('http://127.0.0.1:7991/info');
    assert.equal(info.status, 200);
    assert.equal(info.body.name, 'codesync-daemon');
    assert.equal(info.body.status, 'running');
  } finally {
    await daemon.stop();
  }
});
