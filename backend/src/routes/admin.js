import { Router } from 'express';
import { db } from '../db/index.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { isDebugEnabled, setDebugEnabled, getLogs, log as debugLog } from '../services/debugLog.js';
import { cacheMovie, repairMovie } from '../services/catalog.js';
import * as itunes from '../services/itunes.js';
import * as wikipedia from '../services/wikipedia.js';
import * as justwatch from '../services/justwatch.js';
import * as tmdb from '../services/tmdb.js';
import * as wikidata from '../services/wikidata.js';
import { mapWithLimit } from '../services/httpRetry.js';

const router = Router();
router.use(requireAuth, requireAdmin);

// A toggle to turn on verbose logging (every external HTTP call, cache refresh timing) into an
// in-memory buffer readable from here — for diagnosing a stuck/blank page without shell access to
// `docker logs`. See services/debugLog.js for what gets logged and why it's off by default.
router.get('/debug', (req, res) => {
  res.json({ enabled: isDebugEnabled(), logs: getLogs() });
});

router.post('/debug/toggle', (req, res) => {
  setDebugEnabled(!!req.body?.enabled);
  res.json({ enabled: isDebugEnabled() });
});

// The list page's own background healing (movies.js) only ever fixes 2 movies per visit — fine
// for an occasional gap, hopeless for someone with a couple hundred movies imported before
// `duration`/`release_date` were tracked (or added via a legacy source that barely reported
// either): at that scale it can take dozens of visits to actually catch up, which reads as "still
// just broken" rather than "still healing". This runs the same repair across every incomplete
// movie in the catalog (not just one user's list) in one go, still throttled the same way to stay
// gentle on the external metadata services. Enable debug mode first (above) to watch it progress.
let backfillRunning = false;
const MISSING_INFO_WHERE = `poster IS NULL OR poster LIKE 'https://%.wikimedia.org/%' OR duration IS NULL OR release_date IS NULL`;
router.get('/movies/missing-duration-count', (req, res) => {
  const { count } = db.prepare(`SELECT COUNT(*) as count FROM movies WHERE ${MISSING_INFO_WHERE}`).get();
  res.json({ count, running: backfillRunning });
});

router.post('/movies/backfill-durations', (req, res) => {
  if (backfillRunning) return res.status(409).json({ error: 'A repair is already running.' });
  const rows = db.prepare(`SELECT source, source_id FROM movies WHERE ${MISSING_INFO_WHERE}`).all();
  if (!rows.length) return res.json({ message: 'No movies to repair.', count: 0 });

  backfillRunning = true;
  debugLog('backfill', `Repair of ${rows.length} incomplete movies started.`);
  mapWithLimit(rows, 2, async (r) => {
    try {
      await repairMovie(r);
    } catch (error) {
      debugLog('backfill', `Failed for ${r.source}:${r.source_id}: ${error.message}`);
    }
  })
    .then(() => debugLog('backfill', `Repair finished (${rows.length} movies processed).`))
    .finally(() => { backfillRunning = false; });

  res.json({ message: `Repair of ${rows.length} movies started in the background.`, count: rows.length });
});

/// ///////////////////////////////////////////////////////////
/// FULL REPAIR OF THE MOVIE CATALOG (with fallbacks across several sources)
/// ///////////////////////////////////////////////////////////

let fullRepairRunning = false;

router.get('/movies/full-repair-status', (req, res) => {
  const total = db.prepare('SELECT COUNT(*) as count FROM movies').get().count;
  const incomplete = db.prepare(`SELECT COUNT(*) as count FROM movies WHERE
    poster IS NULL OR backdrop IS NULL OR duration IS NULL OR release_date IS NULL OR synopsis IS NULL OR synopsis = ''`).get().count;
  res.json({ total, incomplete, running: fullRepairRunning });
});

