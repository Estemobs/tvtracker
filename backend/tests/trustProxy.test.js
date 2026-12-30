import { describe, it, expect } from 'vitest';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { trustedProxyCount } from '../src/utils/trustProxy.js';

// Sends one request per X-Forwarded-For value to an app limited to one request per address.
async function statuses(trustProxy, forwardedFor) {
  const app = express();
  app.set('trust proxy', trustedProxyCount({ TRUST_PROXY: trustProxy }));
  app.use(rateLimit({ windowMs: 60_000, limit: 1, validate: false }));
  app.get('/', (req, res) => res.end());
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const result = [];
    for (const value of forwardedFor) {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/`, { headers: { 'X-Forwarded-For': value } });
      result.push(res.status);
    }
    return result;
  } finally {
    server.close();
  }
}

describe('trustedProxyCount', () => {
  it('trusts no proxy by default', () => {
    expect(trustedProxyCount({})).toBe(0);
    expect(trustedProxyCount({ TRUST_PROXY: '' })).toBe(0);
    expect(trustedProxyCount({ TRUST_PROXY: '2' })).toBe(2);
  });

  it.each(['true', '-1', '1.5', '10.0.0.0/8'])('refuses %s', (value) => {
    expect(() => trustedProxyCount({ TRUST_PROXY: value })).toThrow(/TRUST_PROXY/);
  });
});

describe('rate limits behind a proxy', () => {
  it('gives each client its own limit once the proxy is declared', async () => {
    expect(await statuses('1', ['203.0.113.1', '203.0.113.2', '203.0.113.1'])).toEqual([200, 200, 429]);
  });

  it('ignores addresses made up by the client', async () => {
    expect(await statuses('1', ['1.1.1.1, 203.0.113.1', '2.2.2.2, 203.0.113.1'])).toEqual([200, 429]);
    expect(await statuses('0', ['1.1.1.1', '2.2.2.2'])).toEqual([200, 429]);
  });
});
