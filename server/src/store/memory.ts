import { randomUUID } from 'node:crypto';
import { sortDaysOff } from './daysOff.js';
import { DaysOffLimitError, type LinearTokens, type DayOff, type Store } from './types.js';

interface UserData {
  email: string | null;
  linear: LinearTokens | null;
  linearGrantId: string | null;
}

/** In-memory Store for local development and tests. Data is lost on restart. */
export function createMemoryStore(): Store {
  const users = new Map<string, UserData>();
  const daysOff = new Map<string, DayOff>();

  function user(sub: string): UserData {
    let data = users.get(sub);
    if (!data) {
      data = { email: null, linear: null, linearGrantId: null };
      users.set(sub, data);
    }
    return data;
  }

  // Copies keep callers from mutating stored state.
  const copy = (tokens: LinearTokens): LinearTokens => ({ ...tokens });

  return {
    getTokens(sub) {
      const linear = users.get(sub)?.linear;
      return Promise.resolve(linear ? copy(linear) : null);
    },

    getTokenRecord(sub) {
      const data = users.get(sub);
      if (!data?.linear) return Promise.resolve(null);
      return Promise.resolve({ tokens: copy(data.linear), grantId: data.linearGrantId });
    },

    saveTokens(sub, email, tokens) {
      const data = user(sub);
      data.email = email;
      data.linear = copy(tokens);
      data.linearGrantId = randomUUID();
      return Promise.resolve();
    },

    clearTokens(sub, expected) {
      const data = users.get(sub);
      if (expected !== undefined) {
        if (!data || data.linear === null) return Promise.resolve(false);
        if (typeof expected === 'string' || expected === null) {
          if (data.linear.refreshToken !== expected) return Promise.resolve(false);
        } else {
          if (expected.refreshToken !== undefined && data.linear.refreshToken !== expected.refreshToken) {
            return Promise.resolve(false);
          }
          if (expected.accessToken !== undefined && data.linear.accessToken !== expected.accessToken) {
            return Promise.resolve(false);
          }
        }
        data.linear = null;
        data.linearGrantId = null;
        return Promise.resolve(true);
      }
      if (data) {
        data.linear = null;
        data.linearGrantId = null;
      }
      return Promise.resolve(true);
    },

    // Single-threaded JS: no await between read and write, so this is atomic.
    swapTokens(sub, expectedRefreshToken, next) {
      const data = users.get(sub);
      const stored = data?.linear ?? null;
      if (!data || stored === null) return Promise.resolve(null);
      if (stored.refreshToken !== expectedRefreshToken) return Promise.resolve(copy(stored));
      data.linear = copy(next);
      return Promise.resolve(copy(next));
    },

    listDaysOff() {
      return Promise.resolve(sortDaysOff([...daysOff.values()].map((e) => ({ ...e }))));
    },

    addDayOff(_sub, input, opts) {
      if (opts?.maxEntries !== undefined && daysOff.size >= opts.maxEntries) {
        return Promise.reject(new DaysOffLimitError(opts.maxEntries));
      }
      const entry: DayOff = { id: randomUUID(), ...input };
      daysOff.set(entry.id, entry);
      return Promise.resolve({ ...entry });
    },

    deleteDayOff(id) {
      return Promise.resolve(daysOff.delete(id));
    },
  };
}
