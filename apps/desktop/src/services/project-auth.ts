import fs from 'node:fs';
import path from 'node:path';
import { GitWorktreeService } from '@codesync/git-worktree';
import { getPlatformAdapter, IPlatformAdapter } from '@codesync/platform';

export interface ConnectedProjectRecord {
  projectId: string;
  projectName: string;
  localPath: string;
  gitRoot: string;
  currentBranch: string;
  headSha: string;
  remoteUrl: string | null;
  workspaceId?: string;
  relayUrl?: string | null;
  role?: 'owner' | 'editor' | 'viewer';
  userId?: string;
  authorizedAt: string;
}

export interface ProjectConnectRequest {
  projectId: string;
  projectName: string;
  localPath: string;
  userId: string;
  workspaceId: string;
  relayUrl?: string | null;
  role?: 'owner' | 'editor' | 'viewer';
  authorizedProjectIds?: string[];
  githubRepo?: string | null;
}

export class ProjectAuthorizationService {
  private gitWorktreeService: GitWorktreeService;
  private platform: IPlatformAdapter;
  private connectedProjects = new Map<string, ConnectedProjectRecord>();
  private projectsFile: string;

  constructor(gitWorktreeService?: GitWorktreeService, platformAdapter?: IPlatformAdapter) {
    this.gitWorktreeService = gitWorktreeService || new GitWorktreeService();
    this.platform = platformAdapter || getPlatformAdapter();
    this.projectsFile = path.join(this.platform.getConfigDir(), 'projects.json');
    this.loadSavedProjects();
  }

  private loadSavedProjects(): void {
    if (fs.existsSync(this.projectsFile)) {
      try {
        const raw = fs.readFileSync(this.projectsFile, 'utf-8');
        const list = JSON.parse(raw) as ConnectedProjectRecord[];
        if (Array.isArray(list)) {
          for (const proj of list) this.connectedProjects.set(this.projectKey(proj.projectId, proj.userId), proj);
        }
      } catch {}
    }
  }

  private saveProjects(): void {
    try {
      fs.mkdirSync(path.dirname(this.projectsFile), { recursive: true });
      fs.writeFileSync(
        this.projectsFile,
        JSON.stringify(Array.from(this.connectedProjects.values()), null, 2),
        'utf-8'
      );
    } catch {}
  }

  private projectKey(projectId: string, userId?: string): string {
    return JSON.stringify([userId || '', projectId]);
  }

  public assignLegacyProject(projectId: string, userId: string): void {
    const legacyKey = this.projectKey(projectId);
    const record = this.connectedProjects.get(legacyKey);
    if (!record || this.getConnectedProject(projectId, userId)) return;
    this.connectedProjects.delete(legacyKey);
    this.connectedProjects.set(this.projectKey(projectId, userId), { ...record, userId });
    this.saveProjects();
  }

  public getConnectedProjects(userId?: string): ConnectedProjectRecord[] {
    return [...this.connectedProjects.values()].filter(record => !userId || record.userId === userId);
  }

  public getConnectedProject(projectId: string, userId?: string): ConnectedProjectRecord | undefined {
    if (userId) return this.connectedProjects.get(this.projectKey(projectId, userId));
    return this.getConnectedProjects().find(record => record.projectId === projectId);
  }

  public async authorizeAndConnectProject(req: ProjectConnectRequest): Promise<ConnectedProjectRecord> {
    const { projectId, projectName, localPath, userId, workspaceId, relayUrl, authorizedProjectIds } = req;

    // 1. Verify Authorization Policy (Server-side model)
    if (authorizedProjectIds && authorizedProjectIds.length > 0 && !authorizedProjectIds.includes(projectId)) {
      throw new Error(`ACCESS_DENIED: User "${userId}" is not authorized for project "${projectId}" in workspace "${workspaceId}".`);
    }

    // 2. Validate Local Directory & Path
    const normalizedPath = this.platform.sanitizePath(localPath);

    if (!fs.existsSync(normalizedPath)) {
      throw new Error(`DIRECTORY_NOT_FOUND: Path "${normalizedPath}" does not exist on this computer.`);
    }

    const stat = fs.statSync(normalizedPath);
    if (!stat.isDirectory()) {
      throw new Error(`INVALID_DIRECTORY: Path "${normalizedPath}" is a file, not a directory.`);
    }

    // 3. Verify Git Repository
    const isGit = await this.gitWorktreeService.isGitRepository(normalizedPath);
    if (!isGit) {
      throw new Error(`NOT_A_GIT_REPOSITORY: Folder "${normalizedPath}" is not a valid Git repository.`);
    }

    // 4. Safely Extract Metadata (zero source code upload)
    const currentBranch = await this.gitWorktreeService.getCurrentBranch(normalizedPath);
    const headSha = await this.gitWorktreeService.getCurrentHead(normalizedPath);

    // Sanitize remote URL to redact credentials/tokens
    const rawRemote = await this.getGitRemoteUrl(normalizedPath);
    const remoteUrl = this.sanitizeRemoteUrl(rawRemote || req.githubRepo || null);

    const record: ConnectedProjectRecord = {
      projectId,
      projectName,
      localPath: normalizedPath,
      gitRoot: normalizedPath,
      currentBranch,
      headSha,
      remoteUrl,
      workspaceId: workspaceId || projectId,
      relayUrl: relayUrl ?? null,
      role: req.role || this.getConnectedProject(projectId, userId)?.role || 'owner',
      userId,
      authorizedAt: new Date().toISOString(),
    };

    this.connectedProjects.set(this.projectKey(projectId, userId), record);
    this.saveProjects();
    return record;
  }

  public disconnectProject(projectId: string, userId?: string): boolean {
    const record = this.getConnectedProject(projectId, userId);
    const deleted = Boolean(record && this.connectedProjects.delete(this.projectKey(projectId, record.userId)));
    if (deleted) this.saveProjects();
    return deleted;
  }

  private async getGitRemoteUrl(repoPath: string): Promise<string | null> {
    try {
      const { execFile } = await import('node:child_process');
      const { promisify } = await import('node:util');
      const execFileAsync = promisify(execFile);

      const { stdout } = await execFileAsync('git', ['config', '--get', 'remote.origin.url'], { cwd: repoPath });
      return stdout.trim() || null;
    } catch {
      return null;
    }
  }

  private sanitizeRemoteUrl(url: string | null): string | null {
    if (!url) return null;
    // Redact https://user:password@github.com format tokens
    return url.replace(/https?:\/\/([^:]+):([^@]+)@/g, 'https://[REDACTED]@');
  }
}
