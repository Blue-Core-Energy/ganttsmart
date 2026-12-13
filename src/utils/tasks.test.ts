import { describe, expect, it } from 'vitest';
import { makeFilters, makeProject, makeTask as buildTask } from '@/test/factories';
import type { DayOff, ProjectRelationNode, Task } from '@/types';
import {
  applyCustomOrder,
  buildTaskHierarchy,
  compareRowByColumn,
  computeDepViolations,
  computeProjectDepViolations,
  computeViolatedProjectRelationIds,
  filterTasks,
  hasActiveRowFilters,
  isTaskDone,
  matchesFilters,
  precomputeSortContext,
  reorderWithinHierarchy,
  sortItemsByRules,
  sortTasks,
  type SortContext,
  type SortDirection,
  type SortRule,
} from './tasks';

const makeTask = (overrides: Partial<Task> = {}): Task =>
  buildTask({ due: '2026-05-10', status: 'In Progress', statusType: 'started', ...overrides });

const defaultFilters = makeFilters;

describe('isTaskDone', () => {
  it('returns true for completed statusType', () => {
    expect(isTaskDone(makeTask({ statusType: 'completed' }))).toBe(true);
  });

  it('returns true when completedAt is present on non-canceled tasks', () => {
    expect(isTaskDone(makeTask({ statusType: 'started', completedAt: '2026-05-01T12:00:00Z' }))).toBe(true);
  });

  it('returns false for canceled tasks even if completedAt is set', () => {
    expect(isTaskDone(makeTask({ statusType: 'canceled', completedAt: '2026-05-01T12:00:00Z' }))).toBe(false);
  });

  it('returns false for active tasks', () => {
    expect(isTaskDone(makeTask({ statusType: 'unstarted' }))).toBe(false);
    expect(isTaskDone(makeTask({ statusType: 'started' }))).toBe(false);
  });
});

describe('sortTasks', () => {
  it('sorts active and completed tasks together by priority then due date', () => {
    const activeHigh = makeTask({ id: 'ENG-2', uuid: 'u2', priorityVal: 2, due: '2026-05-15' });
    const doneUrgent = makeTask({
      id: 'ENG-1',
      uuid: 'u1',
      priorityVal: 1,
      due: '2026-05-05',
      status: 'Done',
      statusType: 'completed',
      completedAt: '2026-05-04T00:00:00Z',
    });
    const doneHighEarlier = makeTask({
      id: 'ENG-3',
      uuid: 'u3',
      priorityVal: 2,
      due: '2026-05-08',
      status: 'Done',
      statusType: 'completed',
      completedAt: '2026-05-07T00:00:00Z',
    });

    const sorted = sortTasks([activeHigh, doneHighEarlier, doneUrgent]);
    expect(sorted.map((t) => t.id)).toEqual(['ENG-1', 'ENG-3', 'ENG-2']);
  });
});

describe('applyCustomOrder', () => {
  it('orders mixed active and completed tasks by customOrder and appends unseen tasks', () => {
    const t1 = makeTask({ id: 'ENG-1', uuid: 'u1' });
    const t2 = makeTask({ id: 'ENG-2', uuid: 'u2', statusType: 'completed' });
    const t3 = makeTask({ id: 'ENG-3', uuid: 'u3' });

    const ordered = applyCustomOrder([t1, t2, t3], ['u2', 'u1']);
    expect(ordered.map((t) => t.id)).toEqual(['ENG-2', 'ENG-1', 'ENG-3']);
  });

  it('orders arbitrary uuid-keyed items', () => {
    const items = [{ uuid: 'a' }, { uuid: 'b' }, { uuid: 'c' }];
    expect(applyCustomOrder(items, ['c', 'a']).map((i) => i.uuid)).toEqual(['c', 'a', 'b']);
  });
});

describe('filterTasks', () => {
  const active = makeTask({ id: 'ENG-1', uuid: 'u1', assignee: 'Alice', status: 'In Progress', priorityVal: 2 });
  const done = makeTask({
    id: 'ENG-2',
    uuid: 'u2',
    title: 'Completed setup',
    assignee: 'Bob',
    status: 'Done',
    statusType: 'completed',
    completedAt: '2026-05-02T00:00:00Z',
    priorityVal: 3,
  });

  it('shows completed tasks inline by default', () => {
    expect(filterTasks([active, done], defaultFilters()).map((t) => t.id)).toEqual(['ENG-1', 'ENG-2']);
  });

  it('hides completed tasks when showCompleted is false', () => {
    expect(filterTasks([active, done], defaultFilters({ showCompleted: false })).map((t) => t.id)).toEqual(['ENG-1']);
  });

  it('filters completed tasks by status, assignee, and search', () => {
    expect(filterTasks([active, done], defaultFilters({ status: 'Done' })).map((t) => t.id)).toEqual(['ENG-2']);
    expect(filterTasks([active, done], defaultFilters({ assignee: 'Bob' })).map((t) => t.id)).toEqual(['ENG-2']);
    expect(filterTasks([active, done], defaultFilters({ search: 'setup' })).map((t) => t.id)).toEqual(['ENG-2']);
  });

  it('omits projectName from local task search while matchesFilters supports configurable searchFields', () => {
    const withProject = makeTask({ id: 'ENG-3', uuid: 'u3', title: 'Setup', projectName: 'Apollo' });
    expect(filterTasks([withProject], defaultFilters({ search: 'apollo' }))).toEqual([]);
    expect(
      matchesFilters(withProject, defaultFilters({ search: 'apollo' }), {
        searchFields: ['id', 'title', 'assignee', 'status', 'projectName'],
      }),
    ).toBe(true);
  });
});

