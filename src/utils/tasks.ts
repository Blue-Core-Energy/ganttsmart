import type { Filters, ProjectNode, ProjectRelationNode, Task } from '@/types';
import { parseIsoLocal } from '@/utils/date';
import { isTaskDone } from '@/utils/scheduleState';

export {
  compareRowByColumn,
  precomputeSortContext,
  sortItemsByRules,
  type SortContext,
  type SortDirection,
  type SortRule,
} from '@/utils/scheduleSort';
export { isTaskDone };

/** Default schedule sort: priority ascending, then due date ascending, then identifier. */
export function sortTasks(tasks: Task[]): Task[] {
  return [...tasks].sort(
    (a, b) =>
      a.priorityVal - b.priorityVal ||
      new Date(a.due).getTime() - new Date(b.due).getTime() ||
      a.id.localeCompare(b.id),
  );
}

type FilterSearchField = 'id' | 'title' | 'assignee' | 'status' | 'projectName';

interface FilterableEntity {
  id: string;
  title: string;
  assignee: string;
  status: string;
  statusType: string;
  completedAt?: string;
  projectName?: string | null;
}

/**
 * Re-order items according to saved custom order (uuids).
 * Items not present in customOrder keep their relative order after ordered items.
 */
export function applyCustomOrder<T extends { uuid: string }>(items: T[], customOrder: string[]): T[] {
  if (customOrder.length === 0) return items;
  const pos = new Map(customOrder.map((uuid, i) => [uuid, i]));
  return [...items].sort((a, b) => {
    const ai = pos.get(a.uuid);
    const bi = pos.get(b.uuid);
    if (ai === undefined && bi === undefined) return 0;
    if (ai === undefined) return 1;
    if (bi === undefined) return -1;
    return ai - bi;
  });
}

/**
 * Match a task or workspace row against active filters.
 * Callers pass `searchFields` explicitly to preserve the search asymmetry:
 * workspace-tree rows and external tasks include `projectName`, while local issue rows omit it.
 */
export function matchesFilters(
  entity: FilterableEntity,
  filters: Filters,
  { searchFields }: { searchFields: readonly FilterSearchField[] },
): boolean {
  if (!filters.showCompleted && isTaskDone(entity)) return false;
  if (filters.assignee && entity.assignee !== filters.assignee) return false;
  if (filters.status && entity.status !== filters.status) return false;
  const searchLower = filters.search.trim().toLowerCase();
  return (
    !searchLower ||
    searchFields
      .map((f) => entity[f] ?? '')
      .join(' ')
      .toLowerCase()
      .includes(searchLower)
  );
}

/** Filter tasks by assignee, status, completed visibility, and search text. */
export function filterTasks(tasks: Task[], filters: Filters): Task[] {
  return tasks.filter((t) => matchesFilters(t, filters, { searchFields: ['id', 'title', 'assignee', 'status'] }));
}

function effectiveStartDate(task: Pick<Task, 'startDate' | 'due'>, today: Date): Date {
  if (task.startDate) return parseIsoLocal(task.startDate);
  if (task.due) {
    const due = parseIsoLocal(task.due);
    if (!Number.isNaN(due.getTime()) && due < today) return due;
  }
  return today;
}

/**
 * Detect dependency violations: an active blocked task starting on or before an active blocker's due date.
 * Completed tasks and completed blockers are never flagged as schedule violations.
 */
export function computeDepViolations(tasks: Task[], today: Date): Map<string, string[]> {
  const violations = new Map<string, string[]>();
  const taskMap = new Map(tasks.map((t) => [t.id, t]));

  const addViolation = (blockedId: string, blockerId: string) => {
    let list = violations.get(blockedId);
    if (!list) {
      list = [];
      violations.set(blockedId, list);
    }
    if (!list.includes(blockerId)) list.push(blockerId);
  };

  for (const task of tasks) {
    if (isTaskDone(task) || task.isUnscheduledExternal) continue;

    for (const blockerId of task.blockedBy) {
      const blocker = taskMap.get(blockerId);
      if (!blocker || isTaskDone(blocker) || blocker.isUnscheduledExternal || !blocker.due) continue;
      const taskStart = effectiveStartDate(task, today);
      const blockerDue = parseIsoLocal(blocker.due);
      if (taskStart <= blockerDue) addViolation(task.id, blockerId);
    }

    for (const blockedId of task.blocks) {
      if (!task.due) continue;
      const blocked = taskMap.get(blockedId);
      if (!blocked || isTaskDone(blocked) || blocked.isUnscheduledExternal) continue;
      const blockedStart = effectiveStartDate(blocked, today);
      const blockerDue = parseIsoLocal(task.due);
      if (blockedStart <= blockerDue) addViolation(blockedId, task.id);
    }
  }

  return violations;
}

