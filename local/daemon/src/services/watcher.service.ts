import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import chokidar, { FSWatcher } from 'chokidar';
import ignore, { Ignore } from 'ignore';
import { computeSha256, isSensitiveFile } from '../utils/diff.util.js';
import { WorkspaceService, LocalWorkspace } from './workspace.service.js';
import { logger } from './logger.service.js';
import { DependencyAnalyzerService, AnalysisResult } from './dependency-analyzer.service.js';

export type FileChangeType = 'created' | 'modified' | 'deleted' | 'renamed' | 'dirCreated' | 'dirDeleted';

export interface ObservedFileChange {
  filePath: string;
  changeType: FileChangeType;
  authorId?: string;
  timestamp: string;
}

export const DEFAULT_IGNORE_PATTERNS = [
  'node_modules/',
  '.git/',
  '.codesync/',
  'dist/',
  'build/',
  'out/',
  '*.codesync.tmp_*',
  '.next/',
  '.turbo/',
  '.env',
  '.env.*',
  '*.log',
  '*.tmp',
  '*.swp',
];

export class WatcherService extends EventEmitter {
  private watcher: FSWatcher | null = null;
  private activeWorkspace: LocalWorkspace | null = null;
  private ignoreFilter: Ignore = ignore();
  private pendingDebounceMap: Map<string, { timer: NodeJS.Timeout; lastChange: ObservedFileChange }> = new Map();
  private suppressedPaths = new Map<string, { until: number; hash?: string | null }>();
  private debounceMs: number;
  public dependencyAnalyzer: DependencyAnalyzerService;

  public suppressPath(relativePath: string, durationMs = 1500, hash?: string | null): void {
    const normalized = relativePath.split(String.fromCharCode(92)).join('/');
    this.suppressedPaths.set(normalized, { until: Date.now() + durationMs, hash });
    const pending = this.pendingDebounceMap.get(normalized);
    if (pending) clearTimeout(pending.timer);
    this.pendingDebounceMap.delete(normalized);
  }

  public isSuppressed(relativePath: string): boolean {
    const normalized = relativePath.split(String.fromCharCode(92)).join('/');
    const suppression = this.suppressedPaths.get(normalized);
    if (!suppression) return false;
    if (suppression.until > Date.now() && this.activeWorkspace) {
      if (suppression.hash === undefined) return true;
      const absolute = path.join(this.activeWorkspace.projectPath, normalized);
      try {
        if (computeSha256(fs.readFileSync(absolute)) === suppression.hash) return true;
      } catch (error: any) {
        if (error.code === 'ENOENT' && suppression.hash === null) return true;
      }
    }
    this.suppressedPaths.delete(normalized);
    return false;
  }

  constructor(
    private workspaceService: WorkspaceService,
    debounceMs: number = 100,
    dependencyAnalyzer?: DependencyAnalyzerService,
    private dependencyDebounceMs: number = 1500
  ) {
    super();
    this.debounceMs = debounceMs;
    this.dependencyAnalyzer = dependencyAnalyzer || new DependencyAnalyzerService();
  }

  public loadIgnoreRules(workspaceRoot: string): void {
    this.ignoreFilter = ignore();
    this.ignoreFilter.add(DEFAULT_IGNORE_PATTERNS);

    const ignorePath = path.join(workspaceRoot, '.codesyncignore');
    if (fs.existsSync(ignorePath)) {
      try {
        const content = fs.readFileSync(ignorePath, 'utf-8');
        this.ignoreFilter.add(content);
        logger.info('.codesyncignore rules loaded', { workspaceRoot });
      } catch (err) {
        logger.warn('Failed to read .codesyncignore file', { error: err });
      }
    }
  }

  public isIgnored(relativePath: string): boolean {
    if (!relativePath) return true;
    return isSensitiveFile(relativePath) || this.ignoreFilter.ignores(relativePath);
  }

  public getActiveWorkspace(): LocalWorkspace | null {
    return this.activeWorkspace;
  }

