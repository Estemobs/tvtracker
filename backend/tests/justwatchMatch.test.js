import { describe, it, expect } from 'vitest';
import { keepPreciseDate, pickJustWatchMatch } from '../src/services/movieMatch.js';

const node = (title, originalReleaseYear, imdbId = null) => ({
  content: { title, originalTitle: title, originalReleaseYear, externalIds: { imdbId } },
});
const noWayHome = node('Spider-Man: No Way Home', 2021, 'tt10872600');
const spiderMan = node('Spider-Man', 2002, 'tt0145487');
const results = [noWayHome, spiderMan];

describe('pickJustWatchMatch', () => {
  it('follows the IMDb id, not the ranking or a wrong saved year', () => {
    expect(pickJustWatchMatch(results, { title: 'Spider-Man', imdbId: 'tt0145487', year: '2021' })).toBe(spiderMan);
  });

  it('never returns a result that has another IMDb id', () => {
    expect(pickJustWatchMatch([noWayHome], { title: 'Spider-Man', imdbId: 'tt0145487', year: '2021' })).toBeNull();
  });

  it('uses the year when the IMDb id is unknown', () => {
    expect(pickJustWatchMatch(results, { title: 'Spider-Man', year: '2002' })).toBe(spiderMan);
    expect(pickJustWatchMatch(results, { title: 'Spider-Man', year: '1990' })).toBeNull();
  });

  it('prefers the same title between two films with the same title or year', () => {
    const old = node('Wonder Woman', 2009);
    const recent = node('Wonder Woman', 2017);
    const other = node('My Wonder Women', 2017);
    expect(pickJustWatchMatch([old, other, recent], { title: 'Wonder Woman', year: '2017' })).toBe(recent);
  });

  it('refuses another film of the series released the year before', () => {
    const sequel = node('Jumanji: The Next Level', 2019);
    expect(pickJustWatchMatch([sequel], { title: 'Jumanji: Open World', year: '2020' })).toBeNull();
    expect(pickJustWatchMatch([sequel], { title: 'Jumanji: Open World', imdbId: 'tt26735127', year: '2019' })).toBeNull();
  });

  it('accepts one year of difference with the same title', () => {
    expect(pickJustWatchMatch(results, { title: 'Spider-Man', year: '2003' })).toBe(spiderMan);
  });

  it('keeps the first result without any hint', () => {
    expect(pickJustWatchMatch(results, { title: 'Spider-Man' })).toBe(noWayHome);
    expect(pickJustWatchMatch([], { title: 'Spider-Man' })).toBeNull();
  });
});

describe('keepPreciseDate', () => {
  it('only keeps the saved date when it is the same year in full', () => {
    expect(keepPreciseDate('2002-05-01', '2002')).toBe('2002-05-01');
    expect(keepPreciseDate('2021-12-15', '2002')).toBe('2002');
    expect(keepPreciseDate(null, '2002')).toBe('2002');
    expect(keepPreciseDate('2002-05-01', null)).toBeNull();
  });
});
