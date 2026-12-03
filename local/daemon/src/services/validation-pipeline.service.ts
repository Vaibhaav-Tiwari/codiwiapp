import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { EventEmitter } from 'node:events';
import {
  ValidationRun,
  ValidationRunStatus,
  ValidationCheckResult,
  CheckType,
  CheckStatus,
  ValidationPolicy,
  ISO8601Timestamp,
} from '@codesync/protocol';
import { GitWorktreeService } from '@codesync/git-worktree';
import { DependencyAnalyzerService } from './dependency-analyzer.service.js';
import { logger } from './logger.service.js';

const execFileAsync = promisify(execFile);

export class ValidationPipelineService extends EventEmitter {
  private activeValidations = new Map<string, ValidationRun>(); // worktreeId -> ValidationRun
  private latestValidationsByWorktree = new Map<string, ValidationRun>();
  private latestValidationsByWorkspace = new Map<string, ValidationRun[]>();

  constructor(
    private worktreeService: GitWorktreeService,
    private dependencyAnalyzer?: DependencyAnalyzerService
  ) {
    super();
    this.dependencyAnalyzer = dependencyAnalyzer || new DependencyAnalyzerService();
  }

  public isValidationRunning(worktreeId: string): boolean {
    return this.activeValidations.has(worktreeId);
  }

  public getLatestValidation(worktreeId: string): ValidationRun | undefined {
    return this.latestValidationsByWorktree.get(worktreeId);
  }

  public getWorkspaceValidations(workspaceId: string): ValidationRun[] {
    return this.latestValidationsByWorkspace.get(workspaceId) || [];
  }

  /**
   * Sanitizes log outputs to prevent leak of credentials, tokens, or private secrets.
   */
  public sanitizeOutput(output: string): string {
    if (!output) return '';
    let sanitized = output;
    // Redact Bearer tokens
    sanitized = sanitized.replace(/Bearer\s+[a-zA-Z0-9_\-\.]+/gi, 'Bearer [REDACTED]');
    // Redact API keys like sk-... or ak-...
    sanitized = sanitized.replace(/sk-[a-zA-Z0-9]{20,}/g, 'sk-[REDACTED]');
    // Redact AWS access keys
    sanitized = sanitized.replace(/AKIA[0-9A-Z]{16}/g, 'AKIA[REDACTED]');
    // Redact passwords or authorization headers
    sanitized = sanitized.replace(/(password|passwd|auth_token|secret)\s*[:=]\s*[^\s,]+/gi, '$1=[REDACTED]');
    return sanitized;
  }

  /**
   * Truncates output to a bounded string length (max 4000 chars) retaining head and tail.
   */
  public boundOutput(output: string, maxChars: number = 4000): string {
    const sanitized = this.sanitizeOutput(output);
    if (sanitized.length <= maxChars) return sanitized;

    const headChars = Math.floor(maxChars * 0.25);
    const tailChars = Math.floor(maxChars * 0.75);
    const head = sanitized.substring(0, headChars);
    const tail = sanitized.substring(sanitized.length - tailChars);
    return `${head}\n\n... [TRUNCATED ${sanitized.length - maxChars} CHARACTERS FOR SAFETY] ...\n\n${tail}`;
  }

