import test from 'node:test';
import assert from 'node:assert/strict';
import { getPlatformAdapter, WindowsPlatformAdapter, MacOSPlatformAdapter } from '../src/index.js';

test('getPlatformAdapter - Current Platform Detection', () => {
  const adapter = getPlatformAdapter();
  assert.ok(adapter);
  assert.ok(adapter.platform === 'win32' || adapter.platform === 'darwin' || adapter.platform === 'linux');

  const info = adapter.getPlatformInfo();
  assert.ok(info.computerName.length > 0);
  assert.ok(info.configDir.length > 0);
  assert.equal(info.platform, adapter.platform);
});

test('WindowsPlatformAdapter - Configuration & Sanitization', () => {
  const winAdapter = new WindowsPlatformAdapter();
  assert.equal(winAdapter.platform, 'win32');

  const info = winAdapter.getPlatformInfo();
  assert.equal(info.isWindows, true);
  assert.equal(info.isMacOS, false);

  const sanitized = winAdapter.sanitizePath('C:\\Users\\Test\\Project\\file.txt');
  assert.equal(sanitized, 'C:/Users/Test/Project/file.txt');
});

test('MacOSPlatformAdapter - Configuration & Sanitization', () => {
  const macAdapter = new MacOSPlatformAdapter();
  assert.equal(macAdapter.platform, 'darwin');

  const info = macAdapter.getPlatformInfo();
  assert.equal(info.isWindows, false);
  assert.equal(info.isMacOS, true);

  const sanitized = macAdapter.sanitizePath('/Users/Test/Project/file.txt');
  assert.equal(sanitized, '/Users/Test/Project/file.txt');
});

test('BasePlatformAdapter - Resource Usage Metrics', async () => {
  const adapter = getPlatformAdapter();
  const usage = await adapter.getResourceUsage();

  assert.ok(typeof usage.memoryMb === 'number' && usage.memoryMb > 0);
  assert.ok(typeof usage.cpuPercent === 'number' && usage.cpuPercent >= 0);
  assert.ok(typeof usage.pid === 'number' && usage.pid > 0);
});
