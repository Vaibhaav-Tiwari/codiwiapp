import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { WindowsPlatformAdapter, MacOSPlatformAdapter } from '@codesync/platform';

test('Desktop Packaging — App Identity, Versioning & Packaging Configuration', () => {
  const rootDesktopDir = process.cwd().endsWith('desktop')
    ? process.cwd()
    : path.resolve(process.cwd(), 'apps/desktop');

  const pkgJsonPath = path.join(rootDesktopDir, 'package.json');
  const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8'));

  assert.equal(pkgJson.name, '@codesync/desktop');
  assert.match(pkgJson.version, /^\d+\.\d+\.\d+$/);

  const builderJsonPath = path.join(rootDesktopDir, 'electron-builder.json');
  assert.equal(fs.existsSync(builderJsonPath), true);

  const builderJson = JSON.parse(fs.readFileSync(builderJsonPath, 'utf-8'));
  assert.equal(builderJson.appId, 'com.codesync.desktop');
  assert.equal(builderJson.productName, 'CodeSync');
  assert.equal(builderJson.win.artifactName, 'CodeSync-Setup.${ext}');
  assert.equal(builderJson.mac.artifactName, 'CodeSync.${ext}');
});

test('Platform adapters honor the isolated config directory', () => {
  const config = fs.mkdtempSync(path.join(os.tmpdir(), 'codiwi-platform-test-'));
  process.env.CODESYNC_CONFIG_DIR = config;
  try {
    assert.equal(new WindowsPlatformAdapter().getConfigDir(), config);
    assert.equal(new MacOSPlatformAdapter().getConfigDir(), config);
  } finally {
    delete process.env.CODESYNC_CONFIG_DIR;
    fs.rmSync(config, { recursive: true, force: true });
  }
});

test('Windows release artifacts match their SHA256 manifest', { skip: process.platform !== 'win32' }, context => {
  const releaseDir = path.resolve(process.cwd().endsWith('desktop') ? '.' : 'apps/desktop', 'release');
  const checksumPath = path.join(releaseDir, 'SHA256SUMS.txt');
  if (!fs.existsSync(checksumPath)) return context.skip('Run package:win to generate Windows artifacts.');
  const checksums = fs.readFileSync(checksumPath, 'utf-8');
  for (const name of ['Codiwi-Setup.exe', 'Codiwi.exe']) {
    const binary = fs.readFileSync(path.join(releaseDir, name));
    const hash = crypto.createHash('sha256').update(binary).digest('hex');
    assert.ok(checksums.includes(hash + '  ' + name));
    assert.ok(binary.includes(Buffer.from('PerMonitorV2')));
  }
});
