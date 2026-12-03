import path from 'node:path';
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { DaemonConfig, loadDaemonConfig } from './config/index.js';
import { logger } from './services/logger.service.js';
import { WorkspaceService, LocalWorkspace } from './services/workspace.service.js';
import { WatcherService, ObservedFileChange } from './services/watcher.service.js';
import { AdapterRegistry } from './services/adapter-registry.js';
import { CodingSessionService } from './services/session.service.js';
import { ChangeSetBuilderService, MAX_SYNC_FILE_SIZE } from './services/changeset-builder.service.js';
import { ChangeSetReceiverService } from './services/changeset-receiver.service.js';
import { WorkspaceJournal } from './services/workspace-journal.js';
import { resolveWorkspaceFile } from './services/changeset-applier.service.js';
import { BoundedChangeSetQueue } from './services/changeset-queue.service.js';
import { DaemonWsClient, WsClientOptions } from './client/ws-client.js';
import { HttpServer } from './server/http.server.js';
import { CodingEnvironmentAdapter } from '@codesync/adapter-sdk';
import { ChangeSetCreatedEvent, CodeChangeFile, CodeSyncProtocolEvent } from '@codesync/protocol';
import { deriveWorkspaceKey, encryptPayload, decryptPayload, EncryptedEnvelope } from '@codesync/crdt-engine';

export interface CodeSyncDaemonEvents {
  fileChange: (change: ObservedFileChange) => void;
  workspaceRegistered: (workspace: LocalWorkspace) => void;
  workspaceCleared: () => void;
}

import { ProjectHealthService } from './services/project-health.service.js';

export class CodeSyncDaemon extends EventEmitter {
  private config: DaemonConfig;
  public workspaceService: WorkspaceService;
  public watcherService: WatcherService;
  public adapterRegistry: AdapterRegistry;
  public sessionService: CodingSessionService;
  public changeSetBuilder: ChangeSetBuilderService;
  public changeSetReceiver: ChangeSetReceiverService;
  public changeSetQueue: BoundedChangeSetQueue;
  public projectHealthService: ProjectHealthService;
  public httpServer: HttpServer;
  public wsClient: DaemonWsClient | null = null;
  private e2eeKey: Buffer | null = null;
  private isRunning: boolean = false;
  private httpStarted = false;
  private readOnly = false;
  private requireEncryption = false;
  private journal?: WorkspaceJournal;
  private journalError = false;
  private durableRelay = false;
  private outboundInFlight?: { id: string; sentAt: number };
  private replayStarted = 0;
  private lastReplayRequestAt = 0;
  private replayRequested = false;
  private maintenance?: NodeJS.Timeout;
  private failedSnapshots = new Set<string>();
  private signalHandlersInstalled: boolean = false;
  private eventSequence: number = 0;

  constructor(config?: Partial<DaemonConfig>) {
    super();
    this.config = { ...loadDaemonConfig(), ...config };
    this.workspaceService = new WorkspaceService();
    this.watcherService = new WatcherService(this.workspaceService, this.config.debounceMs);
    this.adapterRegistry = new AdapterRegistry();
    this.sessionService = new CodingSessionService();
    this.changeSetBuilder = new ChangeSetBuilderService(this.watcherService, { batchDelayMs: this.config.debounceMs });
    this.changeSetReceiver = new ChangeSetReceiverService();
    this.changeSetQueue = new BoundedChangeSetQueue();

    this.projectHealthService = new ProjectHealthService(
      this.workspaceService,
      this.changeSetReceiver,
      this.watcherService.dependencyAnalyzer
    );

    this.httpServer = new HttpServer(
      { host: this.config.host, port: this.config.port },
      this.workspaceService,
      this.watcherService,
      this.adapterRegistry,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      this.sessionService,
      this.changeSetBuilder,
      this.changeSetReceiver,
      this.projectHealthService
    );

    this.changeSetReceiver.on('changesetProcessed', record => {
      const workspace = this.workspaceService.getCurrentWorkspace();
      if (!workspace) return;
      const paths: string[] = record.appliedFiles || [];
      for (const relative of paths) {
        this.changeSetBuilder.setFileBaseline(relative, path.join(workspace.projectPath, relative), true);
      }
      if (paths.length) {
        if (!record.changeSet.changeSetId.startsWith('github_')) {
          this.journal?.recordApplied(record.changeSet.files, new Set(paths));
        }
        this.emit('filesApplied', record);
      }
    });
    this.setupInternalEventForwarding();
  }

