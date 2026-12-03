import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { promisify } from 'node:util';
import {
  GitWorktreeMetadata,
  TaskSnapshot,
  WorktreeStatus,
} from '@codesync/protocol';

const execFileAsync = promisify(execFile);

export class GitWorktreeService {
  /**
   * Sanitizes an ID (e.g. worktreeId, taskId) to prevent path traversal or unsafe execution.
   */
  public sanitizeId(id: string): string {
    if (!id || typeof id !== 'string') {
      throw new Error('Invalid ID provided');
    }
    // Only allow alphanumeric, hyphens, underscores
    const cleaned = id.trim();
    if (!/^[a-zA-Z0-9_-]+$/.test(cleaned)) {
      throw new Error(`Invalid ID "${id}": Contains forbidden characters`);
    }
    return cleaned;
  }

  /**
   * Sanitizes a git branch name to ensure safe execution without dangerous characters.
   */
  public sanitizeBranchName(branch: string): string {
    if (!branch || typeof branch !== 'string') {
      throw new Error('Invalid branch name provided');
    }
    const cleaned = branch.trim();
    if (cleaned.startsWith('-') || /[\s~^:?*\[\\\]]/?.test(cleaned)) {
      throw new Error(`Invalid branch name "${branch}"`);
    }
    return cleaned;
  }

  /**
   * Checks whether the specified directory is inside a Git repository.
   */
  public async isGitRepository(projectPath: string): Promise<boolean> {
    try {
      const { stdout } = await execFileAsync('git', ['rev-parse', '--is-inside-work-tree'], {
        cwd: projectPath,
      });
      return stdout.trim() === 'true';
    } catch {
      return false;
    }
  }

  /**
   * Returns current HEAD commit SHA or reference.
   */
  public async getCurrentHead(projectPath: string): Promise<string> {
    try {
      const { stdout } = await execFileAsync('git', ['rev-parse', 'HEAD'], {
        cwd: projectPath,
      });
      return stdout.trim();
    } catch {
      return '0000000000000000000000000000000000000000';
    }
  }

