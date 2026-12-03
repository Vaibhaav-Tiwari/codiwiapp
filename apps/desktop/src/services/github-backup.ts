import { randomUUID, createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { CodeChangeFile } from '@codesync/protocol';

type RunGit = (args: string[], env?: Record<string, string>) => Promise<{ stdout: string; stderr: string }>;
type ReadGit = (args: string[]) => Promise<Buffer>;

interface BackupOptions {
  workspaceId: string;
  indexDirectory: string;
  git: RunGit;
  gitBytes: ReadGit;
  isIgnored: (file: string) => boolean;
  isConflicted: (file: string) => boolean;
  applyChanges: (files: CodeChangeFile[]) => boolean;
  author: { name: string; email: string };
  scanWorkingTree: boolean;
}

function hash(data: Buffer): string {
  return 'sha256:' + createHash('sha256').update(data).digest('hex');
}

export class GitHubBackupService {
  public static backupRef(workspaceId: string): string {
    return 'refs/codiwi/' + createHash('sha256').update(workspaceId).digest('hex').slice(0, 16) + '/backup';
  }

  public async run(options: BackupOptions): Promise<{ branch: string; published: boolean; backedUpAt: string } | null> {
    const { git } = options;
    const remote = await git(['remote', 'get-url', 'origin']).catch(() => null);
    if (!remote) return null;
    const id = createHash('sha256').update(options.workspaceId).digest('hex').slice(0, 16);
    const branch = 'codiwi/sync-' + id;
    const refs = 'refs/codiwi/' + id;
    const upstream = refs + '/upstream';
    const processed = refs + '/processed';
    const backup = refs + '/backup';
    const target = 'refs/heads/' + branch;
    const { stdout: remoteHeads } = await git(['ls-remote', 'origin', 'HEAD', target]);
    const remoteRefs = new Map(remoteHeads.trim().split('\n').filter(Boolean).map(line => {
      const [sha, name] = line.trim().split('\t');
      return [name, sha];
    }));
    const remoteHead = remoteRefs.get('HEAD');
    const backupHead = remoteRefs.get(target);
    if (!options.scanWorkingTree && backupHead && await this.ref(git, backup) === backupHead
      && (await this.ref(git, processed)) === remoteHead) {
      const backedUpAt = (await git(['show', '-s', '--format=%cI', backupHead])).stdout.trim();
      return { branch, published: false, backedUpAt };
    }
    const fetch = async (source: string, dest: string) =>
      git(['fetch', '--no-tags', '--no-write-fetch-head', 'origin', '+' + source + ':' + dest]);

    if (remoteHead && await this.ref(git, upstream) !== remoteHead) await fetch('HEAD', upstream);
    if (backupHead && await this.ref(git, backup) !== backupHead) await fetch(target, backup);
    const imported = await this.ref(git, upstream);
    if (imported) await this.importUpstream(options, imported, processed);

    await fs.mkdir(options.indexDirectory, { recursive: true });
    const index = path.join(options.indexDirectory, 'git-index-' + randomUUID());
    const env = { GIT_INDEX_FILE: index };
    let published = false;
    let backedUpAt = "";
    try {
      const parent = backupHead ? await this.ref(git, backup) : imported;
      if (parent) await git(['read-tree', parent], env);
      else await git(['read-tree', '--empty'], env);
      const { stdout } = await git(['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all'], env);
      const files = Array.from(new Set(stdout.split('\0').filter(Boolean).map(line => line.slice(3))))
        .filter(file => !options.isIgnored(file) && !options.isConflicted(file));
      for (let offset = 0; offset < files.length; offset += 25) {
        await git(['--literal-pathspecs', 'add', '-A', '--', ...files.slice(offset, offset + 25)], env);
      }
      const tree = (await git(['write-tree'], env)).stdout.trim();
      const parentTree = parent ? (await git(['rev-parse', parent + '^{tree}'])).stdout.trim() : undefined;
      const commit = tree === parentTree && parent ? parent : (await git([
        '-c', 'user.name=' + options.author.name, '-c', 'user.email=' + options.author.email,
        '-c', 'commit.gpgSign=false', 'commit-tree', tree, ...(parent ? ['-p', parent] : []),
        '-m', 'Codiwi automatic backup',
      ], env)).stdout.trim();
      if (commit !== backupHead) {
        await git(['push', 'origin', commit + ':' + target]);
        const actual = (await git(['ls-remote', 'origin', target])).stdout.split('\t')[0].trim();
        if (actual !== commit) throw new Error('The GitHub backup branch changed before verification.');
        await git(['update-ref', backup, commit]);
        published = true;
      }
      backedUpAt = (await git(['show', '-s', '--format=%cI', commit])).stdout.trim();
    } finally {
      await fs.rm(index, { force: true });
    }
    return { branch, published, backedUpAt };
  }

  private async ref(git: RunGit, name: string): Promise<string | undefined> {
    return (await git(['rev-parse', '--verify', name]).catch(() => null))?.stdout.trim() || undefined;
  }

  private async importUpstream(options: BackupOptions, current: string, processed: string): Promise<void> {
    const { git } = options;
    const previous = await this.ref(git, processed)
      || (await git(['merge-base', 'HEAD', current]).catch(() => null))?.stdout.trim();
    if (previous === current) {
      if (!await this.ref(git, processed)) await git(['update-ref', processed, current]);
      return;
    }

    const args = previous
      ? ['diff', '--name-only', '--no-renames', '-z', previous, current, '--']
      : ['ls-tree', '-r', '--name-only', '-z', current];
    const { stdout } = await git(args);
    let applied = true;
    for (const file of stdout.split('\0').filter(Boolean)) {
      if (options.isIgnored(file)) continue;
      const before = previous ? await this.readBlob(options, previous, file) : undefined;
      const after = await this.readBlob(options, current, file);
      if (before === null || after === null || (!before && !after)) continue;
      const change: CodeChangeFile = {
        path: file, changeType: after ? (before ? 'modified' : 'added') : 'deleted',
        baseHash: before ? hash(before) : undefined, newHash: after ? hash(after) : undefined,
        contentFallback: after?.toString('base64'), isBinary: Boolean(after), fileSizeBytes: after?.length || 0,
      };
      applied = options.applyChanges([change]) && applied;
    }
    if (!applied) throw new Error('Some GitHub changes are waiting to be applied.');
    await git(['update-ref', processed, current]);
  }

  private async readBlob(options: BackupOptions, sha: string, file: string): Promise<Buffer | null | undefined> {
    const row = await options.git(['--literal-pathspecs', 'ls-tree', '-z', sha, '--', file]);
    if (!row.stdout) return undefined;
    if (!/^100(?:644|755) blob /.test(row.stdout)) return null;
    const spec = sha + ':' + file;
    const size = Number((await options.git(['cat-file', '-s', spec])).stdout);
    if (!Number.isFinite(size) || size > 2 * 1024 * 1024) return null;
    return options.gitBytes(['cat-file', 'blob', spec]);
  }
}
