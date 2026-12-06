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
  const syncedProjectIdsRef = useRef<Set<string>>(new Set());
  const loadPromiseRef = useRef<{ scopeKey: string; promise: Promise<Map<string, TaskBaseline> | undefined> } | null>(
    null,
  );
  const scopeRef = useRef(scopeKey);

  // Reset when scope changes
  useEffect(() => {
    if (scopeRef.current !== scopeKey) {
      scopeRef.current = scopeKey;
      syncedProjectIdsRef.current = new Set();
      loadPromiseRef.current = null;
      baselinesRef.current = new Map();
      setBaselines(new Map());
    }
  }, [scopeKey]);

  // Load existing baselines from DB for all projects in scope
  const loadBaselines = useCallback(async () => {
    if (projectIds.length === 0) return;

    const targetScopeKey = scopeKey;
    let allRows: TaskBaseline[][];
    try {
      allRows = await Promise.all(projectIds.map((pid) => backend.history.loadBaselines(pid)));
    } catch (e) {
      console.warn('Failed to load baselines:', errorMessage(e));
      return;
    }

    if (scopeRef.current !== targetScopeKey) return;

    const map = new Map<string, TaskBaseline>();
    for (const rows of allRows) {
      for (const row of rows) {
        map.set(row.issue_id, row);
      }
    }
    baselinesRef.current = map;
    setBaselines(map);
    return map;
  }, [projectIds, scopeKey]);

  // Sync baselines: for any task we haven't seen before, store its current dates as the baseline
  const syncBaselines = useCallback(
    async (tasks: Task[]) => {
      if (tasks.length === 0) return;

      const targetScopeKey = scopeKey;
      if (scopeRef.current !== targetScopeKey) {
        scopeRef.current = targetScopeKey;
        syncedProjectIdsRef.current = new Set();
        loadPromiseRef.current = null;
        baselinesRef.current = new Map();
      }

      // Load current baselines first (once per scopeKey)
      if (projectIds.length > 0 && loadPromiseRef.current?.scopeKey !== targetScopeKey) {
        const promise = loadBaselines();
        loadPromiseRef.current = { scopeKey: targetScopeKey, promise };
        await promise;
      } else if (loadPromiseRef.current) {
        await loadPromiseRef.current.promise;
      }

      if (scopeRef.current !== targetScopeKey) return;

      const currentBaselines = baselinesRef.current;

      // Group unsynced tasks by projectId, skipping already-synced projects and tasks without a project
      const byProject = new Map<string, Task[]>();
      const seenProjects = new Set<string>();
      for (const t of tasks) {
        const pid = t.projectId || fallbackProjectId;
        if (!pid) continue;
        if (syncedProjectIdsRef.current.has(pid)) continue;
        seenProjects.add(pid);
        if (currentBaselines.has(t.id)) continue;
        const list = byProject.get(pid);
        if (list) list.push(t);
        else byProject.set(pid, [t]);
      }

      for (const pid of seenProjects) {
        syncedProjectIdsRef.current.add(pid);
      }

      if (byProject.size === 0) return;

      const updated = new Map(currentBaselines);
      const now = new Date().toISOString();
      let anyAdded = false;

      await Promise.all(
        Array.from(byProject.entries()).map(async ([pid, projectTasks]) => {
          const rows = projectTasks.map((t) => ({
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
          anyAdded = true;
          for (const t of projectTasks) {
            updated.set(t.id, {
              issue_id: t.id,
              planned_start: t.startDate,
              planned_due: t.due,
              first_seen_at: now,
            });
          }
        }),
      );

      if (!anyAdded || scopeRef.current !== targetScopeKey) return;
      baselinesRef.current = updated;
      setBaselines(updated);
    },
    [projectIds, scopeKey, fallbackProjectId, loadBaselines],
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
      if (!pid) return;
      try {
        await backend.history.logChange(pid, issueId, field, oldValue, newValue);
      } catch (e) {
        console.warn('Failed to log change:', errorMessage(e));
      }
    },
    [fallbackProjectId],
  );

  // Log a status transition
  const logStatusTransition = useCallback(
    async (issueId: string, fromStatus: string | null, toStatus: string, targetProjectId?: string | null) => {
      const pid = targetProjectId || fallbackProjectId;
      if (!pid) return;
      try {
        await backend.history.logStatusTransition(pid, issueId, fromStatus, toStatus);
      } catch (e) {
        console.warn('Failed to log status transition:', errorMessage(e));
      }
    },
    [fallbackProjectId],
  );

  // Fetch change history for a specific task
  const getTaskHistory = useCallback(
    async (issueId: string): Promise<ChangeEvent[]> => {
      if (projectIds.length === 0) return [];
      try {
        return await backend.history.getTaskHistory(issueId);
      } catch (e) {
        console.warn('Failed to fetch task history:', errorMessage(e));
        return [];
      }
    },
    [projectIds],
  );

  return {
    baselines,
    syncBaselines,
    logChange,
    logStatusTransition,
    getTaskHistory,
  };
}
