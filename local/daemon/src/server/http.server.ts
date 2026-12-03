import http, { IncomingMessage, ServerResponse, Server } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { WorkspaceService } from '../services/workspace.service.js';
import { WatcherService } from '../services/watcher.service.js';
import { AdapterRegistry } from '../services/adapter-registry.js';
import { DaemonPairingService } from '../services/pairing.service.js';
import { DaemonLeaseService } from '../services/lease.service.js';
import { GitWorktreeService } from '@codesync/git-worktree';
import { ValidationPipelineService } from '../services/validation-pipeline.service.js';
import { CodingSessionService } from '../services/session.service.js';
import { ChangeSetBuilderService } from '../services/changeset-builder.service.js';
import { ChangeSetReceiverService } from '../services/changeset-receiver.service.js';
import { logger } from '../services/logger.service.js';
import { ProjectMetadata } from '@codesync/protocol';

export interface HttpServerConfig {
  host: string;
  port: number;
}

import { ConflictAnalysisService } from '../services/conflict-analysis.service.js';

import { ProjectHealthService } from '../services/project-health.service.js';

export class HttpServer {
  private server: Server | null = null;
  private pairingService: DaemonPairingService;
  private leaseService: DaemonLeaseService;
  private worktreeService: GitWorktreeService;
  private validationPipelineService: ValidationPipelineService;
  private conflictAnalysisService: ConflictAnalysisService;
  private sessionService: CodingSessionService;
  private changeSetBuilder: ChangeSetBuilderService;
  private changeSetReceiver: ChangeSetReceiverService;
  private projectHealthService: ProjectHealthService;

  constructor(
    private config: HttpServerConfig,
    private workspaceService: WorkspaceService,
    private watcherService: WatcherService,
    private adapterRegistry: AdapterRegistry,
    pairingService?: DaemonPairingService,
    leaseService?: DaemonLeaseService,
    worktreeService?: GitWorktreeService,
    validationPipelineService?: ValidationPipelineService,
    conflictAnalysisService?: ConflictAnalysisService,
    sessionService?: CodingSessionService,
    changeSetBuilder?: ChangeSetBuilderService,
    changeSetReceiver?: ChangeSetReceiverService,
    projectHealthService?: ProjectHealthService
  ) {
    this.pairingService = pairingService || new DaemonPairingService();
    this.leaseService =
      leaseService || new DaemonLeaseService(this.pairingService, this.workspaceService);
    this.worktreeService = worktreeService || new GitWorktreeService();
    this.validationPipelineService =
      validationPipelineService ||
      new ValidationPipelineService(this.worktreeService, this.watcherService.dependencyAnalyzer);
    this.conflictAnalysisService =
      conflictAnalysisService ||
      new ConflictAnalysisService(this.worktreeService, this.watcherService.dependencyAnalyzer);
    this.sessionService = sessionService || new CodingSessionService();
    this.changeSetBuilder = changeSetBuilder || new ChangeSetBuilderService(this.watcherService);
    this.changeSetReceiver = changeSetReceiver || new ChangeSetReceiverService();
    this.projectHealthService =
      projectHealthService ||
      new ProjectHealthService(
        this.workspaceService,
        this.changeSetReceiver,
        this.watcherService.dependencyAnalyzer,
        this.validationPipelineService
      );
  }

  public getProjectHealthService(): ProjectHealthService {
    return this.projectHealthService;
  }

  public getConflictAnalysisService(): ConflictAnalysisService {
    return this.conflictAnalysisService;
  }

  public getValidationPipelineService(): ValidationPipelineService {
    return this.validationPipelineService;
  }

  public getWorktreeService(): GitWorktreeService {
    return this.worktreeService;
  }

  public getPairingService(): DaemonPairingService {
    return this.pairingService;
  }

  public getLeaseService(): DaemonLeaseService {
    return this.leaseService;
  }

  public getSessionService(): CodingSessionService {
    return this.sessionService;
  }

