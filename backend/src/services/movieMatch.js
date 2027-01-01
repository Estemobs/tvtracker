// Pure title/year matching helpers, kept separate from catalog.js so they can be unit-tested
// without opening the SQLite database.

export function normalizeTitle(title) {
  return (title || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
}

export function yearOf(value) {
  const match = /(\d{4})/.exec(String(value || ''));
  return match ? match[1] : null;
}

// Repairing an old row is trickier than a fresh search: its title may be French (legacy
// iTunes/Wikipedia rows) while Cinemeta only knows the English one. An exact title match is
// always safe; otherwise only accept a single result from the same year, or Cinemeta's own top
// result when its year agrees. Never guess across years — a wrong poster is worse than none.
export function pickRepairMatch(candidates, title, year) {
  if (!Array.isArray(candidates) || !candidates.length) return null;
  const target = normalizeTitle(title);
  const wantedYear = year ? String(year) : null;
  const exact = candidates.filter((candidate) => normalizeTitle(candidate.title) === target);

  if (wantedYear) {
    const exactSameYear = exact.find((candidate) => candidate.year === wantedYear);
    if (exactSameYear) return exactSameYear;
    if (exact.length === 1) return exact[0];
  } else if (exact.length === 1) {
    return exact[0];
  }

  // Ambiguous exact titles with no year confirmation: staying empty is the safe choice.
  if (exact.length || !wantedYear) return null;

  const sameYear = candidates.filter((candidate) => candidate.year === wantedYear);
  if (sameYear.length === 1) return sameYear[0];
  // A localized title rarely matches Cinemeta's English one. Search ranking is then the only
  // signal left, so trust its first result only when the year corroborates it.
  return candidates[0]?.year === wantedYear ? candidates[0] : null;
}

// Picks the JustWatch search result that is really this film. The IMDb id settles it; without one
// on either side, the year must agree. One year apart (festival releases) also needs the same title:
// another film of the series may have come out the year before.
// Without any hint (shows), JustWatch's own ranking is the only signal.
export function pickJustWatchMatch(nodes, { title, imdbId = null, year = null } = {}) {
  if (!Array.isArray(nodes) || !nodes.length) return null;
  const idOf = (node) => node.content.externalIds?.imdbId || null;
  if (!imdbId && !year) return nodes[0];

  const sameId = imdbId && nodes.find((node) => idOf(node) === imdbId);
  if (sameId) return sameId;
  if (!year) return null;

  const gap = (node) => Math.abs((node.content.originalReleaseYear || Infinity) - Number(year));
  const target = normalizeTitle(title);
  const sameTitle = (node) => [node.content.title, node.content.originalTitle]
    .some((candidate) => normalizeTitle(candidate) === target);
  const close = nodes
    .filter((node) => !(imdbId && idOf(node)))
    .filter((node) => (gap(node) === 0 && !imdbId) || (gap(node) <= 1 && sameTitle(node)))
    .sort((a, b) => sameTitle(b) - sameTitle(a) || gap(a) - gap(b));
  return close[0] || null;
}

// A source that only knows the year must not replace a full date of that same year.
export function keepPreciseDate(saved, fresh) {
  return fresh && saved?.startsWith(fresh) ? saved : fresh;
}

// Wikipedia's lead image is often a title logo or an unrelated photo, and Wikimedia thumbnails
// disappear when a file is renamed. Such a poster is only a stopgap until a real one is found.
export function isStopgapPoster(url) {
  return /^https?:\/\/[^/]*\.wikimedia\.org\//.test(url || '');
}

export function needsRepair(movie) {
  return !movie.poster || !movie.duration || !movie.release_date || isStopgapPoster(movie.poster);
}
