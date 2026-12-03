#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { DaemonManagerService } from '../services/daemon-manager.js';
import { DesktopServer } from '../server/desktop.server.js';
import { getPlatformAdapter } from '@codesync/platform';

/**
 * Loads environment variables from project root and AppData config directory
 */
function loadEnvironmentVariables(configDir: string): void {
  const appData = process.env.APPDATA || '';
  const envCandidates = [
    path.join(process.cwd(), '.env'),
    path.join(configDir, '.env'),
    appData ? path.join(appData, 'Codiwi', '.env') : '',
  ].filter(Boolean);

  for (const envPath of envCandidates) {
    if (fs.existsSync(envPath)) {
      try {
        const content = fs.readFileSync(envPath, 'utf-8');
        for (const rawLine of content.split('\n')) {
          const line = rawLine.trim();
          if (!line || line.startsWith('#')) continue;
          const eqIdx = line.indexOf('=');
          if (eqIdx !== -1) {
            const key = line.slice(0, eqIdx).trim();
            const val = line.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
            if (!process.env[key] && val) {
              process.env[key] = val;
            }
          }
        }
      } catch {}
    }
  }
}

async function main(): Promise<void> {
  const platform = getPlatformAdapter();
  const info = platform.getPlatformInfo();
  const configDir = platform.getConfigDir();

  // Load custom environment variables (e.g. GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET)
  loadEnvironmentVariables(configDir);

  console.log(`Starting CodeSync Desktop Foundation on ${info.computerName} (${info.platform})...`);

  const manager = new DaemonManagerService({
    daemonPort: Number(process.env.CODIWI_DAEMON_PORT || 7990),
    cloudPort: Number(process.env.CODIWI_CLOUD_PORT || 8080),
  }, platform);
  const server = new DesktopServer({
    host: '127.0.0.1',
    port: Number(process.env.CODIWI_DESKTOP_PORT || 7995),
    webAppUrl: 'http://127.0.0.1:3000',
  }, manager, undefined, undefined, platform);

  await server.start();
  const port = server.getPort();

  console.log(`CodeSync Desktop running successfully on http://127.0.0.1:${port}`);

  if (process.argv.includes('--open')) {
    console.log(`Opening CodeSync Desktop UI...`);
    await platform.openExternalUrl(`http://127.0.0.1:${port}`);
  }

  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    try { await server.stop(); } finally { process.exit(0); }
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  if (process.env.CODIWI_APP_EXE) {
    process.stdin.setEncoding('utf-8');
    process.stdin.once('end', shutdown);
    process.stdin.resume();
  }
}

main().catch((err) => {
  console.error('Failed to start CodeSync Desktop:', err);
  process.exit(1);
});

