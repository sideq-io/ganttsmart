import { useCallback, useEffect, useRef, useState } from 'react';
import { backend } from '@/backend';
import { toastError } from '@/components/toastStore';
import type { NewDayOff, DayOff } from '@/types';
import { sortDaysOff } from '@/utils/daysOff';

function sameDaysOff(a: readonly DayOff[], b: readonly DayOff[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ai = a[i];
    const bi = b[i];
    if (
      !ai ||
      !bi ||
      ai.id !== bi.id ||
      ai.label !== bi.label ||
      ai.startDate !== bi.startDate ||
      ai.endDate !== bi.endDate ||
      ai.assigneeName !== bi.assigneeName
    ) {
      return false;
    }
  }
  return true;
}

/**
 * The team's shared days off calendar. Loaded once, then again whenever the tab becomes visible
 * so entries a teammate added show up without a reload.
 */
export function useDaysOff() {
  const [entries, setEntries] = useState<DayOff[]>([]);
  const [loaded, setLoaded] = useState(false);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  useEffect(() => {
    let cancelled = false;
    let warned = false;
    const load = async () => {
      try {
        const next = sortDaysOff(await backend.daysOff.list());
        if (!cancelled) {
          setEntries((prev) => (sameDaysOff(prev, next) ? prev : next));
        }
      } catch (e) {
        if (!cancelled && !warned) {
          warned = true;
          toastError(`Failed to load days off: ${(e as Error).message}`);
        }
      } finally {
        if (!cancelled) setLoaded(true);
      }
    };
    void load();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  /** Saves a new entry and returns it. Throws the backend's message if it cannot be saved. */
  const add = useCallback(async (entry: NewDayOff): Promise<DayOff> => {
    const added = await backend.daysOff.add(entry);
    setEntries((prev) => sortDaysOff([...prev.filter((e) => e.id !== added.id), added]));
    return added;
  }, []);

  /** Removes an entry right away, putting it back if the backend refuses. */
  const remove = useCallback(async (id: string): Promise<void> => {
    const removed = entriesRef.current.find((e) => e.id === id);
    setEntries((prev) => prev.filter((e) => e.id !== id));
    try {
      await backend.daysOff.remove(id);
    } catch (e) {
      if (removed) {
        setEntries((prev) => sortDaysOff([...prev.filter((item) => item.id !== removed.id), removed]));
      }
      toastError(`Failed to remove entry: ${(e as Error).message}`);
    }
  }, []);

  return { entries, loaded, add, remove };
}
