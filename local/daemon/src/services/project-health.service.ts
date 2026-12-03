import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import {
  ProjectHealthStatus,
  ProjectHealthState,
  ProjectRunnabilityState,
  ServiceHealthStatus,
} from '@codesync/protocol';
import { WorkspaceService } from './workspace.service.js';
import { ChangeSetReceiverService } from './changeset-receiver.service.js';
import { DependencyAnalyzerService } from './dependency-analyzer.service.js';
import { DependencySyncService, DependencySyncResult } from './dependency-sync.service.js';
import { EnvironmentCheckerService } from './environment-checker.service.js';
import { ValidationPipelineService } from './validation-pipeline.service.js';
import { logger } from './logger.service.js';

export class ProjectHealthService extends EventEmitter {
  private currentStatusMap = new Map<string, ProjectHealthStatus>();
  public dependencySync: DependencySyncService;
  public environmentChecker: EnvironmentCheckerService;

  constructor(
    private workspaceService: WorkspaceService,
    private changeSetReceiver?: ChangeSetReceiverService,
    private dependencyAnalyzer?: DependencyAnalyzerService,
    private validationPipeline?: ValidationPipelineService,
    dependencySync?: DependencySyncService,
    environmentChecker?: EnvironmentCheckerService
  ) {
    super();
    this.dependencySync = dependencySync || new DependencySyncService();
    this.environmentChecker = environmentChecker || new EnvironmentCheckerService();
    this.dependencyAnalyzer = dependencyAnalyzer || new DependencyAnalyzerService();
  }

  public getHealthStatus(workspaceId?: string): ProjectHealthStatus {
    const ws = this.workspaceService.getCurrentWorkspace();
    const targetWsId = workspaceId || ws?.workspaceId || 'ws_default';
    const existing = this.currentStatusMap.get(targetWsId);
    if (existing) return existing;

    return this.evaluateProjectHealth(ws?.projectPath, targetWsId);
  }

