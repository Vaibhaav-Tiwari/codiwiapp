import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  PackageManagerType,
  DependencyChange,
  DependencyCategory,
  DependencyChangedEvent,
} from '@codesync/protocol';

export interface DependencyBaseline {
  packageManager: PackageManagerType;
  manifestPath: string; // Relative path, e.g., "package.json"
  lockfilePath?: string; // Relative path, e.g., "pnpm-lock.yaml"
  lockfileHash?: string;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  peerDependencies: Record<string, string>;
  optionalDependencies: Record<string, string>;
  updatedAt: string;
}

export interface AnalysisResult {
  changed: boolean;
  changes: DependencyChange[];
  lockfileOnlyChange: boolean;
  packageManagerChanged: boolean;
  previousPackageManager?: PackageManagerType;
  currentPackageManager: PackageManagerType;
  manifestPath: string;
  lockfilePath?: string;
  summaryMessage: string;
  severity: 'info' | 'warning' | 'high';
  recommendedCommand?: string;
  newBaseline: DependencyBaseline;
}

export class DependencyAnalyzerService {
  // Map<workspaceRoot, DependencyBaseline>
  private baselines = new Map<string, DependencyBaseline>();
  private debounceTimers = new Map<string, NodeJS.Timeout>();
  private coalescedPaths = new Map<string, Set<string>>();

  /**
   * Detect package manager based strictly on lockfiles & manifest metadata.
   * Do not guess.
   */
  public detectPackageManager(workspaceRoot: string): {
    packageManager: PackageManagerType;
    lockfilePath?: string;
  } {
    if (!fs.existsSync(workspaceRoot)) {
      return { packageManager: 'unknown' };
    }

    if (fs.existsSync(path.join(workspaceRoot, 'pnpm-lock.yaml'))) {
      return { packageManager: 'pnpm', lockfilePath: 'pnpm-lock.yaml' };
    }
    if (fs.existsSync(path.join(workspaceRoot, 'package-lock.json'))) {
      return { packageManager: 'npm', lockfilePath: 'package-lock.json' };
    }
    if (fs.existsSync(path.join(workspaceRoot, 'yarn.lock'))) {
      return { packageManager: 'yarn', lockfilePath: 'yarn.lock' };
    }
    if (
      fs.existsSync(path.join(workspaceRoot, 'bun.lock')) ||
      fs.existsSync(path.join(workspaceRoot, 'bun.lockb'))
    ) {
      const lockfile = fs.existsSync(path.join(workspaceRoot, 'bun.lock'))
        ? 'bun.lock'
        : 'bun.lockb';
      return { packageManager: 'bun', lockfilePath: lockfile };
    }
    if (fs.existsSync(path.join(workspaceRoot, 'poetry.lock'))) {
      return { packageManager: 'poetry', lockfilePath: 'poetry.lock' };
    }
    if (fs.existsSync(path.join(workspaceRoot, 'Pipfile.lock'))) {
      return { packageManager: 'pipenv', lockfilePath: 'Pipfile.lock' };
    }
    if (fs.existsSync(path.join(workspaceRoot, 'requirements.txt'))) {
      return { packageManager: 'pip', lockfilePath: 'requirements.txt' };
    }
    if (fs.existsSync(path.join(workspaceRoot, 'go.mod'))) {
      return { packageManager: 'go', lockfilePath: 'go.sum' };
    }
    if (fs.existsSync(path.join(workspaceRoot, 'Cargo.toml'))) {
      return { packageManager: 'cargo', lockfilePath: 'Cargo.lock' };
    }

    // Fallback: check package.json "packageManager" field
    const pkgJsonPath = path.join(workspaceRoot, 'package.json');
    if (fs.existsSync(pkgJsonPath)) {
      try {
        const raw = fs.readFileSync(pkgJsonPath, 'utf-8');
        const parsed = JSON.parse(raw);
        if (typeof parsed.packageManager === 'string') {
          const pmStr = parsed.packageManager.toLowerCase();
          if (pmStr.includes('pnpm')) return { packageManager: 'pnpm' };
          if (pmStr.includes('npm')) return { packageManager: 'npm' };
          if (pmStr.includes('yarn')) return { packageManager: 'yarn' };
          if (pmStr.includes('bun')) return { packageManager: 'bun' };
        }
      } catch {
        // Parsing error handled gracefully
      }
    }

    return { packageManager: 'unknown' };
  }

