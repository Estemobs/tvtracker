import { fetchWithRetry } from './httpRetry.js';
import { pickJustWatchMatch } from './movieMatch.js';

// JustWatch has no official public API — this hits the same undocumented GraphQL endpoint their
// own website uses (no key required). It's the only keyless source that actually reflects real
// streaming-platform popularity (Netflix, Disney+, etc.), which is the whole point: it replaces
// the old "trending" that was really just "today's US TV schedule" and "most followed by our own
// tiny user base" — neither is a real trending signal. Being unofficial, it can break without
// notice; callers should treat failures as non-fatal.
const GRAPHQL_URL = 'https://apis.justwatch.com/graphql';
const IMAGE_BASE = 'https://images.justwatch.com';

function posterUrl(path) {
  if (!path) return null;
  return `${IMAGE_BASE}${path.replace('{profile}', 's332').replace('{format}', 'webp')}`;
}

// Only subscription/free offers count as "available on this platform" for a trending badge —
// rental/purchase offers exist for almost everything and would make the badge list meaningless.
function dedupedNames(offers, types) {
  const seen = new Set();
  const platforms = [];
  for (const offer of offers || []) {
    if (!types.includes(offer.monetizationType)) continue;
    const name = offer.package?.clearName;
    if (!name || seen.has(name)) continue;
    seen.add(name);
    platforms.push(name);
  }
  return platforms.slice(0, 4);
}

const extractPlatforms = (offers) => dedupedNames(offers, ['FLATRATE', 'FREE']);

// A show/movie detail page has room to actually say "where can I watch this" — unlike the Top10
// badge, showing rental/purchase options here (only when there's no subscription option at all)
// beats showing nothing for a newer film that isn't included with any subscription yet.
function extractPlatformsForDetail(offers) {
  const flatrate = extractPlatforms(offers);
  return flatrate.length > 0 ? flatrate : dedupedNames(offers, ['RENT', 'BUY']);
}

async function fetchTitles(root, { objectType, genres, excludeGenres, productionCountries, first }) {
  const filter = { objectTypes: [objectType] };
  if (genres) filter.genres = genres;
  if (excludeGenres) filter.excludeGenres = excludeGenres;
  if (productionCountries) filter.productionCountries = productionCountries;

  const query = `
    query GetTitles($country: Country!, $language: Language!, $first: Int!, $filter: TitleFilter) {
      titles: ${root}(country: $country, first: $first, filter: $filter) {
        edges {
          node {
            objectType
            content(country: $country, language: $language) { title posterUrl originalReleaseYear }
            offers(country: $country, platform: WEB) { monetizationType package { clearName } }
          }
        }
      }
    }
  `;
  const resp = await fetchWithRetry(GRAPHQL_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables: { country: 'FR', language: 'fr', first, filter } }),
  });
  if (!resp.ok) throw new Error(`JustWatch error (${resp.status})`);
  const { data, errors } = await resp.json();
  if (errors?.length) throw new Error(errors[0].message);

  return data.titles.edges.map(({ node }, i) => ({
    rank: i + 1,
    title: node.content.title,
    poster: posterUrl(node.content.posterUrl),
    year: node.content.originalReleaseYear ? String(node.content.originalReleaseYear) : null,
    platforms: extractPlatforms(node.offers),
  }));
}

// Looks up one specific title by name (not a ranking) to enrich this app's own catalog entries —
// TVmaze/Wikipedia never say *where* something streams (beyond a single platform mention buried in
// prose, if that), and neither exposes a rating. JustWatch has both: real per-platform availability
// and a rating (IMDb's, falling back to TMDB's — JustWatch aggregates several, these two are the
// ones actually populated in practice), plus its own page as a single "more info" link. Called once
// per show/movie at cache time (see catalog.js), not per page view.
// The top result can be another film of the same series, so pass `imdbId` and `year` when known.
export async function findByTitle(title, objectType, { imdbId = null, year = null } = {}) {
  const query = `
    query FindTitle($country: Country!, $language: Language!, $filter: TitleFilter) {
      popularTitles(country: $country, first: 8, filter: $filter) {
        edges {
          node {
            content(country: $country, language: $language) {
              title
              originalTitle
              originalReleaseYear
              externalIds { imdbId }
              fullPath
              runtime
              originalReleaseDate
              scoring { imdbScore tmdbScore }
            }
            offers(country: $country, platform: WEB) { monetizationType package { clearName } }
          }
        }
      }
    }
  `;
  const resp = await fetchWithRetry(GRAPHQL_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables: { country: 'FR', language: 'fr', filter: { objectTypes: [objectType], searchQuery: title } } }),
  });
  if (!resp.ok) throw new Error(`JustWatch error (${resp.status})`);
  const { data, errors } = await resp.json();
  if (errors?.length) throw new Error(errors[0].message);

  const node = pickJustWatchMatch(data.popularTitles.edges.map((edge) => edge.node), { title, imdbId, year });
  if (!node) return null;
  const score = node.content.scoring?.imdbScore ?? node.content.scoring?.tmdbScore ?? null;
  return {
    platforms: extractPlatformsForDetail(node.offers),
    score: score != null ? Math.round(score * 10) / 10 : null,
    url: node.content.fullPath ? `https://www.justwatch.com${node.content.fullPath}` : null,
    runtime: node.content.runtime || null,
    releaseDate: node.content.originalReleaseDate || null,
  };
}

// These are shown to the user as-is now (title/poster straight from JustWatch, see explore.js's
// formatJustWatchItems) rather than being resolved+filtered against TVmaze/Wikipedia first, so
// `first` only needs a small buffer over the 10 actually displayed, not the large padding a
// resolve-and-filter step used to need to still end up with 10 after some inevitably failed.
export const getPopular = (objectType, opts = {}) => fetchTitles('popularTitles', { objectType, first: 12, ...opts });
export const getNew = (objectType, opts = {}) => fetchTitles('newTitles', { objectType, first: 12, ...opts });

// JustWatch's own genre vocabulary (shortName codes), used for movie genre browsing — a curated
// subset in the order/grouping that reads naturally as a genre picker.
export const MOVIE_GENRES = [
  { value: 'act', label: 'Action & Adventure' },
  { value: 'cmy', label: 'Comedy' },
  { value: 'drm', label: 'Drama' },
  { value: 'hrr', label: 'Horror' },
  { value: 'rma', label: 'Romantic comedy' },
  { value: 'scf', label: 'Science-Fiction' },
  { value: 'trl', label: 'Mystery & Thriller' },
  { value: 'fnt', label: 'Fantasy' },
  { value: 'ani', label: 'Animation' },
  { value: 'crm', label: 'Crime' },
  { value: 'war', label: 'War' },
  { value: 'doc', label: 'Documentary' },
];