export type ProjectViolationSchedule = Pick<ProjectNode, 'id' | 'name' | 'startDate' | 'targetDate' | 'statusType'> & {
  completedAt?: string | undefined;
  milestones?: ReadonlyArray<Pick<ProjectNode['milestones'][number], 'id' | 'name' | 'targetDate'>> | undefined;
};

function isProjectDoneOrCanceled(project: Pick<ProjectViolationSchedule, 'statusType' | 'completedAt'>): boolean {
  if (project.statusType === 'completed' || project.statusType === 'canceled') return true;
  return Boolean(project.completedAt);
}

function resolveProjectAnchorIso(
  project: ProjectViolationSchedule,
  anchorType: ProjectRelationNode['anchorType'],
  milestoneId: string | null,
): string | null {
  if (anchorType === 'start') return project.startDate;
  if (anchorType === 'end') return project.targetDate;
  if (!milestoneId || !project.milestones) return null;
  return project.milestones.find((m) => m.id === milestoneId)?.targetDate ?? null;
}

/**
 * Return true if a project-to-project dependency (`start`/`end`/`milestone` on either end) violates schedule dates:
 * - `end` -> `start`: target.startDate <= source.targetDate
 * - All other anchor pairs (including milestone-anchored): targetAnchorDate < sourceAnchorDate
 * Completed/canceled projects and endpoints missing the anchored date are skipped.
 */
export function isProjectRelationViolated(
  rel: ProjectRelationNode,
  projectsById: ReadonlyMap<string, ProjectViolationSchedule>,
): boolean {
  if (!rel.projectId || !rel.relatedProjectId || rel.projectId === rel.relatedProjectId) return false;

  const source = projectsById.get(rel.projectId);
  const target = projectsById.get(rel.relatedProjectId);
  if (!source || !target) return false;
  if (isProjectDoneOrCanceled(source) || isProjectDoneOrCanceled(target)) return false;

  const sourceIso = resolveProjectAnchorIso(source, rel.anchorType, rel.projectMilestoneId);
  const targetIso = resolveProjectAnchorIso(target, rel.relatedAnchorType, rel.relatedProjectMilestoneId);
  if (!sourceIso || !targetIso) return false;

  const sourceDate = parseIsoLocal(sourceIso);
  const targetDate = parseIsoLocal(targetIso);
  if (Number.isNaN(sourceDate.getTime()) || Number.isNaN(targetDate.getTime())) return false;

  if (rel.anchorType === 'end' && rel.relatedAnchorType === 'start') {
    return targetDate <= sourceDate;
  }
  return targetDate < sourceDate;
}

/**
 * Detect violated project-to-project dependencies across date and milestone anchors
 * (`end->start`, `start->start`, `end->end`, `start->end`, and `milestone` endpoints).
 * Completed/canceled projects and endpoints missing the anchored date are skipped.
 */
export function computeProjectDepViolations(
  relations: readonly ProjectRelationNode[],
  projectsById: ReadonlyMap<string, ProjectViolationSchedule>,
  _today?: Date,
): Map<string, string[]> {
  const violations = new Map<string, string[]>();
  if (relations.length === 0 || projectsById.size === 0) return violations;

  for (const rel of relations) {
    if (!isProjectRelationViolated(rel, projectsById)) continue;
    let list = violations.get(rel.relatedProjectId);
    if (!list) {
      list = [];
      violations.set(rel.relatedProjectId, list);
    }
    if (!list.includes(rel.projectId)) list.push(rel.projectId);
  }

  return violations;
}

