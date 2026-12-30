import fs from 'node:fs';
import path from 'node:path';

const CHECK_INTERVAL_MS = 60 * 60 * 1000;
const DAILY = /^daily-\d{4}-\d{2}-\d{2}\.db$/;
const BEFORE_UPDATE = /^before-update-\d[\dTZ-]+\.db$/;
const PENDING = 'before-update-pending.db';

// Number of copies kept for each kind of backup; 0 turns the backups off.
export function backupsToKeep(env = process.env) {
  const value = String(env.BACKUP_KEEP ?? '').trim();
  if (value === '') return 7;
  if (!/^\d{1,3}$/.test(value)) {
    throw new Error(`BACKUP_KEEP doit être un nombre de copies (0 pour désactiver), pas « ${value} ».`);
  }
  return Number(value);
}

// VACUUM INTO writes a consistent copy even while the app is running. The copy only gets its final
// name once complete, so a crash never leaves a truncated file that looks like a backup.
function writeBackup(db, dir, name) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const target = path.join(dir, name);
  const partial = `${target}.partial`;
  fs.rmSync(partial, { force: true });
  try {
    db.prepare('VACUUM INTO ?').run(partial);
    fs.chmodSync(partial, 0o600);
    fs.renameSync(partial, target);
  } catch (error) {
    fs.rmSync(partial, { force: true });
    throw error;
  }
  return target;
}

function prune(dir, pattern, keep) {
  const old = fs.readdirSync(dir).filter((file) => pattern.test(file)).sort().slice(0, -keep);
  for (const file of old) fs.rmSync(path.join(dir, file), { force: true });
}

// Runs the pending migrations after a copy of the database. If they fail, the container restarts
// again and again: the first copy, the only one from before the update, is kept until they succeed.
export function withBackup(db, dir, migrate, keep = backupsToKeep()) {
  if (!keep) return migrate();
  const pending = path.join(dir, PENDING);
  if (!fs.existsSync(pending)) writeBackup(db, dir, PENDING);
  console.log(`[backup] database copied before the update: ${pending}`);
  migrate();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.renameSync(pending, path.join(dir, `before-update-${stamp}.db`));
  prune(dir, BEFORE_UPDATE, keep);
}

// Writes today's backup unless it already exists.
export function backupDaily(db, dir, keep = backupsToKeep()) {
  const name = `daily-${new Date().toISOString().slice(0, 10)}.db`;
  if (!keep || fs.existsSync(path.join(dir, name))) return null;
  const file = writeBackup(db, dir, name);
  prune(dir, DAILY, keep);
  return file;
}

export function startBackupLoop(db, dir) {
  const run = () => {
    try {
      const file = backupDaily(db, dir);
      if (file) console.log(`[backup] wrote ${file}`);
    } catch (error) {
      console.error('[backup] daily backup failed:', error);
    }
  };
  run();
  return setInterval(run, CHECK_INTERVAL_MS);
}
