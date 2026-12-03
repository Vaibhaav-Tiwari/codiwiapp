export interface DaemonConfig {
  host: string;
  port: number;
  workspacePath?: string;
  workspaceId?: string;
  developerId?: string;
  storageDir?: string;
  debounceMs: number;
}

export function loadDaemonConfig(): DaemonConfig {
  const host = process.env.CODESYNC_LOCAL_HOST || '127.0.0.1';
  const port = process.env.CODESYNC_LOCAL_PORT
    ? parseInt(process.env.CODESYNC_LOCAL_PORT, 10)
    : 7990;
  const debounceMs = process.env.CODESYNC_WATCHER_DEBOUNCE_MS
    ? parseInt(process.env.CODESYNC_WATCHER_DEBOUNCE_MS, 10)
    : 100;

  return {
    host,
    port,
    workspacePath: process.env.CODESYNC_WORKSPACE_PATH,
    workspaceId: process.env.CODESYNC_WORKSPACE_ID,
    developerId: process.env.CODESYNC_DEVELOPER_ID,
    storageDir: process.env.CODESYNC_STORAGE_DIR,
    debounceMs,
  };
}
