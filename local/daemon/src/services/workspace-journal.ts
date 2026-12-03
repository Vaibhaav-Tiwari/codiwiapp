import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ChangeSetCreatedEvent, CodeChangeFile } from '@codesync/protocol';

export class WorkspaceJournal {
  public readonly deviceId: string;

  private constructor(private db: DatabaseSync) {
    db.exec(
      'PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;' +
      'CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL);' +
      'CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, hash TEXT NOT NULL);' +
      'CREATE TABLE IF NOT EXISTS outbox (position INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, event TEXT NOT NULL);' +
      'CREATE TABLE IF NOT EXISTS inbox (revision INTEGER PRIMARY KEY, event TEXT NOT NULL);' +
      'CREATE TABLE IF NOT EXISTS recovery (position INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, path TEXT NOT NULL, hash TEXT NOT NULL, date TEXT NOT NULL, payload TEXT NOT NULL);' +
      'CREATE INDEX IF NOT EXISTS recovery_by_path ON recovery (path, position DESC);'
    );
    if (!this.get('device')) this.set('device', randomUUID());
    this.deviceId = this.get('device')!;
  }

  public static async open(filename: string): Promise<WorkspaceJournal> {
    const { DatabaseSync } = await import('node:sqlite');
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    return new WorkspaceJournal(new DatabaseSync(filename));
  }

  private get(key: string): string | undefined {
    return this.db.prepare('SELECT value FROM state WHERE key = ?').get(key)?.value as string | undefined;
  }

