-- "Mark as complete" and the season button used to tick episodes that had not aired yet,
-- so the show did not reopen when they came out. Untick them, once.
-- The 2-day margin protects imported history, whose dates can be early because of time zones.
UPDATE user_episodes
SET watched = 0, watched_at = NULL
WHERE watched = 1
  AND EXISTS (
    SELECT 1 FROM episodes e
    WHERE e.id = user_episodes.episode_id
      AND julianday(user_episodes.watched_at) < julianday(e.air_date) - 2
  );