  public async startWatching(workspace: LocalWorkspace): Promise<void> {
    await this.stopWatching();

    this.activeWorkspace = workspace;
    this.loadIgnoreRules(workspace.projectPath);

    // Record initial baseline without emitting fake change events
    this.dependencyAnalyzer.getOrInitBaseline(workspace.projectPath);

    logger.info('Starting filesystem watcher', { projectPath: workspace.projectPath });

    this.watcher = chokidar.watch(workspace.projectPath, {
      ignored: (pathChecked: string) => {
        const relPath = this.workspaceService.toWorkspaceRelativePath(workspace.projectPath, pathChecked);
        if (!relPath) return false;
        return this.isIgnored(relPath);
      },
      persistent: true,
      ignoreInitial: true,
      followSymlinks: false,
      usePolling: process.env.NODE_ENV === 'test',
    });

    this.watcher.on('add', (absPath) => this.handleRawChange(absPath, 'created'));
    this.watcher.on('change', (absPath) => this.handleRawChange(absPath, 'modified'));
    this.watcher.on('unlink', (absPath) => this.handleRawChange(absPath, 'deleted'));
    this.watcher.on('addDir', (absPath) => this.handleRawChange(absPath, 'dirCreated'));
    this.watcher.on('unlinkDir', (absPath) => this.handleRawChange(absPath, 'dirDeleted'));
    await new Promise<void>((resolve, reject) => {
      this.watcher!.once('ready', resolve);
      this.watcher!.once('error', reject);
      this.watcher!.on('error', (err) => logger.error('Watcher error encountered', err));
    });
  }

  public flushPendingChanges(): void {
    const pending = [...this.pendingDebounceMap.values()];
    this.pendingDebounceMap.clear();
    for (const { timer, lastChange } of pending) {
      clearTimeout(timer);
      this.emit('fileChange', lastChange);
    }
  }

  public async stopWatching(): Promise<void> {
    if (this.watcher) {
      await this.watcher.close();
      this.watcher = null;
      logger.info('Filesystem watcher stopped');
    }

    for (const entry of this.pendingDebounceMap.values()) {
      clearTimeout(entry.timer);
    }
    this.pendingDebounceMap.clear();
    this.activeWorkspace = null;
  }

  public handleRawChange(absolutePath: string, changeType: FileChangeType): void {
    if (!this.activeWorkspace) return;

    const relativePath = this.workspaceService.toWorkspaceRelativePath(
      this.activeWorkspace.projectPath,
      absolutePath
    );

    if (!relativePath || this.isIgnored(relativePath) || this.isSuppressed(relativePath)) {
      return;
    }

    // Never treat workspace root '.' itself as a directory change
    if (relativePath === '.' || relativePath === './') {
      return;
    }

    const change: ObservedFileChange = {
      filePath: relativePath,
      changeType,
      authorId: undefined, // Author is not guessed; authoritative disk edit
      timestamp: new Date().toISOString(),
    };

    this.queueDebouncedEvent(relativePath, change);

    // Dependency file analysis (coalesced)
    if (this.dependencyAnalyzer.isDependencyFile(relativePath)) {
      this.dependencyAnalyzer.scheduleAnalysis(
        this.activeWorkspace.projectPath,
        relativePath,
        (result: AnalysisResult) => {
          logger.info('Dependency drift detected', { summary: result.summaryMessage });
          this.emit('dependencyChange', result);
        },
        this.dependencyDebounceMs
      );
    }
  }

  private queueDebouncedEvent(relativePath: string, change: ObservedFileChange): void {
    const existing = this.pendingDebounceMap.get(relativePath);
    if (existing) {
      clearTimeout(existing.timer);
    }

    const timer = setTimeout(() => {
      this.pendingDebounceMap.delete(relativePath);
      logger.info('Observed file change emitted', { filePath: change.filePath, changeType: change.changeType });
      this.emit('fileChange', change);
    }, this.debounceMs);

    this.pendingDebounceMap.set(relativePath, { timer, lastChange: change });
  }
}