describe('computeDepViolations', () => {
  const today = new Date('2026-05-06T00:00:00');

  it('flags an active blocked task starting on or before an active blocker due date', () => {
    const blocker = makeTask({ id: 'ENG-1', due: '2026-05-10', blocks: ['ENG-2'] });
    const blocked = makeTask({ id: 'ENG-2', startDate: '2026-05-08', due: '2026-05-15', blockedBy: ['ENG-1'] });

    const violations = computeDepViolations([blocker, blocked], today);
    expect(violations.get('ENG-2')).toEqual(['ENG-1']);
  });

  it('does not flag violations when the blocker or blocked task is completed', () => {
    const doneBlocker = makeTask({
      id: 'ENG-1',
      due: '2026-05-10',
      blocks: ['ENG-2'],
      status: 'Done',
      statusType: 'completed',
    });
    const activeBlocked = makeTask({ id: 'ENG-2', startDate: '2026-05-08', due: '2026-05-15', blockedBy: ['ENG-1'] });
    expect(computeDepViolations([doneBlocker, activeBlocked], today).size).toBe(0);

    const activeBlocker = makeTask({ id: 'ENG-3', due: '2026-05-10', blocks: ['ENG-4'] });
    const doneBlocked = makeTask({
      id: 'ENG-4',
      startDate: '2026-05-08',
      due: '2026-05-15',
      blockedBy: ['ENG-3'],
      status: 'Done',
      statusType: 'completed',
    });
    expect(computeDepViolations([activeBlocker, doneBlocked], today).size).toBe(0);
  });
  it('flags cross-project violations and skips unscheduled external tasks', () => {
    const extBlocker = makeTask({
      id: 'CTRL-1',
      due: '2026-05-12',
      blocks: ['ENG-2'],
      isExternal: true,
    });
    const localBlocked = makeTask({
      id: 'ENG-2',
      startDate: '2026-05-08',
      due: '2026-05-15',
      blockedBy: ['CTRL-1'],
    });
    const unscheduledExtBlocker = makeTask({
      id: 'CTRL-9',
      due: '2026-05-20',
      blocks: ['ENG-2'],
      isExternal: true,
      isUnscheduledExternal: true,
    });

    const violations = computeDepViolations([extBlocker, localBlocked, unscheduledExtBlocker], today);
    expect(violations.get('ENG-2')).toEqual(['CTRL-1']);
  });

  it('uses min(today, due) when !startDate so overdue undated blocked tasks catch real violations', () => {
    // today is 2026-05-06. Blocker is due 2026-05-04. Blocked has no startDate and is overdue (due 2026-05-03).
    // Effective start of blocked is min(2026-05-06, 2026-05-03) = 2026-05-03 <= 2026-05-04 -> violation!
    const blocker = makeTask({ id: 'ENG-1', startDate: '2026-05-01', due: '2026-05-04', blocks: ['ENG-2'] });
    const overdueUndatedBlocked = makeTask({
      id: 'ENG-2',
      startDate: null,
      due: '2026-05-03',
      blockedBy: ['ENG-1'],
    });
    const futureUndatedBlocked = makeTask({
      id: 'ENG-3',
      startDate: null,
      due: '2026-05-12',
      blockedBy: ['ENG-1'],
    });
    const blockerWithEmptyDue = makeTask({ id: 'ENG-4', startDate: null, due: '', blocks: ['ENG-2'] });

    const violations = computeDepViolations(
      [blocker, overdueUndatedBlocked, futureUndatedBlocked, blockerWithEmptyDue],
      today,
    );
    expect(violations.get('ENG-2')).toEqual(['ENG-1']);
    expect(violations.has('ENG-3')).toBe(false);
  });
});

/** Task whose uuid mirrors its identifier ('ENG-1' -> 'u-ENG-1'), optionally under a parent */
function node(id: string, parentId?: string | null, overrides: Partial<Task> = {}): Task {
  return makeTask({ id, uuid: `u-${id}`, ...(parentId !== undefined ? { parentId } : {}), ...overrides });
}

const ids = (tasks: Task[]) => tasks.map((t) => t.id);

describe('buildTaskHierarchy', () => {
  it('returns the same array when nothing has a parent in the list', () => {
    const tasks = [node('A'), node('B'), node('C', 'MISSING')];
    const h = buildTaskHierarchy(tasks);
    expect(h.tasks).toBe(tasks);
    expect(h.parentById.size).toBe(0);
    expect(h.depthById.get('C')).toBe(0);
  });

  it('groups sub-issues directly under their parent and keeps the remaining order', () => {
    const tasks = [node('A'), node('A1', 'A'), node('B'), node('A2', 'A'), node('C')];
    // A1 was already under A, A2 is pulled up from after B
    expect(ids(buildTaskHierarchy(tasks).tasks)).toEqual(['A', 'A1', 'A2', 'B', 'C']);
  });

  it('places children listed before their parent beneath it and keeps sibling order', () => {
    const tasks = [node('A2', 'A'), node('B'), node('A1', 'A'), node('A')];
    expect(ids(buildTaskHierarchy(tasks).tasks)).toEqual(['B', 'A', 'A2', 'A1']);
  });

  it('nests multiple levels and reports depth, parents and direct children', () => {
    const tasks = [node('A'), node('B'), node('A1a', 'A1'), node('A1', 'A'), node('A2', 'A')];
    const h = buildTaskHierarchy(tasks);
    expect(ids(h.tasks)).toEqual(['A', 'A1', 'A1a', 'A2', 'B']);
    expect(h.depthById.get('A')).toBe(0);
    expect(h.depthById.get('A1')).toBe(1);
    expect(h.depthById.get('A1a')).toBe(2);
    expect(h.parentById.get('A1a')).toBe('A1');
    expect(h.childIdsById.get('A')).toEqual(['A1', 'A2']);
    expect(h.childIdsById.get('B')).toBeUndefined();
  });

  it('treats a sub-issue whose parent is absent from the list as a top-level row', () => {
    const tasks = [node('A'), node('X1', 'X'), node('A1', 'A')];
    const h = buildTaskHierarchy(tasks);
    expect(ids(h.tasks)).toEqual(['A', 'A1', 'X1']);
    expect(h.depthById.get('X1')).toBe(0);
    expect(h.parentById.has('X1')).toBe(false);
  });

  it('never drops rows when parent links form a cycle or point at themselves', () => {
    const tasks = [node('A', 'B'), node('B', 'A'), node('C', 'C'), node('D')];
    const result = buildTaskHierarchy(tasks).tasks;
    expect(ids(result).sort()).toEqual(['A', 'B', 'C', 'D']);
  });

  it('composes with sortTasks so parents stay ahead of their children', () => {
    const parent = node('P', null, { priorityVal: 3, due: '2026-05-20' });
    const urgentChild = node('P1', 'P', { priorityVal: 1, due: '2026-05-01' });
    const other = node('O', null, { priorityVal: 2, due: '2026-05-10' });
    expect(ids(buildTaskHierarchy(sortTasks([parent, urgentChild, other])).tasks)).toEqual(['O', 'P', 'P1']);
  });
});

