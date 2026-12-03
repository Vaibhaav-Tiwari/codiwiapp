import { EventEmitter } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  ConflictAnalysis,
  ConflictFinding,
  ChangedFile,
  ConflictAnalysisStatus,
  MergeReadiness,
  ValidationRun,
  ConflictAnalysisEvent,
} from '@codesync/protocol';
import { GitWorktreeService } from '@codesync/git-worktree';
import { logger } from './logger.service.js';
import { DependencyAnalyzerService } from './dependency-analyzer.service.js';

const execFileAsync = promisify(execFile);

export interface ConflictAnalysisOptions {
  projectPath: string;
  workspaceId: string;
  taskId: string;
  worktreeId: string;
  targetBranch?: string;
  latestValidation?: ValidationRun;
}

export class ConflictAnalysisService extends EventEmitter {
  private gitWorktreeService: GitWorktreeService;
  private dependencyAnalyzer?: DependencyAnalyzerService;

  private activeAnalyses = new Set<string>();
  private latestAnalysesByWorktree = new Map<string, ConflictAnalysis>();
  private latestAnalysesByWorkspace = new Map<string, ConflictAnalysis[]>();

  constructor(
    gitWorktreeService: GitWorktreeService,
    dependencyAnalyzer?: DependencyAnalyzerService
  ) {
    super();
    this.gitWorktreeService = gitWorktreeService;
    this.dependencyAnalyzer = dependencyAnalyzer;
  }

  public isAnalysisRunning(worktreeId: string): boolean {
    return this.activeAnalyses.has(worktreeId);
  }

  public getLatestAnalysis(worktreeId: string): ConflictAnalysis | undefined {
    return this.latestAnalysesByWorktree.get(worktreeId);
  }

  public getWorkspaceAnalyses(workspaceId: string): ConflictAnalysis[] {
    return this.latestAnalysesByWorkspace.get(workspaceId) || [];
  }

