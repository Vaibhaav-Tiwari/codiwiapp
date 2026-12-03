/**
 * @codesync/git-worktree
 * Git Version Control & Worktree Isolation Subsystem.
 * Manages local Git repositories, branch snapshots, isolated worktrees (.codesync/worktrees/),
 * task snapshots, and dirty status checking.
 */

export * from './service.js';
export type {
  GitWorktreeMetadata,
  TaskSnapshot,
  WorktreeStatus,
} from '@codesync/protocol';

export interface WorktreeInfo {
  worktreeId: string;
  taskId: string;
  branchName: string;
  baseBranch: string;
  path: string;
  createdAt: number;
}

export interface MergeConflictDescriptor {
  filePath: string;
  ourContent: string;
  theirContent: string;
  baseContent: string;
  hasConflict: boolean;
}
