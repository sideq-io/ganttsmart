import { describe, expect, it } from 'vitest';
import { createRateLimiter } from '../src/linear/rateLimit.js';

describe('createRateLimiter', () => {
  it('allows up to maxRequests within windowMs and rejects subsequent requests with Retry-After', () => {
    let now = 10_000;
    const limiter = createRateLimiter({ maxRequests: 3, windowMs: 60_000, now: () => now });

    expect(limiter.consume('u1')).toEqual({ allowed: true });
    now += 15_000;
    expect(limiter.consume('u1')).toEqual({ allowed: true });
    now += 15_000;
    expect(limiter.consume('u1')).toEqual({ allowed: true });

    // 40_000: oldest entry is at 10_000, expires at 70_000 -> 30s remaining.
    expect(limiter.consume('u1')).toEqual({ allowed: false, retryAfterSeconds: 30 });

    // Advance just past 70_000: oldest entry expires, next oldest is 25_000.
    now = 70_000;
    expect(limiter.consume('u1')).toEqual({ allowed: true });
    expect(limiter.consume('u1')).toEqual({ allowed: false, retryAfterSeconds: 15 });
  });

  it('bounds memory by pruning expired entries and evicting LRU keys when maxKeys is exceeded', () => {
    let now = 1_000;
    const limiter = createRateLimiter({ maxRequests: 2, windowMs: 1_000, maxKeys: 2, now: () => now });

    expect(limiter.consume('a')).toEqual({ allowed: true });
    expect(limiter.consume('a')).toEqual({ allowed: true });
    expect(limiter.consume('b')).toEqual({ allowed: true });
    // Adding 'c' exceeds maxKeys=2, evicting least-recently-used key 'a'.
    expect(limiter.consume('c')).toEqual({ allowed: true });

    // 'a' was evicted, so its counter was reset and it can consume again immediately.
    expect(limiter.consume('a')).toEqual({ allowed: true });

    // Advance past windowMs so 'b' and 'c' expire; adding 'd' prunes expired keys first.
    now += 2_000;
    expect(limiter.consume('d')).toEqual({ allowed: true });
    expect(limiter.consume('a')).toEqual({ allowed: true });
  });
});
