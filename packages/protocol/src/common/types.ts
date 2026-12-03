/**
 * Common primitive types used across the CodeSync protocol.
 */

export type ISO8601Timestamp = string;

export type ProviderId =
  | 'antigravity'
  | 'cursor'
  | 'codex'
  | 'claude-code'
  | 'vscode'
  | string;

export type SeverityLevel = 'info' | 'warning' | 'critical';