  /**
   * Runs the complete Validation Pipeline against a task's isolated Git worktree.
   * NON-DESTRUCTIVE: Operates strictly inside .codesync/worktrees/<worktreeId>/ cwd.
   */
  public async runValidation(opts: {
    projectPath: string;
    workspaceId: string;
    taskId: string;
    worktreeId: string;
    baseRevision?: string;
    policy?: ValidationPolicy;
  }): Promise<ValidationRun> {
    const { projectPath, workspaceId, taskId, worktreeId } = opts;

    if (this.isValidationRunning(worktreeId)) {
      throw new Error(`VALIDATION_ALREADY_RUNNING: A validation run is already in progress for worktree "${worktreeId}"`);
    }

    let worktreeDir: string;
    try {
      worktreeDir = this.worktreeService.resolveWorktreePath(projectPath, worktreeId);
    } catch (err: any) {
      throw new Error(`Validation failed: ${err.message}`);
    }

    if (!fs.existsSync(worktreeDir)) {
      throw new Error(`MISSING: Worktree directory "${worktreeId}" does not exist on disk.`);
    }

    const validationRunId = `val_${Math.random().toString(36).substring(2, 10)}_${Date.now()}`;
    const startedAt = new Date().toISOString();

    const policy: ValidationPolicy = {
      typecheck: true,
      build: true,
      test: true,
      lint: false,
      failFast: false,
      ...opts.policy,
    };

    const validationRun: ValidationRun = {
      validationRunId,
      workspaceId,
      taskId,
      worktreeId,
      baseRevision: opts.baseRevision || 'HEAD',
      startedAt,
      status: 'RUNNING',
      checks: [],
      overallResult: 'RUNNING',
      policy,
    };

    this.activeValidations.set(worktreeId, validationRun);

    this.emit('started', {
      type: 'validation:started',
      validationId: validationRunId,
      validationRunId,
      workspaceId,
      taskId,
      worktreeId,
      policy,
      timestamp: startedAt,
    });

    const checks: ValidationCheckResult[] = [];
    let hasFailed = false;

    // --- CHECK 1: GIT_STATUS ---
    const check1Start = Date.now();
    this.emitCheckStarted(workspaceId, taskId, worktreeId, validationRunId, 'GIT_STATUS');
    try {
      const gitStatusRes = await this.worktreeService.getWorktreeGitStatusCheck(projectPath, worktreeId);
      validationRun.currentHead = gitStatusRes.currentHead;

      const check1: ValidationCheckResult = {
        checkId: `check_status_${Date.now()}`,
        type: 'GIT_STATUS',
        status: gitStatusRes.worktreeExists ? 'PASSED' : 'FAILED',
        startedAt: new Date(check1Start).toISOString(),
        completedAt: new Date().toISOString(),
        durationMs: Date.now() - check1Start,
        exitCode: 0,
        summary: gitStatusRes.summary,
        outputSummary: `Branch: ${gitStatusRes.currentBranch}\nHEAD: ${gitStatusRes.currentHead}\nDirty Files: ${gitStatusRes.dirtyFileCount}`,
        metadata: {
          dirtyFileCount: gitStatusRes.dirtyFileCount,
          currentHead: gitStatusRes.currentHead,
          currentBranch: gitStatusRes.currentBranch,
        },
      };
      checks.push(check1);
      this.emitCheckCompleted(workspaceId, taskId, worktreeId, validationRunId, check1);

      if (check1.status === 'FAILED') hasFailed = true;
    } catch (err: any) {
      const check1: ValidationCheckResult = {
        checkId: `check_status_${Date.now()}`,
        type: 'GIT_STATUS',
        status: 'ERROR',
        startedAt: new Date(check1Start).toISOString(),
        completedAt: new Date().toISOString(),
        durationMs: Date.now() - check1Start,
        summary: `GIT_STATUS check failed: ${err.message}`,
      };
      checks.push(check1);
      hasFailed = true;
      this.emitCheckCompleted(workspaceId, taskId, worktreeId, validationRunId, check1);
    }

    // --- CHECK 2: GIT_DIFF ---
    if (!hasFailed || !policy.failFast) {
      const check2Start = Date.now();
      this.emitCheckStarted(workspaceId, taskId, worktreeId, validationRunId, 'GIT_DIFF');
      try {
        const gitDiffRes = await this.worktreeService.getWorktreeGitDiffCheck(
          projectPath,
          worktreeId,
          opts.baseRevision
        );

        const check2: ValidationCheckResult = {
          checkId: `check_diff_${Date.now()}`,
          type: 'GIT_DIFF',
          status: 'PASSED',
          startedAt: new Date(check2Start).toISOString(),
          completedAt: new Date().toISOString(),
          durationMs: Date.now() - check2Start,
          exitCode: 0,
          summary: gitDiffRes.summary,
          outputSummary: `Changed files (${gitDiffRes.changedFiles.length}):\n${gitDiffRes.changedFiles.slice(0, 15).join('\n')}`,
          metadata: {
            insertions: gitDiffRes.insertions,
            deletions: gitDiffRes.deletions,
            changedFilesCount: gitDiffRes.changedFiles.length,
          },
        };
        checks.push(check2);
        this.emitCheckCompleted(workspaceId, taskId, worktreeId, validationRunId, check2);
      } catch (err: any) {
        const check2: ValidationCheckResult = {
          checkId: `check_diff_${Date.now()}`,
          type: 'GIT_DIFF',
          status: 'ERROR',
          startedAt: new Date(check2Start).toISOString(),
          completedAt: new Date().toISOString(),
          durationMs: Date.now() - check2Start,
          summary: `GIT_DIFF check failed: ${err.message}`,
        };
        checks.push(check2);
        this.emitCheckCompleted(workspaceId, taskId, worktreeId, validationRunId, check2);
      }
    }

    // --- Discover Package Manager & Scripts ---
    const pkgJsonPath = path.join(worktreeDir, 'package.json');
    let pkgScripts: Record<string, string> = {};
    if (fs.existsSync(pkgJsonPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8'));
        pkgScripts = parsed.scripts || {};
      } catch {
        // invalid package.json
      }
    }

    const depState = this.dependencyAnalyzer
      ? this.dependencyAnalyzer.detectPackageManager(worktreeDir)
      : { packageManager: 'npm' as const };
    const pkgManager = depState.packageManager !== 'unknown' ? depState.packageManager : 'npm';

    const scriptMap: Record<CheckType, string | undefined> = {
      GIT_STATUS: undefined,
      GIT_DIFF: undefined,
      TYPECHECK: pkgScripts['typecheck'] ? 'typecheck' : pkgScripts['type-check'] ? 'type-check' : undefined,
      BUILD: pkgScripts['build'] ? 'build' : undefined,
      TEST: pkgScripts['test'] ? 'test' : undefined,
      LINT: pkgScripts['lint'] ? 'lint' : undefined,
    };

    const scriptChecks: CheckType[] = ['TYPECHECK', 'BUILD', 'TEST', 'LINT'];

    for (const cType of scriptChecks) {
      // Respect fail-fast
      if (hasFailed && policy.failFast) {
        checks.push({
          checkId: `check_${cType.toLowerCase()}_${Date.now()}`,
          type: cType,
          status: 'SKIPPED',
          startedAt: new Date().toISOString(),
          durationMs: 0,
          summary: `Skipped due to failFast policy`,
          skippedReason: `Skipped because a preceding check failed`,
        });
        continue;
      }

      // Check if policy enables this check
      const policyEnabled = policy[cType.toLowerCase() as keyof ValidationPolicy];
      if (policyEnabled === false) {
        checks.push({
          checkId: `check_${cType.toLowerCase()}_${Date.now()}`,
          type: cType,
          status: 'SKIPPED',
          startedAt: new Date().toISOString(),
          durationMs: 0,
          summary: `${cType} check disabled in validation policy`,
          skippedReason: `Check disabled by policy configuration`,
        });
        continue;
      }

      const scriptName = scriptMap[cType];
      if (!scriptName) {
        checks.push({
          checkId: `check_${cType.toLowerCase()}_${Date.now()}`,
          type: cType,
          status: 'SKIPPED',
          startedAt: new Date().toISOString(),
          durationMs: 0,
          summary: `Validation script not configured.`,
          skippedReason: `No "${cType.toLowerCase()}" script declared in package.json`,
        });
        continue;
      }

      // Execute validation script safely with execFile
      const commandName = `${pkgManager} run ${scriptName}`;
      const checkStart = Date.now();
      this.emitCheckStarted(workspaceId, taskId, worktreeId, validationRunId, cType);
      try {
        const isWin = process.platform === 'win32';
        const binCmd = isWin && (pkgManager === 'npm' || pkgManager === 'pnpm' || pkgManager === 'yarn') ? `${pkgManager}.cmd` : pkgManager;
        const timeoutMs = 180_000; // 3 minute timeout

        const { stdout, stderr } = await execFileAsync(binCmd, ['run', scriptName], {
          cwd: worktreeDir,
          timeout: timeoutMs,
          maxBuffer: 10 * 1024 * 1024,
          shell: isWin,
        });

        const combinedOutput = this.boundOutput((stdout || '') + '\n' + (stderr || ''));
        const checkRes: ValidationCheckResult = {
          checkId: `check_${cType.toLowerCase()}_${Date.now()}`,
          type: cType,
          status: 'PASSED',
          startedAt: new Date(checkStart).toISOString(),
          completedAt: new Date().toISOString(),
          durationMs: Date.now() - checkStart,
          exitCode: 0,
          summary: `Validation check ${cType} passed cleanly`,
          outputSummary: combinedOutput,
          commandName,
        };
        checks.push(checkRes);
        this.emitCheckCompleted(workspaceId, taskId, worktreeId, validationRunId, checkRes);
      } catch (err: any) {
        hasFailed = true;
        const isTimeout = err?.killed || err?.signal === 'SIGTERM' || err?.message?.includes('timed out');
        const rawOutput = (err?.stdout || '') + '\n' + (err?.stderr || '') + '\n' + (err?.message || '');
        const combinedOutput = this.boundOutput(rawOutput);

        const checkRes: ValidationCheckResult = {
          checkId: `check_${cType.toLowerCase()}_${Date.now()}`,
          type: cType,
          status: isTimeout ? 'ERROR' : 'FAILED',
          startedAt: new Date(checkStart).toISOString(),
          completedAt: new Date().toISOString(),
          durationMs: Date.now() - checkStart,
          exitCode: typeof err?.code === 'number' ? err.code : 1,
          summary: isTimeout ? `${cType} check timed out after 180s` : `${cType} check failed`,
          outputSummary: combinedOutput,
          commandName,
        };
        checks.push(checkRes);
        this.emitCheckCompleted(workspaceId, taskId, worktreeId, validationRunId, checkRes);
      }
    }

    // --- Calculate Overall Result & Verification Guarantee ---
    const completedAt = new Date().toISOString();
    validationRun.completedAt = completedAt;
    validationRun.checks = checks;

    let overallResult: ValidationRunStatus = 'PASSED';
    let failureSummary: string | undefined = undefined;

    // 1. Check if any executed check failed or errored
    const failedCheck = checks.find((c) => c.status === 'FAILED' || c.status === 'ERROR');
    if (failedCheck) {
      overallResult = 'FAILED';
      failureSummary = `${failedCheck.type} failed: ${failedCheck.summary}`;
    }

    // 2. Strict Verification Guarantee: If policy explicitly required a check (e.g. test: true) but it was SKIPPED due to missing script, do NOT falsely pass!
    if (overallResult === 'PASSED') {
      const requiredChecks: CheckType[] = [];
      if (policy.typecheck) requiredChecks.push('TYPECHECK');
      if (policy.build) requiredChecks.push('BUILD');
      if (policy.test) requiredChecks.push('TEST');

      for (const reqType of requiredChecks) {
        const check = checks.find((c) => c.type === reqType);
        if (!check || check.status === 'SKIPPED') {
          overallResult = 'FAILED';
          failureSummary = `Required check "${reqType}" was not performed: ${check?.skippedReason || 'script not configured'}`;
          break;
        }
      }
    }

    validationRun.status = overallResult;
    validationRun.overallResult = overallResult;
    validationRun.failureSummary = failureSummary;

    // Cleanup active status and record latest
    this.activeValidations.delete(worktreeId);
    this.latestValidationsByWorktree.set(worktreeId, validationRun);

    let list = this.latestValidationsByWorkspace.get(workspaceId);
    if (!list) {
      list = [];
      this.latestValidationsByWorkspace.set(workspaceId, list);
    }
    list.unshift(validationRun);
    if (list.length > 20) list.pop();

    logger.info('Validation run completed', {
      validationRunId,
      worktreeId,
      overallResult,
      failureSummary,
    });

    this.emit('completed', {
      type: 'validation:completed',
      validationId: validationRunId,
      validationRunId,
      workspaceId,
      taskId,
      worktreeId,
      overallStatus: overallResult,
      checks,
      failureSummary,
      timestamp: completedAt,
    });

    return validationRun;
  }

  private emitCheckStarted(
    workspaceId: string,
    taskId: string,
    worktreeId: string,
    validationRunId: string,
    checkType: CheckType
  ): void {
    this.emit('checkStarted', {
      type: 'validation:check:started',
      workspaceId,
      taskId,
      worktreeId,
      validationRunId,
      checkType,
      timestamp: new Date().toISOString(),
    });
  }

  private emitCheckCompleted(
    workspaceId: string,
    taskId: string,
    worktreeId: string,
    validationRunId: string,
    check: ValidationCheckResult
  ): void {
    this.emit('checkCompleted', {
      type: 'validation:check:completed',
      workspaceId,
      taskId,
      worktreeId,
      validationRunId,
      check,
      timestamp: new Date().toISOString(),
    });
  }
}
