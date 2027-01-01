// One-off repair: movies saved with the release date (and JustWatch link) of another film of the
// same series, because the search used to trust the first result.
//
//   cd backend && npm run repair:dates -- --dry-run
//
// Only movies with an IMDb id are touched, and only when JustWatch has that exact id.
import { db, BACKUP_DIR } from '../db/index.js';
import * as justwatch from '../services/justwatch.js';
import { withBackup } from '../services/backup.js';

const DRY_RUN = process.argv.includes('--dry-run');
const REQUEST_GAP_MS = 300;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const movies = db.prepare(`SELECT id, title, imdb_id, release_date, jw_url FROM movies
    WHERE imdb_id IS NOT NULL ORDER BY id`).all();
  const fixes = [];
  let notFound = 0;
  let failed = 0;

  for (const movie of movies) {
    let jw;
    try {
      jw = await justwatch.findByTitle(movie.title, 'MOVIE', { imdbId: movie.imdb_id });
    } catch (error) {
      console.error(`#${movie.id} "${movie.title}": ${error.message}`);
      failed++;
      continue;
    } finally {
      await sleep(REQUEST_GAP_MS);
    }
    if (!jw) { notFound++; continue; }
    const releaseDate = jw.releaseDate || movie.release_date;
    if (releaseDate === movie.release_date && jw.url === movie.jw_url) continue;
    console.log(`#${movie.id} "${movie.title}": ${movie.release_date} -> ${releaseDate}`
      + (jw.url === movie.jw_url ? '' : ` (${movie.jw_url} -> ${jw.url})`));
    fixes.push({ id: movie.id, releaseDate, url: jw.url, score: jw.score, platforms: JSON.stringify(jw.platforms) });
  }

  console.log(`\n${movies.length} checked, ${fixes.length} to fix, ${notFound} not found on JustWatch (unchanged), ${failed} request(s) failed.`);
  if (failed) process.exitCode = 1;
  if (DRY_RUN || !fixes.length) return;

  const update = db.prepare(`UPDATE movies SET release_date = @releaseDate, jw_url = @url,
    jw_score = @score, jw_platforms = @platforms WHERE id = @id`);
  withBackup(db, BACKUP_DIR, () => db.transaction(() => fixes.forEach((fix) => update.run(fix)))());
  console.log('Saved (a backup was made first).');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