  /**
   * Safely read and parse package.json dependencies.
   */
  public readManifestDependencies(workspaceRoot: string): {
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
    peerDependencies: Record<string, string>;
    optionalDependencies: Record<string, string>;
  } {
    const pkgJsonPath = path.join(workspaceRoot, 'package.json');
    const result = {
      dependencies: {} as Record<string, string>,
      devDependencies: {} as Record<string, string>,
      peerDependencies: {} as Record<string, string>,
      optionalDependencies: {} as Record<string, string>,
    };

    if (!fs.existsSync(pkgJsonPath)) {
      return result;
    }

    try {
      const raw = fs.readFileSync(pkgJsonPath, 'utf-8');
      const parsed = JSON.parse(raw);
      if (parsed.dependencies && typeof parsed.dependencies === 'object') {
        result.dependencies = { ...parsed.dependencies };
      }
      if (parsed.devDependencies && typeof parsed.devDependencies === 'object') {
        result.devDependencies = { ...parsed.devDependencies };
      }
      if (parsed.peerDependencies && typeof parsed.peerDependencies === 'object') {
        result.peerDependencies = { ...parsed.peerDependencies };
      }
      if (parsed.optionalDependencies && typeof parsed.optionalDependencies === 'object') {
        result.optionalDependencies = { ...parsed.optionalDependencies };
      }
    } catch {
      // Return empty maps safely on malformed JSON
    }

    return result;
  }

  /**
   * Hash lockfile content if file exists.
   */
  public hashLockfile(workspaceRoot: string, lockfilePath?: string): string | undefined {
    if (!lockfilePath) return undefined;
    const fullPath = path.join(workspaceRoot, lockfilePath);
    if (!fs.existsSync(fullPath)) return undefined;

    try {
      const content = fs.readFileSync(fullPath);
      return crypto.createHash('sha256').update(content).digest('hex');
    } catch {
      return undefined;
    }
  }

  /**
   * Initialize or retrieve existing baseline without creating fake change events.
   */
  public getOrInitBaseline(workspaceRoot: string): DependencyBaseline {
    const existing = this.baselines.get(workspaceRoot);
    if (existing) return existing;

    const { packageManager, lockfilePath } = this.detectPackageManager(workspaceRoot);
    const deps = this.readManifestDependencies(workspaceRoot);
    const lockfileHash = this.hashLockfile(workspaceRoot, lockfilePath);

    const baseline: DependencyBaseline = {
      packageManager,
      manifestPath: 'package.json',
      lockfilePath,
      lockfileHash,
      dependencies: deps.dependencies,
      devDependencies: deps.devDependencies,
      peerDependencies: deps.peerDependencies,
      optionalDependencies: deps.optionalDependencies,
      updatedAt: new Date().toISOString(),
    };

    this.baselines.set(workspaceRoot, baseline);
    return baseline;
  }

  /**
   * Reset/clear baseline for workspace root.
   */
  public clearBaseline(workspaceRoot: string): void {
    this.baselines.delete(workspaceRoot);
  }

