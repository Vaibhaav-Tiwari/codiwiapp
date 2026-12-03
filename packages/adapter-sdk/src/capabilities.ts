/**
 * Capability flags exported by a provider adapter.
 * Truthfully describes what local capabilities an AI coding environment adapter supports.
 * Must NEVER assume access to private AI reasoning, tokens, hidden prompts, or session cookies.
 */
export interface AdapterCapabilities {
  canDetectProjectPath: boolean;
  canDeclareTask: boolean;
  canObserveFileActivity: boolean;
  canReceiveProjectContext: boolean;
  canReceiveCollisionWarnings: boolean;
  canReportTaskStatus: boolean;
  canDetectIntent: boolean;
}