  public getChangeSetReceiverService(): ChangeSetReceiverService {
    return this.changeSetReceiver;
  }

  public getChangeSetBuilderService(): ChangeSetBuilderService {
    return this.changeSetBuilder;
  }

  private boundPort: number = 0;

  public getPort(): number {
    return this.boundPort || this.config.port;
  }

  public async start(): Promise<void> {
    if (this.server) return;

    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => this.handleRequest(req, res));

      this.server.on('error', (err) => {
        logger.error('HTTP server error', err);
        reject(err);
      });

      // Bind strictly to loopback interface (127.0.0.1)
      this.server.listen(this.config.port, this.config.host, () => {
        const addr = this.server?.address();
        if (addr && typeof addr === 'object') {
          this.boundPort = addr.port;
        }
        logger.info(`Daemon HTTP server listening strictly on http://${this.config.host}:${this.getPort()}`);
        resolve();
      });
    });
  }

  public async stop(): Promise<void> {
    if (!this.server) return;

    return new Promise((resolve) => {
      this.server!.close(() => {
        logger.info('Daemon HTTP server stopped');
        this.server = null;
        resolve();
      });
    });
  }

  private handleRequest(req: IncomingMessage, res: ServerResponse): void {
    // Enable CORS for localhost / browser onboarding UI
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    // Security check: Accept strictly loopback Host headers
    const hostHeader = req.headers.host || '';
    if (
      !hostHeader.includes('127.0.0.1') &&
      !hostHeader.includes('localhost') &&
      !hostHeader.includes(`:${this.config.port}`)
    ) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Forbidden: Request must originate from local loopback interface' }));
      return;
    }

    const reqUrl = req.url || '/';
    const method = req.method || 'GET';
    const parsedUrl = new URL(reqUrl, `http://${this.config.host}:${this.config.port}`);
    const pathname = parsedUrl.pathname;

    if (method === 'GET' && pathname === '/health') {
      this.sendJson(res, 200, { status: 'ok' });
      return;
    }

    if (method === 'GET' && pathname === '/info') {
      const activeAdapters = this.adapterRegistry.getAdapters().map((a) => a.providerId);
      this.sendJson(res, 200, {
        name: 'codesync-daemon',
        version: '0.1.0',
        protocolVersion: '0.1.0',
        status: 'running',
        activeAdapters,
        machineId: this.pairingService.getMachineId(),
      });
      return;
    }

    // --- Pairing Endpoints ---

    if (method === 'GET' && pathname === '/pairing/status') {
      const pairingStatus = this.pairingService.getPairingStatus(false);
      this.sendJson(res, 200, pairingStatus);
      return;
    }

    if (method === 'POST' && pathname === '/pairing/claim') {
      this.parseJsonBody(req, res, async (body) => {
        const { pairingToken, cloudUrl } = body as { pairingToken?: string; cloudUrl?: string };
        if (!pairingToken) {
          this.sendJson(res, 400, { error: 'pairingToken is required' });
          return;
        }

        try {
          const result = await this.pairingService.claimPairingToken(pairingToken, cloudUrl);
          this.sendJson(res, 200, result);
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          this.sendJson(res, 400, { error: msg });
        }
      });
      return;
    }

    // --- Coding Session Endpoints ---

    if (method === 'GET' && pathname === '/sessions/active') {
      const active = this.sessionService.getActiveSessions();
      this.sendJson(res, 200, { sessions: active });
      return;
    }

    if (method === 'POST' && pathname === '/sessions/start') {
      this.parseJsonBody(req, res, async (body) => {
        const { workspaceId, projectId, taskId, taskTitle, userId, displayName, worktreeId } = (body || {}) as any;
        if (!taskId || !userId) {
          this.sendJson(res, 400, { error: 'taskId and userId are required' });
          return;
        }

        const currentWorkspace = this.workspaceService.getCurrentWorkspace();
        const wsId = workspaceId || currentWorkspace?.workspaceId || 'ws_default';
        const prjId = projectId || currentWorkspace?.workspaceId || 'proj_default';

        const session = this.sessionService.startSession({
          workspaceId: wsId,
          projectId: prjId,
          taskId,
          taskTitle: taskTitle || `Task ${taskId}`,
          userId,
          displayName: displayName || userId,
          worktreeId,
        });

        this.sendJson(res, 200, { success: true, session });
      });
      return;
    }

    if (method === 'POST' && pathname === '/sessions/stop') {
      this.parseJsonBody(req, res, async (body) => {
        const { sessionId, taskId } = (body || {}) as any;
        let session = null;
        if (sessionId) {
          session = this.sessionService.stopSession(sessionId);
        } else if (taskId) {
          session = this.sessionService.completeSession(taskId);
        }

        if (!session) {
          this.sendJson(res, 404, { error: 'Session not found or already stopped' });
          return;
        }

        this.sendJson(res, 200, { success: true, session });
      });
      return;
    }

    // --- Code ChangeSet Endpoints ---

    if (method === 'GET' && pathname === '/changesets/received') {
      const records = this.changeSetReceiver.getAllRecords();
      this.sendJson(res, 200, { records });
      return;
    }

    if (method === 'GET' && pathname === '/changesets/latest') {
      const record = this.changeSetReceiver.getLatestRecord();
      this.sendJson(res, 200, { record: record || null });
      return;
    }

    if (method === 'POST' && pathname === '/changesets/trigger-flush') {
      const cs = this.changeSetBuilder.flushBatch();
      this.sendJson(res, 200, { success: true, changeSet: cs });
      return;
    }

    // --- Project Health Endpoints ---

    if (method === 'GET' && pathname === '/health/project') {
      const status = this.projectHealthService.getHealthStatus();
      this.sendJson(res, 200, status);
      return;
    }

    if (method === 'POST' && pathname === '/health/sync') {
      const ws = this.workspaceService.getCurrentWorkspace();
      if (!ws) {
        this.sendJson(res, 400, { error: 'No active workspace' });
        return;
      }
      this.projectHealthService
        .syncAndValidateProject(ws.projectPath, ws.workspaceId)
        .then((result) => this.sendJson(res, 200, result))
        .catch((err: any) => this.sendJson(res, 500, { error: err.message }));
      return;
    }

    if (method === 'POST' && pathname === '/health/resolve-conflict') {
      const ws = this.workspaceService.getCurrentWorkspace();
      if (!ws) {
        this.sendJson(res, 400, { error: 'No active workspace' });
        return;
      }
      this.parseJsonBody(req, res, (body) => {
        const { targetFile } = (body || {}) as { targetFile?: string };
        const status = this.projectHealthService.resolveConflictAndEvaluate(ws.projectPath, ws.workspaceId, targetFile);
        this.sendJson(res, 200, { success: true, health: status });
      });
      return;
    }

    // --- File Lease Endpoints ---

    if (method === 'GET' && pathname === '/leases') {
      const activeLeases = this.leaseService.getActiveWorkspaceLeases();
      this.sendJson(res, 200, { leases: activeLeases });
      return;
    }

    if (method === 'POST' && pathname === '/lease/acquire') {
      this.parseJsonBody(req, res, async (body) => {
        const { filePath, ownerId, ownerType, providerId, taskId, ttlMs } = body as any;
        if (!filePath) {
          this.sendJson(res, 400, { error: 'filePath is required' });
          return;
        }

        try {
          const result = await this.leaseService.acquireLease({
            filePath,
            ownerId,
            ownerType,
            providerId,
            taskId,
            ttlMs,
          });

          if (result.status === 'conflict') {
            this.sendJson(res, 409, result);
          } else {
            this.sendJson(res, 200, result);
          }
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          this.sendJson(res, 400, { error: msg });
        }
      });
      return;
    }

    if (method === 'POST' && pathname === '/lease/heartbeat') {
      this.parseJsonBody(req, res, async (body) => {
        const { leaseId, ownerId } = body as { leaseId?: string; ownerId?: string };
        if (!leaseId) {
          this.sendJson(res, 400, { error: 'leaseId is required' });
          return;
        }

        try {
          const lease = await this.leaseService.heartbeatLease(leaseId, ownerId);
          if (!lease) {
            this.sendJson(res, 440, { error: 'Lease expired or not found' });
            return;
          }
          this.sendJson(res, 200, { success: true, lease });
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          this.sendJson(res, 400, { error: msg });
        }
      });
      return;
    }

    if (method === 'POST' && pathname === '/lease/release') {
      this.parseJsonBody(req, res, async (body) => {
        const { leaseId, ownerId } = body as { leaseId?: string; ownerId?: string };
        if (!leaseId) {
          this.sendJson(res, 400, { error: 'leaseId is required' });
          return;
        }

        try {
          const released = await this.leaseService.releaseLease(leaseId, ownerId);
          this.sendJson(res, 200, { success: released });
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          this.sendJson(res, 400, { error: msg });
        }
      });
      return;
    }

    // --- Validation Pipeline Endpoints ---

    if (method === 'POST' && pathname.startsWith('/worktrees/') && pathname.endsWith('/validate')) {
      const currentWorkspace = this.workspaceService.getCurrentWorkspace();
      if (!currentWorkspace) {
        this.sendJson(res, 400, { error: 'No workspace active' });
        return;
      }

      const parts = pathname.split('/');
      const wtId = parts[2];

      this.parseJsonBody(req, res, async (body) => {
        const { taskId, policy, failFast } = (body || {}) as any;
        const targetTaskId = taskId || wtId.replace('wt-', '');
        const targetPolicy = policy || (typeof failFast === 'boolean' ? { failFast } : undefined);

        try {
          const run = await this.validationPipelineService.runValidation({
            projectPath: currentWorkspace.projectPath,
            workspaceId: currentWorkspace.workspaceId,
            taskId: targetTaskId,
            worktreeId: wtId,
            policy: targetPolicy,
          });

          if (run.overallResult === 'PASSED') {
            this.sessionService.completeSession(targetTaskId);
          }

          this.sendJson(res, 200, run);
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          const statusCode = msg.includes('VALIDATION_ALREADY_RUNNING') ? 409 : 400;
          this.sendJson(res, statusCode, { error: msg });
        }
      });
      return;
    }

    if (method === 'GET' && pathname.startsWith('/worktrees/') && pathname.endsWith('/validation')) {
      const parts = pathname.split('/');
      const wtId = parts[2];
      const run = this.validationPipelineService.getLatestValidation(wtId);
      if (!run) {
        this.sendJson(res, 404, { error: `No validation run found for worktree "${wtId}"` });
      } else {
        this.sendJson(res, 200, run);
      }
      return;
    }

    if (method === 'GET' && pathname.startsWith('/workspaces/') && pathname.endsWith('/validations')) {
      const parts = pathname.split('/');
      const wsId = parts[2];
      const runs = this.validationPipelineService.getWorkspaceValidations(wsId);
      this.sendJson(res, 200, { validations: runs });
      return;
    }

    // --- Conflict Analysis & Merge Readiness Endpoints ---

    if (method === 'POST' && pathname.startsWith('/worktrees/') && pathname.endsWith('/conflict-analysis')) {
      const currentWorkspace = this.workspaceService.getCurrentWorkspace();
      if (!currentWorkspace) {
        this.sendJson(res, 400, { error: 'No workspace active' });
        return;
      }

      const parts = pathname.split('/');
      const wtId = parts[2];

      this.parseJsonBody(req, res, async (body) => {
        const { taskId, targetBranch } = (body || {}) as any;
        const targetTaskId = taskId || wtId.replace('wt-', '');
        const latestValidation = this.validationPipelineService.getLatestValidation(wtId);

        try {
          const analysis = await this.conflictAnalysisService.runConflictAnalysis({
            projectPath: currentWorkspace.projectPath,
            workspaceId: currentWorkspace.workspaceId,
            taskId: targetTaskId,
            worktreeId: wtId,
            targetBranch,
            latestValidation,
          });
          this.sendJson(res, 200, analysis);
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          const statusCode = msg.includes('ANALYSIS_ALREADY_RUNNING') ? 409 : 400;
          this.sendJson(res, statusCode, { error: msg });
        }
      });
      return;
    }

    if (method === 'GET' && pathname.startsWith('/worktrees/') && pathname.endsWith('/conflict-analysis')) {
      const parts = pathname.split('/');
      const wtId = parts[2];
      const analysis = this.conflictAnalysisService.getLatestAnalysis(wtId);
      if (!analysis) {
        this.sendJson(res, 404, { error: `No conflict analysis found for worktree "${wtId}"` });
      } else {
        this.sendJson(res, 200, analysis);
      }
      return;
    }

    if (method === 'GET' && pathname.startsWith('/workspaces/') && pathname.endsWith('/conflict-analyses')) {
      const parts = pathname.split('/');
      const wsId = parts[2];
      const analyses = this.conflictAnalysisService.getWorkspaceAnalyses(wsId);
      this.sendJson(res, 200, { analyses });
      return;
    }

    // --- Git Worktree Isolation & Task Snapshots ---

    if (method === 'POST' && pathname === '/worktrees/create') {
      this.parseJsonBody(req, res, async (body) => {
        const { taskId, worktreeId, branchName, baseRevision } = body as {
          taskId?: string;
          worktreeId?: string;
          branchName?: string;
          baseRevision?: string;
        };

        if (!taskId) {
          this.sendJson(res, 400, { error: 'taskId is required' });
          return;
        }

        const currentWorkspace = this.workspaceService.getCurrentWorkspace();
        if (!currentWorkspace) {
          this.sendJson(res, 400, { error: 'No workspace active' });
          return;
        }

        try {
          const result = await this.worktreeService.createWorktree({
            projectPath: currentWorkspace.projectPath,
            taskId,
            worktreeId,
            branchName,
            baseRevision,
          });
          this.sendJson(res, 200, result);
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          this.sendJson(res, 400, { error: msg });
        }
      });
      return;
    }

    if (method === 'GET' && pathname === '/worktrees') {
      const currentWorkspace = this.workspaceService.getCurrentWorkspace();
      if (!currentWorkspace) {
        this.sendJson(res, 200, { worktrees: [] });
        return;
      }
      this.worktreeService
        .listWorktrees(currentWorkspace.projectPath)
        .then((worktrees: any[]) => this.sendJson(res, 200, { worktrees }))
        .catch((err: any) => this.sendJson(res, 500, { error: err.message }));
      return;
    }

    if (method === 'GET' && pathname.startsWith('/worktrees/')) {
      const currentWorkspace = this.workspaceService.getCurrentWorkspace();
      if (!currentWorkspace) {
        this.sendJson(res, 400, { error: 'No workspace active' });
        return;
      }

      if (pathname.endsWith('/status')) {
        const wtId = pathname.replace('/worktrees/', '').replace('/status', '');
        this.worktreeService
          .getWorktreeStatus(currentWorkspace.projectPath, wtId)
          .then((status: any) => this.sendJson(res, 200, status))
          .catch((err: any) => this.sendJson(res, 400, { error: err.message }));
      } else {
        const wtId = pathname.replace('/worktrees/', '');
        this.worktreeService
          .listWorktrees(currentWorkspace.projectPath)
          .then((list: any[]) => {
            const found = list.find((w: any) => w.worktreeId === wtId);
            if (!found) {
              this.sendJson(res, 404, { error: `Worktree "${wtId}" not found` });
            } else {
              this.sendJson(res, 200, { worktree: found });
            }
          })
          .catch((err: any) => this.sendJson(res, 500, { error: err.message }));
      }
      return;
    }

    if (method === 'DELETE' && pathname.startsWith('/worktrees/')) {
      const currentWorkspace = this.workspaceService.getCurrentWorkspace();
      if (!currentWorkspace) {
        this.sendJson(res, 400, { error: 'No workspace active' });
        return;
      }

      const wtId = pathname.replace('/worktrees/', '');
      const force = parsedUrl.searchParams.get('force') === 'true';

      this.worktreeService
        .removeWorktree({
          projectPath: currentWorkspace.projectPath,
          worktreeId: wtId,
          force,
        })
        .then(() => this.sendJson(res, 200, { success: true }))
        .catch((err: any) => this.sendJson(res, 400, { error: err.message }));
      return;
    }

    // --- Project Detection & Selection Abstraction ---

    if (method === 'GET' && pathname === '/projects/detect') {
      const requestedPath = parsedUrl.searchParams.get('path');
      const currentWorkspace = this.workspaceService.getCurrentWorkspace();
      const targetPath = requestedPath || currentWorkspace?.projectPath || process.cwd();

      const metadata = this.detectProjectMetadata(targetPath);
      this.sendJson(res, 200, metadata);
      return;
    }

    if (method === 'POST' && pathname === '/project/select') {
      this.parseJsonBody(req, res, async (body) => {
        const { projectPath } = body as { projectPath?: string };
        if (!projectPath) {
          this.sendJson(res, 400, { error: 'projectPath is required' });
          return;
        }

        try {
          if (!fs.existsSync(projectPath) || !fs.statSync(projectPath).isDirectory()) {
            this.sendJson(res, 400, { error: `Directory does not exist: ${projectPath}` });
            return;
          }

          const workspace = this.workspaceService.registerWorkspace(projectPath);
          await this.watcherService.startWatching(workspace);

          const metadata = this.detectProjectMetadata(projectPath);
          this.sendJson(res, 200, { success: true, workspace, metadata });
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          this.sendJson(res, 400, { error: msg });
        }
      });
      return;
    }

    // --- Legacy Workspace Endpoints ---

    if (method === 'GET' && pathname === '/workspace') {
      const current = this.workspaceService.getCurrentWorkspace();
      this.sendJson(res, 200, { workspace: current });
      return;
    }

    if (method === 'POST' && pathname === '/workspace') {
      this.parseJsonBody(req, res, async (body) => {
        const { projectPath } = body as { projectPath?: string };
        if (!projectPath) {
          this.sendJson(res, 400, { error: 'projectPath is required' });
          return;
        }

        try {
          const workspace = this.workspaceService.registerWorkspace(projectPath);
          await this.watcherService.startWatching(workspace);
          this.sendJson(res, 200, { success: true, workspace });
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          this.sendJson(res, 400, { error: msg });
        }
      });
      return;
    }

    if (method === 'DELETE' && pathname === '/workspace') {
      this.watcherService.stopWatching();
      this.workspaceService.clearWorkspace();
      this.sendJson(res, 200, { success: true });
      return;
    }

    this.sendJson(res, 404, { error: 'Endpoint not found' });
  }

  private detectProjectMetadata(targetPath: string): ProjectMetadata {
    const resolvedPath = path.resolve(targetPath);
    const projectName = path.basename(resolvedPath) || 'CodeSync Project';
    const gitDetected = fs.existsSync(path.join(resolvedPath, '.git'));
    const environmentsDetected = this.adapterRegistry.getAdapters().map((a) => a.providerId);

    return {
      projectName,
      projectPath: resolvedPath,
      gitDetected,
      environmentsDetected,
      ready: true,
    };
  }

  private sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
    res.writeHead(statusCode, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  }

  private parseJsonBody(
    req: IncomingMessage,
    res: ServerResponse,
    callback: (body: unknown) => void
  ): void {
    let bodyStr = '';
    req.on('data', (chunk) => {
      bodyStr += chunk;
    });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(bodyStr || '{}');
        callback(parsed);
      } catch {
        this.sendJson(res, 400, { error: 'Invalid JSON payload' });
      }
    });
  }
}