async function findBestPoster(title, releaseDate, imdbId = null) {
  // 1. TMDB (best coverage)
  const tmdbPoster = await tmdb.findPoster(title, { year: releaseDate?.slice(0, 4) }).catch(() => null);
  if (tmdbPoster) return { poster: tmdbPoster, source: 'tmdb' };

  // 2. Wikidata, through the IMDb id
  if (imdbId) {
    const wikibaseItem = await wikidata.findByImdbId(imdbId).catch(() => null);
    if (wikibaseItem) {
      const wdPoster = await wikidata.getPoster(wikibaseItem).catch(() => null);
      if (wdPoster) return { poster: wdPoster, source: 'wikidata' };
    }
  }

  // 3. French Wikipedia
  const frArticle = await wikipedia.findFrenchArticle(title).catch(() => null);
  if (frArticle?.wikibase_item) {
    const wdPoster = await wikidata.getPoster(frArticle.wikibase_item).catch(() => null);
    if (wdPoster) return { poster: wdPoster, source: 'wikipedia' };
  }

  return null;
}

async function findBestBackdrop(title, releaseDate, imdbId = null, fallbackPoster = null) {
  // TMDB has no dedicated free backdrop, so the poster is reused
  // Wikidata has no backdrop
  // The poster is returned as the fallback
  return fallbackPoster;
}

async function findDurationAndRelease(title, releaseDate, imdbId) {
  // JustWatch has accurate runtimes and dates
  const jw = await justwatch.findByTitle(title, 'MOVIE', { imdbId, year: releaseDate?.slice(0, 4) }).catch(() => null);
  if (jw) {
    return {
      duration: jw.runtime ?? null,
      release_date: jw.releaseDate ?? null,
    };
  }
  return { duration: null, release_date: null };
}

async function findSynopsis(title, source, sourceId) {
  // Try the original source first
  try {
    if (source === 'itunes') {
      const details = await itunes.getMovieDetails(sourceId);
      if (details.synopsis) return details.synopsis;
    } else if (source === 'wikipedia') {
      const details = await wikipedia.getMovieSummary(sourceId);
      if (details.synopsis) return details.synopsis;
    }
  } catch { /* ignore */ }
  return null;
}

async function repairSingleMovie(movie) {
  const { source, source_id, title, imdb_id, release_date } = movie;
  let updated = false;
  const updates = {};

  // 1. Missing poster
  if (!movie.poster || !movie.backdrop) {
    const posterResult = await findBestPoster(title, release_date, imdb_id);
    if (posterResult?.poster) {
      updates.poster = posterResult.poster;
      if (!movie.backdrop) updates.backdrop = posterResult.poster;
      updated = true;
      debugLog('full-repair', `Poster found for "${title}" via ${posterResult.source}`);
    }
  }

  // 2. Missing runtime / release date
  if (!movie.duration || !movie.release_date) {
    const details = await findDurationAndRelease(title, release_date, imdb_id);
    if (details.duration && !movie.duration) {
      updates.duration = details.duration;
      updated = true;
    }
    if (details.release_date && !movie.release_date) {
      updates.release_date = details.release_date;
      updated = true;
    }
  }

  // 3. Missing synopsis
  if (!movie.synopsis || movie.synopsis === '') {
    const synopsis = await findSynopsis(title, source, source_id);
    if (synopsis) {
      updates.synopsis = synopsis;
      updated = true;
    }
  }

  if (updated && Object.keys(updates).length > 0) {
    const setClause = Object.keys(updates).map(k => `${k} = @${k}`).join(', ');
    // Only pass the fields being updated + id for WHERE clause
    const params = { ...updates, id: movie.id };
    db.prepare(`UPDATE movies SET ${setClause}, updated_at = datetime('now') WHERE id = @id`)
      .run(params);
  }

  return updated;
}