  public async runConflictAnalysis(opts: ConflictAnalysisOptions): Promise<ConflictAnalysis> {
    const { projectPath, workspaceId, taskId, worktreeId, targetBranch, latestValidation } = opts;

    if (this.activeAnalyses.has(worktreeId)) {
      throw new Error(`ANALYSIS_ALREADY_RUNNING: Conflict analysis for worktree "${worktreeId}" is already in progress.`);
    }

    this.activeAnalyses.add(worktreeId);
    const analysisId = `analysis_${Math.random().toString(36).substring(2, 10)}_${Date.now()}`;
    const startTime = new Date().toISOString();

    this.emitStarted(workspaceId, taskId, worktreeId, analysisId);

    try {
      // 1. Resolve Revisions safely
      const targetRef = targetBranch || (await this.gitWorktreeService.getCurrentBranch(projectPath));
      let targetRevision = await this.gitWorktreeService.getCurrentHead(projectPath);
      try {
        const { stdout } = await execFileAsync('git', ['rev-parse', targetRef], { cwd: projectPath });
        if (stdout.trim()) targetRevision = stdout.trim();
      } catch {
        // Fallback to project HEAD
      }

      const worktreeDir = this.gitWorktreeService.resolveWorktreePath(projectPath, worktreeId);
      const currentRevision = await this.gitWorktreeService.getCurrentHead(worktreeDir);

      // Get worktree info for baseRevision, falling back to git merge-base
      const worktreeList = await this.gitWorktreeService.listWorktrees(projectPath);
      const wtMetadata = worktreeList.find((w) => w.worktreeId === worktreeId);
      let baseRevision = wtMetadata?.baseRevision || targetRevision;
      try {
        const { stdout } = await execFileAsync('git', ['merge-base', targetRevision, currentRevision], { cwd: projectPath });
        if (stdout.trim()) baseRevision = stdout.trim();
      } catch {
        // Fallback to metadata baseRevision
      }

      // 2. Extract Changed Files for Task Worktree
      const taskDiff = await this.gitWorktreeService.getWorktreeGitDiffCheck(projectPath, worktreeId, baseRevision);
      const detailedTaskFiles = await this.gitWorktreeService.getRevisionChangedFiles(worktreeDir, baseRevision);

      const changedFiles: ChangedFile[] = detailedTaskFiles.map((f) => ({
        filePath: f.filePath,
        changeType: f.changeType,
        insertions: f.insertions,
        deletions: f.deletions,
        oldFilePath: f.oldFilePath,
      }));

      // Fallback if detailed files is empty but changedFiles exists
      if (changedFiles.length === 0 && taskDiff.changedFiles.length > 0) {
        for (const f of taskDiff.changedFiles) {
          let changeType: 'added' | 'modified' | 'deleted' | 'renamed' = 'modified';
          if (taskDiff.addedFiles.includes(f)) changeType = 'added';
          else if (taskDiff.deletedFiles.includes(f)) changeType = 'deleted';

          changedFiles.push({
            filePath: f,
            changeType,
            insertions: 0,
            deletions: 0,
          });
        }
      }

      // 3. Stale Base Check & Target Branch Changes Analysis
      const isBaseStale = baseRevision !== targetRevision;
      const targetBranchFiles = isBaseStale
        ? await this.gitWorktreeService.getRevisionChangedFiles(projectPath, baseRevision, targetRevision)
        : [];
      const targetChangedFilePaths = new Set(targetBranchFiles.map((f) => f.filePath));

      // 4. Perform Read-Only Merge Tree Analysis
      const mergeTreeRes = await this.gitWorktreeService.performReadonlyMergeTree({
        projectPath,
        baseRevision,
        currentRevision,
        targetRevision,
      });

      // 5. Construct Conflict Findings
      const conflicts: ConflictFinding[] = [];

      // Finding A: Stale Base
      if (isBaseStale) {
        const overlappingPaths = changedFiles
          .map((f) => f.filePath)
          .filter((fPath) => targetChangedFilePaths.has(fPath));

        if (overlappingPaths.length > 0) {
          conflicts.push({
            id: `finding_stale_${Date.now()}_1`,
            type: 'stale_base',
            severity: 'high',
            files: overlappingPaths,
            message: `Task base revision (${baseRevision.substring(0, 7)}) is stale. Target branch has advanced and modified overlapping files.`,
            details: `Target branch "${targetRef}" advanced to ${targetRevision.substring(0, 7)} with changes to ${overlappingPaths.join(', ')}.`,
            recommendation: 'Re-analyze task against current target revision after updating base.',
          });
        } else {
          conflicts.push({
            id: `finding_stale_${Date.now()}_0`,
            type: 'stale_base',
            severity: 'warning',
            files: [],
            message: `Task base revision (${baseRevision.substring(0, 7)}) is behind target branch revision (${targetRevision.substring(0, 7)}).`,
            details: `Target branch advanced by commits, but no overlapping file modifications were detected.`,
            recommendation: 'Target branch has advanced; verify latest changes before merging.',
          });
        }
      }

      // Finding B: File Overlap
      if (isBaseStale) {
        for (const fileObj of changedFiles) {
          if (targetChangedFilePaths.has(fileObj.filePath)) {
            conflicts.push({
              id: `finding_overlap_${Date.now()}_${fileObj.filePath.replace(/[^a-zA-Z0-9]/g, '_')}`,
              type: 'file_overlap',
              severity: mergeTreeRes.conflictingFiles.includes(fileObj.filePath) ? 'blocking' : 'warning',
              files: [fileObj.filePath],
              message: `File "${fileObj.filePath}" was modified by both this task and the target branch.`,
              details: `Task modified ${fileObj.filePath} (+${fileObj.insertions}/-${fileObj.deletions}). Target branch also modified this file after base revision.`,
              recommendation: `Review changes in ${fileObj.filePath} to ensure intent alignment.`,
            });
          }
        }
      }

      // Finding C: Read-only Content Conflicts from merge-tree
      if (mergeTreeRes.hasConflict) {
        for (const cFile of mergeTreeRes.conflictingFiles) {
          const detail = mergeTreeRes.conflictDetails.find((d) => d.file === cFile);
          conflicts.push({
            id: `finding_content_${Date.now()}_${cFile.replace(/[^a-zA-Z0-9]/g, '_')}`,
            type: detail?.type === 'delete_modify' ? 'delete_modify' : 'content_conflict',
            severity: 'blocking',
            files: [cFile],
            message: `Git merge conflict detected in "${cFile}".`,
            details: detail?.rawMessage || `Read-only merge analysis encountered content conflict in ${cFile}.`,
            evidence: mergeTreeRes.rawOutput ? [mergeTreeRes.rawOutput.substring(0, 500)] : undefined,
            recommendation: `Resolve content conflict in ${cFile} using standard developer workflow.`,
          });
        }
      }

      // Finding D: Dependency Conflicts
      const manifestFiles = ['package.json', 'pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'bun.lockb'];
      const taskManifestChanged = changedFiles.some((f) => manifestFiles.includes(f.filePath));
      const targetManifestChanged = targetBranchFiles.some((f) => manifestFiles.includes(f.filePath));

      if (taskManifestChanged && targetManifestChanged) {
        conflicts.push({
          id: `finding_dep_${Date.now()}`,
          type: 'dependency_conflict',
          severity: 'high',
          files: changedFiles.filter((f) => manifestFiles.includes(f.filePath)).map((f) => f.filePath),
          message: `Dependency manifest changes detected in both task and target branch.`,
          details: `Both branches modified package/lockfiles. Dependency drift analysis recommended.`,
          recommendation: `Verify dependency versions and lockfile consistency before proceeding.`,
        });
      }

      // Finding E: API / Schema Contract Risk
      const contractFiles = changedFiles.filter(
        (f) =>
          f.filePath.includes('/api/') ||
          f.filePath.includes('schema.') ||
          f.filePath.endsWith('.proto') ||
          f.filePath.includes('contracts/')
      );
      if (contractFiles.length > 0 && isBaseStale) {
        const targetContractFiles = targetBranchFiles.filter(
          (f) =>
            f.filePath.includes('/api/') ||
            f.filePath.includes('schema.') ||
            f.filePath.endsWith('.proto') ||
            f.filePath.includes('contracts/')
        );

        if (targetContractFiles.length > 0) {
          conflicts.push({
            id: `finding_api_${Date.now()}`,
            type: 'api_contract_risk',
            severity: 'warning',
            files: contractFiles.map((f) => f.filePath),
            message: `API/Schema contract files modified concurrently across branches.`,
            details: `Task modified ${contractFiles.map((f) => f.filePath).join(', ')}. Target branch also modified contract files.`,
            recommendation: `Inspect API/schema definitions to ensure backwards compatibility.`,
          });
        }
      }

      // 6. Validation Freshness Analysis (Step 11 Integration)
      let isValidationFresh = false;
      let validationStatus = 'NONE';
      let failedChecksCount = 0;

      if (latestValidation) {
        validationStatus = latestValidation.overallResult;
        failedChecksCount = latestValidation.checks.filter((c) => c.status === 'FAILED' || c.status === 'ERROR').length;
        const headMatches = latestValidation.currentHead ? latestValidation.currentHead === currentRevision : true;
        isValidationFresh = latestValidation.overallResult === 'PASSED' && headMatches;
      }

      // 7. Determine Merge Readiness Classification
      let mergeReadiness: MergeReadiness = 'merge_ready';
      let overallStatus: ConflictAnalysisStatus = 'clean';
      let summary = 'Conflict analysis complete. Worktree is clean and ready for review/merge.';

      const hasBlockingConflict = conflicts.some((c) => c.severity === 'blocking');
      const hasHighConflict = conflicts.some((c) => c.severity === 'high');

      if (hasBlockingConflict) {
        mergeReadiness = 'conflict_blocked';
        overallStatus = 'conflict';
        summary = `Conflict blocked: Blocking content or merge conflicts detected in ${conflicts.filter((c) => c.severity === 'blocking').length} file(s).`;
      } else if (!isValidationFresh || validationStatus !== 'PASSED') {
        mergeReadiness = 'validation_blocked';
        overallStatus = 'conflict';
        summary = `Validation blocked: Required validation pipeline checks have not passed cleanly or are stale.`;
      } else if (isBaseStale && hasHighConflict) {
        mergeReadiness = 'stale_reanalysis_required';
        overallStatus = 'stale';
        summary = `Stale re-analysis required: Target branch advanced and overlapping modifications exist.`;
      } else if (conflicts.length > 0) {
        mergeReadiness = 'review_required';
        overallStatus = 'clean';
        summary = `Review required: ${conflicts.length} warning/info finding(s) detected. Code is valid but requires human review.`;
      } else {
        mergeReadiness = 'merge_ready';
        overallStatus = 'clean';
        summary = 'Merge ready: No conflicts detected, validation is fresh, and all checks passed.';
      }

      const completedAt = new Date().toISOString();
      const analysis: ConflictAnalysis = {
        analysisId,
        workspaceId,
        taskId,
        worktreeId,
        baseRevision,
        currentRevision,
        targetRevision,
        status: overallStatus,
        conflicts,
        changedFiles,
        validationState: {
          validationRunId: latestValidation?.validationRunId,
          status: validationStatus,
          isFresh: isValidationFresh,
          failedChecksCount,
        },
        mergeReadiness,
        summary,
        analyzedAt: completedAt,
      };

      // Store in memory
      this.latestAnalysesByWorktree.set(worktreeId, analysis);

      let wsList = this.latestAnalysesByWorkspace.get(workspaceId);
      if (!wsList) {
        wsList = [];
        this.latestAnalysesByWorkspace.set(workspaceId, wsList);
      }
      wsList.unshift(analysis);
      if (wsList.length > 20) wsList.pop();

      logger.info('Conflict analysis completed', {
        analysisId,
        worktreeId,
        mergeReadiness,
        conflictsCount: conflicts.length,
      });

      this.emitCompleted(workspaceId, taskId, worktreeId, analysis);

      return analysis;
    } finally {
      this.activeAnalyses.delete(worktreeId);
    }
  }

  private emitStarted(
    workspaceId: string,
    taskId: string,
    worktreeId: string,
    analysisId: string
  ): void {
    this.emit('started', {
      type: 'conflict_analysis:started',
      analysisId,
      workspaceId,
      taskId,
      worktreeId,
      timestamp: new Date().toISOString(),
    });
  }

  private emitCompleted(
    workspaceId: string,
    taskId: string,
    worktreeId: string,
    analysis: ConflictAnalysis
  ): void {
    const blockingCount = analysis.conflicts.filter((c) => c.severity === 'blocking').length;
    this.emit('completed', {
      type: 'conflict_analysis:completed',
      analysisId: analysis.analysisId,
      workspaceId,
      taskId,
      worktreeId,
      mergeReadiness: analysis.mergeReadiness,
      conflictsCount: analysis.conflicts.length,
      blockingConflictsCount: blockingCount,
      summary: analysis.summary,
      timestamp: new Date().toISOString(),
    });

    this.emit('updated', {
      type: 'conflict_analysis:updated',
      analysisId: analysis.analysisId,
      workspaceId,
      taskId,
      worktreeId,
      status: analysis.status,
      mergeReadiness: analysis.mergeReadiness,
      timestamp: new Date().toISOString(),
    });
  }
}
