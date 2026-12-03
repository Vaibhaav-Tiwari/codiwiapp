import fs from 'node:fs';
import path from 'node:path';
import { getPlatformAdapter, IPlatformAdapter } from '@codesync/platform';
import { GitWorktreeService } from '@codesync/git-worktree';

export interface GitHubUser {
  login: string;
  id: number;
  avatar_url: string;
  name: string;
  email: string;
  html_url: string;
}

export interface GitHubRepo {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  html_url: string;
  clone_url: string;
  default_branch: string;
  owner: {
    login: string;
    avatar_url: string;
  };
}

export interface CreateGitHubRepoOptions {
  name: string;
  description?: string;
  private?: boolean;
  auto_init?: boolean;
}

export interface ProjectValidationResult {
  isGitRepo: boolean;
  gitBranch: string | null;
  gitHead: string | null;
  remoteUrl: string | null;
  remoteRepoPath: string | null;
  manifests: string[];
  remoteMatches: boolean;
  matchMessage: string;
}

export class GitHubAuthService {
  private platform: IPlatformAdapter;
  private tokenFile: string;
  private currentToken: string | null = null;
  private currentUser: GitHubUser | null = null;
  private tokenExpired: boolean = false;
  private credentialGeneration = 0;
  private gitWorktreeService: GitWorktreeService;

  constructor(platformAdapter?: IPlatformAdapter, gitWorktreeService?: GitWorktreeService) {
    this.platform = platformAdapter || getPlatformAdapter();
    this.gitWorktreeService = gitWorktreeService || new GitWorktreeService();
    this.tokenFile = path.join(this.platform.getConfigDir(), 'github-token.json');
    this.loadSavedToken();
  }

  public async initAsync(): Promise<void> {
    await this.loadSavedTokenAsync();
  }

  public isConnected(): boolean {
    return this.currentToken !== null && this.currentUser !== null;
  }

  public isTokenExpired(): boolean {
    return this.tokenExpired;
  }

