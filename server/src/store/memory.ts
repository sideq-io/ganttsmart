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
    async getTokens(sub) {
      const linear = users.get(sub)?.linear;
      return linear ? copy(linear) : null;
    },

    async getTokenRecord(sub) {
      const data = users.get(sub);
      if (!data?.linear) return null;
      return { tokens: copy(data.linear), grantId: data.linearGrantId };
    },

    async saveTokens(sub, email, tokens) {
      const data = user(sub);
      data.email = email;
      data.linear = copy(tokens);
      data.linearGrantId = randomUUID();
    },

    async clearTokens(sub, expected) {
      const data = users.get(sub);
      if (expected !== undefined) {
        if (!data || data.linear === null) return false;
        if (typeof expected === 'string' || expected === null) {
          if (data.linear.refreshToken !== expected) return false;
        } else {
          if (expected.refreshToken !== undefined && data.linear.refreshToken !== expected.refreshToken) {
            return false;
          }
          if (expected.accessToken !== undefined && data.linear.accessToken !== expected.accessToken) {
            return false;
          }
        }
        data.linear = null;
        data.linearGrantId = null;
        return true;
      }
      if (data) {
        data.linear = null;
        data.linearGrantId = null;
      }
      return true;
    },

    // Single-threaded JS: no await between read and write, so this is atomic.
    async swapTokens(sub, expectedRefreshToken, next) {
      const data = users.get(sub);
      const stored = data?.linear ?? null;
      if (!data || stored === null) return null;
      if (stored.refreshToken !== expectedRefreshToken) return copy(stored);
      data.linear = copy(next);
      return copy(next);
    },

    async listDaysOff() {
      return sortDaysOff([...daysOff.values()].map((e) => ({ ...e })));
    },

    async addDayOff(_sub, input, opts) {
      if (opts?.maxEntries !== undefined && daysOff.size >= opts.maxEntries) {
        throw new DaysOffLimitError(opts.maxEntries);
      }
      const entry: DayOff = { id: randomUUID(), ...input };
      daysOff.set(entry.id, entry);
      return { ...entry };
    },

    async deleteDayOff(id) {
      return daysOff.delete(id);
    },
  };
}
