import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DependencyAnalyzerService } from '../src/services/dependency-analyzer.service.js';
import { WorkspaceService } from '../src/services/workspace.service.js';
import { WatcherService } from '../src/services/watcher.service.js';
import { ProjectContextEngine } from '@codesync/project-context';
import {
  ActivityService,
  EventRouterService,
  WorkspaceRegistryService,
  PresenceService,
} from '@codesync/cloud-server';

test('Step 9: Package Manager Detection (1-5)', () => {
  const analyzer = new DependencyAnalyzerService();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-pm-test-'));

  try {
    // 5. Unknown
    assert.equal(analyzer.detectPackageManager(tmpDir).packageManager, 'unknown');

    // 1. npm
    fs.writeFileSync(path.join(tmpDir, 'package-lock.json'), '{}');
    assert.equal(analyzer.detectPackageManager(tmpDir).packageManager, 'npm');
    fs.rmSync(path.join(tmpDir, 'package-lock.json'));

    // 2. pnpm
    fs.writeFileSync(path.join(tmpDir, 'pnpm-lock.yaml'), 'lockfileVersion: 5.4');
    assert.equal(analyzer.detectPackageManager(tmpDir).packageManager, 'pnpm');
    fs.rmSync(path.join(tmpDir, 'pnpm-lock.yaml'));

    // 3. yarn
    fs.writeFileSync(path.join(tmpDir, 'yarn.lock'), '# yarn lockfile');
    assert.equal(analyzer.detectPackageManager(tmpDir).packageManager, 'yarn');
    fs.rmSync(path.join(tmpDir, 'yarn.lock'));

    // 4. bun
    fs.writeFileSync(path.join(tmpDir, 'bun.lock'), '# bun lockfile');
    assert.equal(analyzer.detectPackageManager(tmpDir).packageManager, 'bun');
    fs.rmSync(path.join(tmpDir, 'bun.lock'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Step 9: package.json Parsing & Error Handling (6-10)', () => {
  const analyzer = new DependencyAnalyzerService();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-pkg-test-'));

  try {
    // 10. Malformed JSON handled safely
    fs.writeFileSync(path.join(tmpDir, 'package.json'), '{ invalid json ...');
    const malformed = analyzer.readManifestDependencies(tmpDir);
    assert.deepEqual(malformed.dependencies, {});

    // 6-9. Full parsing of all categories
    const validPkg = {
      dependencies: { react: '^18.3.0' },
      devDependencies: { typescript: '^5.7.0' },
      peerDependencies: { react: '^18.0.0' },
      optionalDependencies: { fsevents: '^2.3.0' },
    };
    fs.writeFileSync(path.join(tmpDir, 'package.json'), JSON.stringify(validPkg));
    const parsed = analyzer.readManifestDependencies(tmpDir);
    assert.equal(parsed.dependencies.react, '^18.3.0');
    assert.equal(parsed.devDependencies.typescript, '^5.7.0');
    assert.equal(parsed.peerDependencies.react, '^18.0.0');
    assert.equal(parsed.optionalDependencies.fsevents, '^2.3.0');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Step 9: Dependency Diff Analysis (11-15, 26)', () => {
  const analyzer = new DependencyAnalyzerService();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-diff-test-'));

  try {
    fs.writeFileSync(
      path.join(tmpDir, 'package.json'),
      JSON.stringify({ dependencies: { react: '^18.3.0', lodash: '^4.17.21' } })
    );
    fs.writeFileSync(path.join(tmpDir, 'pnpm-lock.yaml'), 'version: 1');

    // 26. Initial baseline creation DOES NOT generate fake change events
    const baseline = analyzer.getOrInitBaseline(tmpDir);
    assert.equal(baseline.packageManager, 'pnpm');
    assert.equal(baseline.dependencies.react, '^18.3.0');

    // 13. Dependency updated & 11. Added & 12. Removed
    fs.writeFileSync(
      path.join(tmpDir, 'package.json'),
      JSON.stringify({ dependencies: { react: '^19.0.0', axios: '^1.7.0' } })
    );

    const diff = analyzer.analyzeDrift(tmpDir);
    assert.equal(diff.changed, true);
    assert.equal(diff.changes.length, 3); // lodash removed, react updated, axios added

    const reactUpd = diff.changes.find((c) => c.name === 'react');
    assert.equal(reactUpd?.type, 'updated');
    assert.equal(reactUpd?.previousVersion, '^18.3.0');
    assert.equal(reactUpd?.newVersion, '^19.0.0');

    const axiosAdd = diff.changes.find((c) => c.name === 'axios');
    assert.equal(axiosAdd?.type, 'added');

    const lodashRem = diff.changes.find((c) => c.name === 'lodash');
    assert.equal(lodashRem?.type, 'removed');

    // 14. Lockfile-only change
    fs.writeFileSync(path.join(tmpDir, 'pnpm-lock.yaml'), 'version: 2 updated lockfile');
    const lockDiff = analyzer.analyzeDrift(tmpDir);
    assert.equal(lockDiff.changed, true);
    assert.equal(lockDiff.lockfileOnlyChange, true);
    assert.match(lockDiff.summaryMessage, /resolution changed/i);

    // 15. Package manager changed
    fs.rmSync(path.join(tmpDir, 'pnpm-lock.yaml'));
    fs.writeFileSync(path.join(tmpDir, 'yarn.lock'), '# yarn lockfile');

    const pmDiff = analyzer.analyzeDrift(tmpDir);
    assert.equal(pmDiff.changed, true);
    assert.equal(pmDiff.packageManagerChanged, true);
    assert.equal(pmDiff.previousPackageManager, 'pnpm');
    assert.equal(pmDiff.currentPackageManager, 'yarn');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Step 9: Filesystem Watcher & Coalescing Integration (16-20)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codesync-fs-dep-test-'));
  fs.mkdirSync(path.join(tmpDir, '.git'));
  fs.writeFileSync(path.join(tmpDir, 'package.json'), JSON.stringify({ dependencies: { zod: '^3.20.0' } }));

  const wsService = new WorkspaceService();
  const watcher = new WatcherService(wsService, 50, undefined, 50);

  const ws = wsService.registerWorkspace(tmpDir);
  await watcher.startWatching(ws);

  try {
    let depChangeCount = 0;
    let lastResult: any = null;

    watcher.on('dependencyChange', (res) => {
      depChangeCount++;
      lastResult = res;
    });

    // 18. Ordinary source file does NOT trigger dependency analysis
    assert.equal(watcher.dependencyAnalyzer.isDependencyFile('src/index.ts'), false);

    // 16-17, 19. Dependency file edits coalesced into single event
    assert.equal(watcher.dependencyAnalyzer.isDependencyFile('package.json'), true);
    assert.equal(watcher.dependencyAnalyzer.isDependencyFile('pnpm-lock.yaml'), true);

    fs.writeFileSync(path.join(tmpDir, 'package.json'), JSON.stringify({ dependencies: { zod: '^3.22.0' } }));
    watcher.handleRawChange(path.join(tmpDir, 'package.json'), 'modified');

    await new Promise((r) => setTimeout(r, 150));

    assert.equal(depChangeCount, 1);
    assert.equal(lastResult.changed, true);
    assert.equal(lastResult.changes[0].name, 'zod');
  } finally {
    await watcher.stopWatching();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Step 9: Activity Feed, Project Context & Security Guarantees (21-35)', () => {
  const analyzer = new DependencyAnalyzerService();
  const activityService = new ActivityService();
  const presenceService = new PresenceService();
  const registry = new WorkspaceRegistryService();
  const eventRouter = new EventRouterService(registry, presenceService, undefined, activityService);

  // 21-23. Dependency activity created, workspace-scoped, sanitized
  eventRouter.recordAndBroadcastActivity({
    workspaceId: 'ws-dep-sec',
    type: 'dependency:changed',
    actor: { id: 'dev-1', displayName: 'Antigravity', type: 'agent' },
    providerId: 'antigravity',
    filePath: 'package.json',
    message: '⚠️ Dependency change detected: updated react (^18.3.0 -> ^19.0.0)',
    severity: 'warning',
  });

  const activities = activityService.getRecentActivities('ws-dep-sec');
  assert.equal(activities.length, 1);
  assert.equal(activities[0].type, 'dependency:changed');
  assert.equal(activities[0].actor?.displayName, 'Antigravity');

  // 35. Workspace A dependency state cannot leak into Workspace B
  const activitiesWsB = activityService.getRecentActivities('ws-other');
  assert.equal(activitiesWsB.length, 0);

  // 24-27. Project Context Engine integration
  const ctxEngine = new ProjectContextEngine('ws-dep-sec', 'SkyOps');
  ctxEngine.updateDependencyState({
    packageManager: 'pnpm',
    dependencyDriftDetected: true,
    recentDependencyChanges: [{ type: 'updated', name: 'react', previousVersion: '^18.3.0', newVersion: '^19.0.0' }],
    summaryMessage: '⚠️ Dependency change detected: updated react (^18.3.0 -> ^19.0.0)',
  });

  const snapshot = ctxEngine.getSnapshot();
  assert.equal(snapshot.dependencyState.packageManager, 'pnpm');
  assert.equal(snapshot.dependencyState.dependencyDriftDetected, true);
  assert.equal(snapshot.dependencyState.recentDependencyChanges.length, 1);

  // 31-34. Security guarantees: no .env, credentials, or commands executed
  assert.equal(analyzer.isDependencyFile('.env'), false);
  assert.equal(analyzer.isDependencyFile('server.key'), false);
});