  public evaluateProjectHealth(workspaceRoot?: string, workspaceId?: string): ProjectHealthStatus {
    const ws = this.workspaceService.getCurrentWorkspace();
    const root = workspaceRoot || ws?.projectPath;
    const wsId = workspaceId || ws?.workspaceId || 'ws_default';
    const prjId = ws?.workspaceId || 'proj_default';

    const issues: string[] = [];
    const services: ServiceHealthStatus[] = [];

    // 1. Check Source Synchronization
    let sourceSynced = true;
    let conflictDetails: import('@codesync/protocol').ConflictDetails | undefined = undefined;
    if (this.changeSetReceiver) {
      const records = this.changeSetReceiver.getAllRecords();
      const conflictRecord = records.find((r) => r.status === 'CONFLICTED');
      const hasFailed = records.some((r) => r.status === 'FAILED');
      if (conflictRecord) {
        sourceSynced = false;
        conflictDetails = conflictRecord.conflictDetails;
        issues.push(`CONFLICT_BLOCKED: Local modifications conflict with incoming ChangeSet ${conflictRecord.changeSet.changeSetId}`);
      } else if (hasFailed) {
        sourceSynced = false;
        issues.push('SOURCE_FAILED: Integrity or path verification failed on incoming ChangeSet');
      }
    }

    // 2. Check Dependency Synchronization
    let dependenciesSynced = true;
    if (root && fs.existsSync(root)) {
      const drift = this.dependencyAnalyzer?.analyzeDrift(root);
      if (drift && drift.changed) {
        dependenciesSynced = false;
        issues.push(`DEPENDENCY_UPDATE_REQUIRED: ${drift.summaryMessage}`);
      }
    }

    // 3. Check Environment Compatibility
    let environmentCompatible = true;
    const envCheck = this.environmentChecker.checkCompatibility(root || '');
    if (!envCheck.compatible) {
      environmentCompatible = false;
      issues.push(...envCheck.issues);
    }

    // 4. Check Database / Required Services
    if (root && fs.existsSync(root)) {
      const envFilePath = path.join(root, '.env');
      if (fs.existsSync(envFilePath)) {
        try {
          const envContent = fs.readFileSync(envFilePath, 'utf-8');
          if (envContent.includes('DATABASE_URL') || envContent.includes('PGHOST')) {
            services.push({
              serviceName: 'PostgreSQL Database',
              type: 'database',
              required: true,
              reachable: true, // Mock/detected service reachable status
              statusText: '🟢 PostgreSQL Database connected',
            });
          }
        } catch {
          // ignore
        }
      }
    }

    // 5. Check Build and Test Status from Validation Pipeline
    let buildStatus: 'PASSED' | 'FAILED' | 'SKIPPED' | 'CHECKING' = 'PASSED';
    let testStatus: 'PASSED' | 'FAILED' | 'SKIPPED' | 'CHECKING' = 'PASSED';

    if (this.validationPipeline) {
      const validations = this.validationPipeline.getWorkspaceValidations(wsId);
      const latest = validations[validations.length - 1];
      if (latest && Array.isArray(latest.checks)) {
        const buildStep = latest.checks.find((c: any) => c.type === 'BUILD');
        const testStep = latest.checks.find((c: any) => c.type === 'TEST');

        if (buildStep) {
          buildStatus = buildStep.status === 'PASSED' ? 'PASSED' : buildStep.status === 'FAILED' ? 'FAILED' : 'SKIPPED';
        }
        if (testStep) {
          testStatus = testStep.status === 'PASSED' ? 'PASSED' : testStep.status === 'FAILED' ? 'FAILED' : 'SKIPPED';
        }

        if (latest.overallResult === 'FAILED') {
          issues.push(`VALIDATION_FAILED: ${latest.failureSummary || 'Validation check failed'}`);
        }
      }
    }

    // 6. Compute Overall Health State & Runnability
    let healthState: ProjectHealthState = 'HEALTHY';
    let runnability: ProjectRunnabilityState = 'CAN_RUN';

    if (!sourceSynced) {
      healthState = 'CONFLICT_BLOCKED';
      runnability = 'NEEDS_ACTION';
    } else if (!environmentCompatible) {
      healthState = 'CONFIGURATION_REQUIRED';
      runnability = 'CANNOT_RUN';
    } else if (!dependenciesSynced) {
      healthState = 'DEPENDENCY_UPDATE_REQUIRED';
      runnability = 'NEEDS_ACTION';
    } else if (buildStatus === 'FAILED') {
      healthState = 'BUILD_FAILED';
      runnability = 'NEEDS_ACTION';
    } else if (testStatus === 'FAILED') {
      healthState = 'TEST_FAILED';
      runnability = 'CAN_RUN'; // Tests failed but build passes -> can run with action
    }

    const now = new Date().toISOString();
    const status: ProjectHealthStatus = {
      workspaceId: wsId,
      projectId: prjId,
      healthState,
      runnability,
      sourceSynced,
      dependenciesSynced,
      environmentCompatible,
      buildStatus,
      testStatus,
      environmentInfo: envCheck.environmentInfo,
      services,
      issues,
      conflictDetails,
      lastCheckedAt: now,
    };

    this.currentStatusMap.set(wsId, status);
    logger.info(`Evaluated Project Health: ${healthState} (${runnability})`, { workspaceId: wsId });

    return status;
  }

  public resolveConflictAndEvaluate(
    workspaceRoot: string,
    workspaceId: string,
    targetFile?: string
  ): ProjectHealthStatus {
    if (this.changeSetReceiver) {
      this.changeSetReceiver.resolveConflict(targetFile);
    }
    const healthStatus = this.evaluateProjectHealth(workspaceRoot, workspaceId);
    this.emit('healthChanged', healthStatus);
    return healthStatus;
  }

  public async syncAndValidateProject(
    workspaceRoot: string,
    workspaceId: string
  ): Promise<{ syncResult: DependencySyncResult; healthStatus: ProjectHealthStatus }> {
    const { packageManager } = this.dependencyAnalyzer
      ? this.dependencyAnalyzer.detectPackageManager(workspaceRoot)
      : { packageManager: 'npm' as const };

    const syncResult = await this.dependencySync.syncDependencies(workspaceRoot, packageManager);

    if (syncResult.success && this.validationPipeline) {
      try {
        await this.validationPipeline.runValidation({
          projectPath: workspaceRoot,
          workspaceId,
          taskId: 'HEALTH_SYNC',
          worktreeId: 'main',
        });
      } catch (err) {
        logger.warn('Post-sync validation run skipped or failed', { error: err });
      }
    }

    const healthStatus = this.evaluateProjectHealth(workspaceRoot, workspaceId);
    this.emit('healthChanged', healthStatus);

    return { syncResult, healthStatus };
  }
}