describe('hasActiveRowFilters', () => {
  it('is true for search, assignee or status and ignores whitespace-only search', () => {
    expect(hasActiveRowFilters(defaultFilters())).toBe(false);
    expect(hasActiveRowFilters(defaultFilters({ search: '   ' }))).toBe(false);
    expect(hasActiveRowFilters(defaultFilters({ search: 'x' }))).toBe(true);
    expect(hasActiveRowFilters(defaultFilters({ assignee: 'Alice' }))).toBe(true);
    expect(hasActiveRowFilters(defaultFilters({ status: 'Todo' }))).toBe(true);
    expect(hasActiveRowFilters(defaultFilters({ showCompleted: false }))).toBe(false);
  });
});

describe('filterTasks with hierarchy', () => {
  it('keeps a matching sub-issue as a top-level row when its parent is filtered out', () => {
    const tasks = [node('A', null, { title: 'Parent' }), node('A1', 'A', { title: 'Needle child' })];
    const matches = filterTasks(tasks, defaultFilters({ search: 'needle' }));
    const h = buildTaskHierarchy(matches);
    expect(ids(h.tasks)).toEqual(['A1']);
    expect(h.depthById.get('A1')).toBe(0);
  });
});

describe('reorderWithinHierarchy', () => {
  const tasks = [node('A'), node('A1', 'A'), node('A2', 'A'), node('B'), node('B1', 'B'), node('C')];
  const uuids = (order: string[] | null) => order?.map((u) => u.replace('u-', ''));

  it('moves a parent together with its sub-issues', () => {
    expect(uuids(reorderWithinHierarchy(tasks, 'u-A', 'u-C', true))).toEqual(['B', 'B1', 'C', 'A', 'A1', 'A2']);
    expect(uuids(reorderWithinHierarchy(tasks, 'u-B', 'u-A', false))).toEqual(['B', 'B1', 'A', 'A1', 'A2', 'C']);
  });

  it('resolves a drop on a nested row to the sibling block that contains it', () => {
    expect(uuids(reorderWithinHierarchy(tasks, 'u-C', 'u-A1', false))).toEqual(['C', 'A', 'A1', 'A2', 'B', 'B1']);
    expect(uuids(reorderWithinHierarchy(tasks, 'u-C', 'u-A1', true))).toEqual(['A', 'A1', 'A2', 'C', 'B', 'B1']);
  });

  it('reorders a sub-issue among its siblings only', () => {
    expect(uuids(reorderWithinHierarchy(tasks, 'u-A2', 'u-A1', false))).toEqual(['A', 'A2', 'A1', 'B', 'B1', 'C']);
    expect(uuids(reorderWithinHierarchy(tasks, 'u-A1', 'u-A2', true))).toEqual(['A', 'A2', 'A1', 'B', 'B1', 'C']);
  });

  it('refuses to move a sub-issue across a parent boundary', () => {
    expect(reorderWithinHierarchy(tasks, 'u-A1', 'u-B', false)).toBeNull();
    expect(reorderWithinHierarchy(tasks, 'u-A1', 'u-B1', true)).toBeNull();
    expect(reorderWithinHierarchy(tasks, 'u-A1', 'u-A', true)).toBeNull();
  });

  it('refuses to drop a parent into its own subtree and ignores unknown or identical rows', () => {
    expect(reorderWithinHierarchy(tasks, 'u-A', 'u-A1', true)).toBeNull();
    expect(reorderWithinHierarchy(tasks, 'u-A', 'u-A', true)).toBeNull();
    expect(reorderWithinHierarchy(tasks, 'u-A', 'u-nope', true)).toBeNull();
  });

  it('behaves like a plain move for flat lists', () => {
    const flat = [node('X'), node('Y'), node('Z')];
    expect(uuids(reorderWithinHierarchy(flat, 'u-X', 'u-Z', true))).toEqual(['Y', 'Z', 'X']);
    expect(uuids(reorderWithinHierarchy(flat, 'u-Z', 'u-X', false))).toEqual(['Z', 'X', 'Y']);
  });

  it('keeps nested subtrees intact when moving a mid-level parent among its siblings', () => {
    const deep = [node('A'), node('A1', 'A'), node('A1a', 'A1'), node('A2', 'A')];
    expect(uuids(reorderWithinHierarchy(deep, 'u-A1', 'u-A2', true))).toEqual(['A', 'A2', 'A1', 'A1a']);
  });

  describe('with a filtered-out parent', () => {
    // A is hidden (e.g. completed with "show completed" off), so A1 and A2 render as top-level rows
    const all = [node('A'), node('A1', 'A'), node('A2', 'A'), node('B'), node('C')];
    const visible = new Set(['u-A1', 'u-A2', 'u-B', 'u-C']);

    it('sub-issue whose parent is filtered out can be moved among top-level rows', () => {
      expect(uuids(reorderWithinHierarchy(all, 'u-A1', 'u-C', true, visible))).toEqual(['A', 'A2', 'B', 'C', 'A1']);
      expect(uuids(reorderWithinHierarchy(all, 'u-A1', 'u-B', false, visible))).toEqual(['A', 'A2', 'A1', 'B', 'C']);
      // Without the visible set it is still bound to its hidden parent
      expect(reorderWithinHierarchy(all, 'u-A1', 'u-C', true)).toBeNull();
    });

    it('drops a top-level row next to a promoted sub-issue instead of the hidden parent block', () => {
      expect(uuids(reorderWithinHierarchy(all, 'u-C', 'u-A2', false, visible))).toEqual(['A', 'A1', 'C', 'A2', 'B']);
      expect(uuids(reorderWithinHierarchy(all, 'u-C', 'u-A1', true, visible))).toEqual(['A', 'A1', 'C', 'A2', 'B']);
    });

    it('keeps a promoted sub-issue where it was dropped across consecutive reorders', () => {
      const shown = (order: string[]) => {
        const byUuid = new Map(all.map((t) => [t.uuid, t]));
        const list = order.map((u) => byUuid.get(u)).filter((t): t is Task => t !== undefined && visible.has(t.uuid));
        return ids(buildTaskHierarchy(list).tasks);
      };
      const first = reorderWithinHierarchy(all, 'u-A1', 'u-C', true, visible);
      expect(first).not.toBeNull();
      if (!first) return;
      expect(shown(first)).toEqual(['A2', 'B', 'C', 'A1']);

      const byUuid = new Map(all.map((t) => [t.uuid, t]));
      const reordered = first.map((u) => byUuid.get(u)).filter((t): t is Task => t !== undefined);
      const second = reorderWithinHierarchy(reordered, 'u-B', 'u-C', true, visible);
      expect(second).not.toBeNull();
      if (!second) return;
      expect(shown(second)).toEqual(['A2', 'C', 'B', 'A1']);
    });

    it('moves a visible parent together with its hidden sub-issues', () => {
      const hiddenChild = new Set(['u-A', 'u-B', 'u-C']);
      expect(uuids(reorderWithinHierarchy(all, 'u-A', 'u-C', true, hiddenChild))).toEqual(['B', 'C', 'A', 'A1', 'A2']);
    });

    it('rejects cross-project reordering while allowing reordering within the same project', () => {
      const multi = [
        makeTask({ id: 'ENG-1', uuid: 'u-e1', projectId: 'proj-1' }),
        makeTask({ id: 'ENG-2', uuid: 'u-e2', projectId: 'proj-1' }),
        makeTask({ id: 'CTRL-1', uuid: 'u-c1', projectId: 'proj-2', isExternal: true }),
        makeTask({ id: 'CTRL-2', uuid: 'u-c2', projectId: 'proj-2', isExternal: true }),
      ];
      expect(reorderWithinHierarchy(multi, 'u-e1', 'u-c1', true)).toBeNull();
      expect(reorderWithinHierarchy(multi, 'u-c1', 'u-e1', false)).toBeNull();
      expect(reorderWithinHierarchy(multi, 'u-c1', 'u-c2', true)?.map((u) => u)).toEqual([
        'u-e1',
        'u-e2',
        'u-c2',
        'u-c1',
      ]);
      expect(reorderWithinHierarchy(multi, 'u-e1', 'u-e2', true)?.map((u) => u)).toEqual([
        'u-e2',
        'u-e1',
        'u-c1',
        'u-c2',
      ]);
    });
  });
});

