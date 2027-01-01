import { describe, it, expect } from 'vitest';
import { isStopgapPoster, needsRepair } from '../src/services/movieMatch.js';

const complete = { poster: 'https://images.metahub.space/poster/medium/tt1/img', duration: 90, release_date: '2020' };

describe('needsRepair', () => {
  it('accepts a complete movie with a real poster', () => {
    expect(needsRepair(complete)).toBe(false);
  });

  it('flags missing details and Wikimedia images', () => {
    expect(needsRepair({ ...complete, poster: null })).toBe(true);
    expect(needsRepair({ ...complete, duration: null })).toBe(true);
    for (const host of ['upload', 'thumb', 'commons']) {
      expect(needsRepair({ ...complete, poster: `https://${host}.wikimedia.org/x.png` })).toBe(true);
    }
    expect(isStopgapPoster(null)).toBe(false);
  });
});