  /**
   * Returns current active branch name or 'HEAD (detached)'.
   */
  public async getCurrentBranch(projectPath: string): Promise<string> {
    try {
      const { stdout } = await execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
        cwd: projectPath,
      });
      const branch = stdout.trim();
      return branch === 'HEAD' ? 'HEAD (detached)' : branch;
    } catch {
      return 'main';
    }
  }

  /**
   * Resolves the target directory for a CodeSync-managed worktree and ensures safety.
   */
  public resolveWorktreePath(projectPath: string, worktreeId: string): string {
    const safeWorktreeId = this.sanitizeId(worktreeId);
    const rootWorktreeDir = path.resolve(projectPath, '.codesync', 'worktrees');
    const targetDir = path.resolve(rootWorktreeDir, safeWorktreeId);

    if (!targetDir.startsWith(rootWorktreeDir)) {
      throw new Error(`Security Violation: Path traversal detected for worktreeId "${worktreeId}"`);
    }
    return targetDir;
  }

  /**
   * Creates an isolated Git worktree in .codesync/worktrees/<worktreeId>
   * NON-DESTRUCTIVE: Never resets or alters the main repository working tree.
   */
  public async createWorktree(opts: {
    projectPath: string;
    taskId: string;
    worktreeId?: string;
    branchName?: string;
    baseRevision?: string;
  }): Promise<{ metadata: GitWorktreeMetadata; snapshot: TaskSnapshot }> {
    const isGit = await this.isGitRepository(opts.projectPath);
    if (!isGit) {
      throw new Error(`Cannot create worktree: Directory "${opts.projectPath}" is not a Git repository.`);
    }

    const taskId = this.sanitizeId(opts.taskId);
    const worktreeId = opts.worktreeId
      ? this.sanitizeId(opts.worktreeId)
      : `wt-${taskId}`;
    const branchName = opts.branchName
      ? this.sanitizeBranchName(opts.branchName)
      : `codesync/task-${taskId}`;

    const targetDir = this.resolveWorktreePath(opts.projectPath, worktreeId);
    const relativePath = `.codesync/worktrees/${worktreeId}`;

    const baseRevision = opts.baseRevision || (await this.getCurrentHead(opts.projectPath));

    // Ensure parent .codesync/worktrees exists
    fs.mkdirSync(path.dirname(targetDir), { recursive: true });

    // Attempt worktree creation with new branch
    try {
      await execFileAsync(
        'git',
        ['worktree', 'add', '-b', branchName, targetDir, baseRevision],
        { cwd: opts.projectPath }
      );
    } catch (err: any) {
      // If branch already exists, attach to existing branch
      const stderr = err?.stderr || '';
      if (stderr.includes('already exists') || err?.message?.includes('already exists')) {
        await execFileAsync('git', ['worktree', 'add', targetDir, branchName], {
          cwd: opts.projectPath,
        });
      } else {
        throw new Error(`Failed to create git worktree: ${stderr || err.message}`);
      }
    }

    const statusResult = await this.getWorktreeStatus(opts.projectPath, worktreeId);

    const metadata: GitWorktreeMetadata = {
      worktreeId,
      taskId,
      branchName,
      baseRevision,
      path: relativePath,
      status: statusResult.status,
      createdAt: Date.now(),
      dirtyFileCount: statusResult.dirtyFileCount,
    };

    const snapshot: TaskSnapshot = {
      snapshotId: `snap_${worktreeId}_${Date.now()}`,
      taskId,
      worktreeId,
      baseRevision,
      branchName,
      createdAt: Date.now(),
      initialStatus: statusResult.status,
    };

    return { metadata, snapshot };
  }

  /**
   * Retrieves current dirty/clean status of a CodeSync worktree.
   */
  public async getWorktreeStatus(
    projectPath: string,
    worktreeId: string
  ): Promise<{ status: WorktreeStatus; dirtyFileCount: number }> {
    try {
      const targetDir = this.resolveWorktreePath(projectPath, worktreeId);
      if (!fs.existsSync(targetDir)) {
        return { status: 'MISSING', dirtyFileCount: 0 };
      }

      const { stdout } = await execFileAsync('git', ['status', '--porcelain'], {
        cwd: targetDir,
      });

      const lines = stdout
        .split('\n')
        .map((l: string) => l.trim())
        .filter((l: string) => l.length > 0);

      if (lines.length === 0) {
        return { status: 'CLEAN', dirtyFileCount: 0 };
      }
      return { status: 'DIRTY', dirtyFileCount: lines.length };
    } catch {
      return { status: 'ERROR', dirtyFileCount: 0 };
    }
  }

  /**
   * Lists all CodeSync-managed worktrees in the repository.
   */
  public async listWorktrees(projectPath: string): Promise<GitWorktreeMetadata[]> {
    const isGit = await this.isGitRepository(projectPath);
    if (!isGit) return [];

    try {
      const { stdout } = await execFileAsync('git', ['worktree', 'list', '--porcelain'], {
        cwd: projectPath,
      });

      const entries: GitWorktreeMetadata[] = [];
      const blocks = stdout.split('\n\n').filter((b: string) => b.trim().length > 0);

      for (const block of blocks) {
        const lines = block.split('\n');
        let wtPath = '';
        let head = '';
        let branch = '';

        for (const line of lines) {
          if (line.startsWith('worktree ')) wtPath = line.substring(9).trim();
          else if (line.startsWith('HEAD ')) head = line.substring(5).trim();
          else if (line.startsWith('branch ')) branch = line.substring(7).trim();
        }

        const normalizedWtPath = wtPath.replace(/\\/g, '/');
        if (normalizedWtPath.includes('.codesync/worktrees/')) {
          const worktreeId = path.basename(wtPath);
          const statusResult = await this.getWorktreeStatus(projectPath, worktreeId);
          const cleanBranch = branch.replace('refs/heads/', '');
          const taskId = cleanBranch.startsWith('codesync/task-')
            ? cleanBranch.replace('codesync/task-', '')
            : worktreeId.replace('wt-', '');

          entries.push({
            worktreeId,
            taskId,
            branchName: cleanBranch || 'detached',
            baseRevision: head,
            path: `.codesync/worktrees/${worktreeId}`,
            status: statusResult.status,
            createdAt: Date.now(),
            dirtyFileCount: statusResult.dirtyFileCount,
          });
        }
      }

      return entries;
    } catch {
      return [];
    }
  }

  /**
   * Removes a CodeSync worktree.
   * NON-DESTRUCTIVE to main working tree.
   */
  public async removeWorktree(opts: {
    projectPath: string;
    worktreeId: string;
    force?: boolean;
  }): Promise<void> {
    const targetDir = this.resolveWorktreePath(opts.projectPath, opts.worktreeId);
    const isGit = await this.isGitRepository(opts.projectPath);

    if (fs.existsSync(targetDir) && isGit) {
      try {
        const args = ['worktree', 'remove'];
        if (opts.force) {
          args.push('--force');
        }
        args.push(targetDir);
        await execFileAsync('git', args, { cwd: opts.projectPath });
      } catch {
        // Fallback: prune git worktrees if folder was deleted or remove failed
        await execFileAsync('git', ['worktree', 'prune'], { cwd: opts.projectPath }).catch(() => {});
        if (fs.existsSync(targetDir)) {
          fs.rmSync(targetDir, { recursive: true, force: true });
        }
      }
    } else if (fs.existsSync(targetDir)) {
      fs.rmSync(targetDir, { recursive: true, force: true });
    }
  }

  /**
   * Performs GIT_STATUS validation check on the worktree directory.
   */
  public async getWorktreeGitStatusCheck(
    projectPath: string,
    worktreeId: string
  ): Promise<{
    worktreeExists: boolean;
    isGitRepo: boolean;
    currentHead: string;
    currentBranch: string;
    status: WorktreeStatus;
    dirtyFileCount: number;
    files: string[];
    summary: string;
  }> {
    const targetDir = this.resolveWorktreePath(projectPath, worktreeId);
    if (!fs.existsSync(targetDir)) {
      return {
        worktreeExists: false,
        isGitRepo: false,
        currentHead: 'unknown',
        currentBranch: 'unknown',
        status: 'MISSING',
        dirtyFileCount: 0,
        files: [],
        summary: `Worktree "${worktreeId}" directory does not exist on disk`,
      };
    }

    const isGit = await this.isGitRepository(targetDir);
    const currentHead = await this.getCurrentHead(targetDir);
    const currentBranch = await this.getCurrentBranch(targetDir);

    const statusRes = await this.getWorktreeStatus(projectPath, worktreeId);

    let files: string[] = [];
    try {
      const { stdout } = await execFileAsync('git', ['status', '--porcelain'], { cwd: targetDir });
      files = stdout
        .split('\n')
        .map((l: string) => l.substring(3).trim())
        .filter((l: string) => l.length > 0);
    } catch {
      files = [];
    }

    return {
      worktreeExists: true,
      isGitRepo: isGit,
      currentHead,
      currentBranch,
      status: statusRes.status,
      dirtyFileCount: statusRes.dirtyFileCount,
      files,
      summary: `Worktree: ${worktreeId} | Branch: ${currentBranch} | HEAD: ${currentHead.substring(0, 7)} | Status: ${statusRes.status}`,
    };
  }

  /**
   * Performs GIT_DIFF validation check on the worktree directory.
   */
  public async getWorktreeGitDiffCheck(
    projectPath: string,
    worktreeId: string,
    baseRevision?: string
  ): Promise<{
    changedFiles: string[];
    addedFiles: string[];
    modifiedFiles: string[];
    deletedFiles: string[];
    insertions: number;
    deletions: number;
    summary: string;
  }> {
    const targetDir = this.resolveWorktreePath(projectPath, worktreeId);
    if (!fs.existsSync(targetDir)) {
      return {
        changedFiles: [],
        addedFiles: [],
        modifiedFiles: [],
        deletedFiles: [],
        insertions: 0,
        deletions: 0,
        summary: 'Worktree missing on disk',
      };
    }

    const addedFiles: string[] = [];
    const modifiedFiles: string[] = [];
    const deletedFiles: string[] = [];

    try {
      const { stdout } = await execFileAsync('git', ['status', '--porcelain'], { cwd: targetDir });
      const lines = stdout.split('\n').map((l: string) => l.trim()).filter((l: string) => l.length > 0);

      for (const line of lines) {
        const flag = line.substring(0, 2);
        const file = line.substring(3).trim();

        // Exclude secret files from metadata lists
        if (file.includes('.env') || file.includes('credentials') || file.includes('token') || file.includes('secret')) {
          continue;
        }

        if (flag.includes('A') || flag.includes('?')) {
          addedFiles.push(file);
        } else if (flag.includes('D')) {
          deletedFiles.push(file);
        } else {
          modifiedFiles.push(file);
        }
      }
    } catch {
      // Ignore
    }

    let insertions = 0;
    let deletions = 0;
    try {
      const diffTarget = baseRevision || 'HEAD';
      const { stdout } = await execFileAsync('git', ['diff', '--numstat', diffTarget], { cwd: targetDir });
      const lines = stdout.split('\n').map((l: string) => l.trim()).filter((l: string) => l.length > 0);
      for (const line of lines) {
        const parts = line.split(/\s+/);
        if (parts.length >= 3) {
          const ins = parseInt(parts[0], 10);
          const del = parseInt(parts[1], 10);
          if (!isNaN(ins)) insertions += ins;
          if (!isNaN(del)) deletions += del;
        }
      }
    } catch {
      // Ignore
    }

    const changedFiles = Array.from(new Set([...addedFiles, ...modifiedFiles, ...deletedFiles]));
    const summary = `${changedFiles.length} changed files (+${insertions}, -${deletions}) [${addedFiles.length} added, ${modifiedFiles.length} modified, ${deletedFiles.length} deleted]`;

    return {
      changedFiles,
      addedFiles,
      modifiedFiles,
      deletedFiles,
      insertions,
      deletions,
      summary,
    };
  }

  /**
   * Retrieves detailed changed files between revisionA and revisionB (or HEAD vs working directory).
   */
  public async getRevisionChangedFiles(
    projectPath: string,
    revisionA: string,
    revisionB?: string
  ): Promise<Array<{
    filePath: string;
    changeType: 'added' | 'modified' | 'deleted' | 'renamed';
    insertions: number;
    deletions: number;
    oldFilePath?: string;
  }>> {
    try {
      const argsNum = ['diff', '--numstat', revisionA];
      const argsName = ['diff', '--name-status', revisionA];
      if (revisionB) {
        argsNum.push(revisionB);
        argsName.push(revisionB);
      }

      const { stdout: numstatOut } = await execFileAsync('git', argsNum, { cwd: projectPath });
      const { stdout: nameStatusOut } = await execFileAsync('git', argsName, { cwd: projectPath });

      const statusMap = new Map<string, { type: 'added' | 'modified' | 'deleted' | 'renamed'; oldPath?: string }>();
      for (const line of nameStatusOut.split('\n')) {
        const parts = line.trim().split(/\s+/);
        if (parts.length >= 2) {
          const code = parts[0][0];
          const type: 'added' | 'modified' | 'deleted' | 'renamed' =
            code === 'A' ? 'added' : code === 'D' ? 'deleted' : code === 'R' ? 'renamed' : 'modified';
          if (type === 'renamed' && parts.length >= 3) {
            statusMap.set(parts[2], { type, oldPath: parts[1] });
          } else {
            statusMap.set(parts[1], { type });
          }
        }
      }

      const results: Array<{
        filePath: string;
        changeType: 'added' | 'modified' | 'deleted' | 'renamed';
        insertions: number;
        deletions: number;
        oldFilePath?: string;
      }> = [];

      for (const line of numstatOut.split('\n')) {
        const parts = line.trim().split(/\s+/);
        if (parts.length >= 3) {
          const ins = parseInt(parts[0], 10);
          const del = parseInt(parts[1], 10);
          const file = parts[2];
          if (!file) continue;

          // Exclude secret files from details
          if (file.includes('.env') || file.includes('credentials') || file.includes('token') || file.includes('secret')) {
            continue;
          }

          const info = statusMap.get(file) || { type: 'modified' as const };
          results.push({
            filePath: file,
            oldFilePath: info.oldPath,
            changeType: info.type,
            insertions: isNaN(ins) ? 0 : ins,
            deletions: isNaN(del) ? 0 : del,
          });
        }
      }
      return results;
    } catch {
      return [];
    }
  }

  /**
   * Performs read-only git merge-tree analysis to detect actual content conflicts.
   * GUARANTEED NON-DESTRUCTIVE: Never alters working directory, HEAD, or repository index.
   */
  public async performReadonlyMergeTree(opts: {
    projectPath: string;
    baseRevision: string;
    currentRevision: string;
    targetRevision: string;
  }): Promise<{
    hasConflict: boolean;
    conflictingFiles: string[];
    conflictDetails: Array<{ file: string; type: string; rawMessage: string }>;
    rawOutput: string;
  }> {
    const isGit = await this.isGitRepository(opts.projectPath);
    if (!isGit) {
      return {
        hasConflict: false,
        conflictingFiles: [],
        conflictDetails: [],
        rawOutput: 'Not a git repository',
      };
    }

    const { baseRevision, currentRevision, targetRevision } = opts;

    try {
      let stdout = '';
      let stderr = '';
      let exitCode = 0;

      try {
        const res = await execFileAsync(
          'git',
          ['merge-tree', '--write-tree', targetRevision, currentRevision],
          { cwd: opts.projectPath }
        );
        stdout = res.stdout || '';
        stderr = res.stderr || '';
      } catch (err: any) {
        exitCode = typeof err?.code === 'number' ? err.code : 1;
        stdout = err?.stdout || '';
        stderr = err?.stderr || '';

        // Fallback to 3-way legacy merge-tree if --write-tree is unsupported or failed
        if (stdout.includes('unknown option') || stderr.includes('unknown option') || stderr.includes('usage:')) {
          try {
            const fallbackRes = await execFileAsync(
              'git',
              ['merge-tree', baseRevision, targetRevision, currentRevision],
              { cwd: opts.projectPath }
            );
            stdout = fallbackRes.stdout || '';
            stderr = fallbackRes.stderr || '';
            exitCode = 0;
          } catch (fbErr: any) {
            stdout = fbErr?.stdout || '';
            stderr = fbErr?.stderr || '';
            exitCode = typeof fbErr?.code === 'number' ? fbErr.code : 1;
          }
        }
      }

      const combined = (stdout + '\n' + stderr).trim();
      const conflictingFilesSet = new Set<string>();
      const conflictDetails: Array<{ file: string; type: string; rawMessage: string }> = [];

      const lines = combined.split('\n');
      let currentFile = '';

      for (const line of lines) {
        const trimmed = line.trim();
        const matchDiff = trimmed.match(/^diff --git a\/(.+) b\/(.+)$/);
        const matchStage = trimmed.match(/^\d{6}\s+[a-f0-9]{40}\s+[123][\s\t]+(.+)$/);

        if (matchDiff) {
          currentFile = matchDiff[2].trim();
        } else if (matchStage) {
          const fName = matchStage[1].trim();
          if (fName) {
            conflictingFilesSet.add(fName);
            conflictDetails.push({ file: fName, type: 'content_conflict', rawMessage: `3-way merge stage present for ${fName}` });
          }
        } else if (trimmed.startsWith('changed in both')) {
          const match = trimmed.match(/changed in both\s+([^\s]+)/);
          const fName = match ? match[1] : trimmed.split(/\s+/).pop() || '';
          if (fName) {
            conflictingFilesSet.add(fName);
            conflictDetails.push({ file: fName, type: 'content_conflict', rawMessage: trimmed });
          }
        } else if (trimmed.includes('CONFLICT (content):')) {
          const match = trimmed.match(/CONFLICT \(content\): Merge conflict in ([^\s]+)/);
          const fName = match ? match[1] : trimmed.split(/\s+/).pop() || '';
          if (fName) {
            conflictingFilesSet.add(fName);
            conflictDetails.push({ file: fName, type: 'content_conflict', rawMessage: trimmed });
          }
        } else if (trimmed.includes('CONFLICT')) {
          const match = trimmed.match(/CONFLICT\s+\([^)]+\):\s+.*?\b([a-zA-Z0-9_\-./]+\.[a-zA-Z0-9]+)/);
          if (match && match[1]) {
            conflictingFilesSet.add(match[1]);
            conflictDetails.push({ file: match[1], type: 'content_conflict', rawMessage: trimmed });
          }
        } else if (trimmed.includes('CONFLICT (modify/delete)') || trimmed.includes('deleted in')) {
          const match = trimmed.match(/([^\s]+)\s+deleted in/);
          const fName = match ? match[1] : trimmed.split(/\s+/)[0] || '';
          if (fName) {
            conflictingFilesSet.add(fName);
            conflictDetails.push({ file: fName, type: 'delete_modify', rawMessage: trimmed });
          }
        } else if (trimmed.startsWith('+++ b/')) {
          currentFile = trimmed.substring(6).trim();
        } else if (trimmed.includes('<<<<<<<')) {
          if (currentFile) {
            conflictingFilesSet.add(currentFile);
            conflictDetails.push({ file: currentFile, type: 'content_conflict', rawMessage: 'Merge conflict marker detected' });
          }
        }
      }

      const conflictingFiles = Array.from(conflictingFilesSet);
      const hasConflict = conflictingFiles.length > 0 || (exitCode !== 0 && combined.includes('CONFLICT'));

      return {
        hasConflict,
        conflictingFiles,
        conflictDetails,
        rawOutput: combined.substring(0, 4000),
      };
    } catch (err: any) {
      return {
        hasConflict: false,
        conflictingFiles: [],
        conflictDetails: [],
        rawOutput: err?.message || String(err),
      };
    }
  }
}
