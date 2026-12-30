// Number of reverse proxies in front of the app, for Express's `trust proxy`. It must be a count:
// `true` would let any client choose its own address with X-Forwarded-For and dodge the limits.
export function trustedProxyCount(env = process.env) {
  const value = String(env.TRUST_PROXY ?? '').trim();
  if (value === '') return 0;
  if (!/^\d{1,2}$/.test(value)) {
    throw new Error(`TRUST_PROXY doit être un nombre de proxys (0, 1, 2…), pas « ${value} ».`);
  }
  return Number(value);
}
