import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LOGO = 'https://upload.wikimedia.org/wikipedia/fr/thumb/a/a0/Logo.png/500px-Logo.png';
const json = (body) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
const cinemetaPoster = (id) => `https://images.metahub.space/poster/medium/${id}/img`;

let dir; let db; let catalog;
let posterExists = true;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvtracker-'));
  process.env.DATA_DIR = dir;
  vi.stubGlobal('fetch', vi.fn(async (input, options = {}) => {
    const url = new URL(String(input));
    if (options.method === 'HEAD') {
      return new Response(null, { status: posterExists ? 200 : 404, headers: { 'content-type': 'image/jpeg' } });
    }
    if (url.searchParams.get('action') === 'wbgetentities') {
      return json({ entities: {
        Q1: { sitelinks: { frwiki: { title: 'Film A (film)' } }, claims: { P345: [{ mainsnak: { datavalue: { value: 'tt0000001' } } }] } },
        Q2: { sitelinks: { frwiki: { title: 'Saga' } }, claims: { P345: ['tt0000002', 'tt0000003'].map((value) => ({ mainsnak: { datavalue: { value } } })) } },
      } });
    }
    const meta = /\/meta\/movie\/(tt\d+)\.json/.exec(url.pathname);
    if (meta) {
      return json({ meta: {
        imdb_id: meta[1], name: 'Film A', runtime: '100 min', released: '2020-01-01T00:00:00.000Z',
        poster: cinemetaPoster(meta[1]).replace('/medium/', '/small/'), background: 'https://images.metahub.space/background/img',
      } });
    }
    return new Response('{}', { status: 404 });
  }));
  ({ db } = await import('../src/db/index.js'));
  catalog = await import('../src/services/catalog.js');
  db.prepare(`INSERT INTO users (id, username, email, password_hash, role, status) VALUES (1, 'alice', 'a@example.com', 'x', 'user', 'active')`).run();
  const add = db.prepare(`INSERT INTO movies (id, source, source_id, imdb_id, title, poster, backdrop, duration, release_date)
    VALUES (?, ?, ?, ?, ?, ?, ?, 100, '2020-01-01')`);
  add.run(1, 'wikipedia', 'Film_A_(film)', null, 'Film A', LOGO, LOGO);
  add.run(2, 'wikipedia', 'Saga', null, 'Saga', LOGO, LOGO);
  add.run(3, 'cinemeta', 'tt0000001', 'tt0000001', 'Film A', cinemetaPoster('tt0000001'), null);
  db.prepare('INSERT INTO user_movies (user_id, movie_id) VALUES (1, 1)').run();
});

afterAll(() => {
  vi.unstubAllGlobals();
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const movie = (id) => db.prepare('SELECT * FROM movies WHERE id = ?').get(id);

describe('legacy movies', () => {
  it('links a Wikipedia row to its IMDb id, except when the article covers several films', async () => {
    expect(catalog.resolveOwnedMovie(1, movie(3)).id).toBe(3); // not linked yet
    expect(await catalog.identifyLegacyMovies()).toBe(1);
    expect(movie(1).imdb_id).toBe('tt0000001');
    expect(movie(2).imdb_id).toBeNull();
  });

  it('recognises a film the user already has under another provider', () => {
    expect(catalog.resolveOwnedMovie(1, movie(3)).id).toBe(1);
    expect(catalog.resolveOwnedMovie(99, movie(3)).id).toBe(3); // someone else's list
    expect(catalog.resolveOwnedMovie(1, movie(2)).id).toBe(2); // no IMDb id
  });

  it('keeps a Wikipedia image when the better poster does not load', async () => {
    posterExists = false;
    expect(await catalog.repairMovie(movie(1))).toBe(false);
    expect(movie(1).poster).toBe(LOGO);
    posterExists = true;
  });

  it('replaces a logo with the real poster', async () => {
    expect(await catalog.repairMovie(movie(1))).toBe(true);
    expect(movie(1).poster).toBe(cinemetaPoster('tt0000001'));
    expect(movie(1).backdrop).not.toBe(LOGO);
  });
});
