import { randomUUID } from 'node:crypto';
import { FieldValue, type DocumentReference, type Firestore } from '@google-cloud/firestore';
import { sortDaysOff } from './daysOff.js';
import { DaysOffLimitError, type LinearTokens, type DayOff, type Store } from './types.js';

/** gRPC status code Firestore returns from delete({ exists: true }) when the document is missing. */
const NOT_FOUND = 5;

interface UserDoc {
  email?: string;
  linear?: LinearTokens | null;
  linearGrantId?: string | null;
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
 * - users/{sub}: { email, linear: LinearTokens | null, linearGrantId: string | null, updatedAt }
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

    async getTokenRecord(sub) {
      const snap = await userRef(sub).get();
      const data = snap.data() as UserDoc | undefined;
      const tokens = toTokens(data?.linear);
      if (!tokens) return null;
      return { tokens, grantId: data?.linearGrantId ?? null };
    },

    async saveTokens(sub, email, tokens) {
      await userRef(sub).set(
        { email, linear: toTokens(tokens), linearGrantId: randomUUID(), updatedAt: FieldValue.serverTimestamp() },
        { merge: true },
      );
    },

    async clearTokens(sub, expected) {
      const ref = userRef(sub);
      if (expected === undefined) {
        await ref.set({ linear: null, linearGrantId: null, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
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
        tx.update(ref, { linear: null, linearGrantId: null, updatedAt: FieldValue.serverTimestamp() });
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
        const nextCopy: LinearTokens = {
          accessToken: next.accessToken,
          refreshToken: next.refreshToken,
          expiresAt: next.expiresAt,
        };
        tx.update(ref, { linear: nextCopy, updatedAt: FieldValue.serverTimestamp() });
        return nextCopy;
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

    async addDayOff(sub, input, opts) {
      const doc: DayOffDoc = {
        label: input.label,
        startDate: input.startDate,
        endDate: input.endDate,
        assigneeName: input.assigneeName,
        created_by: sub,
        created_at: new Date().toISOString(),
      };
      // Stored name is the feature's original one (see the layout note above)
      const col = db.collection('nonWorkDays');
      if (opts?.maxEntries !== undefined) {
        const maxEntries = opts.maxEntries;
        return db.runTransaction(async (tx) => {
          // Counting the full collection inside the transaction range-locks nonWorkDays, serializing
          // capped adds (and concurrent deletes), which is intentional and fine at this table size.
          const snap = await tx.get(col.count());
          if (snap.data().count >= maxEntries) {
            throw new DaysOffLimitError(maxEntries);
          }
          const ref = col.doc();
          tx.create(ref, doc);
          return { id: ref.id, ...input };
        });
      }
      const ref = await col.add(doc);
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
