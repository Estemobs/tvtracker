import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('../src/services/tvmaze.js', () => ({ getShowDetails: vi.fn(), getCast: vi.fn() }));
vi.mock('../src/services/justwatch.js', () => ({ findByTitle: vi.fn().mockResolvedValue(null) }));

const WEBHOOK = 'https://discord.com/api/webhooks/1/test';
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const episode = (season, episode_number, air_date) => ({ season, episode_number, air_date, title: `E${episode_number}`, duration: 40 });

let dir, db, tvmaze, catalog, notifications, server, base, token;
const realFetch = globalThis.fetch;

function publish(episodes, { next = null, air_status = 'Running' } = {}) {
  tvmaze.getShowDetails.mockResolvedValue({
    source_id: '1', type: 'serie', title: 'Show', poster: 'p', backdrop: 'b', synopsis: null, note: null, genres: [],
    air_status, platform: null, schedule_day: null, schedule_time: null, runtime: 40,
    next_episode: next, nb_seasons: 1, nb_episodes: episodes.length, episodes,
  });
  db.prepare(`UPDATE shows SET updated_at = '2020-01-01 00:00:00'`).run();
}

const call = (method, url, body) => realFetch(base + url, {
  method,
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: body && JSON.stringify(body),
}).then((res) => res.json());

const show = async () => (await call('GET', '/'))[0];

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvtracker-status-'));
  vi.stubEnv('DATA_DIR', dir);
  vi.stubEnv('JWT_SECRET', 'test');
  vi.resetModules();
  ({ db } = await import('../src/db/index.js'));
  tvmaze = await import('../src/services/tvmaze.js');
  catalog = await import('../src/services/catalog.js');
  notifications = await import('../src/services/discordNotifications.js');
  const { signToken } = await import('../src/utils/jwt.js');
  const { default: routes } = await import('../src/routes/shows.js');
  db.prepare(`INSERT INTO users (username, email, password_hash, role, status, discord_webhook_url)
    VALUES ('alice', 'alice@example.com', 'hash', 'user', 'active', ?)`).run(WEBHOOK);
  token = signToken({ id: 1, role: 'user', username: 'alice' });
  server = express().use(express.json()).use(routes).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

beforeEach(async () => {
  db.exec('DELETE FROM user_episodes; DELETE FROM user_shows; DELETE FROM episodes; DELETE FROM shows;');
  publish([episode(1, 1, day(-20)), episode(1, 2, day(-10)), episode(1, 3, day(5))]);
  await call('POST', '/', { source_id: '1' });
});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  server.close();
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const id = () => db.prepare('SELECT id FROM shows').get().id;

describe('show status', () => {
  it('counts aired episodes only', async () => {
    expect((await show()).progress).toEqual({ watched: 0, total: 2, percent: 0 });
    await call('PUT', `/${id()}/seasons/1`, { watched: true });
    expect(await show()).toMatchObject({ status: 'completed', progress: { watched: 2, total: 2 } });
    await call('PUT', `/${id()}/seasons/1`, { watched: false });
    expect(await show()).toMatchObject({ status: 'in_progress', progress: { watched: 0, total: 2 } });
  });

  it('does not tick future episodes when marked as complete', async () => {
    await call('POST', `/${id()}/mark-complete`);
    expect(await show()).toMatchObject({ status: 'completed', progress: { watched: 2, total: 2 } });
  });

  it('reopens a completed show when the refresh brings a new season', async () => {
    await call('POST', `/${id()}/mark-complete`);
    publish([episode(1, 1, day(-20)), episode(1, 2, day(-10)), episode(2, 1, day(-1))]);
    await catalog.cacheShow('1');
    expect(db.prepare('SELECT status FROM user_shows').get().status).toBe('in_progress');
  });

  it('reopens a completed show when a known episode airs, without any refresh', async () => {
    await call('POST', `/${id()}/mark-complete`);
    db.prepare('UPDATE episodes SET air_date = ? WHERE episode_number = 3').run(day(0));
    expect(await show()).toMatchObject({ status: 'in_progress', progress: { watched: 2, total: 3 } });
  });
});

describe('Discord notifications', () => {
  it('announces a new season of a completed show, once', async () => {
    await call('POST', `/${id()}/mark-complete`);
    publish([episode(1, 1, day(-20)), episode(1, 2, day(-10)), episode(2, 1, day(0))],
      { next: { season: 2, episode_number: 1, air_date: day(0) } });
    const send = vi.fn().mockResolvedValue({ ok: true, status: 204 });
    vi.stubGlobal('fetch', send);
    await notifications.sweepDiscordNotifications();
    await notifications.sweepDiscordNotifications();
    vi.stubGlobal('fetch', realFetch);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toBe(WEBHOOK);
    expect(send.mock.calls[0][1].body).toContain('S2E1');
  });

  it('does not refresh completed shows that have ended', async () => {
    publish([episode(1, 1, day(-20))], { air_status: 'Ended' });
    await catalog.cacheShow('1');
    await call('POST', `/${id()}/mark-complete`);
    db.prepare(`UPDATE shows SET updated_at = '2020-01-01 00:00:00'`).run();
    tvmaze.getShowDetails.mockClear();
    await notifications.sweepDiscordNotifications();
    expect(tvmaze.getShowDetails).not.toHaveBeenCalled();
  });

  it('renders both the English placeholders and the older French ones', () => {
    const next = episode(2, 5, '2026-01-31');
    const text = (template) => notifications.buildPayload('Show', next, null, template).embeds[0].description;
    expect(text(null)).toBe('New episode available for Show: S2E5');
    expect(text('{title} {season} {number} {date}')).toBe('Show 2 5 2026-01-31');
    expect(text('{titre} {saison} {numero} {episode}')).toBe('Show 2 5 S2E5');
  });
});
