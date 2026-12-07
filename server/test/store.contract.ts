import { beforeEach, describe, expect, it } from 'vitest';
import { DaysOffLimitError, type LinearTokens, type Store } from '../src/store/types.js';

const tokensA: LinearTokens = { accessToken: 'access-a', refreshToken: 'refresh-a', expiresAt: 1_000 };
const tokensB: LinearTokens = { accessToken: 'access-b', refreshToken: 'refresh-b', expiresAt: 2_000 };
const tokensC: LinearTokens = { accessToken: 'access-c', refreshToken: 'refresh-c', expiresAt: 3_000 };

let counter = 0;

/**
 * Shared behavioural contract every Store implementation must satisfy. Pass `enabled = false` to
 * register the suite as skipped (e.g. Firestore without an emulator).
 */
export function runStoreContract(name: string, makeStore: () => Store, enabled = true): void {
  (enabled ? describe : describe.skip)(`Store contract: ${name}`, () => {
    let store: Store;
    let alice: string;
    let bob: string;

    beforeEach(() => {
      store = makeStore();
      // Unique subs per test so a shared backend (the Firestore emulator) never leaks state between tests.
      counter += 1;
      const run = `${String(Date.now())}-${Math.random().toString(36).slice(2)}-${String(counter)}`;
      alice = `alice-${run}`;
      bob = `bob-${run}`;
    });

    describe('tokens', () => {
      it('returns null when nothing is stored', async () => {
        expect(await store.getTokens(alice)).toBeNull();
      });

      it('round-trips save, get and clear', async () => {
        await store.saveTokens(alice, 'alice@bluecore.energy', tokensA);
        expect(await store.getTokens(alice)).toEqual(tokensA);

        await store.saveTokens(alice, 'alice@bluecore.energy', tokensB);
        expect(await store.getTokens(alice)).toEqual(tokensB);

        await store.clearTokens(alice);
        expect(await store.getTokens(alice)).toBeNull();
      });

      it('stores a null refresh token and expiry', async () => {
        const bare: LinearTokens = { accessToken: 'only-access', refreshToken: null, expiresAt: null };
        await store.saveTokens(alice, 'alice@bluecore.energy', bare);
        expect(await store.getTokens(alice)).toEqual(bare);
      });

      it('swapTokens with the matching refresh token writes and returns next', async () => {
        await store.saveTokens(alice, 'alice@bluecore.energy', tokensA);
        expect(await store.swapTokens(alice, 'refresh-a', tokensB)).toEqual(tokensB);
        expect(await store.getTokens(alice)).toEqual(tokensB);
      });

      it('swapTokens with a stale refresh token returns the stored tokens and does not overwrite', async () => {
        await store.saveTokens(alice, 'alice@bluecore.energy', tokensA);
        await store.swapTokens(alice, 'refresh-a', tokensB); // the winner
        expect(await store.swapTokens(alice, 'refresh-a', tokensC)).toEqual(tokensB); // the loser
        expect(await store.getTokens(alice)).toEqual(tokensB);
      });

      it('swapTokens with nothing stored returns null without writing', async () => {
        expect(await store.swapTokens(alice, 'refresh-a', tokensB)).toBeNull();
        expect(await store.getTokens(alice)).toBeNull();
      });

      it('swapTokens after clearTokens returns null without writing', async () => {
        await store.saveTokens(alice, 'alice@bluecore.energy', tokensA);
        await store.clearTokens(alice);
        expect(await store.swapTokens(alice, 'refresh-a', tokensB)).toBeNull();
        expect(await store.getTokens(alice)).toBeNull();
      });

      it('clearTokens with matching expectedRefreshToken clears and returns true', async () => {
        await store.saveTokens(alice, 'alice@bluecore.energy', tokensA);
        expect(await store.clearTokens(alice, 'refresh-a')).toBe(true);
        expect(await store.getTokens(alice)).toBeNull();
      });

      it('clearTokens with null expectedRefreshToken clears when stored refresh token is null', async () => {
        await store.saveTokens(alice, 'alice@bluecore.energy', { ...tokensA, refreshToken: null });
        expect(await store.clearTokens(alice, null)).toBe(true);
        expect(await store.getTokens(alice)).toBeNull();
      });

      it('clearTokens with matching object { refreshToken, accessToken } clears and returns true', async () => {
        await store.saveTokens(alice, 'alice@bluecore.energy', tokensA);
        expect(await store.clearTokens(alice, { refreshToken: 'refresh-a', accessToken: 'access-a' })).toBe(true);
        expect(await store.getTokens(alice)).toBeNull();
      });

      it('clearTokens with matching refreshToken but mismatched accessToken does not clear', async () => {
        await store.saveTokens(alice, 'alice@bluecore.energy', tokensA);
        expect(await store.clearTokens(alice, { refreshToken: 'refresh-a', accessToken: 'access-new' })).toBe(false);
        expect(await store.getTokens(alice)).toEqual(tokensA);
      });

      it('clearTokens with matching null refreshToken but mismatched accessToken does not clear', async () => {
        await store.saveTokens(alice, 'alice@bluecore.energy', {
          ...tokensA,
          refreshToken: null,
          accessToken: 'access-new',
        });
        expect(await store.clearTokens(alice, { refreshToken: null, accessToken: 'access-old' })).toBe(false);
        expect(await store.getTokens(alice)).toEqual({
          ...tokensA,
          refreshToken: null,
          accessToken: 'access-new',
        });
      });

      it('clearTokens with null expectedRefreshToken does not clear when stored has refresh token', async () => {
        await store.saveTokens(alice, 'alice@bluecore.energy', tokensA);
        expect(await store.clearTokens(alice, null)).toBe(false);
        expect(await store.getTokens(alice)).toEqual(tokensA);
      });

      it('clearTokens with non-matching expectedRefreshToken does not clear and returns false', async () => {
        await store.saveTokens(alice, 'alice@bluecore.energy', tokensA);
        expect(await store.clearTokens(alice, 'stale-refresh')).toBe(false);
        expect(await store.getTokens(alice)).toEqual(tokensA);
      });

      it('clearTokens with expectedRefreshToken on empty store returns false', async () => {
        expect(await store.clearTokens(alice, 'refresh-a')).toBe(false);
      });

      it('clearTokens with no expectedRefreshToken clears unconditionally and returns true', async () => {
        await store.saveTokens(alice, 'alice@bluecore.energy', tokensA);
        expect(await store.clearTokens(alice)).toBe(true);
        expect(await store.getTokens(alice)).toBeNull();
      });

      it('getTokenRecord tracks a stable grantId across swapTokens and rotates it on saveTokens', async () => {
        expect(await store.getTokenRecord(alice)).toBeNull();
        await store.saveTokens(alice, 'alice@bluecore.energy', tokensA);
        const first = await store.getTokenRecord(alice);
        expect(first?.tokens).toEqual(tokensA);
        expect(typeof first?.grantId).toBe('string');

        await store.swapTokens(alice, 'refresh-a', tokensB);
        const refreshed = await store.getTokenRecord(alice);
        expect(refreshed?.tokens).toEqual(tokensB);
        expect(refreshed?.grantId).toBe(first?.grantId);

        await store.saveTokens(alice, 'alice@bluecore.energy', tokensC);
        const reconnected = await store.getTokenRecord(alice);
        expect(reconnected?.tokens).toEqual(tokensC);
        expect(typeof reconnected?.grantId).toBe('string');
        expect(reconnected?.grantId).not.toBe(first?.grantId);

        await store.clearTokens(alice);
        expect(await store.getTokenRecord(alice)).toBeNull();
      });

      it('isolates tokens between users', async () => {
        await store.saveTokens(alice, 'alice@bluecore.energy', tokensA);
        await store.saveTokens(bob, 'bob@bluecore.energy', tokensB);
        expect(await store.getTokens(alice)).toEqual(tokensA);
        expect(await store.getTokens(bob)).toEqual(tokensB);

        // Alice's refresh token means nothing for Bob.
        expect(await store.swapTokens(bob, 'refresh-a', tokensC)).toEqual(tokensB);
        await store.clearTokens(alice);
        expect(await store.getTokens(alice)).toBeNull();
        expect(await store.getTokens(bob)).toEqual(tokensB);
      });
    });

    describe('days off', () => {
      // The calendar is shared by every user, so a shared backend (the Firestore emulator) can hold
      // entries from other tests: these look entries up by the unique label of this run.
      let tag: string;
      beforeEach(() => {
        tag = alice.replace('alice-', 'nwd-');
      });
      const mine = async () => (await store.listDaysOff()).filter((e) => e.label.startsWith(tag));

      it('adds a company-wide entry and lists it with its generated id', async () => {
        const added = await store.addDayOff(alice, {
          label: `${tag} Thanksgiving`,
          startDate: '2026-11-26',
          endDate: '2026-11-26',
          assigneeName: null,
        });
        expect(added.id).toMatch(/^[A-Za-z0-9_-]{1,128}$/);
        expect(added).toEqual({
          id: added.id,
          label: `${tag} Thanksgiving`,
          startDate: '2026-11-26',
          endDate: '2026-11-26',
          assigneeName: null,
        });
        expect(await mine()).toEqual([added]);
      });

      it('stores a per-assignee range and gives every entry its own id', async () => {
        const a = await store.addDayOff(alice, {
          label: `${tag} Alex Out`,
          startDate: '2026-12-21',
          endDate: '2026-12-31',
          assigneeName: 'Alex Rivera',
        });
        const b = await store.addDayOff(alice, {
          label: `${tag} Alex Out`,
          startDate: '2026-12-21',
          endDate: '2026-12-31',
          assigneeName: 'Alex Rivera',
        });
        expect(a.id).not.toBe(b.id);
        expect((await mine()).map((e) => e.assigneeName)).toEqual(['Alex Rivera', 'Alex Rivera']);
      });

      it('lists by start date, then end date, then label', async () => {
        const add = (label: string, startDate: string, endDate: string) =>
          store.addDayOff(alice, { label: `${tag} ${label}`, startDate, endDate, assigneeName: null });
        await add('c', '2026-12-24', '2026-12-26');
        await add('b', '2026-12-24', '2026-12-24');
        await add('z', '2026-11-26', '2026-11-26');
        await add('a', '2026-12-24', '2026-12-24');
        expect((await mine()).map((e) => e.label.slice(tag.length + 1))).toEqual(['z', 'a', 'b', 'c']);
      });

      it('shares the calendar between users', async () => {
        const added = await store.addDayOff(alice, {
          label: `${tag} Shutdown`,
          startDate: '2026-12-28',
          endDate: '2026-12-31',
          assigneeName: null,
        });
        // The list takes no user: bob sees alice's entry and can remove it
        expect(await mine()).toEqual([added]);
        expect(await store.deleteDayOff(added.id)).toBe(true);
        expect(await mine()).toEqual([]);
        expect(bob).toBeTruthy();
      });

      it('deletes only the named entry and reports a missing one', async () => {
        const keep = await store.addDayOff(alice, {
          label: `${tag} keep`,
          startDate: '2026-11-26',
          endDate: '2026-11-26',
          assigneeName: null,
        });
        const drop = await store.addDayOff(alice, {
          label: `${tag} drop`,
          startDate: '2026-11-27',
          endDate: '2026-11-27',
          assigneeName: null,
        });
        expect(await store.deleteDayOff(drop.id)).toBe(true);
        expect(await mine()).toEqual([keep]);
        expect(await store.deleteDayOff(drop.id)).toBe(false);
        expect(await store.deleteDayOff('does-not-exist')).toBe(false);
      });

      it('does not let callers mutate stored entries through returned objects', async () => {
        const added = await store.addDayOff(alice, {
          label: `${tag} immutable`,
          startDate: '2026-11-26',
          endDate: '2026-11-26',
          assigneeName: null,
        });
        added.label = 'changed';
        const first = (await mine())[0];
        if (first) first.label = 'changed too';
        expect((await mine())[0]?.label).toBe(`${tag} immutable`);
      });

      it('enforces maxEntries atomically in addDayOff including under concurrency', async () => {
        const baseCount = (await store.listDaysOff()).length;
        const cap = baseCount + 2;
        await store.addDayOff(
          alice,
          { label: `${tag} cap-1`, startDate: '2026-11-26', endDate: '2026-11-26', assigneeName: null },
          { maxEntries: cap },
        );

        const attempts = await Promise.allSettled(
          Array.from({ length: 5 }, (_, i) =>
            store.addDayOff(
              alice,
              {
                label: `${tag} cap-race-${String(i)}`,
                startDate: '2026-11-27',
                endDate: '2026-11-27',
                assigneeName: null,
              },
              { maxEntries: cap },
            ),
          ),
        );
        const fulfilled = attempts.filter((r) => r.status === 'fulfilled');
        const rejected = attempts.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
        expect(fulfilled).toHaveLength(1);
        expect(rejected).toHaveLength(4);
        for (const r of rejected) {
          expect(r.reason).toBeInstanceOf(DaysOffLimitError);
        }
        expect((await store.listDaysOff()).length).toBe(cap);
      });
    });
  });
}