  private setupInternalEventForwarding(): void {
    this.watcherService.on('fileChange', (change: ObservedFileChange) => {
      this.emit('fileChange', change);
      this.sessionService.handleFileChange(change);

      if (this.wsClient && !this.requireEncryption) {
        const activeWs = this.workspaceService.getCurrentWorkspace();
        const eventId = `evt_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
        this.eventSequence++;

        const changeTypeMap: Record<string, 'added' | 'modified' | 'deleted'> = {
          created: 'added',
          modified: 'modified',
          deleted: 'deleted',
          renamed: 'modified',
          dirCreated: 'added',
          dirDeleted: 'deleted',
        };

        this.wsClient.send({
          type: 'file:activity',
          eventId,
          sequence: this.eventSequence,
          workspaceId: activeWs?.workspaceId || this.config.workspaceId || 'ws_default',
          projectId: activeWs?.workspaceId || 'proj_default',
          userId: this.config.developerId || 'dev_local',
          displayName: this.config.developerId || 'Developer',
          filePath: change.filePath,
          changeType: changeTypeMap[change.changeType] || 'modified',
          timestamp: change.timestamp,
        });
      }
    });

    // Wire ChangeSet builder output to WS or offline queue
    this.changeSetBuilder.on('changesetCreated', (event: ChangeSetCreatedEvent) => {
      if (this.readOnly) return;
      if (!this.journal && !this.wsClient) {
        this.changeSetQueue.enqueue(event);
        return;
      }
      this.sendChangeSet(event);
    });

    this.sessionService.on('sessionStarted', (evt) => {
      if (this.wsClient) this.wsClient.send(evt);
    });
    this.sessionService.on('sessionUpdated', (evt) => {
      if (this.wsClient) this.wsClient.send(evt);
    });
    this.sessionService.on('sessionIdle', (evt) => {
      if (this.wsClient) this.wsClient.send(evt);
    });
    this.sessionService.on('sessionCompleted', (evt) => {
      if (this.wsClient) this.wsClient.send(evt);
    });
    this.sessionService.on('sessionStopped', (evt) => {
      if (this.wsClient) this.wsClient.send(evt);
    });
  }

  public async enableWorkspaceJournal(filename: string, workspaceId: string, readOnly: boolean, secret?: string): Promise<void> {
    this.changeSetBuilder.requiresKnownBaseline = true;
    this.journal = await WorkspaceJournal.open(filename);
    this.readOnly = readOnly;
    this.requireEncryption = Boolean(secret);
    this.e2eeKey = deriveWorkspaceKey(secret || process.env.CODESYNC_E2EE_SECRET || workspaceId);
  }

  public async reconcileWorkspaceIndex(entries: AsyncIterable<{ absolute: string; relative: string }>): Promise<void> {
    const journal = this.journal;
    if (!journal) return;
    const previous = journal.readIndex();
    for (const [file, hash] of previous) this.changeSetBuilder.restoreFileBaseline(file, hash);
    const initial = new Map<string, string>();
    const seen = new Set<string>();
    const timestamp = new Date().toISOString();
    const firstScan = !journal.initialized;
    let queued = 0;
    for await (const { absolute, relative } of entries) {
      seen.add(relative);
      try {
        const stat = await fs.lstat(absolute);
        if (!stat.isFile() || stat.size > MAX_SYNC_FILE_SIZE) continue;
        const hash = 'sha256:' + createHash('sha256').update(await fs.readFile(absolute)).digest('hex');
        if (firstScan || this.readOnly) {
          initial.set(relative, hash);
          this.changeSetBuilder.restoreFileBaseline(relative, hash);
        } else if (previous.get(relative) !== hash) {
          this.changeSetBuilder.handleFileChange({
            filePath: relative, changeType: previous.has(relative) ? 'modified' : 'created', timestamp,
          });
          if (++queued % 50 === 0) this.changeSetBuilder.flushBatch();
        }
      } catch (error: any) {
        if (error.code === 'ENOENT') seen.delete(relative);
      }
    }
    if (firstScan || this.readOnly) {
      journal.seedIndex(initial);
    } else {
      const root = this.workspaceService.getCurrentWorkspace()?.projectPath;
      for (const relative of previous.keys()) {
        if (!root || seen.has(relative) || this.watcherService.isIgnored(relative)) continue;
        // A failed directory scan must not turn into a wave of deletions.
        try {
          await fs.lstat(path.join(root, relative));
        } catch (error: any) {
          if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') continue;
          this.changeSetBuilder.handleFileChange({ filePath: relative, changeType: 'deleted', timestamp });
          if (++queued % 50 === 0) this.changeSetBuilder.flushBatch();
        }
      }
    }
    this.changeSetBuilder.flushBatch();
  }

  public applyUpstreamFiles(files: CodeChangeFile[]): boolean {
    const workspace = this.workspaceService.getCurrentWorkspace();
    if (!workspace || this.readOnly || !this.journal) return false;
    const now = new Date().toISOString();
    const event: ChangeSetCreatedEvent = {
      type: 'changeset:created', timestamp: now,
      changeSet: {
        changeSetId: 'github_' + randomUUID(), workspaceId: workspace.workspaceId,
        projectId: workspace.workspaceId, actorId: this.config.developerId!, displayName: 'GitHub',
        deviceId: this.journal.deviceId, createdAt: now, sequence: 0, files,
        totalSizeBytes: files.reduce((bytes, item) => bytes + (item.fileSizeBytes || 0), 0),
      },
    };
    const result = this.changeSetReceiver.processIncomingChangeSet(
      event.changeSet, workspace.workspaceId, workspace.projectPath, this.watcherService,
      (name, contents) => this.saveRecovery(name, contents)
    );
    if (result.type !== 'changeset:ack') return false;
    if (result.status === 'CONFLICTED') return this.changeSetReceiver.hasStoredConflict(result.changeSetId);
    if (result.status !== 'VERIFIED') return false;
    this.sendChangeSet(event);
    return !this.journalError;
  }

  public saveRecovery(file: string, contents: Buffer): void {
    if (!this.journal || !this.e2eeKey) return;
    if (contents.length > 16 * 1024 * 1024) throw new Error('Save a separate copy of this file before replacing it.');
    const hash = createHash('sha256').update(contents).digest('hex');
    this.journal.saveRecovery(file, hash, () => JSON.stringify(encryptPayload(contents, this.e2eeKey!)));
  }

  public recoveryVersions(file: string) {
    return this.journal?.recoveryVersions(file) || [];
  }

  public readRecovery(file: string, version: string): Buffer | undefined {
    const payload = this.journal?.readRecovery(file, version);
    if (payload && this.e2eeKey) return Buffer.from(decryptPayload(JSON.parse(payload), this.e2eeKey));
  }

  public acceptWorkspaceConflict(id: string): boolean {
    const workspace = this.workspaceService.getCurrentWorkspace();
    const record = this.changeSetReceiver.getRecord(id);
    if (!workspace || !record || this.readOnly || record.status !== 'CONFLICTED') return false;
    const githubFiles = id.startsWith('github_') ? record.changeSet.files.filter(file => record.conflictFiles?.includes(file.path)).map(file => {
      const target = resolveWorkspaceFile(workspace.projectPath, file.path);
      let baseHash: string | undefined;
      try { baseHash = 'sha256:' + createHash('sha256').update(readFileSync(target)).digest('hex'); }
      catch (error: any) { if (error.code !== 'ENOENT') throw error; }
      const changeType = file.changeType === 'deleted' ? 'deleted' : baseHash ? 'modified' : 'added';
      return { ...file, changeType, baseHash } as CodeChangeFile;
    }) : [];
    const accepted = this.changeSetReceiver.acceptRemoteConflict(id, workspace.projectPath, this.watcherService,
      (name, contents) => this.saveRecovery(name, contents));
    if (accepted && githubFiles.length > 0) {
      const changeSetId = 'github-resolution_' + randomUUID();
      this.sendChangeSet({ type: 'changeset:created', timestamp: new Date().toISOString(), changeSet: { ...record.changeSet, changeSetId, files: githubFiles } });
    }
    return accepted;
  }

  public needsWorkspaceSnapshot(member: boolean): boolean {
    return Boolean(this.journal && (this.journal.incompleteHistory || (member && !this.journal.hasSnapshot)));
  }

  public getWorkspaceSyncStatus() {
    return {
      ...(this.journal?.status() || { outgoing: 0, incoming: 0, historyGap: false }),
      durableRelay: this.durableRelay,
      storageIssue: this.journalError,
    };
  }

  private sendChangeSet(event: ChangeSetCreatedEvent): void {
    if (this.readOnly || !this.e2eeKey) return;
    try {
      const encryptedFiles = encryptPayload(JSON.stringify(event.changeSet.files), this.e2eeKey);
      const outbound = {
        ...event,
        changeSet: { ...event.changeSet, deviceId: this.journal?.deviceId || event.changeSet.deviceId, files: [], encryptedFiles },
      } as ChangeSetCreatedEvent;
      if (this.journal && !event.changeSet.snapshot) {
        this.journal.enqueue(outbound, event.changeSet.files);
        this.journalError = false;
        this.flushOutgoing();
      } else {
        this.wsClient?.send(outbound);
      }
    } catch (error) {
      this.journalError = true;
      this.emit('syncStorageError', error);
      logger.error('Could not save the outgoing file update', error);
    }
  }

  private flushOutgoing(): void {
    if (!this.wsClient?.isConnected() || this.readOnly || !this.journal) return;
    const now = Date.now();
    if (this.outboundInFlight && now - this.outboundInFlight.sentAt < 6500) return;
    const event = this.journal.nextOutgoing();
    if (!event) return;
    this.outboundInFlight = { id: event.changeSet.changeSetId, sentAt: now };
    this.wsClient.send(event);
  }

  private requestReplay(): void {
    if (!this.durableRelay || !this.journal || !this.wsClient?.isConnected()) return;
    if (this.replayStarted && Date.now() - this.replayStarted < 10000) {
      this.replayRequested = true;
      return;
    }
    this.replayStarted = Date.now();
    this.lastReplayRequestAt = this.replayStarted;
    this.replayRequested = false;
    this.wsClient.send({ type: 'changeset:resume', workspaceId: this.config.workspaceId!, after: this.journal.after });
  }

  private drainIncoming(): void {
    if (!this.journal) return;
    let event = this.journal.nextIncoming();
    while (event && event.revision !== undefined) {
      const result = this.applyIncomingChangeSet(event);
      if (!result || result.type !== 'changeset:ack' || !['VERIFIED', 'APPLIED', 'CONFLICTED'].includes(result.status)) return;
      if (result.status === 'CONFLICTED' && !this.changeSetReceiver.hasStoredConflict(result.changeSetId)) return;
      this.journal.completeIncoming(event.revision);
      event = this.journal.nextIncoming();
    }
  }

  public isE2eeActive(): boolean {
    return Boolean(this.e2eeKey);
  }

  public async connectCloud(options: WsClientOptions, onEvent?: (event: CodeSyncProtocolEvent) => void,
    workspaceSecret?: string
  ): Promise<DaemonWsClient> {
    if (this.wsClient) {
      this.wsClient.disconnect();
    }
    this.readOnly = options.readOnly === true;
    this.config.developerId = options.developerId;
    this.config.workspaceId = options.workspaceId;
    this.requireEncryption = Boolean(workspaceSecret);
    this.e2eeKey ||= deriveWorkspaceKey(workspaceSecret || process.env.CODESYNC_E2EE_SECRET || options.workspaceId);
    this.changeSetBuilder.setActorId(options.developerId);
    this.wsClient = new DaemonWsClient({ ...options, durableSync: Boolean(this.journal && this.requireEncryption) });
    if (this.journal && !this.maintenance) {
      this.maintenance = setInterval(() => {
        try {
          this.flushOutgoing();
          this.drainIncoming();
          if (Date.now() - this.lastReplayRequestAt >= 30000) this.requestReplay();
        } catch (error) {
          this.journalError = true;
          logger.error('Could not advance workspace sync', error);
        }
      }, 4000);
      this.maintenance.unref();
    }

    this.wsClient.onEvent((event: CodeSyncProtocolEvent) => {
      this.handleIncomingCloudEvent(event);
    });

    const client = this.wsClient;
    if (onEvent) client.onEvent(event => {
      if (event.type === 'changeset:created' && !this.changeSetReceiver.getRecord(event.changeSet.changeSetId)) return;
      onEvent(event);
    });
    this.changeSetQueue.flush((event) => this.sendChangeSet(event));
    this.drainIncoming();
    await client.connect();
    return client;
  }

  private handleIncomingCloudEvent(event: CodeSyncProtocolEvent): void {
    if (event.type === 'connection:ack') {
      this.durableRelay = event.durableSync === true;
      this.outboundInFlight = undefined;
      this.replayStarted = 0;
      this.requestReplay();
      this.flushOutgoing();
    } else if (event.type === 'changeset:stored' && this.journal) {
      this.journal.acknowledgeOutgoing(event.changeSetId);
      if (this.outboundInFlight?.id === event.changeSetId) this.outboundInFlight = undefined;
      this.flushOutgoing();
    } else if (event.type === 'changeset:available') {
      this.requestReplay();
    } else if (event.type === 'changeset:replay-end' && this.journal) {
      if (event.oldest && event.oldest > this.journal.after + 1) this.journal.markHistoryGap(event.oldest - 1);
      const again = event.more || this.replayRequested;
      this.replayStarted = 0;
      if (again) this.requestReplay();
    } else if (event.type === 'changeset:ack' && ['VERIFIED', 'APPLIED'].includes(event.status)) {
      if (event.recipientDeviceId === this.journal?.deviceId) {
        this.journal?.recordTeammateReceipt(event.changeSetId);
        if (!this.durableRelay) {
          this.journal?.acknowledgeOutgoing(event.changeSetId);
          if (this.outboundInFlight?.id === event.changeSetId) this.outboundInFlight = undefined;
          this.flushOutgoing();
        }
      }
    } else if (event.type === 'changeset:snapshot-end' && this.journal) {
      if (event.recipientId === this.config.developerId && event.complete && !this.failedSnapshots.delete(event.snapshotId)) {
        this.journal.confirmSnapshot();
      }
    } else if (event.type === 'changeset:created') {
      if (this.journal && Number.isSafeInteger(event.revision) && event.revision! > 0) {
        this.journal.receive(event, event.revision!);
        this.drainIncoming();
      } else {
        const result = this.applyIncomingChangeSet(event);
        const snapshotId = event.changeSet.snapshotId;
        if (snapshotId && (result?.type !== 'changeset:ack' || result.status === 'FAILED')) {
          if (this.failedSnapshots.size >= 128) this.failedSnapshots.clear();
          this.failedSnapshots.add(snapshotId);
        }
      }
    }
  }

  private applyIncomingChangeSet(event: ChangeSetCreatedEvent) {
      const incoming = event.changeSet as any;
      if (this.requireEncryption && !incoming?.encryptedFiles) return;
      if (incoming && incoming.encryptedFiles) {
        if (!this.e2eeKey) {
          logger.warn('Dropped encrypted ChangeSet because workspace E2EE key is not initialized', {
            changeSetId: incoming.changeSetId,
          });
          return;
        }
        try {
          const decryptedBytes = decryptPayload(incoming.encryptedFiles as EncryptedEnvelope, this.e2eeKey);
          incoming.files = JSON.parse(Buffer.from(decryptedBytes).toString('utf-8'));
          delete incoming.encryptedFiles;
        } catch (err) {
          logger.error('Failed to decrypt incoming E2EE ChangeSet (invalid key or tampered payload)', {
            changeSetId: incoming.changeSetId,
            error: err,
          });
          return;
        }
      }

      const activeWs = this.workspaceService.getCurrentWorkspace();
      const ackEvt = this.changeSetReceiver.processIncomingChangeSet(
        event.changeSet,
        activeWs?.workspaceId || this.config.workspaceId,
        activeWs?.projectPath,
        this.watcherService,
        this.journal ? (name, contents) => this.saveRecovery(name, contents) : undefined
      );

      if (this.wsClient) {
        this.wsClient.send(ackEvt);
      }

      // If change was applied cleanly and contains dependency files, auto sync dependencies
      if (
        ackEvt.type === 'changeset:ack' &&
        ackEvt.status === 'VERIFIED' && !this.journal &&
        activeWs?.projectPath
      ) {
        const hasDepFiles = event.changeSet.files.some((f) =>
          this.watcherService.dependencyAnalyzer.isDependencyFile(f.path)
        );

        if (hasDepFiles) {
          logger.info('Incoming ChangeSet contains dependency updates, evaluating project health sync...', {
            changeSetId: event.changeSet.changeSetId,
          });
          this.projectHealthService
            .syncAndValidateProject(activeWs.projectPath, activeWs.workspaceId)
            .then(({ healthStatus }) => {
              if (this.wsClient) {
                this.wsClient.send({
                  type: 'project_health:changed',
                  health: healthStatus,
                  timestamp: new Date().toISOString(),
                });
              }
            })
            .catch((err) => {
              logger.warn('Project health sync failed after ChangeSet apply', { error: err });
            });
        }
      }
      return ackEvt;
  }

  public registerAdapter(adapter: CodingEnvironmentAdapter): void {
    this.adapterRegistry.registerAdapter(adapter);
  }

  public async start(options: { http?: boolean; installSignalHandlers?: boolean } = {}): Promise<void> {
    if (this.isRunning) return;

    logger.info('Initializing CodeSync Local Daemon...', {
      host: this.config.host,
      port: this.config.port,
    });

    if (options.http !== false) {
      await this.httpServer.start();
      this.httpStarted = true;
    }

    if (this.config.workspacePath) {
      try {
        const workspace = this.workspaceService.registerWorkspace(
          this.config.workspacePath,
          this.config.workspaceId
        );
        this.changeSetReceiver.setStorageDir(
          path.join(workspace.projectPath, '.codesync', 'sync', 'incoming')
        );
        this.changeSetBuilder.setActorId(this.config.developerId || 'dev_local');
        await this.watcherService.startWatching(workspace);
        this.changeSetReceiver.recoverPendingChangeSets(workspace.projectPath, this.watcherService, options.http !== false);
        this.emit('workspaceRegistered', workspace);
      } catch (err) {
        logger.error('Failed to auto-register configured workspace', err);
      }
    }

    if (options.installSignalHandlers !== false) this.installSignalHandlers();
    this.isRunning = true;
    logger.info('CodeSync Local Daemon running successfully');
  }

  public async stop(): Promise<void> {
    if (this.maintenance) clearInterval(this.maintenance);
    this.maintenance = undefined;
    this.watcherService.flushPendingChanges();
    this.changeSetBuilder.flushBatch();
    if (this.wsClient) {
      this.wsClient.disconnect();
      this.wsClient = null;
    }
    if (!this.isRunning) { this.journal?.close(); this.journal = undefined; return; }

    logger.info('Stopping CodeSync Local Daemon...');
    this.sessionService.stopAll();
    await this.watcherService.stopWatching();
    this.changeSetBuilder.stop();
    if (this.httpStarted) {
      await this.httpServer.stop();
      this.httpStarted = false;
    }
    this.workspaceService.clearWorkspace();
    this.journal?.close();
    this.journal = undefined;

    this.isRunning = false;
    logger.info('CodeSync Local Daemon stopped cleanly');
  }

  private installSignalHandlers(): void {
    if (this.signalHandlersInstalled) return;

    const shutdown = async (signal: string) => {
      logger.info(`Received ${signal}, initiating graceful daemon shutdown...`);
      await this.stop();
      process.exit(0);
    };

    process.once('SIGINT', () => shutdown('SIGINT'));
    process.once('SIGTERM', () => shutdown('SIGTERM'));

    this.signalHandlersInstalled = true;
  }
}
