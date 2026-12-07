import { Firestore } from '@google-cloud/firestore';
import { afterAll, describe, expect, it } from 'vitest';
import { createFirestoreStore } from '../src/store/firestore.js';
import { DaysOffLimitError } from '../src/store/types.js';
import { runStoreContract } from './store.contract.js';

// Runs only against the Firestore emulator (FIRESTORE_EMULATOR_HOST set), never a real project.
const emulator = Boolean(process.env['FIRESTORE_EMULATOR_HOST']);
let db: Firestore | null = null;

runStoreContract(
  'firestore',
  () => {
    db ??= new Firestore({ projectId: 'ganttsmart-test' });
    return createFirestoreStore(db);
  },
  emulator,
);

// Close the client's gRPC channels so the run exits instead of hanging on open handles.
afterAll(async () => {
  await db?.terminate();
});

describe('createFirestoreStore days off collection name', () => {
  // The feature is called Days Off, but the Firestore collection deliberately keeps its original
  // name: Firestore cannot rename a collection, and a rename would orphan every stored entry (and
  // lose edits on rollback). Do not change this without a data migration.
  it('stays on the original nonWorkDays collection: the name is deliberately not renamed', async () => {
    const names: string[] = [];
    const mockDb = {
      collection: (name: string) => {
        names.push(name);
        return {
          get: () => Promise.resolve({ docs: [] }),
          add: () => Promise.resolve({ id: 'new-id' }),
          doc: () => ({ delete: () => Promise.resolve() }),
        };
      },
    };
    const store = createFirestoreStore(mockDb as unknown as Firestore);

    await store.listDaysOff();
    await store.addDayOff('sub', { label: 'x', startDate: '2026-11-26', endDate: '2026-11-26', assigneeName: null });
    await store.deleteDayOff('some-id');

    expect(names).toEqual(['nonWorkDays', 'nonWorkDays', 'nonWorkDays']);
  });
});

describe('createFirestoreStore.addDayOff transactional maxEntries', () => {
  it('creates inside a transaction via col.count() when below maxEntries and throws DaysOffLimitError at limit', async () => {
    let count = 999;
    let createdCount = 0;
    const countQuery = { __agg: 'count' };
    const seenQueries: unknown[] = [];
    const mockCol = {
      count: () => countQuery,
      doc: () => ({ id: `doc-${String(++createdCount)}` }),
    };
    const mockDb = {
      collection: (name: string) => {
        expect(name).toBe('nonWorkDays');
        return mockCol;
      },
      runTransaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
        const tx = {
          get: (query: unknown) => {
            seenQueries.push(query);
            return Promise.resolve({ data: () => ({ count }) });
          },
          create: () => {
            count++;
          },
        };
        return fn(tx);
      },
    };
    const store = createFirestoreStore(mockDb as unknown as Firestore);
    const input = { label: 'x', startDate: '2026-11-26', endDate: '2026-11-26', assigneeName: null };

    const added = await store.addDayOff('sub-1', input, { maxEntries: 1000 });
    expect(added).toEqual({ id: 'doc-1', ...input });
    expect(seenQueries).toEqual([countQuery]);
    expect(count).toBe(1000);

    await expect(store.addDayOff('sub-1', input, { maxEntries: 1000 })).rejects.toBeInstanceOf(DaysOffLimitError);
    expect(seenQueries).toEqual([countQuery, countQuery]);
    expect(count).toBe(1000);
    expect(createdCount).toBe(1);
  });
});