  private set(key: string, value: string): void {
    this.db.prepare('INSERT INTO state VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  private transaction(action: () => void): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      action();
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  public get initialized(): boolean {
    return this.get('initialized') === '1';
  }

  public get after(): number {
    return Number(this.get('after') || 0);
  }

  public get incompleteHistory(): boolean {
    return this.get('history_gap') === '1';
  }

  public markHistoryGap(after: number): void {
    this.transaction(() => {
      this.set('history_gap', '1');
      if (after > this.after) this.set('after', String(after));
    });
  }

  public get hasSnapshot(): boolean {
    return this.get('snapshot_ready') === '1';
  }

  public confirmSnapshot(): void {
    this.transaction(() => {
      this.set('history_gap', '0');
      this.set('snapshot_ready', '1');
    });
  }

  public readIndex(): Map<string, string> {
    const rows = this.db.prepare('SELECT path, hash FROM files').all() as { path: string; hash: string }[];
    return new Map(rows.map(row => [row.path, row.hash]));
  }

  public seedIndex(hashes: ReadonlyMap<string, string>): void {
    const write = this.db.prepare('INSERT OR IGNORE INTO files VALUES (?, ?)');
    this.transaction(() => {
      for (const [name, hash] of hashes) write.run(name, hash);
      this.set('initialized', '1');
    });
  }

  private updateFiles(files: CodeChangeFile[], applied?: ReadonlySet<string>): void {
    const write = this.db.prepare('INSERT INTO files VALUES (?, ?) ON CONFLICT(path) DO UPDATE SET hash = excluded.hash');
    const remove = this.db.prepare('DELETE FROM files WHERE path = ?');
    for (const file of files) {
      if (applied && !applied.has(file.path)) continue;
      if (file.changeType === 'deleted') remove.run(file.path);
      else if (file.newHash) write.run(file.path, file.newHash);
      if (file.changeType === 'renamed' && file.previousPath) remove.run(file.previousPath);
    }
  }

  public recordApplied(files: CodeChangeFile[], applied?: ReadonlySet<string>): void {
    this.transaction(() => this.updateFiles(files, applied));
  }

  public enqueue(event: ChangeSetCreatedEvent, files: CodeChangeFile[]): void {
    this.transaction(() => {
      const id = event.changeSet.changeSetId;
      const { changes } = this.db.prepare('INSERT OR IGNORE INTO outbox (id, event) VALUES (?, ?)').run(id, JSON.stringify(event));
      if (changes) {
        this.set('latest_outgoing', id);
        this.set('latest_receipt', '');
      }
      this.updateFiles(files);
    });
  }

  public recordTeammateReceipt(id: string): void {
    if (id === this.get('latest_outgoing') && !this.get('latest_receipt')) {
      this.set('latest_receipt', new Date().toISOString());
    }
  }

  public nextOutgoing(): ChangeSetCreatedEvent | undefined {
    const row = this.db.prepare('SELECT event FROM outbox ORDER BY position LIMIT 1').get();
    return row ? JSON.parse(String(row.event)) : undefined;
  }

  public acknowledgeOutgoing(id: string): void {
    this.db.prepare('DELETE FROM outbox WHERE id = ?').run(id);
  }

  public receive(event: ChangeSetCreatedEvent, revision: number): void {
    this.transaction(() => {
      if (revision <= this.after) return;
      if (revision > this.after + 1) this.set('history_gap', '1');
      if (event.changeSet.deviceId === this.deviceId) {
        this.acknowledgeOutgoing(event.changeSet.changeSetId);
      } else {
        this.db.prepare('INSERT OR IGNORE INTO inbox VALUES (?, ?)').run(revision, JSON.stringify(event));
      }
      this.set('after', String(revision));
    });
  }

  public nextIncoming(): ChangeSetCreatedEvent | undefined {
    const row = this.db.prepare('SELECT event FROM inbox ORDER BY revision LIMIT 1').get();
    return row ? JSON.parse(String(row.event)) : undefined;
  }

  public completeIncoming(revision: number): void {
    this.db.prepare('DELETE FROM inbox WHERE revision = ?').run(revision);
  }

  public status() {
    const lastTeammateReceipt = this.get('latest_receipt') || undefined;
    return {
      outgoing: Number(this.db.prepare('SELECT count(*) AS count FROM outbox').get()?.count || 0),
      incoming: Number(this.db.prepare('SELECT count(*) AS count FROM inbox').get()?.count || 0),
      historyGap: this.incompleteHistory,
      lastTeammateReceipt,
      awaitingTeammate: Boolean(this.get('latest_outgoing') && !lastTeammateReceipt),
    };
  }

  public close(): void {
    this.db.close();
  }

  public saveRecovery(file: string, hash: string, encrypt: () => string): void {
    const last = this.db.prepare('SELECT hash FROM recovery WHERE path = ? ORDER BY position DESC LIMIT 1').get(file);
    if (last?.hash === hash) return;
    this.transaction(() => {
      this.db.prepare('INSERT INTO recovery (id, path, hash, date, payload) VALUES (?, ?, ?, ?, ?)')
        .run('local-' + randomUUID(), file, hash, new Date().toISOString(), encrypt());
      const cap = '(SELECT position, SUM(length(payload)) OVER (ORDER BY position DESC) AS bytes FROM recovery)';
      this.db.prepare('DELETE FROM recovery WHERE position IN (SELECT position FROM ' + cap + ' WHERE bytes > ?)').run(64 * 1024 * 1024);
      this.db.prepare('DELETE FROM recovery WHERE path = ? AND position < (SELECT position FROM recovery WHERE path = ? ORDER BY position DESC LIMIT 1 OFFSET 11)').run(file, file);
    });
  }

  public recoveryVersions(file: string): Array<{ sha: string; date: string; message: string }> {
    return this.db.prepare("SELECT id AS sha, date, 'Before a synced update' AS message FROM recovery WHERE path = ? ORDER BY position DESC").all(file) as Array<{ sha: string; date: string; message: string }>;
  }

  public readRecovery(file: string, id: string): string | undefined {
    return this.db.prepare('SELECT payload FROM recovery WHERE path = ? AND id = ?').get(file, id)?.payload as string | undefined;
  }
}