  public async validateTokenOnline(): Promise<{ valid: boolean; expired?: boolean; reason?: string }> {
    const token = this.currentToken;
    if (!token) {
      return { valid: false, reason: 'Not signed in' };
    }
    try {
      const res = await fetch('https://api.github.com/user', {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github.v3+json',
          'User-Agent': 'Codiwi-Desktop/0.1.1',
        },
        signal: AbortSignal.timeout(4000),
      });
      if (token !== this.currentToken) return { valid: false, reason: 'GitHub session changed' };
      if (res.status === 401) {
        this.tokenExpired = true;
        return { valid: false, expired: true, reason: 'GitHub session expired. Please sign in again.' };
      }
      if (res.ok) {
        this.tokenExpired = false;
        return { valid: true };
      }
      return { valid: false, reason: `GitHub API HTTP ${res.status}` };
    } catch {
      return { valid: true }; // Offline network should not force sign-out
    }
  }

  public getSavedUser(): GitHubUser | null {
    return this.currentToken ? this.currentUser : null;
  }

  public getUsersDatabase(): Record<string, any> {
    const userDbPath = path.join(this.platform.getConfigDir(), 'users.json');
    if (fs.existsSync(userDbPath)) {
      try {
        return JSON.parse(fs.readFileSync(userDbPath, 'utf-8'));
      } catch {}
    }
    return {};
  }

  public configureOAuth(clientId: string, clientSecret: string): void {
    const cleanId = clientId.trim();
    const cleanSecret = clientSecret.trim();
    if (!cleanId || !cleanSecret) {
      throw new Error('Both Client ID and Client Secret are required.');
    }

    process.env.GITHUB_CLIENT_ID = cleanId;
    process.env.GITHUB_CLIENT_SECRET = cleanSecret;

    // Persist to user config directory .env and root .env
    const envTargets = [
      path.join(this.platform.getConfigDir(), '.env'),
      path.join(process.cwd(), '.env'),
    ];

    const envPayload = `\n# GitHub OAuth App Configuration\nGITHUB_CLIENT_ID=${cleanId}\nGITHUB_CLIENT_SECRET=${cleanSecret}\n`;

    for (const target of envTargets) {
      try {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        if (fs.existsSync(target)) {
          let content = fs.readFileSync(target, 'utf-8');
          content = content.replace(/^GITHUB_CLIENT_ID=.*$/m, `GITHUB_CLIENT_ID=${cleanId}`);
          content = content.replace(/^GITHUB_CLIENT_SECRET=.*$/m, `GITHUB_CLIENT_SECRET=${cleanSecret}`);
          if (!content.includes('GITHUB_CLIENT_ID')) {
            content += envPayload;
          }
          fs.writeFileSync(target, content, 'utf-8');
        } else {
          fs.writeFileSync(target, envPayload, 'utf-8');
        }
      } catch {}
    }
  }

  public disconnect(): void {
    this.credentialGeneration++;
    this.currentToken = null;
    this.currentUser = null;
    this.tokenExpired = false;
    if (fs.existsSync(this.tokenFile)) {
      try {
        fs.unlinkSync(this.tokenFile);
      } catch {}
    }
  }

  public getOAuthAuthUrl(clientId?: string): string {
    const effectiveClientId = clientId || process.env.GITHUB_CLIENT_ID || 'codesync_desktop_client';
    const redirectUri = encodeURIComponent(process.env.GITHUB_REDIRECT_URI || 'http://localhost:7995/api/github/callback');
    const state = Math.random().toString(36).substring(2, 12);
    return `https://github.com/login/oauth/authorize?client_id=${effectiveClientId}&redirect_uri=${redirectUri}&scope=read:user%20user:email%20repo&state=${state}&prompt=select_account`;
  }

  public async exchangeOAuthCode(code: string): Promise<GitHubUser> {
    const generation = this.credentialGeneration;
    const clientId = process.env.GITHUB_CLIENT_ID;
    const clientSecret = process.env.GITHUB_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      throw new Error('GITHUB_CLIENT_ID or GITHUB_CLIENT_SECRET not configured for Web OAuth.');
    }

    const redirectUri = process.env.GITHUB_REDIRECT_URI || 'http://localhost:7995/api/github/callback';
    const res = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': 'Codiwi-Desktop/0.1.1',
      },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: redirectUri,
      }),
    });

    if (!res.ok) {
      throw new Error(`Failed to exchange GitHub authorization code: HTTP ${res.status}`);
    }

    const data = (await res.json()) as any;
    if (data.error || !data.access_token) {
      throw new Error(data.error_description || data.error || 'Failed to exchange authorization code for access token');
    }

    if (generation !== this.credentialGeneration) throw new Error('This sign-in was cancelled.');
    return this.authenticateWithToken(data.access_token);
  }

  public async authenticateWithToken(token: string): Promise<GitHubUser> {
    const generation = ++this.credentialGeneration;
    const cleanToken = token.trim();
    if (!cleanToken) {
      throw new Error('GitHub Access Token or OAuth Code is required.');
    }

    const res = await fetch('https://api.github.com/user', {
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': 'CodeSync-Desktop/0.1.0',
      },
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`GitHub Authentication Failed (HTTP ${res.status}): ${errText || res.statusText}`);
    }

    const data = (await res.json()) as any;
    const user: GitHubUser = {
      login: data.login,
      id: data.id,
      avatar_url: data.avatar_url || 'https://github.githubassets.com/images/modules/logos_page/GitHub-Mark.png',
      name: data.name || data.login,
      email: data.email || `${data.login}@users.noreply.github.com`,
      html_url: data.html_url,
    };

    if (generation !== this.credentialGeneration) throw new Error('This sign-in was cancelled.');
    await this.saveToken(cleanToken, user, generation);
    if (generation !== this.credentialGeneration) throw new Error('This sign-in was cancelled.');
    this.currentToken = cleanToken;
    this.currentUser = user;
    this.tokenExpired = false;

    return user;
  }

  public async fetchRealRepositories(): Promise<GitHubRepo[]> {
    if (!this.currentToken) {
      throw new Error('NOT_AUTHENTICATED: Please connect your GitHub account first.');
    }

    const res = await fetch('https://api.github.com/user/repos?per_page=100&sort=updated&type=all', {
      headers: {
        Authorization: `Bearer ${this.currentToken}`,
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': 'CodeSync-Desktop/0.1.0',
      },
    });

    if (res.status === 401) {
      this.tokenExpired = true;
      throw new Error('TOKEN_EXPIRED: Your GitHub session expired. Please sign in again.');
    }
    if (!res.ok) {
      throw new Error(`Failed fetching real GitHub repositories: HTTP ${res.status}`);
    }
    this.tokenExpired = false;

    const rawRepos = (await res.json()) as any[];
    return rawRepos.map((r) => ({
      id: r.id,
      name: r.name,
      full_name: r.full_name,
      private: Boolean(r.private),
      html_url: r.html_url,
      clone_url: r.clone_url,
      default_branch: r.default_branch || 'main',
      owner: {
        login: r.owner?.login || 'user',
        avatar_url: r.owner?.avatar_url || '',
      },
    }));
  }

  public async createRepository(opts: CreateGitHubRepoOptions): Promise<GitHubRepo> {
    if (!this.currentToken) {
      throw new Error('NOT_AUTHENTICATED: Please connect your GitHub account first.');
    }
    const cleanName = opts.name ? opts.name.trim() : '';
    if (!cleanName) {
      throw new Error('Repository name is required.');
    }

    const payload = {
      name: cleanName,
      description: opts.description || 'Created via CodeSync Desktop',
      private: opts.private !== false,
      auto_init: opts.auto_init !== false,
    };

    const res = await fetch('https://api.github.com/user/repos', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.currentToken}`,
        Accept: 'application/vnd.github.v3+json',
        'Content-Type': 'application/json',
        'User-Agent': 'CodeSync-Desktop/0.1.1',
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Failed to create repository on GitHub (HTTP ${res.status}): ${errText}`);
    }

    const r = (await res.json()) as any;
    return {
      id: r.id,
      name: r.name,
      full_name: r.full_name,
      private: Boolean(r.private),
      html_url: r.html_url,
      clone_url: r.clone_url,
      default_branch: r.default_branch || 'main',
      owner: {
        login: r.owner?.login || 'user',
        avatar_url: r.owner?.avatar_url || '',
      },
    };
  }

  public async validateLocalFolderProject(
    localPath: string,
    expectedGithubRepoFullName?: string | null
  ): Promise<ProjectValidationResult> {
    const normalizedPath = this.platform.sanitizePath(localPath);

    if (!fs.existsSync(normalizedPath)) {
      throw new Error(`Directory does not exist: ${normalizedPath}`);
    }

    const stat = fs.statSync(normalizedPath);
    if (!stat.isDirectory()) {
      throw new Error(`Path is not a directory: ${normalizedPath}`);
    }

    const isGitRepo = await this.gitWorktreeService.isGitRepository(normalizedPath);
    let gitBranch: string | null = null;
    let gitHead: string | null = null;
    let rawRemote: string | null = null;
    let remoteRepoPath: string | null = null;

    if (isGitRepo) {
      gitBranch = await this.gitWorktreeService.getCurrentBranch(normalizedPath).catch(() => 'main');
      gitHead = await this.gitWorktreeService.getCurrentHead(normalizedPath).catch(() => '000000');
      rawRemote = await this.getGitRemoteUrl(normalizedPath);
      if (rawRemote) {
        remoteRepoPath = this.extractRepoPathFromRemoteUrl(rawRemote);
      }
    }

    // Detect Project Manifests (Part 3)
    const manifests: string[] = [];
    if (isGitRepo) manifests.push('Git repository');
    if (fs.existsSync(path.join(normalizedPath, 'package.json'))) manifests.push('package.json (Node.js)');
    if (fs.existsSync(path.join(normalizedPath, 'pnpm-lock.yaml'))) manifests.push('pnpm-lock.yaml');
    if (fs.existsSync(path.join(normalizedPath, 'package-lock.json'))) manifests.push('package-lock.json');
    if (fs.existsSync(path.join(normalizedPath, 'yarn.lock'))) manifests.push('yarn.lock');
    if (fs.existsSync(path.join(normalizedPath, 'requirements.txt'))) manifests.push('requirements.txt (Python)');
    if (fs.existsSync(path.join(normalizedPath, 'pyproject.toml'))) manifests.push('pyproject.toml (Python)');
    if (fs.existsSync(path.join(normalizedPath, 'go.mod'))) manifests.push('go.mod (Go)');
    if (fs.existsSync(path.join(normalizedPath, 'Cargo.toml'))) manifests.push('Cargo.toml (Rust)');

    // Remote Verification (Part 4)
    let remoteMatches = true;
    let matchMessage = '✓ Git repository and remote verified.';

    if (!isGitRepo) {
      remoteMatches = false;
      matchMessage = 'This folder is not a Git repository.';
    } else if (expectedGithubRepoFullName && remoteRepoPath) {
      const normExpected = expectedGithubRepoFullName.toLowerCase().trim();
      const normRemote = remoteRepoPath.toLowerCase().trim();
      if (normExpected !== normRemote) {
        remoteMatches = false;
        matchMessage = `Selected local folder git remote (${remoteRepoPath}) does not match selected GitHub repository (${expectedGithubRepoFullName}).`;
      } else {
        remoteMatches = true;
        matchMessage = `✓ Local git remote (${remoteRepoPath}) matches selected GitHub repository.`;
      }
    }

    return {
      isGitRepo,
      gitBranch,
      gitHead,
      remoteUrl: rawRemote,
      remoteRepoPath,
      manifests,
      remoteMatches,
      matchMessage,
    };
  }


  private async getGitRemoteUrl(repoPath: string): Promise<string | null> {
    try {
      const { execFile } = await import('node:child_process');
      const { promisify } = await import('node:util');
      const { stdout } = await promisify(execFile)('git', ['config', '--get', 'remote.origin.url'], { cwd: repoPath });
      return stdout.trim() || null;
    } catch {
      return null;
    }
  }

  private extractRepoPathFromRemoteUrl(url: string): string | null {
    // Matches https://github.com/owner/repo.git or git@github.com:owner/repo.git
    const match = url.match(/github\.com[:/]([^/]+\/[^/.]+)(\.git)?$/i);
    return match ? match[1] : url.replace(/\.git$/, '');
  }

  private loadSavedToken(): void {
    if (fs.existsSync(this.tokenFile)) {
      try {
        const raw = fs.readFileSync(this.tokenFile, 'utf-8');
        const parsed = JSON.parse(raw);
        if (parsed.token && parsed.user) {
          this.currentToken = parsed.token;
          this.currentUser = parsed.user;
        }
      } catch {
        this.currentToken = null;
        this.currentUser = null;
      }
    }
  }

  private async loadSavedTokenAsync(): Promise<void> {
    const generation = this.credentialGeneration;
    if (fs.existsSync(this.tokenFile)) {
      try {
        const raw = fs.readFileSync(this.tokenFile, 'utf-8');
        const parsed = JSON.parse(raw);
        if (parsed.encryptedToken && parsed.user) {
          const decrypted = await this.platform.decryptSecret(parsed.encryptedToken);
          if (generation !== this.credentialGeneration) return;
          this.currentToken = decrypted;
          this.currentUser = parsed.user;
        } else if (parsed.token && parsed.user) {
          this.currentToken = parsed.token;
          this.currentUser = parsed.user;
        }
      } catch {}
    }
  }

  public getToken(): string | null {
    return this.currentToken;
  }

  public async requestDeviceCode(clientId?: string): Promise<{
    device_code: string;
    user_code: string;
    verification_uri: string;
    expires_in: number;
    interval: number;
    client_id: string;
  }> {
    const publicFallbackClientId = '178c6fc778ccc68e1d6a';
    const primaryClientId = clientId || process.env.GITHUB_CLIENT_ID || publicFallbackClientId;

    const requestForClient = async (cid: string) => {
      let lastErr: Error | null = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        const res = await fetch('https://github.com/login/device/code', {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'User-Agent': 'Codiwi-Desktop/0.1.1',
          },
          body: JSON.stringify({
            client_id: cid,
            scope: 'repo read:user user:email',
          }),
        });

        const text = await res.text().catch(() => '');
        let parsed: any = {};
        try {
          parsed = JSON.parse(text);
        } catch {}

        if (res.ok && !parsed.error && parsed.device_code) {
          return {
            ...parsed,
            client_id: cid,
          };
        }

        const msg = parsed.error_description || parsed.error || `HTTP ${res.status} ${text}`;
        lastErr = new Error(msg);
        // Do not retry non-transient client config errors
        if (parsed.error === 'device_flow_disabled' || parsed.error === 'unauthorized_client') {
          throw lastErr;
        }
        await new Promise((r) => setTimeout(r, 350));
      }
      throw lastErr || new Error('Failed to request GitHub device code.');
    };

    try {
      return await requestForClient(primaryClientId);
    } catch (primaryErr) {
      if (!clientId && primaryClientId !== publicFallbackClientId) {
        return await requestForClient(publicFallbackClientId);
      }
      throw primaryErr;
    }
  }

  public async pollDeviceToken(clientId: string, deviceCode: string): Promise<{
    status: 'success' | 'pending' | 'slow_down' | 'expired' | 'denied';
    token?: string;
    user?: GitHubUser;
    error?: string;
    interval?: number;
  }> {
    const effectiveClientId = clientId || process.env.GITHUB_CLIENT_ID || '178c6fc778ccc68e1d6a';
    const generation = this.credentialGeneration;
    const res = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': 'CodeSync-Desktop/1.2.0',
      },
      body: JSON.stringify({
        client_id: effectiveClientId,
        device_code: deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }),
    });

    if (!res.ok) {
      return { status: 'pending', error: `HTTP ${res.status}` };
    }

    const data = (await res.json()) as any;
    if (generation !== this.credentialGeneration) return { status: 'denied', error: 'This sign-in was cancelled.' };
    if (data.access_token) {
      const user = await this.authenticateWithToken(data.access_token);
      return { status: 'success', token: data.access_token, user };
    }

    if (data.error === 'authorization_pending') {
      return { status: 'pending' };
    }
    if (data.error === 'slow_down') {
      return { status: 'slow_down', interval: Number(data.interval) || undefined };
    }
    if (data.error === 'expired_token') {
      return { status: 'expired', error: 'Device code has expired. Please try again.' };
    }
    if (data.error === 'access_denied') {
      return { status: 'denied', error: 'Login was cancelled on GitHub.' };
    }

    return { status: 'pending', error: data.error_description || data.error };
  }

  public async addCollaborator(owner: string, repo: string, username: string): Promise<boolean> {
    if (!this.currentToken) throw new Error('Not authenticated with GitHub. Please sign in again.');
    const res = await fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/collaborators/${encodeURIComponent(username)}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${this.currentToken}`,
        Accept: 'application/vnd.github.v3+json',
        'Content-Type': 'application/json',
        'User-Agent': 'Codiwi-Desktop/0.1.1',
      },
      body: JSON.stringify({ permission: 'push' }),
    });
    if (res.ok || res.status === 201 || res.status === 204) {
      this.tokenExpired = false;
      return true;
    }
    let detail = '';
    try {
      const errJson = (await res.json()) as any;
      detail = errJson?.message || '';
    } catch {}
    if (res.status === 401) {
      this.tokenExpired = true;
      throw new Error('GitHub session expired — click Sign out (bottom left) and sign in again to invite teammates.');
    }
    if (res.status === 403) {
      throw new Error(`Permission denied on ${owner}/${repo}${detail ? `: ${detail}` : '. Reconnect GitHub with repo access.'}`);
    }
    if (res.status === 404) {
      throw new Error(`Could not find GitHub user @${username} or repo ${owner}/${repo}.`);
    }
    throw new Error(detail || `GitHub returned HTTP ${res.status}`);
  }

  private async saveToken(token: string, user: GitHubUser, generation: number): Promise<void> {
    try {
      fs.mkdirSync(path.dirname(this.tokenFile), { recursive: true });
      const encryptedToken = await this.platform.encryptSecret(token);
      if (generation !== this.credentialGeneration) return;
      fs.writeFileSync(
        this.tokenFile,
        JSON.stringify(
          {
            encryptedToken,
            user,
            isEncrypted: true,
            protection: this.platform.platform === 'win32' ? 'DPAPI_CURRENT_USER' : 'AES_256_GCM',
            savedAt: new Date().toISOString(),
          },
          null,
          2
        ),
        'utf-8'
      );

      // Persist user record in local user database
      const userDbPath = path.join(this.platform.getConfigDir(), 'users.json');
      let usersDb: Record<string, any> = {};
      if (fs.existsSync(userDbPath)) {
        try { usersDb = JSON.parse(fs.readFileSync(userDbPath, 'utf-8')); } catch {}
      }
      usersDb[user.login] = {
        userId: `usr_gh_${user.login}`,
        githubId: user.id,
        login: user.login,
        name: user.name,
        email: user.email,
        avatar_url: user.avatar_url,
        html_url: user.html_url,
        lastLoginAt: new Date().toISOString(),
      };
      fs.writeFileSync(userDbPath, JSON.stringify(usersDb, null, 2), 'utf-8');
    } catch {
      if (generation === this.credentialGeneration) throw new Error('Codiwi could not save a protected GitHub session.');
    }
  }
}
