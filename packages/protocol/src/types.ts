export type UserRole = 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER';

export interface UserPresence {
  userId: string;
  userName: string;
  userEmail: string;
  avatarUrl?: string;
  activeFile?: string;
  cursorPosition?: { line: number; column: number };
  selection?: { startLine: number; startCol: number; endLine: number; endCol: number };
  currentAgentStatus?: AgentActivity;
  lastSeen: number;
}

export type AgentProvider = 'antigravity' | 'cursor' | 'codex' | 'vscode' | 'other';

export type AgentTaskStatus = 'IDLE' | 'PLANNING' | 'EXECUTING' | 'WAITING_USER_INPUT' | 'COMPLETED' | 'FAILED';

export interface AgentActivity {
  agentId: string;
  provider: AgentProvider;
  status: AgentTaskStatus;
  promptSummary?: string;
  activeTask?: string;
  targetFiles: string[];
  worktreePath?: string;
  branchName?: string;
  startTime: number;
  updatedTime: number;
}

export interface FileChangeDelta {
  filePath: string;
  changeType: 'CREATE' | 'MODIFY' | 'DELETE';
  authorId: string;
  isAiGenerated: boolean;
  agentProvider?: AgentProvider;
  timestamp: number;
}

export interface GitWorktreeInfo {
  worktreeId: string;
  branchName: string;
  baseBranch: string;
  path: string;
  createdByUserId: string;
  associatedAgentTask?: string;
  isMerged: boolean;
  createdAt: number;
}

export interface MergeConflictItem {
  id: string;
  filePath: string;
  ourContent: string;
  theirContent: string;
  baseContent: string;
  ourBranch: string;
  theirBranch: string;
  detectedAt: number;
  status: 'PENDING' | 'RESOLVED';
  resolvedContent?: string;
  resolvedByUserId?: string;
}
