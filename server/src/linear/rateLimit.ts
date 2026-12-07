export interface RateLimitOptions {
  maxRequests: number;
  windowMs: number;
  now?: () => number;
  maxKeys?: number;
}

export type RateLimitResult = { allowed: true } | { allowed: false; retryAfterSeconds: number };

export interface RateLimiter {
  consume(key: string): RateLimitResult;
}

const DEFAULT_MAX_KEYS = 10_000;

/**
 * In-memory per-key sliding-window rate limiter with bounded key storage.
 * Expired entries are pruned lazily on access and evicted LRU-first if the map exceeds `maxKeys`.
 */
export function createRateLimiter(opts: RateLimitOptions): RateLimiter {
  const { maxRequests, windowMs } = opts;
  const now = opts.now ?? Date.now;
  const maxKeys = opts.maxKeys ?? DEFAULT_MAX_KEYS;
  const buckets = new Map<string, number[]>();

  function pruneStale(cutoff: number): void {
    for (const [k, ts] of buckets) {
      if (ts.length === 0 || ts[ts.length - 1] <= cutoff) {
        buckets.delete(k);
      }
    }
    if (buckets.size > maxKeys) {
      for (const k of buckets.keys()) {
        if (buckets.size <= maxKeys) break;
        buckets.delete(k);
      }
    }
  }

  return {
    consume(key) {
      if (maxRequests <= 0) {
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(windowMs / 1000)) };
      }

      const t = now();
      const cutoff = t - windowMs;
      const existing = buckets.get(key);
      let timestamps: number[];
      if (existing) {
        let firstValid = 0;
        while (firstValid < existing.length && existing[firstValid] <= cutoff) {
          firstValid++;
        }
        timestamps = firstValid > 0 ? existing.slice(firstValid) : existing;
        // Refresh insertion order for LRU eviction.
        buckets.delete(key);
      } else {
        timestamps = [];
      }

      if (timestamps.length >= maxRequests) {
        buckets.set(key, timestamps);
        const retryAfterMs = Math.max(1, timestamps[0] + windowMs - t);
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)) };
      }

      timestamps.push(t);
      buckets.set(key, timestamps);
      if (buckets.size > maxKeys) {
        pruneStale(cutoff);
      }
      return { allowed: true };
    },
  };
}
