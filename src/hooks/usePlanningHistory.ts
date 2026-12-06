import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { backend, type ChangeEvent, type TaskBaseline } from '@/backend';
import type { Task } from '@/types';

export type { ChangeEvent, TaskBaseline };

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Manages planning history: captures baselines on first load and logs change events.
 * Baselines are the first-seen dates for each task — the "original plan".
 * Change events are logged when due dates, start dates, or statuses are modified.
 */
export function usePlanningHistory(projectIdOrIds: string | string[]) {
  const rawIds = Array.isArray(projectIdOrIds) ? projectIdOrIds : [projectIdOrIds];
  const dedupedIds = Array.from(new Set(rawIds.filter(Boolean)));
  const scopeKey = [...dedupedIds].sort().join(',');
  // Stabilize array reference by sorted scopeKey so inline arrays don't re-trigger effects/callbacks
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const projectIds = useMemo(() => dedupedIds, [scopeKey]);
  const fallbackProjectId = projectIds.length === 1 ? projectIds[0] : '';

  const [baselines, setBaselines] = useState<Map<string, TaskBaseline>>(new Map());
  const baselinesRef = useRef<Map<string, TaskBaseline>>(new Map());
  const loadedProjectIdsRef = useRef<Set<string>>(new Set());
  const syncedProjectIdsRef = useRef<Set<string>>(new Set());
  const inFlightLoadsRef = useRef<Map<string, Promise<boolean>>>(new Map());
  const scopeRef = useRef(scopeKey);

  // Reset when scope changes
  useEffect(() => {
    if (scopeRef.current !== scopeKey) {
      scopeRef.current = scopeKey;
      loadedProjectIdsRef.current = new Set();
      syncedProjectIdsRef.current = new Set();
      inFlightLoadsRef.current = new Map();
      baselinesRef.current = new Map();
      setBaselines(new Map());
    }
  }, [scopeKey]);

  // Load existing baselines from DB for a single project and merge into live baselinesRef
  const loadProjectBaselines = useCallback(async (pid: string, targetScopeKey: string): Promise<boolean> => {
    if (!pid) return false;
    if (loadedProjectIdsRef.current.has(pid)) return true;

    const existing = inFlightLoadsRef.current.get(pid);
    if (existing) return existing;

    const promise = (async () => {
      try {
        const rows = await backend.history.loadBaselines(pid);
        if (scopeRef.current !== targetScopeKey) return false;
        loadedProjectIdsRef.current.add(pid);
        if (rows.length > 0) {
          const merged = new Map(baselinesRef.current);
          for (const row of rows) {
            merged.set(row.issue_id, row);
          }
          baselinesRef.current = merged;
          setBaselines(merged);
        }
        return true;
      } catch (e) {
        console.warn('Failed to load baselines:', errorMessage(e));
        return false;
      }
    })().finally(() => {
      if (inFlightLoadsRef.current.get(pid) === promise) {
        inFlightLoadsRef.current.delete(pid);
      }
    });

    inFlightLoadsRef.current.set(pid, promise);
    return promise;
  }, []);

  // Load baselines for all projects in scope (single-project eager helper)
  const loadBaselines = useCallback(async () => {
    if (projectIds.length === 0) return;
    const targetScopeKey = scopeRef.current;
    await Promise.allSettled(projectIds.map((pid) => loadProjectBaselines(pid, targetScopeKey)));
    return baselinesRef.current;
  }, [projectIds, loadProjectBaselines]);

  // Sync baselines: only loads baselines for projects with loaded tasks, and merges results safely
  const syncBaselines = useCallback(
    async (tasks: Task[]) => {
      if (tasks.length === 0) return;

      const targetScopeKey = scopeKey;
      if (scopeRef.current !== targetScopeKey) {
        scopeRef.current = targetScopeKey;
        loadedProjectIdsRef.current = new Set();
        syncedProjectIdsRef.current = new Set();
        inFlightLoadsRef.current = new Map();
        baselinesRef.current = new Map();
        setBaselines(new Map());
      }

      // Collect projects present in tasks (never fetch baselines for unloaded projects in 50+ scopes)
      const tasksByProject = new Map<string, Task[]>();
      for (const t of tasks) {
        const pid = t.projectId || fallbackProjectId;
        if (!pid) continue;
        const list = tasksByProject.get(pid);
        if (list) list.push(t);
        else tasksByProject.set(pid, [t]);
      }

      const candidatePids = [...tasksByProject.keys()];
      if (candidatePids.length === 0) return;

      // Load existing DB baselines only for projects not yet loaded
      const loadTargets = candidatePids.filter((pid) => !loadedProjectIdsRef.current.has(pid));
      if (loadTargets.length > 0) {
        await Promise.allSettled(loadTargets.map((pid) => loadProjectBaselines(pid, targetScopeKey)));
      }

      if (scopeRef.current !== targetScopeKey) return;

      // For each project whose baselines loaded successfully and hasn't been synced yet, add missing tasks
      const toSync: Array<[string, Task[]]> = [];
      for (const [pid, projTasks] of tasksByProject.entries()) {
        if (!loadedProjectIdsRef.current.has(pid)) continue;
        if (syncedProjectIdsRef.current.has(pid)) continue;
        const missing = projTasks.filter((t) => !baselinesRef.current.has(t.id));
        if (missing.length === 0) {
          syncedProjectIdsRef.current.add(pid);
          continue;
        }
        toSync.push([pid, missing]);
      }

      if (toSync.length === 0) return;

      await Promise.allSettled(
        toSync.map(async ([pid, missing]) => {
          const rows = missing.map((t) => ({
            issue_id: t.id,
            planned_start: t.startDate,
            planned_due: t.due,
          }));
          try {
            await backend.history.addBaselines(pid, rows);
          } catch (e) {
            console.warn('Failed to save baselines:', errorMessage(e));
            return;
          }
          if (scopeRef.current !== targetScopeKey) return;
          syncedProjectIdsRef.current.add(pid);
          const now = new Date().toISOString();
          const merged = new Map(baselinesRef.current);
          for (const t of missing) {
            if (!merged.has(t.id)) {
              merged.set(t.id, {
                issue_id: t.id,
                planned_start: t.startDate,
                planned_due: t.due,
                first_seen_at: now,
              });
            }
          }
          baselinesRef.current = merged;
          setBaselines(merged);
        }),
      );
    },
    [scopeKey, fallbackProjectId, loadProjectBaselines],
  );

  // Log a field change to issue_change_history
  const logChange = useCallback(
    async (
      issueId: string,
      field: string,
      oldValue: string | null,
      newValue: string | null,
      targetProjectId?: string | null,
    ) => {
      const pid = targetProjectId || fallbackProjectId;
      if (!pid || oldValue === newValue) return;
      try {
        await backend.history.logChange(pid, issueId, field, oldValue, newValue);
      } catch (e) {
        console.warn('Failed to log change:', errorMessage(e));
      }
    },
    [fallbackProjectId],
  );

  // Convenience wrapper for status transitions (logged just like date edits)
  const logStatusTransition = useCallback(
    async (issueId: string, oldStatus: string, newStatus: string, targetProjectId?: string | null) => {
      const pid = targetProjectId || fallbackProjectId;
      if (!pid || oldStatus === newStatus) return;
      try {
        await backend.history.logStatusTransition(pid, issueId, oldStatus, newStatus);
      } catch (e) {
        console.warn('Failed to log status transition:', errorMessage(e));
      }
    },
    [fallbackProjectId],
  );

  return {
    baselines,
    loadBaselines,
    syncBaselines,
    logChange,
    logStatusTransition,
  };
}