/**
 * Return the set of `ProjectRelationNode.id` values whose date constraints are violated.
 */
export function computeViolatedProjectRelationIds(
  relations: readonly ProjectRelationNode[],
  projectsById: ReadonlyMap<string, ProjectViolationSchedule>,
): Set<string> {
  const ids = new Set<string>();
  if (relations.length === 0 || projectsById.size === 0) return ids;
  for (const rel of relations) {
    if (isProjectRelationViolated(rel, projectsById)) ids.add(rel.id);
  }
  return ids;
}

/**
 * Build per-project `blocks` and `blockedBy` display-name maps for date- and milestone-anchored project relations.
 */
export function buildProjectDependencyNameMaps(
  relations: readonly ProjectRelationNode[],
  projectsById: ReadonlyMap<string, Pick<ProjectNode, 'name'>>,
): { blocksById: Map<string, string[]>; blockedByById: Map<string, string[]> } {
  const blocksById = new Map<string, string[]>();
  const blockedByById = new Map<string, string[]>();
  if (relations.length === 0 || projectsById.size === 0) return { blocksById, blockedByById };

  const pushUnique = (map: Map<string, string[]>, key: string, val: string) => {
    let list = map.get(key);
    if (!list) {
      list = [];
      map.set(key, list);
    }
    if (!list.includes(val)) list.push(val);
  };

  for (const rel of relations) {
    if (!rel.projectId || !rel.relatedProjectId || rel.projectId === rel.relatedProjectId) continue;
    const srcProj = projectsById.get(rel.projectId);
    const dstProj = projectsById.get(rel.relatedProjectId);
    if (!srcProj || !dstProj) continue;
    pushUnique(blocksById, rel.projectId, dstProj.name);
    pushUnique(blockedByById, rel.relatedProjectId, srcProj.name);
  }
  return { blocksById, blockedByById };
}

/** Whether search or an assignee/status filter is narrowing the rows (collapsed parents must not hide matches). */
export function hasActiveRowFilters(filters: Pick<Filters, 'search' | 'assignee' | 'status'>): boolean {
  return Boolean(filters.search.trim() || filters.assignee || filters.status);
}

export interface TaskHierarchy {
  /** All tasks grouped parent-first: each sub-issue sits directly under its parent, after earlier siblings' subtrees */
  tasks: Task[];
  /** Nesting depth by task id (0 = top level) */
  depthById: Map<string, number>;
  /** Parent task id, only for tasks whose parent is also in the list; anything else is a top-level row */
  parentById: Map<string, string>;
  /** Direct child ids by parent task id, in display order */
  childIdsById: Map<string, string[]>;
}

/**
 * Group sub-issues directly beneath their parent while keeping everything else in its incoming order.
 * A parent keeps its own position among top-level rows and its children keep their relative order, so this
 * composes with any sort or custom order. Sub-issues whose parent is not in the list stay top-level rows.
 */
export function buildTaskHierarchy(tasks: Task[]): TaskHierarchy {
  const ids = new Set(tasks.map((t) => t.id));
  const parentById = new Map<string, string>();
  const childIdsById = new Map<string, string[]>();
  for (const t of tasks) {
    const parent = t.parentId;
    if (!parent || parent === t.id || !ids.has(parent)) continue;
    parentById.set(t.id, parent);
    const siblings = childIdsById.get(parent);
    if (siblings) siblings.push(t.id);
    else childIdsById.set(parent, [t.id]);
  }

  const byId = new Map(tasks.map((t) => [t.id, t]));
  const depthById = new Map<string, number>();
  const grouped: Task[] = [];

  const emit = (task: Task, depth: number) => {
    if (depthById.has(task.id)) return;
    depthById.set(task.id, depth);
    grouped.push(task);
    for (const childId of childIdsById.get(task.id) ?? []) {
      const child = byId.get(childId);
      if (child) emit(child, depth + 1);
    }
  };

  for (const t of tasks) if (!parentById.has(t.id)) emit(t, 0);

  // Linear can't produce parent cycles, but a corrupt snapshot must not make rows vanish
  for (const t of tasks) {
    if (depthById.has(t.id)) continue;
    const parent = parentById.get(t.id);
    parentById.delete(t.id);
    const siblings = parent ? childIdsById.get(parent) : undefined;
    if (parent && siblings) {
      childIdsById.set(
        parent,
        siblings.filter((id) => id !== t.id),
      );
    }
    emit(t, 0);
  }

  return { tasks: parentById.size === 0 ? tasks : grouped, depthById, parentById, childIdsById };
}