describe('column sorting (IT-288): precomputeSortContext, compareRowByColumn, sortItemsByRules', () => {
  const sortIds = (items: Task[], key: SortRule['key'], direction: SortDirection, daysOff?: DayOff[]) =>
    sortItemsByRules(items, [{ key, direction }], undefined, daysOff).map((t) => t.id);

  it('sorts natural/numeric IDs (ENG-2 before ENG-10, I-7 before I-13) and keeps empty IDs last in both directions', () => {
    const t10 = makeTask({ id: 'ENG-10', uuid: 'u-10' });
    const t2 = makeTask({ id: 'ENG-2', uuid: 'u-2' });
    const t1 = makeTask({ id: 'ENG-1', uuid: 'u-1' });
    const tCtrl = makeTask({ id: 'CTRL-3', uuid: 'u-c3' });
    const tEmpty = makeTask({ id: '', uuid: 'u-empty' });

    expect(sortIds([t10, tEmpty, t2, tCtrl, t1], 'id', 'asc')).toEqual(['CTRL-3', 'ENG-1', 'ENG-2', 'ENG-10', '']);
    expect(sortIds([t10, tEmpty, t2, tCtrl, t1], 'id', 'desc')).toEqual(['ENG-10', 'ENG-2', 'ENG-1', 'CTRL-3', '']);
  });

  it('sorts task titles via localeCompare with empty titles always last', () => {
    const a = makeTask({ id: 'ENG-1', uuid: 'u-1', title: 'Alpha' });
    const b = makeTask({ id: 'ENG-2', uuid: 'u-2', title: 'Beta' });
    const c = makeTask({ id: 'ENG-3', uuid: 'u-3', title: 'Gamma' });
    const empty = makeTask({ id: 'ENG-4', uuid: 'u-4', title: '  ' });

    expect(sortIds([c, empty, a, b], 'task', 'asc')).toEqual(['ENG-1', 'ENG-2', 'ENG-3', 'ENG-4']);
    expect(sortIds([c, empty, a, b], 'task', 'desc')).toEqual(['ENG-3', 'ENG-2', 'ENG-1', 'ENG-4']);
  });

  it('sorts assignee alphabetically and keeps Unassigned/empty last in both asc and desc', () => {
    const alice = makeTask({ id: 'ENG-1', uuid: 'u-1', assignee: 'Alice' });
    const bob = makeTask({ id: 'ENG-2', uuid: 'u-2', assignee: 'Bob' });
    const unassigned = makeTask({ id: 'ENG-3', uuid: 'u-3', assignee: 'Unassigned' });
    const blank = makeTask({ id: 'ENG-4', uuid: 'u-4', assignee: '' });

    expect(sortIds([bob, unassigned, alice, blank], 'assignee', 'asc')).toEqual(['ENG-1', 'ENG-2', 'ENG-3', 'ENG-4']);
    expect(sortIds([bob, unassigned, alice, blank], 'assignee', 'desc')).toEqual(['ENG-2', 'ENG-1', 'ENG-3', 'ENG-4']);
  });

  it('sorts status by workflow progression then label, with empty status always last', () => {
    const backlog = makeTask({ id: 'ENG-1', uuid: 'u-1', status: 'Backlog', statusType: 'backlog' });
    const todo = makeTask({ id: 'ENG-2', uuid: 'u-2', status: 'Todo', statusType: 'unstarted' });
    const prog = makeTask({ id: 'ENG-3', uuid: 'u-3', status: 'In Progress', statusType: 'started' });
    const done = makeTask({ id: 'ENG-4', uuid: 'u-4', status: 'Done', statusType: 'completed' });
    const empty = makeTask({ id: 'ENG-5', uuid: 'u-5', status: '', statusType: '' });

    expect(sortIds([done, empty, prog, backlog, todo], 'status', 'asc')).toEqual([
      'ENG-1',
      'ENG-2',
      'ENG-3',
      'ENG-4',
      'ENG-5',
    ]);
    expect(sortIds([done, empty, prog, backlog, todo], 'status', 'desc')).toEqual([
      'ENG-4',
      'ENG-3',
      'ENG-2',
      'ENG-1',
      'ENG-5',
    ]);
  });

  it('sorts start dates chronologically with null/empty always last', () => {
    const early = makeTask({ id: 'ENG-1', uuid: 'u-1', startDate: '2026-05-01' });
    const mid = makeTask({ id: 'ENG-2', uuid: 'u-2', startDate: '2026-05-10' });
    const none = makeTask({ id: 'ENG-3', uuid: 'u-3', startDate: null });

    expect(sortIds([mid, none, early], 'start', 'asc')).toEqual(['ENG-1', 'ENG-2', 'ENG-3']);
    expect(sortIds([mid, none, early], 'start', 'desc')).toEqual(['ENG-2', 'ENG-1', 'ENG-3']);
  });

  it('sorts due dates chronologically and treats unscheduled/placeholder due dates as empty (always last)', () => {
    const early = makeTask({ id: 'ENG-1', uuid: 'u-1', due: '2026-05-05' });
    const late = makeTask({ id: 'ENG-2', uuid: 'u-2', due: '2026-05-20' });
    const unsched = makeTask({ id: 'ENG-3', uuid: 'u-3', due: '', isUnscheduled: true });
    const extUnsched = makeTask({
      id: 'ENG-4',
      uuid: 'u-4',
      due: '2026-05-01',
      isExternal: true,
      isUnscheduledExternal: true,
    });

    expect(sortIds([late, unsched, early, extUnsched], 'due', 'asc')).toEqual(['ENG-1', 'ENG-2', 'ENG-3', 'ENG-4']);
    expect(sortIds([late, unsched, early, extUnsched], 'due', 'desc')).toEqual(['ENG-2', 'ENG-1', 'ENG-3', 'ENG-4']);

    const placeholderRow = {
      rowKey: 'proj:1',
      kind: 'project' as const,
      id: 'P-1',
      uuid: 'p-1',
      title: 'Placeholder Project',
      assignee: 'Alice',
      status: 'Planned',
      startDate: '2026-05-01',
      due: '2026-05-01',
      isDuePlaceholder: true,
      priorityVal: 0,
      progress: 0,
      totalChildren: 0,
      completedChildren: 0,
      blockedBy: [] as string[],
      blocks: [] as string[],
    };
    const realRow = { ...placeholderRow, rowKey: 'proj:2', id: 'P-2', uuid: 'p-2', isDuePlaceholder: false };
    expect(compareRowByColumn(placeholderRow, realRow, 'due', 'asc')).toBe(1);
    expect(compareRowByColumn(placeholderRow, realRow, 'due', 'desc')).toBe(1);
  });

  it('precomputes workday duration respecting daysOff (company and per-assignee) and keeps missing-date rows last', () => {
    // 2026-05-04 (Mon) .. 2026-05-08 (Fri) = 5 workdays
    const tFiveDays = makeTask({
      id: 'ENG-1',
      uuid: 'u-1',
      assignee: 'Alice',
      startDate: '2026-05-04',
      due: '2026-05-08',
    });
    // 2026-05-04 (Mon) .. 2026-05-06 (Wed) = 3 workdays
    const tThreeDays = makeTask({
      id: 'ENG-2',
      uuid: 'u-2',
      assignee: 'Bob',
      startDate: '2026-05-04',
      due: '2026-05-06',
    });
    const tNoStart = makeTask({ id: 'ENG-3', uuid: 'u-3', startDate: null, due: '2026-05-10' });

    const daysOff: DayOff[] = [
      // Alice takes 3 days off (Tue-Thu), reducing her 5-day span to 2 workdays (< Bob's 3 workdays)
      { id: 'd-1', label: 'Alice PTO', startDate: '2026-05-05', endDate: '2026-05-07', assigneeName: 'Alice' },
    ];

    // Without daysOff: ENG-2 (3d) < ENG-1 (5d)
    expect(sortIds([tFiveDays, tNoStart, tThreeDays], 'duration', 'asc')).toEqual(['ENG-2', 'ENG-1', 'ENG-3']);
    // With Alice PTO: ENG-1 (2d) < ENG-2 (3d), ENG-3 still last in both asc & desc
    const ctx: SortContext = precomputeSortContext([tFiveDays, tNoStart, tThreeDays], daysOff);
    expect(ctx.durationByRowKey.get('u-1')).toBe(2);
    expect(ctx.durationByRowKey.get('u-2')).toBe(3);
    expect(ctx.durationByRowKey.get('u-3')).toBeNull();
    expect(sortIds([tFiveDays, tNoStart, tThreeDays], 'duration', 'asc', daysOff)).toEqual(['ENG-1', 'ENG-2', 'ENG-3']);
    expect(sortIds([tFiveDays, tNoStart, tThreeDays], 'duration', 'desc', daysOff)).toEqual([
      'ENG-2',
      'ENG-1',
      'ENG-3',
    ]);
  });

  it('sorts priority Urgent(1)->High(2)->Medium(3)->Low(4) in asc and keeps 0 (None) last in both directions', () => {
    const none = makeTask({ id: 'ENG-0', uuid: 'u-0', priorityVal: 0, priority: 'None' });
    const urgent = makeTask({ id: 'ENG-1', uuid: 'u-1', priorityVal: 1, priority: 'Urgent' });
    const high = makeTask({ id: 'ENG-2', uuid: 'u-2', priorityVal: 2, priority: 'High' });
    const med = makeTask({ id: 'ENG-3', uuid: 'u-3', priorityVal: 3, priority: 'Medium' });
    const low = makeTask({ id: 'ENG-4', uuid: 'u-4', priorityVal: 4, priority: 'Low' });

    expect(sortIds([low, none, med, urgent, high], 'priority', 'asc')).toEqual([
      'ENG-1',
      'ENG-2',
      'ENG-3',
      'ENG-4',
      'ENG-0',
    ]);
    expect(sortIds([low, none, med, urgent, high], 'priority', 'desc')).toEqual([
      'ENG-4',
      'ENG-3',
      'ENG-2',
      'ENG-1',
      'ENG-0',
    ]);
  });

  it('sorts progress by completion ratio and keeps totalChildren === 0 last in both directions', () => {
    const p25 = makeTask({ id: 'ENG-1', uuid: 'u-1', totalChildren: 4, completedChildren: 1, progress: 25 });
    const p100 = makeTask({ id: 'ENG-2', uuid: 'u-2', totalChildren: 2, completedChildren: 2, progress: 100 });
    const p50 = makeTask({ id: 'ENG-3', uuid: 'u-3', totalChildren: 2, completedChildren: 1, progress: 50 });
    const pEmpty = makeTask({ id: 'ENG-4', uuid: 'u-4', totalChildren: 0, completedChildren: 0, progress: 0 });

    expect(sortIds([p100, pEmpty, p25, p50], 'progress', 'asc')).toEqual(['ENG-1', 'ENG-3', 'ENG-2', 'ENG-4']);
    expect(sortIds([p100, pEmpty, p25, p50], 'progress', 'desc')).toEqual(['ENG-2', 'ENG-3', 'ENG-1', 'ENG-4']);
  });

  it('sorts blockedBy and blocks by count then natural ID, keeping empty arrays last in both directions', () => {
    const oneLate = makeTask({ id: 'ENG-1', uuid: 'u-1', blockedBy: ['ENG-10'], blocks: ['ENG-12'] });
    const oneEarly = makeTask({ id: 'ENG-2', uuid: 'u-2', blockedBy: ['ENG-2'], blocks: ['ENG-3'] });
    const two = makeTask({ id: 'ENG-3', uuid: 'u-3', blockedBy: ['ENG-1', 'ENG-4'], blocks: ['ENG-1', 'ENG-2'] });
    const empty = makeTask({ id: 'ENG-4', uuid: 'u-4', blockedBy: [], blocks: [] });

    expect(sortIds([two, empty, oneLate, oneEarly], 'blockedBy', 'asc')).toEqual(['ENG-2', 'ENG-1', 'ENG-3', 'ENG-4']);
    expect(sortIds([two, empty, oneLate, oneEarly], 'blockedBy', 'desc')).toEqual(['ENG-3', 'ENG-1', 'ENG-2', 'ENG-4']);

    expect(sortIds([two, empty, oneLate, oneEarly], 'blocks', 'asc')).toEqual(['ENG-2', 'ENG-1', 'ENG-3', 'ENG-4']);
    expect(sortIds([two, empty, oneLate, oneEarly], 'blocks', 'desc')).toEqual(['ENG-3', 'ENG-1', 'ENG-2', 'ENG-4']);
  });

  it('supports multi-rule tie-breaking (priority asc -> due asc -> id asc), empty-last across tie-breakers, and prototype-collision statusType safety', () => {
    const a = makeTask({ id: 'ENG-10', uuid: 'u-10', priorityVal: 2, due: '2026-05-20' });
    const b = makeTask({ id: 'ENG-2', uuid: 'u-2', priorityVal: 2, due: '2026-05-20' });
    const c = makeTask({ id: 'ENG-3', uuid: 'u-3', priorityVal: 2, due: '2026-05-05' });
    const d = makeTask({ id: 'ENG-4', uuid: 'u-4', priorityVal: 1, due: '2026-05-30' });
    const eUnsched = makeTask({ id: 'ENG-5', uuid: 'u-5', priorityVal: 2, due: '', isUnscheduled: true });
    const fNoPrio = makeTask({ id: 'ENG-6', uuid: 'u-6', priorityVal: 0, due: '2026-05-01' });

    expect(sortItemsByRules([a, b, c, d], []).map((t) => t.id)).toEqual(['ENG-10', 'ENG-2', 'ENG-3', 'ENG-4']);
    expect(
      sortItemsByRules(
        [a, fNoPrio, eUnsched, b, c, d],
        [
          { key: 'priority', direction: 'asc' },
          { key: 'due', direction: 'asc' },
          { key: 'id', direction: 'asc' },
        ],
      ).map((t) => t.id),
    ).toEqual(['ENG-4', 'ENG-3', 'ENG-2', 'ENG-10', 'ENG-5', 'ENG-6']);

    // Even with due desc, empty due (ENG-5) sorts after dated items with same priority, and priority=0 (ENG-6) stays last
    expect(
      sortItemsByRules(
        [a, fNoPrio, eUnsched, b, c, d],
        [
          { key: 'priority', direction: 'asc' },
          { key: 'due', direction: 'desc' },
          { key: 'id', direction: 'asc' },
        ],
      ).map((t) => t.id),
    ).toEqual(['ENG-4', 'ENG-2', 'ENG-10', 'ENG-3', 'ENG-5', 'ENG-6']);

    // Prototype keys on statusType (e.g. 'toString', 'constructor') do not collide with Object.prototype
    const protoStatus = makeTask({ id: 'ENG-7', uuid: 'u-7', status: 'Custom', statusType: 'toString' });
    const startedStatus = makeTask({ id: 'ENG-8', uuid: 'u-8', status: 'In Progress', statusType: 'started' });
    expect(
      sortItemsByRules([protoStatus, startedStatus], [{ key: 'status', direction: 'asc' }]).map((t) => t.id),
    ).toEqual(['ENG-8', 'ENG-7']);
  });
});