  /**
   * Compare current dependency state against baseline to detect drift.
   */
  public analyzeDrift(
    workspaceRoot: string,
    opts?: { activeParticipantsCount?: number }
  ): AnalysisResult {
    const previous = this.baselines.get(workspaceRoot);
    const { packageManager: currentPackageManager, lockfilePath } =
      this.detectPackageManager(workspaceRoot);
    const currentDeps = this.readManifestDependencies(workspaceRoot);
    const currentLockfileHash = this.hashLockfile(workspaceRoot, lockfilePath);

    const newBaseline: DependencyBaseline = {
      packageManager: currentPackageManager,
      manifestPath: 'package.json',
      lockfilePath,
      lockfileHash: currentLockfileHash,
      dependencies: currentDeps.dependencies,
      devDependencies: currentDeps.devDependencies,
      peerDependencies: currentDeps.peerDependencies,
      optionalDependencies: currentDeps.optionalDependencies,
      updatedAt: new Date().toISOString(),
    };

    if (!previous) {
      this.baselines.set(workspaceRoot, newBaseline);
      return {
        changed: false,
        changes: [],
        lockfileOnlyChange: false,
        packageManagerChanged: false,
        currentPackageManager,
        manifestPath: 'package.json',
        lockfilePath,
        summaryMessage: 'Initial dependency baseline recorded',
        severity: 'info',
        recommendedCommand: this.getRecommendedCommand(currentPackageManager),
        newBaseline,
      };
    }

    const packageManagerChanged = previous.packageManager !== currentPackageManager;
    const changes: DependencyChange[] = [];

    const categories: Array<{
      name: DependencyCategory;
      prev: Record<string, string>;
      curr: Record<string, string>;
    }> = [
      { name: 'dependencies', prev: previous.dependencies, curr: currentDeps.dependencies },
      { name: 'devDependencies', prev: previous.devDependencies, curr: currentDeps.devDependencies },
      { name: 'peerDependencies', prev: previous.peerDependencies, curr: currentDeps.peerDependencies },
      { name: 'optionalDependencies', prev: previous.optionalDependencies, curr: currentDeps.optionalDependencies },
    ];

    for (const cat of categories) {
      // Detect Added and Updated
      for (const [name, version] of Object.entries(cat.curr)) {
        if (!(name in cat.prev)) {
          changes.push({
            type: 'added',
            name,
            newVersion: version,
            category: cat.name,
          });
        } else if (cat.prev[name] !== version) {
          changes.push({
            type: 'updated',
            name,
            previousVersion: cat.prev[name],
            newVersion: version,
            category: cat.name,
          });
        }
      }
      // Detect Removed
      for (const [name, version] of Object.entries(cat.prev)) {
        if (!(name in cat.curr)) {
          changes.push({
            type: 'removed',
            name,
            previousVersion: version,
            category: cat.name,
          });
        }
      }
    }

    const lockfileOnlyChange =
      changes.length === 0 &&
      Boolean(previous.lockfileHash || currentLockfileHash) &&
      previous.lockfileHash !== currentLockfileHash;

    const changed = changes.length > 0 || lockfileOnlyChange || packageManagerChanged;

    let summaryMessage = 'Dependencies synchronized';
    let severity: 'info' | 'warning' | 'high' = 'info';

    if (packageManagerChanged) {
      summaryMessage = `⚠️ Package manager changed from ${previous.packageManager} to ${currentPackageManager}`;
      severity = 'warning';
    } else if (changes.length > 0) {
      const firstFew = changes.slice(0, 3).map((c) => {
        if (c.type === 'added') return `added ${c.name} (${c.newVersion})`;
        if (c.type === 'removed') return `removed ${c.name}`;
        return `updated ${c.name} (${c.previousVersion} -> ${c.newVersion})`;
      });
      const extraCount = changes.length - 3;
      summaryMessage = `⚠️ Dependency change detected: ${firstFew.join(', ')}${
        extraCount > 0 ? ` and ${extraCount} more` : ''
      }`;
      severity = (opts?.activeParticipantsCount || 0) > 1 ? 'high' : 'warning';
    } else if (lockfileOnlyChange) {
      summaryMessage = `⚠️ Dependency resolution changed in ${lockfilePath || 'lockfile'}`;
      severity = (opts?.activeParticipantsCount || 0) > 1 ? 'high' : 'warning';
    }

    // Save updated baseline
    this.baselines.set(workspaceRoot, newBaseline);

    return {
      changed,
      changes,
      lockfileOnlyChange,
      packageManagerChanged,
      previousPackageManager: previous.packageManager,
      currentPackageManager,
      manifestPath: 'package.json',
      lockfilePath,
      summaryMessage,
      severity,
      recommendedCommand: this.getRecommendedCommand(currentPackageManager),
      newBaseline,
    };
  }

  /**
   * Schedule debounced dependency analysis (coalesces package.json + lockfile edits within 1.5s).
   */
  public scheduleAnalysis(
    workspaceRoot: string,
    filePath: string,
    callback: (result: AnalysisResult) => void,
    debounceMs = 1500
  ): void {
    let pathSet = this.coalescedPaths.get(workspaceRoot);
    if (!pathSet) {
      pathSet = new Set<string>();
      this.coalescedPaths.set(workspaceRoot, pathSet);
    }
    pathSet.add(filePath);

    const existingTimer = this.debounceTimers.get(workspaceRoot);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }

    const timer = setTimeout(() => {
      this.debounceTimers.delete(workspaceRoot);
      this.coalescedPaths.delete(workspaceRoot);
      const result = this.analyzeDrift(workspaceRoot);
      if (result.changed) {
        callback(result);
      }
    }, debounceMs);

    this.debounceTimers.set(workspaceRoot, timer);
  }

  public getRecommendedCommand(pm: PackageManagerType): string {
    switch (pm) {
      case 'pnpm':
        return 'pnpm install';
      case 'npm':
        return 'npm install';
      case 'yarn':
        return 'yarn install';
      case 'bun':
        return 'bun install';
      case 'pip':
        return 'pip install -r requirements.txt';
      case 'poetry':
        return 'poetry install';
      case 'pipenv':
        return 'pipenv install';
      case 'go':
        return 'go mod download';
      case 'cargo':
        return 'cargo fetch';
      default:
        return 'npm install';
    }
  }

  public isDependencyFile(relativePath: string): boolean {
    const normalized = relativePath.replace(/\\/g, '/');
    const filename = path.basename(normalized).toLowerCase();
    return [
      'package.json',
      'package-lock.json',
      'pnpm-lock.yaml',
      'yarn.lock',
      'bun.lock',
      'bun.lockb',
      'requirements.txt',
      'pyproject.toml',
      'poetry.lock',
      'pipfile.lock',
      'go.mod',
      'go.sum',
      'cargo.toml',
      'cargo.lock',
    ].includes(filename);
  }
}
