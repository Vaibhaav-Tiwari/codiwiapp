import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { WorkspaceService } from '../src/services/workspace.service.js';

test('WorkspaceService - register, get, and clear workspace', () => {
  const service = new WorkspaceService();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-ws-test-'));

  try {
    const ws = service.registerWorkspace(tmpDir);
    assert.ok(ws.workspaceId.startsWith('ws_'));
    assert.equal(ws.projectPath, path.resolve(tmpDir));

    const current = service.getCurrentWorkspace();
    assert.deepEqual(current, ws);

    service.clearWorkspace();
    assert.equal(service.getCurrentWorkspace(), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('WorkspaceService - path normalization & boundary security', () => {
  const service = new WorkspaceService();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-boundary-test-'));

  try {
    const resolvedRoot = service.resolveWorkspacePath(tmpDir);
    assert.equal(resolvedRoot, path.resolve(tmpDir));

    const insidePath = path.join(tmpDir, 'src', 'auth.ts');
    const relativePath = service.toWorkspaceRelativePath(tmpDir, insidePath);
    assert.equal(relativePath, 'src/auth.ts');

    const outsidePath = path.join(os.tmpdir(), 'outside-file.txt');
    assert.equal(service.isPathInsideWorkspace(tmpDir, outsidePath), false);
    assert.equal(service.toWorkspaceRelativePath(tmpDir, outsidePath), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