router.post('/movies/full-repair', (req, res) => {
  if (fullRepairRunning) return res.status(409).json({ error: 'A full repair is already running.' });

  const movies = db.prepare(`
    SELECT id, source, source_id, imdb_id, title, poster, backdrop, duration, release_date, synopsis
    FROM movies
    ORDER BY updated_at ASC
  `).all();

  if (!movies.length) return res.json({ message: 'No movies in the database.', total: 0, fixed: 0 });

  fullRepairRunning = true;

  debugLog('full-repair', `Full repair started for ${movies.length} movies.`);

  // STEP 1: repair orphaned user_movies links (ids broken by a migration)
  // Needs migration 012 (source/source_id in user_movies)
  let relinkedCount = 0;
  try {
    const orphaned = db.prepare(`
      SELECT um.user_id, um.movie_id, um.source, um.source_id
      FROM user_movies um
      LEFT JOIN movies m ON m.id = um.movie_id
      WHERE m.id IS NULL AND um.source IS NOT NULL AND um.source_id IS NOT NULL
    `).all();

    if (orphaned.length > 0) {
      debugLog('full-repair', `${orphaned.length} orphaned links found with source/source_id, repairing...`);
      const movieMap = new Map();
      db.prepare(`SELECT id, source, source_id FROM movies`).all().forEach(m => {
        movieMap.set(`${m.source}:${m.source_id}`, m.id);
      });

      const updateStmt = db.prepare(`UPDATE user_movies SET movie_id = ? WHERE user_id = ? AND movie_id = ?`);
      const tx = db.transaction(() => {
        for (const link of orphaned) {
          const newId = movieMap.get(`${link.source}:${link.source_id}`);
          if (newId) {
            updateStmt.run(newId, link.user_id, link.movie_id);
            relinkedCount++;
          }
        }
      });
      tx();
      debugLog('full-repair', `${relinkedCount}/${orphaned.length} links restored.`);
    }
  } catch (e) {
    debugLog('full-repair', `Orphan repair skipped (migration 012 missing, or error): ${e.message}`);
  }

  mapWithLimit(movies, 2, async (movie) => {
    try {
      return await repairSingleMovie(movie);
    } catch (error) {
      debugLog('full-repair', `Failed for ${movie.title} (${movie.source}:${movie.source_id}): ${error.message}`);
      return false;
    }
  })
    .then((results) => {
      const fixedCount = results.filter(Boolean).length;
      debugLog('full-repair', `Full repair finished: ${fixedCount}/${movies.length} movies fixed, ${relinkedCount} user_movies links restored.`);
      fullRepairRunning = false;
    })
    .catch((err) => {
      debugLog('full-repair', `Fatal error: ${err.message}`);
      fullRepairRunning = false;
    });

  res.json({
    message: `Full repair of ${movies.length} movies started in the background.`,
    total: movies.length,
    fixed: 0
  });
});

router.get('/users/pending', (req, res) => {
  const rows = db.prepare(`SELECT id, username, email, created_at FROM users
    WHERE status = 'pending' ORDER BY created_at ASC`).all();
  res.json(rows);
});

router.get('/users', (req, res) => {
  const rows = db.prepare(`SELECT id, username, email, role, status, created_at FROM users
    ORDER BY created_at DESC`).all();
  res.json(rows);
});

router.post('/users/:id/approve', (req, res) => {
  const result = db.prepare(`UPDATE users SET status = 'active' WHERE id = ? AND status = 'pending'`)
    .run(req.params.id);
  if (result.changes === 0) return res.status(404).json({ error: 'Pending user not found.' });
  res.json({ message: 'Account approved.' });
});

router.post('/users/:id/refuse', (req, res) => {
  const result = db.prepare(`UPDATE users SET status = 'refused' WHERE id = ? AND status = 'pending'`)
    .run(req.params.id);
  if (result.changes === 0) return res.status(404).json({ error: 'Pending user not found.' });
  res.json({ message: 'Sign-up refused.' });
});

router.post('/users/:id/disable', (req, res) => {
  if (Number(req.params.id) === req.user.id) {
    return res.status(400).json({ error: 'You cannot disable your own account.' });
  }
  const result = db.prepare(`UPDATE users SET status = 'disabled' WHERE id = ?`).run(req.params.id);
  if (result.changes === 0) return res.status(404).json({ error: 'User not found.' });
  res.json({ message: 'Account disabled.' });
});

router.post('/users/:id/enable', (req, res) => {
  const result = db.prepare(`UPDATE users SET status = 'active' WHERE id = ?`).run(req.params.id);
  if (result.changes === 0) return res.status(404).json({ error: 'User not found.' });
  res.json({ message: 'Account enabled again.' });
});

router.delete('/users/:id', (req, res) => {
  if (Number(req.params.id) === req.user.id) {
    return res.status(400).json({ error: 'You cannot delete your own account.' });
  }
  const result = db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id);
  if (result.changes === 0) return res.status(404).json({ error: 'User not found.' });
  res.json({ message: 'Account deleted.' });
});

export default router;
