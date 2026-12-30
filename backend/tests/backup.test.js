import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { backupDaily, backupsToKeep, withBackup } from '../src/services/backup.js';

let dataDir, backups;

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvtracker-backup-'));
  backups = path.join(dataDir, 'backups');
  vi.stubEnv('DATA_DIR', dataDir);
  vi.stubEnv('BACKUP_KEEP', '');
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const list = () => (fs.existsSync(backups) ? fs.readdirSync(backups).sort() : []);

async function boot() {
  vi.resetModules();
  return (await import('../src/db/index.js')).db;
}

describe('daily backup', () => {
  it('writes one copy a day, keeps the last ones and leaves other files alone', () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE t (n)');
    fs.mkdirSync(backups);
    fs.writeFileSync(path.join(backups, 'mine.db'), '');
    vi.useFakeTimers();
    for (const day of ['01', '02', '03']) {
      vi.setSystemTime(new Date(`2026-01-${day}T10:00:00Z`));
      expect(backupDaily(db, backups, 2)).not.toBeNull();
      expect(backupDaily(db, backups, 2)).toBeNull();
    }
    expect(list()).toEqual(['daily-2026-01-02.db', 'daily-2026-01-03.db', 'mine.db']);
    expect(fs.statSync(path.join(backups, 'daily-2026-01-03.db')).mode & 0o777).toBe(0o600);
  });

  it('can be turned off, and refuses a wrong setting', () => {
    expect(backupDaily(new Database(':memory:'), backups, backupsToKeep({ BACKUP_KEEP: '0' }))).toBeNull();
    expect(list()).toEqual([]);
    expect(() => backupsToKeep({ BACKUP_KEEP: 'all' })).toThrow(/BACKUP_KEEP/);
  });
});

describe('backup before an update', () => {
  it('is skipped for a new or up-to-date database', async () => {
    (await boot()).close();
    (await boot()).close();
    expect(list()).toEqual([]);
  });

  it('holds the data from before the migration and can be restored', async () => {
    const db = await boot();
    db.prepare(`INSERT INTO users (username, email, password_hash, role, status)
      VALUES ('alice', 'alice@example.com', 'hash', 'user', 'active')`).run();
    // Pretend the last migration is new; it fails, as its column already exists.
    const last = db.prepare('SELECT max(name) n FROM _migrations').get().n;
    db.prepare('DELETE FROM _migrations WHERE name = ?').run(last);
    db.close();
    await expect(boot()).rejects.toThrow();
    const [file] = list();
    expect(file).toBe('before-update-pending.db');

    for (const f of fs.readdirSync(dataDir).filter((f) => f.startsWith('tvtracker.db'))) fs.rmSync(path.join(dataDir, f));
    fs.copyFileSync(path.join(backups, file), path.join(dataDir, 'tvtracker.db'));
    const restored = new Database(path.join(dataDir, 'tvtracker.db'));
    expect(restored.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(restored.prepare('SELECT username FROM users').all()).toEqual([{ username: 'alice' }]);
    expect(restored.prepare('SELECT 1 FROM _migrations WHERE name = ?').get(last)).toBeUndefined();
    restored.close();
  });

  it('keeps the first copy when the update fails in a loop, then the last ones', () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE t (n); INSERT INTO t VALUES (1)');
    const lossy = () => { db.exec('DELETE FROM t'); throw new Error('failed'); };
    for (let i = 0; i < 3; i++) expect(() => withBackup(db, backups, lossy, 1)).toThrow('failed');
    expect(list()).toEqual(['before-update-pending.db']);

    withBackup(db, backups, () => {}, 1);
    const [file, ...others] = list();
    expect(file).toMatch(/^before-update-\d/);
    expect(others).toEqual([]);
    const copy = new Database(path.join(backups, file), { readonly: true });
    expect(copy.prepare('SELECT count(*) c FROM t').get().c).toBe(1);
    copy.close();

    vi.useFakeTimers({ now: Date.now() + 1000 });
    withBackup(db, backups, () => {}, 1);
    expect(list()).toHaveLength(1);
    expect(list()[0]).not.toBe(file);
  });
});