describe('computeProjectDepViolations (IT-228)', () => {
  const rel = (
    id: string,
    projectId: string,
    relatedProjectId: string,
    anchorType: ProjectRelationNode['anchorType'] = 'end',
    relatedAnchorType: ProjectRelationNode['relatedAnchorType'] = 'start',
  ): ProjectRelationNode => ({
    id,
    projectId,
    relatedProjectId,
    anchorType,
    relatedAnchorType,
    projectMilestoneId: null,
    relatedProjectMilestoneId: null,
  });

  it('flags active end->start project relations whose target startDate is on or before blocker targetDate', () => {
    const projectsById = new Map([
      ['p-src', makeProject({ id: 'p-src', name: 'Source', startDate: '2026-03-01', targetDate: '2026-06-15' })],
      [
        'p-overlap',
        makeProject({ id: 'p-overlap', name: 'Overlap', startDate: '2026-06-01', targetDate: '2026-08-01' }),
      ],
      [
        'p-same-day',
        makeProject({ id: 'p-same-day', name: 'Same Day', startDate: '2026-06-15', targetDate: '2026-08-01' }),
      ],
      [
        'p-healthy',
        makeProject({ id: 'p-healthy', name: 'Healthy', startDate: '2026-06-16', targetDate: '2026-08-01' }),
      ],
    ]);

    const violations = computeProjectDepViolations(
      [
        rel('r1', 'p-src', 'p-overlap'),
        rel('r2', 'p-src', 'p-same-day'),
        rel('r3', 'p-src', 'p-healthy'),
        rel('r-dup', 'p-src', 'p-overlap'),
      ],
      projectsById,
    );

    expect(violations.get('p-overlap')).toEqual(['p-src']);
    expect(violations.get('p-same-day')).toEqual(['p-src']);
    expect(violations.has('p-healthy')).toBe(false);
  });

  it('never flags completed or canceled projects, missing endpoint dates, self-loops, or non-FS anchors', () => {
    const projectsById = new Map([
      ['p-active', makeProject({ id: 'p-active', startDate: '2026-03-01', targetDate: '2026-09-01' })],
      ['p-overlap', makeProject({ id: 'p-overlap', startDate: '2026-05-01', targetDate: '2026-10-01' })],
      [
        'p-done-src',
        makeProject({
          id: 'p-done-src',
          startDate: '2026-03-01',
          targetDate: '2026-09-01',
          statusType: 'completed',
          completedAt: '2026-08-01T00:00:00Z',
        }),
      ],
      [
        'p-done-dst',
        makeProject({
          id: 'p-done-dst',
          startDate: '2026-05-01',
          targetDate: '2026-10-01',
          statusType: 'completed',
          completedAt: '2026-08-01T00:00:00Z',
        }),
      ],
      [
        'p-cancel-src',
        makeProject({ id: 'p-cancel-src', startDate: '2026-03-01', targetDate: '2026-09-01', statusType: 'canceled' }),
      ],
      [
        'p-cancel-dst',
        makeProject({ id: 'p-cancel-dst', startDate: '2026-05-01', targetDate: '2026-10-01', statusType: 'canceled' }),
      ],
      ['p-no-end', makeProject({ id: 'p-no-end', startDate: '2026-03-01', targetDate: null })],
      ['p-no-start', makeProject({ id: 'p-no-start', startDate: null, targetDate: '2026-10-01' })],
    ]);

    const violations = computeProjectDepViolations(
      [
        rel('r-done-src', 'p-done-src', 'p-overlap'),
        rel('r-done-dst', 'p-active', 'p-done-dst'),
        rel('r-cancel-src', 'p-cancel-src', 'p-overlap'),
        rel('r-cancel-dst', 'p-active', 'p-cancel-dst'),
        rel('r-no-end', 'p-no-end', 'p-overlap'),
        rel('r-no-start', 'p-active', 'p-no-start'),
        rel('r-self', 'p-active', 'p-active'),
        rel('r-ss', 'p-active', 'p-overlap', 'start', 'start'),
        rel('r-ms', 'p-active', 'p-overlap', 'milestone', 'start'),
        rel('r-missing', 'p-unknown', 'p-overlap'),
      ],
      projectsById,
    );

    expect(violations.size).toBe(0);
  });

  it('detects violations across start->start, end->end, and start->end date-anchor combinations (IT-227)', () => {
    const projectsById = new Map([
      ['p-src', makeProject({ id: 'p-src', name: 'Source', startDate: '2026-05-10', targetDate: '2026-06-20' })],
      ['p-same', makeProject({ id: 'p-same', name: 'Same', startDate: '2026-05-10', targetDate: '2026-06-20' })],
      [
        'p-early-s',
        makeProject({ id: 'p-early-s', name: 'Early Start', startDate: '2026-05-09', targetDate: '2026-07-01' }),
      ],
      [
        'p-early-e',
        makeProject({ id: 'p-early-e', name: 'Early End', startDate: '2026-05-12', targetDate: '2026-06-19' }),
      ],
      [
        'p-sf-bad',
        makeProject({ id: 'p-sf-bad', name: 'Ends Before Start', startDate: '2026-04-01', targetDate: '2026-05-09' }),
      ],
      [
        'p-sf-ok',
        makeProject({ id: 'p-sf-ok', name: 'Ends On Start', startDate: '2026-04-01', targetDate: '2026-05-10' }),
      ],
    ]);

    const relations = [
      rel('ss-ok', 'p-src', 'p-same', 'start', 'start'),
      rel('ss-bad', 'p-src', 'p-early-s', 'start', 'start'),
      rel('ee-ok', 'p-src', 'p-same', 'end', 'end'),
      rel('ee-bad', 'p-src', 'p-early-e', 'end', 'end'),
      rel('sf-ok', 'p-src', 'p-sf-ok', 'start', 'end'),
      rel('sf-bad', 'p-src', 'p-sf-bad', 'start', 'end'),
    ];

    const violations = computeProjectDepViolations(relations, projectsById);
    expect(violations.has('p-same')).toBe(false);
    expect(violations.has('p-sf-ok')).toBe(false);
    expect(violations.get('p-early-s')).toEqual(['p-src']);
    expect(violations.get('p-early-e')).toEqual(['p-src']);
    expect(violations.get('p-sf-bad')).toEqual(['p-src']);
    expect(computeViolatedProjectRelationIds(relations, projectsById)).toEqual(new Set(['ss-bad', 'ee-bad', 'sf-bad']));
  });

  it('detects violations for milestone-anchored project dependencies and skips undated milestones (IT-231)', () => {
    const projectsById = new Map([
      [
        'p-src',
        makeProject({
          id: 'p-src',
          name: 'Source',
          startDate: '2026-04-01',
          targetDate: '2026-08-30',
          milestones: [
            { id: 'ms-src', name: 'Src MS', targetDate: '2026-06-15' },
            { id: 'ms-unsched', name: 'Undated MS', targetDate: null },
          ],
        }),
      ],
      [
        'p-dst-bad',
        makeProject({
          id: 'p-dst-bad',
          name: 'Bad Target',
          startDate: '2026-06-01',
          targetDate: '2026-10-01',
          milestones: [{ id: 'ms-dst-bad', name: 'Early MS', targetDate: '2026-06-10' }],
        }),
      ],
      [
        'p-dst-ok',
        makeProject({
          id: 'p-dst-ok',
          name: 'OK Target',
          startDate: '2026-06-15',
          targetDate: '2026-10-01',
          milestones: [{ id: 'ms-dst-ok', name: 'Late MS', targetDate: '2026-06-20' }],
        }),
      ],
    ]);

    const mkRel = (
      id: string,
      projectId: string,
      relatedProjectId: string,
      anchorType: ProjectRelationNode['anchorType'],
      relatedAnchorType: ProjectRelationNode['relatedAnchorType'],
      projectMilestoneId: string | null,
      relatedProjectMilestoneId: string | null,
    ): ProjectRelationNode => ({
      id,
      projectId,
      relatedProjectId,
      anchorType,
      relatedAnchorType,
      projectMilestoneId,
      relatedProjectMilestoneId,
    });

    const relations = [
      mkRel('ms-start-bad', 'p-src', 'p-dst-bad', 'milestone', 'start', 'ms-src', null), // 2026-06-01 < 2026-06-15
      mkRel('ms-start-ok', 'p-src', 'p-dst-ok', 'milestone', 'start', 'ms-src', null), // 2026-06-15 == 2026-06-15
      mkRel('ms-ms-bad', 'p-src', 'p-dst-bad', 'milestone', 'milestone', 'ms-src', 'ms-dst-bad'), // 2026-06-10 < 2026-06-15
      mkRel('ms-ms-ok', 'p-src', 'p-dst-ok', 'milestone', 'milestone', 'ms-src', 'ms-dst-ok'), // 2026-06-20 >= 2026-06-15
      mkRel('end-ms-bad', 'p-src', 'p-dst-ok', 'end', 'milestone', null, 'ms-dst-ok'), // 2026-06-20 < 2026-08-30
      mkRel('unsched-ms', 'p-src', 'p-dst-bad', 'milestone', 'start', 'ms-unsched', null), // null targetDate skipped
    ];

    const violatedIds = computeViolatedProjectRelationIds(relations, projectsById);
    expect(violatedIds).toEqual(new Set(['ms-start-bad', 'ms-ms-bad', 'end-ms-bad']));

    const violations = computeProjectDepViolations(relations, projectsById);
    expect(violations.get('p-dst-bad')).toEqual(['p-src']);
    expect(violations.get('p-dst-ok')).toEqual(['p-src']);
  });
});