/**
 * Compute the full custom order (uuids) after dragging `draggedUuid` next to `targetUuid`, keeping the
 * hierarchy intact: a parent moves together with its sub-issues, and a sub-issue can only move among its
 * siblings. Dropping on a row nested inside a sibling resolves to that sibling. Returns null when the move
 * would cross a parent boundary (or is a no-op).
 *
 * `tasks` may include rows that are filtered out of view. Pass `visibleUuids` (the rows actually shown) so a
 * sub-issue whose parent is hidden counts as a top-level row, matching what the chart renders. Omit it to
 * treat every task as visible.
 */
export function reorderWithinHierarchy(
  tasks: Task[],
  draggedUuid: string,
  targetUuid: string,
  placeAfter: boolean,
  visibleUuids?: ReadonlySet<string>,
): string[] | null {
  if (draggedUuid === targetUuid) return null;
  // A visible sub-issue whose parent is hidden is a top-level row on screen, so detach it before grouping;
  // otherwise grouping would pull it back under the hidden parent and undo earlier moves. Hidden tasks keep
  // their parent so a visible parent still moves with its hidden sub-issues.
  let input = tasks;
  if (visibleUuids) {
    const hiddenIds = new Set(tasks.filter((t) => !visibleUuids.has(t.uuid)).map((t) => t.id));
    input = tasks.map((t) =>
      visibleUuids.has(t.uuid) && t.parentId && hiddenIds.has(t.parentId) ? { ...t, parentId: null } : t,
    );
  }
  const hierarchy = buildTaskHierarchy(input);
  const byUuid = new Map(hierarchy.tasks.map((t) => [t.uuid, t]));
  const byId = new Map(hierarchy.tasks.map((t) => [t.id, t]));
  const dragged = byUuid.get(draggedUuid);
  const target = byUuid.get(targetUuid);
  if (!dragged || !target) return null;

  const projectKeyOf = (t: Task): string =>
    t.isExternal ? t.projectId || t.projectName || '__external__' : t.projectId || '__local__';

  const shownParent = (t: Task): string | undefined => hierarchy.parentById.get(t.id);

  const draggedParent = shownParent(dragged);
  let anchor: Task | undefined = target;
  while (anchor && shownParent(anchor) !== draggedParent) {
    const up: string | undefined = shownParent(anchor);
    anchor = up ? byId.get(up) : undefined;
  }
  if (!anchor || anchor.id === dragged.id) return null;
  if (projectKeyOf(dragged) !== projectKeyOf(anchor)) return null;

  const isDescendantOf = (t: Task, ancestorId: string) => {
    for (let up = hierarchy.parentById.get(t.id); up; up = hierarchy.parentById.get(up)) {
      if (up === ancestorId) return true;
    }
    return false;
  };
  // A task's subtree is contiguous right after it, hidden descendants included
  const blockLength = (list: Task[], start: number) => {
    const startTask = list[start];
    if (!startTask) return 1;
    let len = 1;
    while (start + len < list.length) {
      const nextTask = list[start + len];
      if (!nextTask || !isDescendantOf(nextTask, startTask.id)) break;
      len++;
    }
    return len;
  };

  const list = hierarchy.tasks;
  const from = list.indexOf(dragged);
  const block = list.slice(from, from + blockLength(list, from));
  const rest = [...list.slice(0, from), ...list.slice(from + block.length)];
  const anchorIdx = rest.indexOf(anchor);
  const insertAt = placeAfter ? anchorIdx + blockLength(rest, anchorIdx) : anchorIdx;
  rest.splice(insertAt, 0, ...block);
  return rest.map((t) => t.uuid);
}
