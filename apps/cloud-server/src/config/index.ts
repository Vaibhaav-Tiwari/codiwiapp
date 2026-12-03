export interface ServerConfig {
  host: string;
  port: number;
}

export function loadServerConfig(): ServerConfig {
  const rawPort = process.env.CODESYNC_CLOUD_PORT || process.env.PORT;
  const host =
    process.env.CODESYNC_CLOUD_HOST ||
    process.env.HOST ||
    (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
  const port = rawPort ? parseInt(rawPort, 10) : 8080;

  return { host, port };
}
