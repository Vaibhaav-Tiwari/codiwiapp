import http, { IncomingMessage, ServerResponse, Server } from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { OnboardingStateMachine, WorkspaceTab, ProjectTab, NavScope } from './state-machine/onboarding.js';
import { CloudClient } from './clients/cloud-client.js';
import { DaemonClient } from './clients/daemon-client.js';
import {
  getMarketingStyles,
  renderHomePage,
  renderDownloadPage,
  renderPricingPage,
  renderSecurityPage,
  renderChangelogPage,
  renderDocsPage,
  renderAboutPage,
} from './marketing.js';

export interface WebServerConfig {
  host: string;
  port: number;
  cloudUrl: string;
  daemonUrl: string;
}

export class WebServer {
  private server: Server | null = null;
  public stateMachine: OnboardingStateMachine;
  private pendingOAuthStates = new Set<string>();

  constructor(
    private config: Partial<WebServerConfig> = {},
    cloudClient?: CloudClient,
    daemonClient?: DaemonClient
  ) {
    this.loadEnvFile();
    const finalCloudUrl = config.cloudUrl || 'http://127.0.0.1:8080';
    const finalDaemonUrl = config.daemonUrl || 'http://127.0.0.1:7990';
    const cClient = cloudClient || new CloudClient(finalCloudUrl);
    const dClient = daemonClient || new DaemonClient(finalDaemonUrl);
    this.stateMachine = new OnboardingStateMachine(cClient, dClient);
  }

  private loadEnvFile(): void {
    const candidates = [
      path.join(process.cwd(), '.env'),
      path.resolve(process.cwd(), '../../.env'),
    ];
    for (const envPath of candidates) {
      if (!fs.existsSync(envPath)) continue;
      try {
        const content = fs.readFileSync(envPath, 'utf-8');
        for (const rawLine of content.split('\n')) {
          const line = rawLine.trim();
          if (!line || line.startsWith('#')) continue;
          const eqIdx = line.indexOf('=');
          if (eqIdx === -1) continue;
          const key = line.slice(0, eqIdx).trim();
          const val = line.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
          if (!process.env[key] && val) {
            process.env[key] = val;
          }
        }
      } catch {
        // Ignore malformed .env files
      }
    }
  }

  public async start(): Promise<void> {
    if (this.server) return;
    const host = this.config.host || '127.0.0.1';
    const port = this.config.port || 3000;

    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => this.handleRequest(req, res));
      this.server.on('error', reject);
      this.server.listen(port, host, () => {
        resolve();
      });
    });
  }

  public async stop(): Promise<void> {
    if (!this.server) return;
    return new Promise((resolve) => {
      this.server!.close(() => {
        this.server = null;
        resolve();
      });
    });
  }

  private wrapMarketingHtml(title: string, bodyContent: string): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="description" content="Codiwi — Real-Time Automatic Code Synchronization for distributed engineering teams. CRDT-powered, sub-20ms latency, zero cloud code retention.">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="Real-Time Automatic Code Synchronization for Engineering Teams.">
  <meta property="og:type" content="website">
  <link rel="icon" type="image/x-icon" href="/favicon.ico">
  <title>${title}</title>
  <style>${getMarketingStyles()}</style>
</head>
<body>
  ${bodyContent}
