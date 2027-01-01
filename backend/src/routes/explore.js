import { Router } from 'express';
import { db } from '../db/index.js';
import * as tvmaze from '../services/tvmaze.js';
import * as wikidata from '../services/wikidata.js';
import * as justwatch from '../services/justwatch.js';
import * as allocine from '../services/allocine.js';
import { cacheMovie, findMovieBestMatch, movieRowToDetails, resolveOwnedMovie, searchMovies } from '../services/catalog.js';
import { requireAuth } from '../middleware/auth.js';
import { log as debugLog } from '../services/debugLog.js';
import { bulkImportContext } from '../services/httpRetry.js';

const router = Router();
router.use(requireAuth);

// Shows and movies come from independent sources/queries that can each legitimately return the
// same source+source_id more than once (e.g. a French-search hit and its English-fallback
// resolution landing on the same Wikipedia article) — collapse those before they reach the UI.
function dedupe(results) {
  const seen = new Set();
  return results.filter((r) => {
    const key = `${r.source}:${r.source_id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Beyond the plain already_added flag, this now also surfaces the internal show_id/movie_id and
// the user's current status for anything already in their list — quick-add/remove/mark-watched
// hover actions on a search result need that id to call the same routes the list pages use
// (DELETE /shows/:showId, PATCH /movies/:movieId/status, ...), which a bare source/source_id
// can't address.
function annotateAdded(req, results) {
  const showMap = new Map(
    db.prepare(`SELECT s.source, s.source_id, s.id, us.status FROM shows s JOIN user_shows us ON us.show_id = s.id WHERE us.user_id = ?`)
      .all(req.user.id).map((r) => [`${r.source}:${r.source_id}`, { id: r.id, status: r.status }])
  );
  const movieMap = new Map(
    db.prepare(`SELECT m.source, m.source_id, m.imdb_id, m.id, um.status FROM movies m JOIN user_movies um ON um.movie_id = m.id WHERE um.user_id = ?`)
      .all(req.user.id).flatMap((r) => {
        const entry = { id: r.id, status: r.status };
        // A film added through Wikipedia must also be recognised in Cinemeta results.
        return [[`${r.source}:${r.source_id}`, entry], ...(r.imdb_id ? [[`cinemeta:${r.imdb_id}`, entry]] : [])];
      })
  );
  return results.map((r) => {
    const match = (r.media_type === 'movie' ? movieMap : showMap).get(`${r.source}:${r.source_id}`);
    return {
      ...r,
      already_added: !!match,
      list_id: match?.id ?? null,
      list_status: match?.status ?? null,
    };
  });
}

router.get('/search', async (req, res, next) => {
  try {
    const { q } = req.query;
    if (!q) return res.json({ results: [] });
    const [shows, movies] = await Promise.all([
      tvmaze.searchShows(q).catch(() => []),
      searchMovies(q).catch(() => []),
    ]);

    res.json({ results: annotateAdded(req, dedupe([...shows, ...movies])) });
  } catch (e) { next(e); }
});

// Earlier version of this resolved every JustWatch title against TVmaze/Wikipedia *up front*, at
// cache-build time, to get this app's own catalog id/poster/link for all ~180 titles across the
// 6 categories. That made the whole page depend on ~180 external title searches succeeding —
// exactly the burst that kept tripping Wikidata/Wikipedia's rate limiter and left Explorer showing
// nothing for minutes at a time. JustWatch already gives us a title, a poster (its own CDN, see
// posterUrl in justwatch.js) and platforms — enough to render the page with zero TVmaze/Wikipedia
// calls. Resolving a title to this app's catalog now only happens for the *one* title someone
// actually clicks, via GET /explore/resolve below.
function formatJustWatchItems(jwItems, { mediaType, type, limit = 10 }) {
  return jwItems.slice(0, limit).map((jw) => ({
    media_type: mediaType,
    type,
    title: jw.title,
    poster: jw.poster,
    year: jw.year,
    jw_rank: jw.rank,
    platforms: jw.platforms,
  }));
}

const resolveShow = (title) => tvmaze.searchShows(title);

// Resolves a single title someone clicked on in a Top10/New releases row into this app's own
// catalog entry (source/source_id/poster/...), the same way /search already does — just for one
// item at a time, at the pace of actual clicks, instead of a whole category at once.
//
// Movies use findMovieBestMatch, not resolveMovie/searchMoviesAnyLanguage: that function resolves
// a poster for every candidate in the results list (right for the /search grid), but here only
// the first match is ever shown — resolving the rest was pure wasted latency (and Wikidata load)
// on every single click, which is what made opening a movie feel slow next to a show/anime (TVmaze
// resolves a show in one call; the old movie path could easily be five times that).
router.get('/resolve', async (req, res, next) => {
  try {
    const { title, media_type: mediaType } = req.query;
    if (!title || !['tv', 'movie'].includes(mediaType)) return res.status(400).json({ error: 'Invalid parameters.' });
    const match = mediaType === 'tv' ? (await resolveShow(title))[0] : await findMovieBestMatch(title);
    if (!match) return res.status(404).json({ error: 'Not found in the catalog.' });
    res.json(annotateAdded(req, [match])[0]);
  } catch (e) { next(e); }
});

// A full trending refresh fans out to 6 JustWatch queries — fast and not dependent on
// TVmaze/Wikipedia at all (see formatJustWatchItems above) — but the ranking itself doesn't
// meaningfully change minute to minute either way, so it's still cached process-wide (not
// per-user: annotateAdded, the only per-user part, is applied fresh on every request below).
let trendingCache = { data: null, expiresAt: 0 };
const TRENDING_CACHE_MS = 60 * 60 * 1000;
// A page load must never wait on the full refresh — JustWatch is an unofficial API and can be
// slow or briefly unreachable. A true cold start (nothing cached yet) waits at most this long
// before falling back to an empty result; once *anything* is cached, a request never waits on a
// refresh at all — see the stale-while-revalidate branch below.
const TRENDING_COLD_START_TIMEOUT_MS = 8000;
// Several requests can land while the cache is cold (e.g. two users opening Explorer around the
// same time right after a restart) — without this, each would kick off its own JustWatch refresh
// in parallel. Sharing the in-flight promise means only the first request pays for it.
let trendingRefresh = null;

function emptyTrendingCategories() {
  return { top10Series: [], top10Animes: [], top10Movies: [], newSeries: [], newAnimes: [], newMovies: [] };
}

async function buildTrendingCategories() {
  const [jwSeries, jwAnimes, jwMovies, jwNewSeries, jwNewAnimes, jwNewMovies] = await Promise.all([
    justwatch.getPopular('SHOW', { excludeGenres: ['ani'] }),
    justwatch.getPopular('SHOW', { genres: ['ani'], productionCountries: ['JP'] }),
    justwatch.getPopular('MOVIE'),
    justwatch.getNew('SHOW', { excludeGenres: ['ani'] }),
    justwatch.getNew('SHOW', { genres: ['ani'], productionCountries: ['JP'] }),
    justwatch.getNew('MOVIE'),
  ]);

  return {
    top10Series: formatJustWatchItems(jwSeries, { mediaType: 'tv', type: 'serie' }),
    top10Animes: formatJustWatchItems(jwAnimes, { mediaType: 'tv', type: 'anime' }),
    top10Movies: formatJustWatchItems(jwMovies, { mediaType: 'movie', type: 'movie' }),
    newSeries: formatJustWatchItems(jwNewSeries, { mediaType: 'tv', type: 'serie' }),
    newAnimes: formatJustWatchItems(jwNewAnimes, { mediaType: 'tv', type: 'anime' }),
    newMovies: formatJustWatchItems(jwNewMovies, { mediaType: 'movie', type: 'movie' }),
  };
}

async function refreshTrendingCache() {
  const startedAt = Date.now();
  debugLog('trending', 'Refresh started.');
  try {
    const data = await buildTrendingCategories();
    trendingCache = { data, expiresAt: Date.now() + TRENDING_CACHE_MS };
    debugLog('trending', `Refresh finished in ${Date.now() - startedAt}ms: `
      + `series ${data.top10Series.length}/10, anime ${data.top10Animes.length}/10, movies ${data.top10Movies.length}/10, `
      + `new series/anime/movies ${data.newSeries.length}/${data.newAnimes.length}/${data.newMovies.length}.`);
  } catch (error) {
    console.error('[trending] refresh failed:', error);
    debugLog('trending', `Refresh failed after ${Date.now() - startedAt}ms: ${error.message}`);
    // JustWatch is an unofficial, undocumented API — if it's down or its schema shifted, keep
    // serving the last good ranking (if any) rather than a broken Explorer page. If there's never
    // been a good ranking yet, cache an empty one anyway so a broken upstream doesn't force every
    // single request to retry the same slow failure — just retry sooner than a full hour.
    if (!trendingCache.data) trendingCache = { data: emptyTrendingCategories(), expiresAt: Date.now() + 5 * 60 * 1000 };
  }
}

function triggerTrendingRefresh() {
  if (!trendingRefresh) {
    trendingRefresh = refreshTrendingCache().finally(() => { trendingRefresh = null; });
  }
  return trendingRefresh;
}

// Runs once at server startup (see index.js) so the cache is normally already warm by the time
// anyone opens Explorer, and again every TRENDING_CACHE_MS to keep it that way.
export function startTrendingWarmup() {
  void triggerTrendingRefresh();
  setInterval(() => void triggerTrendingRefresh(), TRENDING_CACHE_MS);
}

router.get('/trending', async (req, res, next) => {
  try {
    if (!trendingCache.data) {
      // True cold start — bound the wait, never hang the page on it.
      await Promise.race([triggerTrendingRefresh(), new Promise((r) => setTimeout(r, TRENDING_COLD_START_TIMEOUT_MS))]);
    } else if (Date.now() > trendingCache.expiresAt) {
      // Stale-while-revalidate: serve what we have immediately, refresh happens in the background.
      void triggerTrendingRefresh();
    }
    const c = trendingCache.data || emptyTrendingCategories();
    // Unlike /search or /resolve, these items aren't tied to this app's catalog yet (see
    // formatJustWatchItems above) — there's no source/source_id to check "already_added" against
    // until the title is actually resolved, which only happens when someone clicks it.
    res.json({
      top10_series: c.top10Series,
      top10_animes: c.top10Animes,
      top10_movies: c.top10Movies,
      new_series: c.newSeries,
      new_animes: c.newAnimes,
      new_movies: c.newMovies,
    });
  } catch (e) { next(e); }
});

router.get('/discover/:mediaType', async (req, res, next) => {
  try {
    const { mediaType } = req.params;
    if (!['tv', 'movie'].includes(mediaType)) return res.status(400).json({ error: 'Invalid type.' });
    const { genre } = req.query;
    if (mediaType === 'tv') {
      const results = await tvmaze.discoverByGenre(genre);
      return res.json({ results: annotateAdded(req, results) });
    }
    // Movies used to filter iTunes's ~40-title top chart by genre — a pool that small rarely had
    // more than a couple of matches for any given genre. JustWatch's own genre filter (already
    // used for the Top10/New releases movie rows) draws from its whole catalog instead, so browsing
    // a genre actually returns a genre's worth of results. Same deal as Top10: shown as-is from
    // JustWatch, resolved into this app's catalog only when a title is actually clicked.
    const jwMovies = await justwatch.getPopular('MOVIE', { first: 24, ...(genre ? { genres: [genre] } : {}) });
    res.json({ results: formatJustWatchItems(jwMovies, { mediaType: 'movie', type: 'movie', limit: 24 }) });
  } catch (e) { next(e); }
});

router.get('/genres/:mediaType', (req, res) => {
  if (req.params.mediaType === 'tv') return res.json(tvmaze.GENRES.map((g) => ({ value: g, label: g })));
  res.json(justwatch.MOVIE_GENRES);
});

router.get('/tv/:sourceId', async (req, res, next) => {
  try {
    const [details, cast] = await Promise.all([
      tvmaze.getShowDetails(req.params.sourceId),
      tvmaze.getCast(req.params.sourceId).catch(() => []),
    ]);
    const cachedShow = db.prepare(`SELECT id FROM shows WHERE source = 'tvmaze' AND source_id = ?`).get(req.params.sourceId);
    const addedByCount = cachedShow
      ? db.prepare('SELECT COUNT(*) c FROM user_shows WHERE show_id = ?').get(cachedShow.id).c
      : 0;
    const already = cachedShow
      ? db.prepare(`SELECT 1 FROM user_shows WHERE user_id = ? AND show_id = ?`).get(req.user.id, cachedShow.id)
      : null;
    res.json({ ...details, cast, added_by_count: addedByCount, already_added: !!already, show_id: already ? cachedShow.id : null });
  } catch (e) { next(e); }
});

router.get('/movie/:source/:sourceId', async (req, res, next) => {
  try {
    const { source, sourceId } = req.params;
    if (!['itunes', 'wikipedia', 'cinemeta'].includes(source)) return res.status(400).json({ error: 'Invalid source.' });
    // cacheMovie is the same path POST /movies uses, so opening a detail sheet now populates the
    // SQLite cache (several days for Cinemeta) instead of re-fetching every provider on each view.
    const movie = await cacheMovie(source, sourceId);
    const owned = resolveOwnedMovie(req.user.id, movie);

    const addedByCount = db.prepare('SELECT COUNT(*) c FROM user_movies WHERE movie_id = ?').get(movie.id).c;
    const already = db.prepare(`SELECT 1 FROM user_movies WHERE user_id = ? AND movie_id = ?`).get(req.user.id, owned.id);

    res.json({
      ...movieRowToDetails(movie),
      added_by_count: addedByCount,
      already_added: !!already,
      movie_id: already ? owned.id : null,
    });
  } catch (e) { next(e); }
});

// AlloCiné's actor page (see allocine.js) is a dedicated film database's own cast records —
// materially more complete than Wikidata's P161 "cast member" reverse lookup, which depends on
// volunteers having tagged every film. Both need the same Wikidata person id first (P1266 links
// straight to the AlloCiné id); Wikidata's own list is the fallback when that link is missing or
// the scrape comes back empty (a page redesign, or genuinely no matches). Wrapped in the full
// rate-limit backoff for the same reason as the caller below: a single on-demand lookup someone
// is actively waiting on should wait out a cooldown rather than fail fast into one.
async function getMovieFilmography(wikidataId) {
  const allocineId = await bulkImportContext.run(true, () => wikidata.getAllocineId(wikidataId)).catch(() => null);
  if (allocineId) {
    const films = await bulkImportContext.run(true, () => allocine.getActorFilmography(allocineId)).catch(() => []);
    if (films.length) {
      debugLog('actor', `AlloCiné (${allocineId}): ${films.length} movies.`);
      return films;
    }
  }
  const films = await bulkImportContext.run(true, () => wikidata.getPersonFilmography(wikidataId)).catch(() => []);
  debugLog('actor', `Wikidata fallback: ${films.length} movies.`);
  return films;
}

// Building a full actor page (TVmaze + a Wikidata name search + AlloCiné + a Wikipedia bio
// search) is the single heaviest chain of external calls in the app — the debug log's own
// evidence is that on a bad Wikidata/Wikipedia day it can take the better part of a minute, all
// spent every single time the modal opens, even for the same actor twice in five minutes. A
// filmography doesn't change minute to minute, so it's cached in the DB like everything else
// (shows, movies) rather than re-fetched live on every open — this is the actual fix for "it
// doesn't even load anymore": once it has loaded once, it stays fast for a week regardless of
// how the upstream sources are behaving that day.
const PEOPLE_STALE_MS = 7 * 24 * 60 * 60 * 1000;

async function fetchActorLive(personId) {
  const isWikidataId = /^Q\d+$/.test(personId);

  let person, filmography;
  if (isWikidataId) {
    [person, filmography] = await Promise.all([wikidata.getPerson(personId), getMovieFilmography(personId)]);
  } else {
    [person, filmography] = await Promise.all([tvmaze.getPerson(personId), tvmaze.getPersonFilmography(personId)]);
  }

  if (!person) return null;

  // TVmaze is a TV-only database — its castcredits never include an actor's films, so a TVmaze-
  // sourced actor's filmography here is always missing that whole side. Cross-referencing by
  // name into Wikidata finds the person's Wikidata id, which unlocks the AlloCiné/Wikidata movie
  // lookup above. Best-effort: if the name search finds nothing or finds the wrong person, the
  // TVmaze list alone — already correct, just incomplete — is still shown rather than nothing.
  let fullFilmography = filmography;
  let bioWikidataId = isWikidataId ? personId : null;
  if (!isWikidataId) {
    const wikidataId = await bulkImportContext.run(true, () => wikidata.findPersonByName(person.name)).catch(() => null);
    bioWikidataId = wikidataId;
    if (wikidataId) {
      const movieCredits = await getMovieFilmography(wikidataId);
      const seen = new Set(filmography.map((f) => f.title.toLowerCase().trim()));
      fullFilmography = [...filmography, ...movieCredits.filter((f) => !seen.has(f.title.toLowerCase().trim()))];
      debugLog('actor', `${person.name}: +${fullFilmography.length - filmography.length} movie credits (Wikidata ${wikidataId}).`);
    } else {
      debugLog('actor', `${person.name}: no Wikidata match found, TVmaze filmography only (${filmography.length}).`);
    }
  }

  const bio = bioWikidataId ? await wikidata.getPersonBio(bioWikidataId).catch(() => null) : null;
  return { ...person, bio, filmography: fullFilmography };
}

router.get('/actor/:personId', async (req, res, next) => {
  try {
    const { personId } = req.params;
    const cached = db.prepare('SELECT * FROM people WHERE person_id = ?').get(personId);
    const isFresh = cached && Date.now() - new Date(cached.updated_at + 'Z').getTime() < PEOPLE_STALE_MS;

    if (isFresh) {
      return res.json({
        person_id: cached.person_id, name: cached.name, photo: cached.photo,
        birthday: cached.birthday, country: cached.country, bio: cached.bio,
        filmography: JSON.parse(cached.filmography_json),
      });
    }

    let actor;
    try {
      actor = await fetchActorLive(personId);
    } catch (error) {
      // A stale-but-real cached page beats a blank modal when upstream sources are down.
      if (!cached) throw error;
      debugLog('actor', `Refresh failed (${error.message}), keeping the cached version.`);
      actor = null;
    }

    if (!actor) {
      if (cached) {
        return res.json({
          person_id: cached.person_id, name: cached.name, photo: cached.photo,
          birthday: cached.birthday, country: cached.country, bio: cached.bio,
          filmography: JSON.parse(cached.filmography_json),
        });
      }
      return res.status(404).json({ error: 'Actor not found.' });
    }

    db.prepare(`
      INSERT INTO people (person_id, name, photo, birthday, country, bio, filmography_json, updated_at)
      VALUES (@person_id, @name, @photo, @birthday, @country, @bio, @filmography_json, datetime('now'))
      ON CONFLICT(person_id) DO UPDATE SET
        name=excluded.name, photo=excluded.photo, birthday=excluded.birthday, country=excluded.country,
        bio=excluded.bio, filmography_json=excluded.filmography_json, updated_at=datetime('now')
    `).run({
      person_id: personId,
      name: actor.name,
      photo: actor.photo || null,
      birthday: actor.birthday || null,
      country: actor.country || null,
      bio: actor.bio || null,
      filmography_json: JSON.stringify(actor.filmography),
    });

    res.json({ ...actor, person_id: personId });
  } catch (e) { next(e); }
});

export default router;
