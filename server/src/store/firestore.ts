import { FieldValue, type DocumentReference, type Firestore } from '@google-cloud/firestore';
import { sortDaysOff } from './daysOff.js';
import type { LinearTokens, DayOff, Store } from './types.js';

/** gRPC status code Firestore returns from delete({ exists: true }) when the document is missing. */
const NOT_FOUND = 5;

interface UserDoc {
  email?: string;
  linear?: LinearTokens | null;
}

interface DayOffDoc extends Omit<DayOff, 'id'> {
  created_by: string;
  created_at: string;
}

function toTokens(value: LinearTokens | null | undefined): LinearTokens | null {
  if (!value) return null;
  return { accessToken: value.accessToken, refreshToken: value.refreshToken, expiresAt: value.expiresAt };
}

function isNotFound(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === NOT_FOUND;
}

/**
 * Firestore-backed Store. Layout:
 * - users/{sub}: { email, linear: LinearTokens | null, updatedAt }
 * - nonWorkDays/{auto}: the team's shared days off (not per user). The collection keeps the feature's
 *   original name on purpose: Firestore cannot rename a collection, and moving documents would make a
 *   rollback silently lose edits.
 */
export function createFirestoreStore(db: Firestore): Store {
  const userRef = (sub: string): DocumentReference => db.collection('users').doc(sub);

  return {
    async getTokens(sub) {
      const snap = await userRef(sub).get();
      return toTokens((snap.data() as UserDoc | undefined)?.linear);
    },

    async saveTokens(sub, email, tokens) {
      await userRef(sub).set(
        { email, linear: toTokens(tokens), updatedAt: FieldValue.serverTimestamp() },
        { merge: true },
      );
    },

    async clearTokens(sub, expected) {
      const ref = userRef(sub);
      if (expected === undefined) {
        await ref.set({ linear: null, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        return true;
      }
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const stored = toTokens((snap.data() as UserDoc | undefined)?.linear);
        if (stored === null) return false;
        if (typeof expected === 'string' || expected === null) {
          if (stored.refreshToken !== expected) return false;
        } else {
          if (expected.refreshToken !== undefined && stored.refreshToken !== expected.refreshToken) {
            return false;
          }
          if (expected.accessToken !== undefined && stored.accessToken !== expected.accessToken) {
            return false;
          }
        }
        tx.update(ref, { linear: null, updatedAt: FieldValue.serverTimestamp() });
        return true;
      });
    },

    async swapTokens(sub, expectedRefreshToken, next) {
      const ref = userRef(sub);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const stored = toTokens((snap.data() as UserDoc | undefined)?.linear);
        if (stored === null) return null;
        if (stored.refreshToken !== expectedRefreshToken) return stored;
        tx.update(ref, { linear: toTokens(next), updatedAt: FieldValue.serverTimestamp() });
        return toTokens(next) as LinearTokens;
      });
    },

    async listDaysOff() {
      // Stored name is the feature's original one (see the layout note above)
      const snap = await db.collection('nonWorkDays').get();
      return sortDaysOff(
        snap.docs.map((doc) => {
          const d = doc.data() as DayOffDoc;
          return {
            id: doc.id,
            label: d.label,
            startDate: d.startDate,
            endDate: d.endDate,
            assigneeName: d.assigneeName ?? null,
          };
        }),
      );
    },

    async addDayOff(sub, input) {
      const doc: DayOffDoc = {
        label: input.label,
        startDate: input.startDate,
        endDate: input.endDate,
        assigneeName: input.assigneeName,
        created_by: sub,
        created_at: new Date().toISOString(),
      };
      // Stored name is the feature's original one (see the layout note above)
      const ref = await db.collection('nonWorkDays').add(doc);
      return { id: ref.id, ...input };
    },

    async deleteDayOff(id) {
      // Stored name is the feature's original one (see the layout note above)
      const ref = db.collection('nonWorkDays').doc(id);
      // delete() with exists:true fails with NOT_FOUND, so a missing id is reported without a read
      try {
        await ref.delete({ exists: true });
        return true;
      } catch (err) {
        if (isNotFound(err)) return false;
        throw err;
      }
    },
  };
}
