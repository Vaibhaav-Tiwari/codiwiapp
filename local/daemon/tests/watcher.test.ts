import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { WorkspaceService } from '../src/services/workspace.service.js';
import { WatcherService, ObservedFileChange } from '../src/services/watcher.service.js';

process.env.NODE_ENV = 'test';

test('WatcherService - ignores default and .codesyncignore patterns', () => {
  const wsService = new WorkspaceService();
  const watcher = new WatcherService(wsService);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-ignore-test-'));

  try {
    fs.writeFileSync(path.join(tmpDir, '.codesyncignore'), 'secret.txt\n*.log\n');
    watcher.loadIgnoreRules(tmpDir);

    assert.equal(watcher.isIgnored('node_modules/foo.js'), true);
    assert.equal(watcher.isIgnored('.git/config'), true);
    assert.equal(watcher.isIgnored('secret.txt'), true);
    assert.equal(watcher.isIgnored('debug.log'), true);
    assert.equal(watcher.isIgnored('src/main.ts'), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('WatcherService - handleRawChange normalizes paths and emits debounced event', async () => {
  const wsService = new WorkspaceService();
  const watcher = new WatcherService(wsService, 50);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-handle-test-'));
  const workspace = wsService.registerWorkspace(tmpDir);
  await watcher.startWatching(workspace);

  const changes: ObservedFileChange[] = [];
  watcher.on('fileChange', (change) => {
    changes.push(change);
  });

  const absPath = path.join(tmpDir, 'src', 'app.ts');
  watcher.handleRawChange(absPath, 'created');

  await new Promise((r) => setTimeout(r, 150));

  assert.equal(changes.length, 1);
  assert.equal(changes[0].filePath, 'src/app.ts');
  assert.equal(changes[0].changeType, 'created');
  assert.equal(changes[0].authorId, undefined);

  await watcher.stopWatching();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
