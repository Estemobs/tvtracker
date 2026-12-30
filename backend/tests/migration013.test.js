import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

const MIGRATIONS_DIR = path.join(process.cwd(), 'src', 'db', 'migrations');
const migrations = fs.readdirSync(MIGRATIONS_DIR).filter((file) => file.endsWith('.sql')).sort();
const run = (db, file) => db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));

describe('migration 013 (untick episodes ticked before they aired)', () => {
  it('only unticks episodes ticked more than 2 days before their air date', () => {
    const db = new Database(':memory:');
    for (const file of migrations.filter((name) => name < '013')) run(db, file);
    db.prepare(`INSERT INTO users (username, email, password_hash, role, status)
      VALUES ('alice', 'alice@example.com', 'hash', 'user', 'active')`).run();
    db.prepare(`INSERT INTO shows (source, source_id, title, type) VALUES ('tvmaze', '1', 'Show', 'serie')`).run();

    const cases = [
      // [air date, watched, ticked on, still watched]
      ['2026-06-10', 1, '2026-06-01 12:00:00', 0], // ticked before it aired
      ['2026-06-10', 1, '2026-06-01T12:00:00.000Z', 0], // same, other date format
      ['2026-06-10', 1, '2026-06-09 03:00:00', 1], // time zone difference
      ['2026-06-10', 1, '2026-06-11 20:00:00', 1],
      [null, 1, '2026-06-01 12:00:00', 1],
      ['', 1, '2026-06-01 12:00:00', 1],
      ['2026-06-10', 1, null, 1], // no way to know
      ['2026-06-10', 0, null, 0],
    ];
    cases.forEach(([airDate, watched, watchedAt], i) => {
      db.prepare('INSERT INTO episodes (id, show_id, season, episode_number, air_date) VALUES (?, 1, 1, ?, ?)')
        .run(i + 1, i + 1, airDate);
      db.prepare('INSERT INTO user_episodes (user_id, episode_id, watched, watched_at) VALUES (1, ?, ?, ?)')
        .run(i + 1, watched, watchedAt);
    });

    run(db, '013_untick_future_episodes.sql');

    const rows = db.prepare('SELECT watched, watched_at FROM user_episodes ORDER BY episode_id').all();
    expect(rows).toEqual(cases.map(([, , watchedAt, expected]) => ({
      watched: expected, watched_at: expected ? watchedAt : null,
    })));
    db.close();
  });
});