</body>
</html>`;
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = req.url || '/';
    const method = req.method || 'GET';

    if (method === 'GET' && url === '/download') {
      this.sendHtml(res, 200, this.wrapMarketingHtml('Download Codiwi Desktop — Windows x64', renderDownloadPage()));
      return;
    }
    if (method === 'GET' && url === '/pricing') {
      this.sendHtml(res, 200, this.wrapMarketingHtml('Pricing Plans — CodeSync', renderPricingPage()));
      return;
    }
    if (method === 'GET' && (url === '/security' || url === '/how-it-works')) {
      this.sendHtml(res, 200, this.wrapMarketingHtml('Security & Architecture — CodeSync', renderSecurityPage()));
      return;
    }
    if (method === 'GET' && url === '/changelog') {
      this.sendHtml(res, 200, this.wrapMarketingHtml('Changelog & Release Notes — CodeSync', renderChangelogPage()));
      return;
    }
    if (method === 'GET' && url === '/docs') {
      this.sendHtml(res, 200, this.wrapMarketingHtml('Technical Documentation — CodeSync', renderDocsPage()));
      return;
    }
    if (method === 'GET' && url === '/about') {
      this.sendHtml(res, 200, this.wrapMarketingHtml('About Us & Principles — CodeSync', renderAboutPage()));
      return;
    }

    if (method === 'GET' && (url === '/' || url === '/workspace' || url === '/project')) {
      if (url === '/workspace') {
        this.stateMachine.setNavScope('workspace');
      } else if (url === '/project') {
        this.stateMachine.setNavScope('project');
      } else if (url === '/' && this.stateMachine.currentStep === 'LANDING') {
        this.sendHtml(res, 200, this.wrapMarketingHtml('Codiwi — Real-Time Automatic Code Synchronization', renderHomePage()));
        return;
      }
      this.sendHtml(res, 200, this.renderHtmlPage());
      return;
    }

    if (method === 'GET' && (url === '/login' || url.startsWith('/login?'))) {
      this.stateMachine.startLogin();
      this.sendHtml(res, 200, this.renderHtmlPage());
      return;
    }

    if (method === 'GET' && (url === '/signup' || url.startsWith('/signup?'))) {
      this.stateMachine.startSignup();
      this.sendHtml(res, 200, this.renderHtmlPage());
      return;
    }

    if (method === 'GET' && url.startsWith('/api/auth/github')) {
      const clientId = process.env.GITHUB_CLIENT_ID;
      if (!clientId) {
        this.sendHtml(
          res,
          500,
          `<!DOCTYPE html><html><body style="background:#07090e;color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;padding:3rem;text-align:center;">
            <div style="max-width:480px;margin:0 auto;background:#0f172a;border:1px solid #334155;border-radius:12px;padding:2rem;">
              <h2 style="color:#f87171;margin-top:0;">GitHub OAuth Not Configured</h2>
              <p style="color:#94a3b8;line-height:1.5;">Set <code>GITHUB_CLIENT_ID</code> and <code>GITHUB_CLIENT_SECRET</code> in your <code>.env</code> or environment variables and restart the server.</p>
              <a href="/login" style="display:inline-block;margin-top:1rem;background:#0284c7;color:#fff;padding:0.6rem 1.2rem;border-radius:6px;text-decoration:none;font-weight:600;">Back to Login</a>
            </div>
          </body></html>`
        );
        return;
      }

      const parsedGitHubReq = new URL(url, 'http://localhost');
      const source = parsedGitHubReq.searchParams.get('source') || 'web';
      const host = req.headers.host || `127.0.0.1:${this.config.port || 3000}`;
      const forwardedProto = req.headers['x-forwarded-proto'] as string | undefined;
      const proto = forwardedProto || (host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https');
      const redirectUri = process.env.GITHUB_REDIRECT_URI || `${proto}://${host}/api/auth/callback`;
      const state = `${source}_${crypto.randomBytes(16).toString('hex')}`;
      this.pendingOAuthStates.add(state);
      setTimeout(() => this.pendingOAuthStates.delete(state), 10 * 60 * 1000).unref();

      const scope = source === 'desktop' ? 'read:user user:email repo' : 'read:user user:email';
      const githubUrl = `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=${encodeURIComponent(scope)}&state=${encodeURIComponent(state)}`;
      res.writeHead(302, { Location: githubUrl });
      res.end();
      return;
    }

    if (method === 'GET' && url.startsWith('/api/auth/callback')) {
      const parsedUrl = new URL(url, 'http://localhost');
      const code = parsedUrl.searchParams.get('code');
      const state = parsedUrl.searchParams.get('state');
      const error = parsedUrl.searchParams.get('error');
      const errorDescription = parsedUrl.searchParams.get('error_description');

      if (error) {
        this.sendHtml(
          res,
          400,
          `<!DOCTYPE html><html><body style="background:#07090e;color:#ef4444;font-family:sans-serif;padding:3rem;text-align:center;"><h2>GitHub Authorization Denied</h2><p>${errorDescription || error}</p><a href="/login" style="color:#38bdf8;">Back to Login</a></body></html>`
        );
        return;
      }

      if (!code || !state || !this.pendingOAuthStates.has(state)) {
        this.sendHtml(
          res,
          400,
          `<!DOCTYPE html><html><body style="background:#07090e;color:#ef4444;font-family:sans-serif;padding:3rem;text-align:center;"><h2>Invalid or Expired OAuth State</h2><p>Please try signing in with GitHub again.</p><a href="/login" style="color:#38bdf8;">Back to Login</a></body></html>`
        );
        return;
      }
      this.pendingOAuthStates.delete(state);

      const clientId = process.env.GITHUB_CLIENT_ID;
      const clientSecret = process.env.GITHUB_CLIENT_SECRET;
      if (!clientId || !clientSecret) {
        this.sendHtml(
          res,
          500,
          `<!DOCTYPE html><html><body style="background:#07090e;color:#ef4444;font-family:sans-serif;padding:3rem;text-align:center;"><h2>Server Configuration Error</h2><p>GITHUB_CLIENT_ID or GITHUB_CLIENT_SECRET is missing.</p></body></html>`
        );
        return;
      }

      try {
        const host = req.headers.host || `127.0.0.1:${this.config.port || 3000}`;
        const forwardedProto = req.headers['x-forwarded-proto'] as string | undefined;
        const proto = forwardedProto || (host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https');
        const redirectUri = process.env.GITHUB_REDIRECT_URI || `${proto}://${host}/api/auth/callback`;

        const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'User-Agent': 'CodeSync-Web/0.1.0',
          },
          body: JSON.stringify({
            client_id: clientId,
            client_secret: clientSecret,
            code,
            redirect_uri: redirectUri,
          }),
        });
        const tokenData = (await tokenRes.json()) as { access_token?: string; error?: string; error_description?: string };
        if (tokenData.error || !tokenData.access_token) {
          throw new Error(tokenData.error_description || tokenData.error || 'Failed to exchange GitHub authorization code');
        }

        const accessToken = tokenData.access_token;
        const userRes = await fetch('https://api.github.com/user', {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: 'application/vnd.github.v3+json',
            'User-Agent': 'CodeSync-Web/0.1.0',
          },
        });
        if (!userRes.ok) {
          throw new Error(`GitHub user lookup failed (${userRes.status})`);
        }
        const ghUser = (await userRes.json()) as { login: string; name?: string | null; email?: string | null; avatar_url?: string | null };

        let email = ghUser.email || null;
        if (!email) {
          try {
            const emailsRes = await fetch('https://api.github.com/user/emails', {
              headers: {
                Authorization: `Bearer ${accessToken}`,
                Accept: 'application/vnd.github.v3+json',
                'User-Agent': 'CodeSync-Web/0.1.0',
              },
            });
            if (emailsRes.ok) {
              const emails = (await emailsRes.json()) as Array<{ email: string; primary: boolean; verified: boolean }>;
              const primary = emails.find((e) => e.primary && e.verified) || emails.find((e) => e.verified) || emails[0];
              if (primary) email = primary.email;
            }
          } catch {
            // Fall back to noreply email in state machine
          }
        }

        this.stateMachine.submitGitHubLogin({
          login: ghUser.login,
          name: ghUser.name,
          email,
          avatarUrl: ghUser.avatar_url,
        });

        const isDesktopSource = state.startsWith('desktop_');
        const deepLink = `codiwi://auth?token=${encodeURIComponent(accessToken)}`;
        this.sendHtml(
          res,
          200,
          `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Codiwi — Signed In</title>
  <style>
    body { background: #000000; color: #ffffff; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; }
    .card { background: #09090b; border: 1px solid #27272a; border-radius: 16px; padding: 2.5rem; text-align: center; max-width: 420px; box-shadow: 0 25px 50px -12px rgba(0,0,0,0.9); }
    .avatar { width: 68px; height: 68px; border-radius: 50%; margin: 0 auto 1rem; border: 1px solid #3f3f46; display: block; }
    h2 { margin: 0 0 0.5rem; color: #ffffff; font-size: 1.35rem; font-weight: 600; }
    p { color: #a1a1aa; font-size: 0.9rem; line-height: 1.5; margin: 0 0 1.5rem; }
    .actions { display: flex; flex-direction: column; gap: 0.65rem; }
    .btn { display: inline-block; background: #ffffff; color: #000000; padding: 0.72rem 1.25rem; border-radius: 8px; text-decoration: none; font-weight: 600; font-size: 0.9rem; }
    .btn-secondary { background: #141414; border: 1px solid #27272a; color: #ffffff; }
  </style>
</head>
<body>
  <div class="card">
    ${ghUser.avatar_url ? `<img class="avatar" src="${ghUser.avatar_url}" alt="@${ghUser.login}" />` : ''}
    <h2>✓ Signed in as @${ghUser.login}</h2>
    <p>${isDesktopSource ? 'Launching Codiwi Desktop to complete sign-in...' : 'Redirecting you to your Codiwi workspace...'}</p>
    <div class="actions">
      ${isDesktopSource
        ? `<a href="${deepLink}" class="btn">Open Codiwi Desktop</a><a href="/workspace" class="btn btn-secondary">Continue to Web Dashboard</a>`
        : `<a href="/workspace" class="btn">Continue to Web Dashboard</a><a href="${deepLink}" class="btn btn-secondary">Open Codiwi Desktop</a>`}
    </div>
  </div>
  <script>
    ${isDesktopSource
      ? `window.location.href = "${deepLink}"; setTimeout(function() { window.close(); }, 3500);`
      : `setTimeout(function() { window.location.href = '/workspace'; }, 1200);`}
  </script>
</body>
</html>`
        );
      } catch (err: any) {
        this.sendHtml(
          res,
          500,
          `<!DOCTYPE html><html><body style="background:#07090e;color:#ef4444;font-family:sans-serif;padding:3rem;text-align:center;"><h2>GitHub Login Failed</h2><p>${err.message}</p><a href="/login" style="color:#38bdf8;">Back to Login</a></body></html>`
        );
      }
      return;
    }

    if (method === 'GET' && url.startsWith('/api/action')) {
      const parsedUrl = new URL(url, 'http://localhost');
      const actionType = parsedUrl.searchParams.get('type');
      const name = parsedUrl.searchParams.get('name');
      const email = parsedUrl.searchParams.get('email');
      const code = parsedUrl.searchParams.get('code');
      const projectPath = parsedUrl.searchParams.get('path');
      const env = parsedUrl.searchParams.get('env');
      const filter = parsedUrl.searchParams.get('filter');
      const tab = parsedUrl.searchParams.get('tab');
      const scope = parsedUrl.searchParams.get('scope');

      try {
        if (actionType === 'start_login') {
          this.stateMachine.startLogin();
        } else if (actionType === 'submit_login') {
          this.stateMachine.submitLogin(email || 'hitesh@codesync.dev', 'password');
        } else if (actionType === 'start_signup') {
          this.stateMachine.startSignup();
        } else if (actionType === 'submit_signup') {
          this.stateMachine.submitSignup(name || 'Hitesh', email || 'hitesh@codesync.dev', 'password');
        } else if (actionType === 'switch_scope') {
          this.stateMachine.setNavScope((scope as NavScope) || 'project');
        } else if (actionType === 'set_workspace_tab') {
          this.stateMachine.setWorkspaceTab((tab as WorkspaceTab) || 'overview');
        } else if (actionType === 'set_project_tab') {
          this.stateMachine.setProjectTab((tab as ProjectTab) || 'overview');
        } else if (actionType === 'create') {
          await this.stateMachine.startCreateWorkspace();
        } else if (actionType === 'submit_create') {
          await this.stateMachine.submitCreateWorkspace(name || 'CodeSync Labs');
        } else if (actionType === 'join') {
          await this.stateMachine.startJoinWorkspace(code || 'inv_123');
        } else if (actionType === 'initiate_connection') {
          await this.stateMachine.initiateComputerConnection();
        } else if (actionType === 'check_pairing') {
          await this.stateMachine.checkAgentPairing();
        } else if (actionType === 'proceed_project') {
          await this.stateMachine.proceedToProjectSelection();
        } else if (actionType === 'select_project') {
          await this.stateMachine.selectProject(projectPath || './');
        } else if (actionType === 'detect_env') {
          await this.stateMachine.detectEnvironments();
        } else if (actionType === 'select_env') {
          this.stateMachine.selectEnvironment(env || 'antigravity');
        } else if (actionType === 'open_dashboard') {
          await this.stateMachine.openWorkspaceDashboard();
        } else if (actionType === 'filter_activity') {
          await this.stateMachine.refreshDashboardData(filter || 'all');
        } else if (actionType === 'ack_dependency') {
          await this.stateMachine.acknowledgeDependencyDrift();
        } else if (actionType === 'run_validation') {
          const wtId = parsedUrl.searchParams.get('worktreeId') || 'wt-auth-12';
          try {
            await fetch(`${(this.stateMachine as any).daemonUrl || 'http://127.0.0.1:7990'}/worktrees/${wtId}/validate`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ taskId: wtId.replace('wt-', '') }),
            });
          } catch {
            // Ignore if daemon offline
          }
          await this.stateMachine.refreshDashboardData();
        } else if (actionType === 'run_conflict_analysis') {
          const wtId = parsedUrl.searchParams.get('worktreeId') || 'wt-auth-12';
          try {
            await fetch(`${(this.stateMachine as any).daemonUrl || 'http://127.0.0.1:7990'}/worktrees/${wtId}/conflict-analysis`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ targetBranch: 'main' }),
            });
          } catch {
            // Ignore if daemon offline
          }
          await this.stateMachine.refreshDashboardData();
        }

        this.sendJson(res, 200, {
          success: true,
          step: this.stateMachine.currentStep,
          scope: this.stateMachine.navScope,
          workspaceTab: this.stateMachine.activeWorkspaceTab,
          projectTab: this.stateMachine.activeProjectTab,
        });
      } catch (err: any) {
        this.sendJson(res, 400, { error: err.message || 'Action failed' });
      }
      return;
    }

    if (method === 'GET' && url === '/api/status') {
      this.sendJson(res, 200, {
        step: this.stateMachine.currentStep,
        user: this.stateMachine.currentUser,
        workspace: this.stateMachine.workspace,
        pairingToken: this.stateMachine.pairingToken,
        projectMetadata: this.stateMachine.projectMetadata,
        selectedEnvironment: this.stateMachine.selectedEnvironment,
        detectedEnvironments: this.stateMachine.detectedEnvironments,
        statusIndicators: this.stateMachine.statusIndicators,
        activeLeases: this.stateMachine.activeLeases,
        activities: this.stateMachine.activities,
        projectContext: this.stateMachine.projectContext,
        activeFilter: this.stateMachine.activeFilter,
        navScope: this.stateMachine.navScope,
        activeWorkspaceTab: this.stateMachine.activeWorkspaceTab,
        activeProjectTab: this.stateMachine.activeProjectTab,
      });
      return;
    }

    this.sendJson(res, 404, { error: 'Not found' });
  }

  private sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
    res.writeHead(statusCode, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  }

  private sendHtml(res: ServerResponse, statusCode: number, html: string): void {
    res.writeHead(statusCode, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  }

  private renderHtmlPage(): string {
    const step = this.stateMachine.currentStep;
    const status = this.stateMachine.statusIndicators;
    const user = this.stateMachine.currentUser || { id: 'dev_user_1', name: 'Hitesh', email: 'hitesh@codesync.dev' };
    const workspaceName = this.stateMachine.workspace?.name || 'CodeSync Labs';
    const projectName = this.stateMachine.projectMetadata?.projectName || 'AI Platform';
    const leases = this.stateMachine.activeLeases || [];
    const activities = this.stateMachine.activities || [];
    const context = this.stateMachine.projectContext;
    const currentFilter = this.stateMachine.activeFilter || 'all';
    const navScope = this.stateMachine.navScope;
    const wsTab = this.stateMachine.activeWorkspaceTab;
    const prjTab = this.stateMachine.activeProjectTab;

    // Calculate Conflict Level
    let conflictLevel = 1;
    const filePathOwnersMap = new Map<string, Set<string>>();
    for (const l of leases) {
      if (!filePathOwnersMap.has(l.filePath)) filePathOwnersMap.set(l.filePath, new Set());
      filePathOwnersMap.get(l.filePath)!.add(l.ownerId);
    }
    const hasCollision = Array.from(filePathOwnersMap.values()).some((owners) => owners.size > 1);
    if (hasCollision || activities.some((a) => a.type === 'file:collision')) {
      conflictLevel = 3;
    } else if (leases.length > 0 || (context?.connectedAgents?.length || 0) > 1) {
      conflictLevel = 2;
    }

    const conflictBanner = conflictLevel === 3
      ? `<div style="background:#7f1d1d; border:1px solid #ef4444; color:#fca5a5; padding:1.2rem; border-radius:8px; margin-top:1rem;">
          <div style="font-weight:700; font-size:1rem; margin-bottom:0.4rem;">🚨 WHAT HAPPENED: Local File Modification Conflict</div>
          <div style="font-size:0.85rem; color:#fecaca; margin-bottom:0.4rem;"><strong>WHY:</strong> Your local modifications in a file conflict with an incoming ChangeSet from a teammate. CodeSync safely preserved your uncommitted local work without overwriting it.</div>
          <div style="font-size:0.85rem; color:#fca5a5;"><strong>WHAT YOU CAN DO:</strong> Review the file in your editor, save your resolution, and click <strong>Re-check Project Health</strong> or run <code>POST /health/resolve-conflict</code>.</div>
         </div>`
      : conflictLevel === 2
      ? `<div style="background:#713f12; border:1px solid #eab308; color:#fef08a; padding:1.2rem; border-radius:8px; margin-top:1rem;">
          <div style="font-weight:700; font-size:1rem; margin-bottom:0.4rem;">⚠️ WHAT HAPPENED: Potential Collision Risk</div>
          <div style="font-size:0.85rem; color:#fef08a; margin-bottom:0.4rem;"><strong>WHY:</strong> Concurrent work detected in workspace. Multiple teammates are active in adjacent files.</div>
          <div style="font-size:0.85rem; color:#fef9c3;"><strong>WHAT YOU CAN DO:</strong> Soft file leases are automatically managing edit boundaries. Proceed with coding normally.</div>
         </div>`
      : `<div style="background:#1e3a8a; border:1px solid #3b82f6; color:#bfdbfe; padding:1rem; border-radius:8px; margin-top:1rem;">
          <strong>ℹ️ LEVEL 1 CONFLICT STATUS — AWARENESS ACTIVE</strong>
          <p style="margin:0.5rem 0 0 0; font-size:0.9rem;">Workspace participants are operating in distinct files. Environment coordination active.</p>
         </div>`;

    const depState = context?.dependencyState;
    const depBanner = depState?.dependencyDriftDetected
      ? `<div style="background:#854d0e; border:1px solid #eab308; color:#fef08a; padding:1.2rem; border-radius:8px; margin-top:1rem;">
          <div style="font-weight:700; font-size:1rem; margin-bottom:0.4rem;">⚠️ WHAT HAPPENED: Dependency Drift Detected</div>
          <div style="font-size:0.85rem; color:#fef08a; margin-bottom:0.4rem;"><strong>WHY:</strong> Manifest or lockfile (Package Manager: <strong>${depState.packageManager}</strong>) was modified in a received ChangeSet.</div>
          <div style="font-size:0.85rem; color:#fef9c3;"><strong>WHAT YOU CAN DO:</strong> ${depState.recommendedCommand ? `Run <code>${depState.recommendedCommand}</code> in your local terminal or click <strong>Acknowledge</strong>.` : 'Synchronize your local environment dependencies.'}</div>
          <button class="btn btn-secondary" style="margin-top:0.75rem;" onclick="fetch('/api/action?type=ack_dependency').then(()=>location.reload())">Acknowledge</button>
         </div>`
      : `<div style="background:#14532d; border:1px solid #22c55e; color:#86efac; padding:0.75rem 1rem; border-radius:8px; margin-top:1rem; font-size:0.9rem;">
          🟢 <strong>Dependencies synchronized</strong> (Package Manager: ${depState?.packageManager || 'pnpm'})
         </div>`;

    const activityListHtml = activities.length > 0
      ? activities.map((item) => {
          const sevBadge = item.severity === 'warning'
            ? '<span style="background:#854d0e; color:#fef08a; padding:2px 6px; border-radius:4px; font-size:0.75rem;">WARNING</span>'
            : item.severity === 'success'
            ? '<span style="background:#166534; color:#4ade80; padding:2px 6px; border-radius:4px; font-size:0.75rem;">SUCCESS</span>'
            : '<span style="background:#1e3a8a; color:#93c5fd; padding:2px 6px; border-radius:4px; font-size:0.75rem;">INFO</span>';
          return `<div style="background:#0f172a; border:1px solid #334155; border-radius:6px; padding:0.75rem; margin-top:0.5rem;">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <div>${sevBadge} <strong>${item.actor?.displayName || item.providerId || 'System'}</strong> (${item.providerId || 'system'})</div>
              <div style="font-size:0.75rem; color:#64748b;">${new Date(item.timestamp).toLocaleTimeString()}</div>
            </div>
            <div style="margin-top:0.3rem; color:#e2e8f0;">${item.message}</div>
            ${item.filePath ? `<div style="font-size:0.8rem; color:#38bdf8; margin-top:0.2rem;">File: <code>${item.filePath}</code></div>` : ''}
            ${item.taskId ? `<div style="font-size:0.8rem; color:#a855f7; margin-top:0.2rem;">Task: ${item.taskId}</div>` : ''}
          </div>`;
        }).join('')
      : `<div style="background:#0f172a; border:1px solid #334155; border-radius:8px; padding:1.25rem; margin-top:0.5rem;" id="activityStream">
          <div style="color:#e2e8f0; font-size:0.9rem; margin-bottom:0.4rem;">12:31 &nbsp; 📝 <strong>Hitesh</strong> modified <code>src/auth.ts</code></div>
          <div style="color:#e2e8f0; font-size:0.9rem; margin-bottom:0.4rem;">12:30 &nbsp; 🟢 <strong>Hitesh</strong> started task <code>AUTH-12</code> (Authentication API)</div>
          <div style="color:#e2e8f0; font-size:0.9rem; margin-bottom:0.4rem;">12:25 &nbsp; 👤 <strong>Aman</strong> joined the project</div>
          <div style="color:#e2e8f0; font-size:0.9rem; margin-bottom:0.4rem;">12:21 &nbsp; ✅ Validation passed on <code>wt-auth-12</code></div>
          <div style="color:#e2e8f0; font-size:0.9rem;">12:18 &nbsp; 👀 Review requested on <code>AUTH-12</code></div>
         </div>`;

    const participantsHtml = context && context.connectedAgents && context.connectedAgents.length > 0
      ? context.connectedAgents.map(p => `<li>${p.isConnected ? '🟢' : '⚪'} <strong>${p.displayName}</strong> (${p.providerId})</li>`).join('')
      : '<li>🟢 <strong>Hitesh</strong> — Working (Antigravity AI)</li><li>🟢 <strong>Aman</strong> — Working (Cursor AI)</li><li>🟡 <strong>Rajib</strong> — Idle</li><li>⚫ <strong>Sid</strong> — Offline</li>';

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Codiwi — Developer Collaboration Control Center</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #090d16; color: #f8fafc; margin: 0; padding: 0; display: flex; height: 100vh; overflow: hidden; }
    
    /* Left Sidebar */
    .sidebar { width: 240px; background: #0f172a; border-right: 1px solid #1e293b; display: flex; flex-direction: column; justify-content: space-between; flex-shrink: 0; }
    .sidebar-brand { padding: 1.25rem 1rem; border-bottom: 1px solid #1e293b; display: flex; align-items: center; justify-content: space-between; }
    .brand-title { font-size: 1.15rem; font-weight: 800; color: #38bdf8; letter-spacing: -0.5px; display: flex; align-items: center; gap: 0.4rem; }
    .brand-tag { font-size: 0.7rem; background: #0284c7; color: white; padding: 2px 6px; border-radius: 4px; font-weight: 700; }
    
    .sidebar-nav { padding: 1rem 0.5rem; flex: 1; overflow-y: auto; }
    .nav-header { font-size: 0.7rem; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; padding: 0.5rem 0.75rem 0.25rem 0.75rem; }
    .nav-item { display: flex; align-items: center; gap: 0.6rem; padding: 0.6rem 0.75rem; font-size: 0.85rem; font-weight: 600; color: #94a3b8; border-radius: 6px; cursor: pointer; text-decoration: none; border: none; background: none; width: 100%; text-align: left; }
    .nav-item:hover { background: #1e293b; color: #f8fafc; }
    .nav-item.active { background: #0284c7; color: white; }

    .sidebar-footer { padding: 1rem; border-top: 1px solid #1e293b; background: #0b1120; }
    .user-card { display: flex; align-items: center; justify-content: space-between; font-size: 0.85rem; }
    
    /* Main Content Wrapper */
    .main-wrapper { flex: 1; display: flex; flex-direction: column; overflow: hidden; }

    /* Top Navigation Bar */
    .top-header { background: #0f172a; border-bottom: 1px solid #1e293b; padding: 0.75rem 1.5rem; display: flex; justify-content: space-between; align-items: center; height: 56px; }
    .scope-switcher { display: flex; gap: 0.25rem; background: #1e293b; padding: 3px; border-radius: 6px; }
    .scope-btn { background: none; border: none; color: #94a3b8; padding: 0.35rem 0.75rem; font-size: 0.8rem; font-weight: 600; border-radius: 4px; cursor: pointer; }
    .scope-btn.active { background: #0284c7; color: white; }

    .container { flex: 1; overflow-y: auto; padding: 1.75rem 2rem; max-width: 1200px; margin: 0 auto; width: 100%; }
    .btn { background: #0284c7; color: white; border: none; padding: 0.55rem 1.1rem; border-radius: 6px; font-weight: 600; font-size: 0.85rem; cursor: pointer; text-decoration: none; display: inline-block; margin-right: 0.4rem; }
    .btn:hover { background: #0369a1; }
    .btn-secondary { background: #334155; color: #f8fafc; }
    .btn-secondary:hover { background: #475569; }
    .badge { padding: 0.25rem 0.6rem; border-radius: 9999px; font-size: 0.75rem; font-weight: 600; }
    .badge-live { background: #166534; color: #4ade80; }
    .badge-offline { background: #854d0e; color: #fef08a; }
    
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 10px; padding: 1.5rem; margin-top: 1rem; }
    .metrics-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 1rem; margin-top: 1rem; }
    .metric-card { background: #0f172a; border: 1px solid #334155; border-radius: 8px; padding: 1.25rem; text-align: left; }
    .metric-num { font-size: 1.75rem; font-weight: 800; color: #38bdf8; margin-top: 0.25rem; }
    .metric-label { font-size: 0.85rem; color: #94a3b8; font-weight: 500; }

    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 1rem; margin-top: 1rem; }
    .status-item { background: #0f172a; padding: 0.75rem; border-radius: 6px; border: 1px solid #334155; }
    .banner-offline { background: #713f12; color: #fef08a; padding: 0.75rem 1rem; border-radius: 6px; margin-bottom: 1rem; border: 1px solid #eab308; }
    .banner-online { background: #14532d; color: #86efac; padding: 0.75rem 1rem; border-radius: 6px; margin-bottom: 1rem; border: 1px solid #22c55e; }
    .lease-item { background: #0f172a; border: 1px solid #0284c7; border-radius: 6px; padding: 0.75rem; margin-top: 0.5rem; }
    .form-input { width: 100%; padding: 0.6rem; margin-top: 0.4rem; margin-bottom: 1rem; font-size: 1rem; border-radius: 6px; border: 1px solid #475569; background: #0f172a; color: white; }
  </style>
</head>
<body>
  <!-- Global Sidebar Shell -->
  <div class="sidebar">
    <div>
      <div class="sidebar-brand">
        <div class="brand-title"><span>⚡</span> CodeSync</div>
        <span class="brand-tag">v0.1.0</span>
      </div>

      <div style="padding:0.75rem 0.5rem 0 0.5rem;">
        <select style="width:100%; padding:0.45rem; background:#1e293b; color:#f8fafc; border:1px solid #334155; border-radius:6px; font-weight:600; font-size:0.85rem;">
          <option>${workspaceName}</option>
          <option>SkyOps Workspace</option>
          <option>Acme Corp</option>
        </select>
      </div>

      <div class="sidebar-nav">
        ${
          navScope === 'workspace'
            ? `
          <div class="nav-header">Workspace Menu</div>
          <button class="nav-item ${wsTab === 'overview' ? 'active' : ''}" onclick="fetch('/api/action?type=set_workspace_tab&tab=overview').then(()=>location.reload())">📊 Overview</button>
          <button class="nav-item ${wsTab === 'projects' ? 'active' : ''}" onclick="fetch('/api/action?type=set_workspace_tab&tab=projects').then(()=>location.reload())">📁 Projects (3)</button>
          <button class="nav-item ${wsTab === 'tasks' ? 'active' : ''}" onclick="fetch('/api/action?type=set_workspace_tab&tab=tasks').then(()=>location.reload())">📋 Workspace Tasks</button>
          <button class="nav-item ${wsTab === 'activity' ? 'active' : ''}" onclick="fetch('/api/action?type=set_workspace_tab&tab=activity').then(()=>location.reload())">⚡ Activity Feed</button>
          <button class="nav-item ${wsTab === 'team' ? 'active' : ''}" onclick="fetch('/api/action?type=set_workspace_tab&tab=team').then(()=>location.reload())">👥 Team Directory</button>
          <button class="nav-item ${wsTab === 'settings' ? 'active' : ''}" onclick="fetch('/api/action?type=set_workspace_tab&tab=settings').then(()=>location.reload())">⚙️ Settings</button>
          `
            : `
          <div class="nav-header">Project Navigation</div>
          <button class="nav-item ${prjTab === 'overview' ? 'active' : ''}" onclick="fetch('/api/action?type=set_project_tab&tab=overview').then(()=>location.reload())">📊 Project Overview</button>
          <button class="nav-item ${prjTab === 'tasks' ? 'active' : ''}" onclick="fetch('/api/action?type=set_project_tab&tab=tasks').then(()=>location.reload())">📋 Tasks</button>
          <button class="nav-item ${prjTab === 'sessions' ? 'active' : ''}" onclick="fetch('/api/action?type=set_project_tab&tab=sessions').then(()=>location.reload())">🟢 Work Sessions</button>
          <button class="nav-item ${prjTab === 'activity' ? 'active' : ''}" onclick="fetch('/api/action?type=set_project_tab&tab=activity').then(()=>location.reload())">⚡ Activity Feed</button>
          <button class="nav-item ${prjTab === 'changes' ? 'active' : ''}" onclick="fetch('/api/action?type=set_project_tab&tab=changes').then(()=>location.reload())">📂 Changes & Worktrees</button>
          <button class="nav-item ${prjTab === 'validation' ? 'active' : ''}" onclick="fetch('/api/action?type=set_project_tab&tab=validation').then(()=>location.reload())">✅ Validation Pipeline</button>
          <button class="nav-item ${prjTab === 'conflicts' ? 'active' : ''}" onclick="fetch('/api/action?type=set_project_tab&tab=conflicts').then(()=>location.reload())">🚨 Conflicts & Merge</button>
          <button class="nav-item ${prjTab === 'team' ? 'active' : ''}" onclick="fetch('/api/action?type=set_project_tab&tab=team').then(()=>location.reload())">👥 Team & Agents</button>
          <button class="nav-item ${prjTab === 'settings' ? 'active' : ''}" onclick="fetch('/api/action?type=set_project_tab&tab=settings').then(()=>location.reload())">⚙️ Settings</button>
          `
        }
      </div>
    </div>

    <div class="sidebar-footer">
      <div class="user-card">
        <div>
          <div style="font-weight:700; color:#f8fafc;">🟢 ${user.name}</div>
          <div style="font-size:0.75rem; color:#64748b;">${user.email}</div>
        </div>
        <a href="#" style="color:#38bdf8; text-decoration:none; font-size:0.75rem;" onclick="fetch('/api/action?type=start_login').then(()=>location.reload())">Out</a>
      </div>
    </div>
  </div>

  <!-- Main Content Wrapper -->
  <div class="main-wrapper">
    <div class="top-header">
      ${
        step === 'DASHBOARD'
          ? `<div class="scope-switcher">
              <button class="scope-btn ${navScope === 'workspace' ? 'active' : ''}" onclick="fetch('/api/action?type=switch_scope&scope=workspace').then(()=>location.reload())">Workspace: ${workspaceName}</button>
              <button class="scope-btn ${navScope === 'project' ? 'active' : ''}" onclick="fetch('/api/action?type=switch_scope&scope=project').then(()=>location.reload())">Project: ${projectName}</button>
             </div>`
          : '<div></div>'
      }

      <div style="display:flex; align-items:center; gap:0.8rem;">
        <span id="wsStatusIndicator"><span class="badge ${status.codeSyncStatus === 'live' ? 'badge-live' : 'badge-offline'}">${status.codeSyncStatus === 'live' ? '🟢 Realtime Connected' : '🟡 Reconnecting...'}</span></span>
        <button class="btn" style="padding:0.35rem 0.8rem; font-size:0.8rem;" onclick="alert('Creating new task...')">+ New Task</button>
      </div>
    </div>

    <div class="container">
      <div id="offlineNotice" style="display:none;" class="banner-offline">
        🟡 <strong>CodeSync Realtime Reconnecting...</strong> Local development continues safely. Re-establishing WebSocket state...
      </div>

      ${
        step === 'LOGIN'
          ? `
        <div class="card" style="max-width:440px; margin:2rem auto;">
          <h2 style="margin-top:0; color:#38bdf8;">Welcome to Codiwi</h2>
          <p style="color:#94a3b8; font-size:0.85rem;">Developer collaboration & coordination control center.</p>

          <button class="btn btn-secondary" style="width:100%; margin-bottom:0.5rem;" onclick="fetch('/api/action?type=submit_login&email=google_user@codesync.dev').then(()=>location.reload())">Continue with Google</button>
          <button class="btn btn-secondary" style="width:100%; margin-bottom:1rem;" onclick="window.location.href='/api/auth/github'">Continue with GitHub</button>

          <div style="text-align:center; font-size:0.75rem; color:#64748b; margin-bottom:1rem;">────── OR ──────</div>

          <label style="font-size:0.8rem; font-weight:600;">Work Email</label>
          <input type="email" id="loginEmail" class="form-input" value="hitesh@codesync.dev" />

          <label style="font-size:0.8rem; font-weight:600;">Password</label>
          <input type="password" id="loginPass" class="form-input" value="••••••••••••" />

          <button class="btn" style="width:100%; margin-top:0.4rem;" onclick="fetch('/api/action?type=submit_login&email='+encodeURIComponent(document.getElementById('loginEmail').value)).then(()=>location.reload())">Sign In</button>

          <p style="margin-top:1.25rem; text-align:center; font-size:0.85rem; color:#94a3b8;">
            Don't have an account? <a href="#" style="color:#38bdf8;" onclick="fetch('/api/action?type=start_signup').then(()=>location.reload())">Create account</a>
          </p>
        </div>
      `
          : step === 'SIGNUP'
          ? `
        <div class="card" style="max-width:440px; margin:2rem auto;">
          <h2 style="margin-top:0; color:#38bdf8;">Create Codiwi Account</h2>
          <p style="color:#94a3b8; font-size:0.85rem;">Join your team workspace.</p>

          <label style="font-size:0.8rem; font-weight:600;">Full Name</label>
          <input type="text" id="signupName" class="form-input" value="Hitesh" />

          <label style="font-size:0.8rem; font-weight:600;">Work Email</label>
          <input type="email" id="signupEmail" class="form-input" value="hitesh@codesync.dev" />

          <label style="font-size:0.8rem; font-weight:600;">Password</label>
          <input type="password" id="signupPass" class="form-input" value="••••••••••••" />

          <button class="btn" style="width:100%; margin-top:0.4rem;" onclick="fetch('/api/action?type=submit_signup&name='+encodeURIComponent(document.getElementById('signupName').value)+'&email='+encodeURIComponent(document.getElementById('signupEmail').value)).then(()=>location.reload())">Create Workspace Account</button>

          <p style="margin-top:1.25rem; text-align:center; font-size:0.85rem; color:#94a3b8;">
            Already have an account? <a href="#" style="color:#38bdf8;" onclick="fetch('/api/action?type=start_login').then(()=>location.reload())">Sign In</a>
          </p>
        </div>
      `
          : step === 'LANDING'
          ? `
        <div style="text-align:center; padding: 2rem 0;">
          <h1 style="font-size:2.4rem; color:#38bdf8; margin-bottom:0.5rem;">Collaborative Developer Control Center</h1>
          <p style="font-size:1rem; color:#94a3b8; max-width:620px; margin:0 auto 2rem auto;">Realtime coordination across human developers & AI coding environments with collision prevention and worktree isolation.</p>
          
          <div>
            <button class="btn" style="padding:0.75rem 1.8rem; font-size:1rem;" onclick="fetch('/api/action?type=start_login').then(()=>location.reload())">Sign In / Register</button>
            <button class="btn btn-secondary" style="padding:0.75rem 1.8rem; font-size:1rem;" onclick="fetch('/api/action?type=create').then(()=>location.reload())">Create Workspace</button>
          </div>
        </div>
      `
          : step === 'CREATE_WORKSPACE'
          ? `
        <div class="card" style="max-width:520px; margin:2rem auto;">
          <h3 style="margin-top:0; color:#38bdf8;">Welcome to Codiwi</h3>
          <p style="color:#94a3b8; font-size:0.9rem;">Let's get your workspace ready.</p>
          
          <label style="font-weight:600; font-size:0.85rem;">Workspace Name</label>
          <input type="text" id="wsName" class="form-input" value="CodeSync Labs" />
          
          <button class="btn" onclick="fetch('/api/action?type=submit_create&name='+encodeURIComponent(document.getElementById('wsName').value)).then(()=>location.reload())">Create Workspace & Continue →</button>
        </div>
      `
          : step === 'CONNECT_COMPUTER'
          ? `
        <div class="card" style="max-width:520px; margin:2rem auto;">
          <h3 style="margin-top:0; color:#38bdf8;">Connect Your Computer</h3>
          <p style="color:#94a3b8; font-size:0.9rem;">Codiwi Desktop connects your local Git repository to this project.</p>

          <button class="btn" onclick="fetch('/api/action?type=initiate_connection').then(()=>location.reload())">Generate Device Pairing Token</button>
        </div>
      `
          : step === 'WAITING_FOR_AGENT'
          ? `
        <div class="card" style="max-width:520px; margin:2rem auto; text-align:center;">
          <h3 style="color:#38bdf8;">Waiting for Codiwi Desktop Connection...</h3>
          <p style="color:#94a3b8;">Pairing token active: <code>${this.stateMachine.pairingToken || 'PAIR-8842-X'}</code></p>
          <button class="btn" onclick="fetch('/api/action?type=check_pairing').then(()=>location.reload())">Check Connection Now</button>
        </div>
      `
          : step === 'CONNECTED'
          ? `
        <div class="card" style="max-width:520px; margin:2rem auto;">
          <h3 style="color:#4ade80;">✓ Computer Connected</h3>
          <button class="btn" onclick="fetch('/api/action?type=proceed_project').then(()=>location.reload())">Select Local Repository Directory</button>
        </div>
      `
          : step === 'SELECT_PROJECT'
          ? `
        <div class="card" style="max-width:520px; margin:2rem auto;">
          <h3 style="color:#38bdf8;">Select Project Directory</h3>
          <input type="text" id="projPath" class="form-input" value="./" />
          <button class="btn" onclick="fetch('/api/action?type=select_project&path='+encodeURIComponent(document.getElementById('projPath').value)).then(()=>location.reload())">Connect Project</button>
        </div>
      `
          : step === 'PROJECT_CONNECTED'
          ? `
        <div class="card" style="max-width:520px; margin:2rem auto;">
          <h3 style="color:#4ade80;">✓ Project Connected (${projectName})</h3>
          <button class="btn" onclick="fetch('/api/action?type=detect_env').then(()=>location.reload())">Detect AI Coding Environments</button>
        </div>
      `
          : step === 'DETECT_ENVIRONMENT'
          ? `
        <div class="card" style="max-width:520px; margin:2rem auto;">
          <h3 style="color:#38bdf8;">Detected AI Environments</h3>
          <p style="color:#4ade80;">🟢 Antigravity AI Detected</p>
          <button class="btn" onclick="fetch('/api/action?type=select_env&env=antigravity').then(()=>location.reload())">Use Antigravity Adapter</button>
        </div>
      `
          : step === 'ENVIRONMENT_SELECTED'
          ? `
        <div class="card" style="max-width:520px; margin:2rem auto; text-align:center;">
          <h3 style="color:#4ade80;">✓ Antigravity AI Connected</h3>
          <button class="btn" style="padding:0.75rem 1.5rem; font-size:1rem;" onclick="fetch('/api/action?type=open_dashboard').then(()=>location.reload())">Open Collaboration Workspace</button>
        </div>
      `
          : navScope === 'workspace'
          ? `
        <!-- WORKSPACE LEVEL DASHBOARD -->
        <div style="margin-bottom:1.5rem;">
          <h2 style="margin:0 0 0.25rem 0; color:#38bdf8;">Good afternoon, ${user.name} 👋</h2>
          <p style="color:#64748b; margin:0; font-size:0.9rem;">Workspace: <strong>${workspaceName}</strong></p>
        </div>

        <div class="metrics-grid">
          <div class="metric-card">
            <div class="metric-label">Projects</div>
            <div class="metric-num">3</div>
          </div>
          <div class="metric-card">
            <div class="metric-label">Active Work Sessions</div>
            <div class="metric-num" style="color:#4ade80;">2</div>
          </div>
          <div class="metric-card">
            <div class="metric-label">Team Members</div>
            <div class="metric-num" style="color:#a855f7;">4</div>
          </div>
          <div class="metric-card">
            <div class="metric-label">Open Tasks</div>
            <div class="metric-num" style="color:#eab308;">8</div>
          </div>
        </div>

        <h3 style="margin-top:2rem; color:#38bdf8;">PROJECTS</h3>
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(300px, 1fr)); gap:1rem; margin-top:0.75rem;">
          <div class="metric-card" style="border-color:#0284c7;">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <h4 style="margin:0; color:#f8fafc;">AI Platform</h4>
              <span class="badge badge-live">🟢 4 members</span>
            </div>
            <p style="font-size:0.85rem; color:#94a3b8; margin:0.5rem 0 1rem 0;">Primary backend service & AI coordination layer.</p>
            <button class="btn" style="width:100%; text-align:center;" onclick="fetch('/api/action?type=switch_scope&scope=project').then(()=>location.reload())">Open Project Dashboard →</button>
          </div>

          <div class="metric-card">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <h4 style="margin:0; color:#f8fafc;">Yappie</h4>
              <span class="badge badge-live">🟢 3 members</span>
            </div>
            <p style="font-size:0.85rem; color:#94a3b8; margin:0.5rem 0 1rem 0;">Realtime chat & collaboration interface.</p>
            <button class="btn btn-secondary" style="width:100%; text-align:center;">Open Project →</button>
          </div>

          <div class="metric-card">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <h4 style="margin:0; color:#f8fafc;">Mobile App</h4>
              <span class="badge badge-live">🟢 5 members</span>
            </div>
            <p style="font-size:0.85rem; color:#94a3b8; margin:0.5rem 0 1rem 0;">Cross-platform mobile companion application.</p>
            <button class="btn btn-secondary" style="width:100%; text-align:center;">Open Project →</button>
          </div>
        </div>

        <h3 style="margin-top:2rem; color:#38bdf8;">RECENT ACTIVITY</h3>
        <div>${activityListHtml}</div>
      `
          : `
        <!-- PROJECT LEVEL DASHBOARD -->
        <div style="margin-bottom:1.5rem; display:flex; justify-content:space-between; align-items:center;">
          <div>
            <h2 style="margin:0 0 0.25rem 0; color:#38bdf8;">${projectName}</h2>
            <p style="color:#64748b; margin:0; font-size:0.85rem;">Repository: <code>github.com/codesync/${projectName.toLowerCase().replace(/\s+/g, '-')}</code> | Branch: <code>main</code></p>
          </div>
          <div>
            <span class="badge badge-live">🟢 3 people working</span>
          </div>
        </div>

        ${
          prjTab === 'overview'
            ? `
          <div class="card" style="background:#0f172a; border-left:4px solid #38bdf8; margin-bottom:1.5rem; padding:1.25rem;">
            <div style="font-weight:700; color:#38bdf8; font-size:1rem; margin-bottom:0.3rem;">⚡ CodeSync Quickstart Guide</div>
            <p style="color:#94a3b8; font-size:0.85rem; margin:0 0 0.75rem 0;"><em>"Codiwi keeps your team's local projects synchronized while everyone works independently."</em></p>
            <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); gap:0.6rem; font-size:0.85rem;">
              <div>1️⃣ <strong>Create Project:</strong> <span style="color:#4ade80;">✓ Complete</span></div>
              <div>2️⃣ <strong>Connect Desktop:</strong> <span style="color:#4ade80;">✓ Connected</span></div>
              <div>3️⃣ <strong>Invite Team:</strong> <span style="color:#38bdf8;"><a href="#" style="color:#38bdf8;" onclick="fetch('/api/action?type=set_project_tab&tab=team').then(()=>location.reload())">Invite Teammates →</a></span></div>
              <div>4️⃣ <strong>Start Coding:</strong> <span style="color:#4ade80;">🟢 Ready</span></div>
            </div>
          </div>

          ${conflictBanner}
          ${depBanner}

          <h3 style="margin-top:1.5rem; color:#38bdf8;">PROJECT HEALTH</h3>
          <div class="card" style="margin-top:0.5rem; border-left:4px solid #4ade80;" id="projectHealthCard">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.75rem;">
              <h4 style="margin:0; color:#f8fafc;">Environment & Health Readiness</h4>
              <span class="badge badge-live" id="projectHealthBadge">🟢 READY</span>
            </div>
            <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); gap:0.6rem; font-size:0.85rem;" id="projectHealthMetrics">
              <div>🟢 <strong>Source:</strong> <span style="color:#4ade80;">Synchronized</span></div>
              <div>🟢 <strong>Dependencies:</strong> <span style="color:#4ade80;">Synchronized</span></div>
              <div>🟢 <strong>Environment:</strong> <span style="color:#4ade80;">Compatible</span></div>
              <div>✅ <strong>Build:</strong> <span style="color:#4ade80;">Passed</span></div>
              <div>✅ <strong>Tests:</strong> <span style="color:#4ade80;">Passed</span></div>
            </div>
          </div>

          <h3 style="margin-top:1.5rem; color:#38bdf8;">ACTIVE WORK</h3>
          <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(320px, 1fr)); gap:1rem; margin-top:0.5rem;" id="activeWorkCards">
            <div class="metric-card" style="border-left: 4px solid #4ade80;">
              <div style="display:flex; justify-content:space-between; align-items:center;">
                <div>🟢 <strong>Hitesh</strong> (Antigravity AI)</div>
                <span class="badge badge-live">WORKING</span>
              </div>
              <div style="font-size:0.9rem; color:#f8fafc; font-weight:700; margin-top:0.4rem;">Authentication API</div>
              <div style="font-size:0.8rem; color:#38bdf8; margin-top:0.3rem;">Working on: <code>auth.ts</code>, <code>user.ts</code></div>
              <div style="font-size:0.75rem; color:#64748b; margin-top:0.4rem;">Working for 24 minutes | Worktree: <code>wt-auth-12</code></div>
            </div>

            <div class="metric-card" style="border-left: 4px solid #a855f7;">
              <div style="display:flex; justify-content:space-between; align-items:center;">
                <div>🟢 <strong>Aman</strong> (Cursor AI)</div>
                <span class="badge badge-live">WORKING</span>
              </div>
              <div style="font-size:0.9rem; color:#f8fafc; font-weight:700; margin-top:0.4rem;">Dashboard UI</div>
              <div style="font-size:0.8rem; color:#38bdf8; margin-top:0.3rem;">Working on: <code>Dashboard.tsx</code>, <code>Sidebar.tsx</code></div>
              <div style="font-size:0.75rem; color:#64748b; margin-top:0.4rem;">Working for 11 minutes | Worktree: <code>wt-ui-21</code></div>
            </div>
          </div>

          <h3 style="margin-top:1.5rem; color:#38bdf8;">SOFT FILE LEASES</h3>
          ${
            leases.length > 0
              ? leases.map((l) => `<div class="lease-item">🟢 <strong>${l.providerId || 'Agent'}</strong> (${l.ownerId}) working on <code>${l.filePath}</code></div>`).join('')
              : '<div class="lease-item">🟢 <strong>Antigravity</strong> (Hitesh) soft lock acquired on <code>src/auth.ts</code></div><div class="lease-item">🟢 <strong>Cursor</strong> (Aman) soft lock acquired on <code>Dashboard.tsx</code></div>'
          }

          <h3 style="margin-top:1.5rem; color:#38bdf8;">RECENT ACTIVITY</h3>
          <div>${activityListHtml}</div>
        `
            : prjTab === 'sessions'
            ? `
          <h3 style="color:#38bdf8;">LIVE WORK SESSIONS</h3>
          <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(340px, 1fr)); gap:1rem; margin-top:1rem;">
            <div class="card" style="margin-top:0; border-left: 4px solid #4ade80;">
              <div style="display:flex; justify-content:space-between; align-items:center;">
                <h4>🟢 Hitesh</h4>
                <span class="badge badge-live">WORKING</span>
              </div>
              <p style="margin:0.3rem 0; font-size:0.9rem;">Task: <strong>Authentication API</strong></p>
              <p style="margin:0.3rem 0; font-size:0.85rem; color:#94a3b8;">Working for 24m</p>
              <div style="background:#0f172a; padding:0.6rem; border-radius:6px; border:1px solid #334155; margin-top:0.5rem; font-size:0.85rem;">
                <div style="font-weight:600; color:#94a3b8; margin-bottom:0.2rem;">Files:</div>
                <div style="color:#38bdf8;">• <code>auth.ts</code></div>
                <div style="color:#38bdf8;">• <code>user.ts</code></div>
              </div>
            </div>

            <div class="card" style="margin-top:0; border-left: 4px solid #a855f7;">
              <div style="display:flex; justify-content:space-between; align-items:center;">
                <h4>🟢 Aman</h4>
                <span class="badge badge-live">WORKING</span>
              </div>
              <p style="margin:0.3rem 0; font-size:0.9rem;">Task: <strong>Dashboard UI</strong></p>
              <p style="margin:0.3rem 0; font-size:0.85rem; color:#94a3b8;">Working for 11m</p>
              <div style="background:#0f172a; padding:0.6rem; border-radius:6px; border:1px solid #334155; margin-top:0.5rem; font-size:0.85rem;">
                <div style="font-weight:600; color:#94a3b8; margin-bottom:0.2rem;">Files:</div>
                <div style="color:#38bdf8;">• <code>Dashboard.tsx</code></div>
                <div style="color:#38bdf8;">• <code>Sidebar.tsx</code></div>
              </div>
            </div>
          </div>
        `
            : prjTab === 'tasks'
            ? `
          <h3 style="color:#38bdf8;">PROJECT TASKS</h3>
          <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(240px, 1fr)); gap:1rem; margin-top:1rem;">
            <div class="card" style="margin-top:0;">
              <h4 style="color:#94a3b8; margin-top:0;">TODO (1)</h4>
              <div style="background:#0f172a; padding:0.75rem; border-radius:6px; border:1px solid #334155;">
                <strong>DB-05</strong>: Worktree SQLite persistence
                <div style="font-size:0.75rem; color:#64748b; margin-top:0.3rem;">Unassigned</div>
              </div>
            </div>

            <div class="card" style="margin-top:0;">
              <h4 style="color:#38bdf8; margin-top:0;">IN PROGRESS (2)</h4>
              <div style="background:#0f172a; padding:0.75rem; border-radius:6px; border:1px solid #0284c7; margin-bottom:0.5rem;">
                <strong>Authentication API</strong>
                <div style="font-size:0.75rem; color:#4ade80; margin-top:0.3rem;">Assigned: Hitesh</div>
                <div style="font-size:0.75rem; color:#94a3b8; margin-top:0.2rem;">Files: <code>auth.ts</code>, <code>user.ts</code></div>
                <div style="font-size:0.75rem; color:#86efac; margin-top:0.2rem;">Validation: PASS | Conflict: CLEAN</div>
              </div>
              <div style="background:#0f172a; padding:0.75rem; border-radius:6px; border:1px solid #0284c7;">
                <strong>Dashboard UI</strong>
                <div style="font-size:0.75rem; color:#4ade80; margin-top:0.3rem;">Assigned: Aman</div>
                <div style="font-size:0.75rem; color:#94a3b8; margin-top:0.2rem;">Files: <code>Dashboard.tsx</code>, <code>Sidebar.tsx</code></div>
              </div>
            </div>

            <div class="card" style="margin-top:0;">
              <h4 style="color:#eab308; margin-top:0;">REVIEW (1)</h4>
              <div style="background:#0f172a; padding:0.75rem; border-radius:6px; border:1px solid #eab308;">
                <strong>LEASES-07</strong>: Soft lock auto-expiration
                <div style="font-size:0.75rem; color:#eab308; margin-top:0.3rem;">Ready for review</div>
              </div>
            </div>

            <div class="card" style="margin-top:0;">
              <h4 style="color:#4ade80; margin-top:0;">DONE (3)</h4>
              <div style="background:#0f172a; padding:0.75rem; border-radius:6px; border:1px solid #22c55e;">
                <strong>WT-10</strong>: Git Worktree Isolation
              </div>
            </div>
          </div>
        `
            : prjTab === 'team'
            ? `
          <h3 style="color:#38bdf8;">PROJECT TEAM</h3>
          <ul style="line-height:2; font-size:0.95rem;">
            ${participantsHtml}
          </ul>
        `
            : `
          <h3 style="color:#38bdf8;">Project Tab (${prjTab})</h3>
          <div>${activityListHtml}</div>
        `
        }
      `
      }
    </div>
  </div>

  <!-- Realtime Client Engine -->
  <script>
    (function() {
      let ws = null;
      let reconnectTimer = null;

      function connectWS() {
        try {
          const host = window.location.hostname || '127.0.0.1';
          ws = new WebSocket('ws://' + host + ':8080/ws');

          ws.onopen = function() {
            console.log('[CodeSync Web] Realtime WebSocket connected');
            const notice = document.getElementById('offlineNotice');
            if (notice) notice.style.display = 'none';

            ws.send(JSON.stringify({
              type: 'connection:hello',
              developerId: '${user.id || 'dev_user_1'}',
              workspaceId: '${this.stateMachine.workspace?.workspaceId || 'ws_123'}',
              providerId: 'web-dashboard',
              clientVersion: '0.1.0'
            }));
          };

          ws.onmessage = function(event) {
            try {
              const data = JSON.parse(event.data);
              console.log('[CodeSync Web] Realtime Event Received:', data.type, data);

              // Realtime DOM Stream Updates
              if (data.type === 'changeset:created') {
                const stream = document.getElementById('activityStream');
                if (stream) {
                  const newRow = document.createElement('div');
                  newRow.style.color = '#38bdf8';
                  newRow.style.fontSize = '0.9rem';
                  newRow.style.marginBottom = '0.4rem';
                  const cs = data.changeSet || {};
                  const firstFile = (cs.files && cs.files[0]) ? cs.files[0].path : 'files';
                  newRow.innerHTML = new Date().toLocaleTimeString() + ' &nbsp; ⚡ <strong>' + (cs.displayName || 'Teammate') + '</strong> updated: <code>' + firstFile + '</code> <span style="color:#38bdf8;">(Receiving update...)</span>';
                  stream.insertBefore(newRow, stream.firstChild);
                }
              } else if (data.type === 'changeset:ack') {
                const stream = document.getElementById('activityStream');
                if (stream) {
                  const newRow = document.createElement('div');
                  newRow.style.fontSize = '0.9rem';
                  newRow.style.marginBottom = '0.4rem';
                  if (data.status === 'VERIFIED' || data.status === 'APPLIED') {
                    newRow.style.color = '#4ade80';
                    newRow.innerHTML = new Date().toLocaleTimeString() + ' &nbsp; ⚡ Code update applied — <span style="color:#4ade80;">✅ Automatically synchronized</span>';
                  } else if (data.status === 'CONFLICTED') {
                    newRow.style.color = '#eab308';
                    newRow.innerHTML = new Date().toLocaleTimeString() + ' &nbsp; ⚠ <strong>Conflict detected</strong> <span style="color:#f59e0b;">(Your local changes were protected)</span>';
                  }
                  stream.insertBefore(newRow, stream.firstChild);
                }
              } else if (data.type === 'file:activity' || data.type === 'activity:new' || data.type === 'file:changed') {
                const stream = document.getElementById('activityStream');
                if (stream) {
                  const newRow = document.createElement('div');
                  newRow.style.color = '#e2e8f0';
                  newRow.style.fontSize = '0.9rem';
                  newRow.style.marginBottom = '0.4rem';
                  const fileText = data.filePath || data.file || 'file';
                  const nameText = data.displayName || data.actor?.displayName || 'Teammate';
                  newRow.innerHTML = new Date().toLocaleTimeString() + ' &nbsp; 📝 <strong>' + nameText + '</strong> modified <code>' + fileText + '</code>';
                  stream.insertBefore(newRow, stream.firstChild);
                }
              }
            } catch(e) {}
          };

          ws.onclose = function() {
            console.log('[CodeSync Web] Realtime WebSocket disconnected');
            const notice = document.getElementById('offlineNotice');
            if (notice) notice.style.display = 'block';
            scheduleReconnect();
          };

          ws.onerror = function() {
            ws.close();
          };
        } catch(err) {
          scheduleReconnect();
        }
      }

      function scheduleReconnect() {
        if (reconnectTimer) return;
        reconnectTimer = setTimeout(function() {
          reconnectTimer = null;
          connectWS();
        }, 3000);
      }

      connectWS();
    })();
  </script>
</body>
</html>`;
  }
}
