import type { Filters, Task } from '@/types';
import { applyCustomOrder, isTaskDone, matchesFilters, sortTasks } from './tasks';

const EXTERNAL_SEARCH_FIELDS = ['id', 'title', 'assignee', 'status', 'projectName'] as const;

/** Grouping key for an external task's project (`projectId`, falling back to `projectName` or `'__external__'`). */
export function externalProjectKey(task: Pick<Task, 'projectId' | 'projectName'>): string {
  return task.projectId || task.projectName || '__external__';
}

/**
 * Combine local project tasks with cross-project dependency tasks, grouped by project:
 * - Primary project (`localTasks`) comes first, ordered via `customOrder`.
 * - External projects follow, sorted alphabetically by project name, with tasks inside
 *   each project ordered via `customOrder` (and unpositioned tasks sorted by default priority/due).
 */
export function mergeTasksWithExternalOrder(localTasks: Task[], externalTasks: Task[], customOrder: string[]): Task[] {
  const orderedLocals = applyCustomOrder(localTasks, customOrder);
  if (externalTasks.length === 0) {
    return orderedLocals;
  }

  const byProject = new Map<string, { name: string; tasks: Task[] }>();
  for (const ext of externalTasks) {
    const key = externalProjectKey(ext);
    const name = ext.projectName || 'External';
    let entry = byProject.get(key);
    if (!entry) {
      entry = { name, tasks: [] };
      byProject.set(key, entry);
    }
    entry.tasks.push(ext);
  }

  const sortedGroups = [...byProject.entries()].sort(([ka, a], [kb, b]) => {
    const cmp = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    return cmp !== 0 ? cmp : ka.localeCompare(kb);
  });

  const result: Task[] = [...orderedLocals];
  for (const [, group] of sortedGroups) {
    const orderedGroup = applyCustomOrder(sortTasks(group.tasks), customOrder);
    result.push(...orderedGroup);
  }

  return result;
}

/**
 * Determine which external cross-project tasks should be displayed alongside `visibleLocalTasks`.
 * Preserves dependency context for visible local tasks while respecting `showExternal`,
 * `filters.showCompleted`, and direct search hits on external tasks.
 */
export function filterExternalTasks(
  externalTasks: Task[],
  visibleLocalTasks: Task[],
  filters: Filters,
  showExternal: boolean,
): Task[] {
  if (!showExternal || externalTasks.length === 0) return [];

  const visibleLocalIds = new Set(visibleLocalTasks.map((t) => t.id));
  const hasSearch = filters.search.trim().length > 0;
  // Linked external tasks bypass assignee/status/search filters; unlinked ones only match direct search
  // (including `projectName`), still respecting `showCompleted`.
  const searchOnlyFilters: Filters = { ...filters, assignee: '', status: '' };

  return externalTasks.filter((ext) => {
    if (!filters.showCompleted && isTaskDone(ext)) return false;

    const linkedToVisibleLocal =
      ext.blocks.some((id) => visibleLocalIds.has(id)) || ext.blockedBy.some((id) => visibleLocalIds.has(id));
    if (linkedToVisibleLocal) return true;

    return hasSearch && matchesFilters(ext, searchOnlyFilters, { searchFields: EXTERNAL_SEARCH_FIELDS });
  });
}

/**
 * Remove any external tasks that no longer have a blocks/blockedBy link to any local task.
 */
export function pruneUnlinkedExternalTasks(externalTasks: Task[], localTasks: Task[]): Task[] {
  if (externalTasks.length === 0) return externalTasks;
  const localIds = new Set(localTasks.map((t) => t.id));
  return externalTasks.filter(
    (ext) => ext.blocks.some((id) => localIds.has(id)) || ext.blockedBy.some((id) => localIds.has(id)),
  );
}
