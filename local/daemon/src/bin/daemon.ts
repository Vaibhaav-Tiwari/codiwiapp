#!/usr/bin/env node
import { CodeSyncDaemon } from '../daemon.js';

async function main() {
  const daemon = new CodeSyncDaemon();
  await daemon.start();
}

main().catch((err) => {
  console.error('Fatal CodeSync Daemon error:', err);
  process.exit(1);
});
