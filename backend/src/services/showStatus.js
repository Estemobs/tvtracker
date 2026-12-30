import { db } from '../db/index.js';

// An episode counts once it has aired. A watched episode always counts: imports may tick episodes
// that have no known air date.
const AIRED = `(e.air_date IS NOT NULL AND e.air_date != '' AND e.air_date <= date('now'))`;

export function showProgress(userId, showId) {
  return db.prepare(`
    SELECT COUNT(*) AS total, COALESCE(SUM(ue.watched = 1), 0) AS watched
    FROM episodes e LEFT JOIN user_episodes ue ON ue.episode_id = e.id AND ue.user_id = ?
    WHERE e.show_id = ? AND (${AIRED} OR ue.watched = 1)
  `).get(userId, showId);
}

export function recomputeShowStatus(userId, showId) {
  const { watched, total } = showProgress(userId, showId);
  db.prepare('UPDATE user_shows SET status = ? WHERE user_id = ? AND show_id = ?')
    .run(total > 0 && watched === total ? 'completed' : 'in_progress', userId, showId);
}

// Puts completed shows back in progress when an episode their user has not watched is out.
export function reopenCompletedShows() {
  db.prepare(`
    UPDATE user_shows SET status = 'in_progress'
    WHERE status = 'completed' AND EXISTS (
      SELECT 1 FROM episodes e
      LEFT JOIN user_episodes ue ON ue.episode_id = e.id AND ue.user_id = user_shows.user_id
      WHERE e.show_id = user_shows.show_id AND ${AIRED} AND COALESCE(ue.watched, 0) = 0
    )
  `).run();
}

export function airedEpisodeIds(showId, season = null) {
  return db.prepare(`SELECT e.id FROM episodes e WHERE e.show_id = ? AND (? IS NULL OR e.season = ?) AND ${AIRED}`)
    .all(showId, season, season).map((e) => e.id);
}
