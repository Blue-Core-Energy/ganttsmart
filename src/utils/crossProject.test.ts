import { describe, expect, it } from 'vitest';
import { makeFilters, makeTask as buildTask } from '@/test/factories';
import type { Task } from '@/types';
import {
  externalProjectKey,
  filterExternalTasks,
  mergeTasksWithExternalOrder,
  pruneUnlinkedExternalTasks,
} from './crossProject';

const makeTask = (overrides: Partial<Task> & { id: string }): Task =>
  buildTask({ due: '2026-05-10', startDate: null, ...overrides });

const defaultFilters = makeFilters;

describe('externalProjectKey', () => {
  it('prefers projectId, falls back to projectName, and defaults to __external__', () => {
    expect(externalProjectKey({ projectId: 'proj-1', projectName: 'Alpha' })).toBe('proj-1');
    expect(externalProjectKey({ projectId: null, projectName: 'Alpha' })).toBe('Alpha');
    expect(externalProjectKey({ projectId: null, projectName: null })).toBe('__external__');
  });
});

describe('mergeTasksWithExternalOrder', () => {
  it('keeps primary project tasks first and groups external tasks by project sorted alphabetically', () => {
    const local1 = makeTask({ id: 'ENG-1', blockedBy: ['CTRL-1'], blocks: ['COMM-1'] });
    const local2 = makeTask({ id: 'ENG-2' });
    const extBlocker = makeTask({
      id: 'CTRL-1',
      isExternal: true,
      projectId: 'proj-ctrl',
      projectName: 'Controls',
      blocks: ['ENG-1'],
    });
    const extBlocked = makeTask({
      id: 'COMM-1',
      isExternal: true,
      projectId: 'proj-comm',
      projectName: 'Commissioning',
      blockedBy: ['ENG-1'],
    });

    const ordered = mergeTasksWithExternalOrder([local1, local2], [extBlocker, extBlocked], []);
    expect(ordered.map((t) => t.id)).toEqual(['ENG-1', 'ENG-2', 'COMM-1', 'CTRL-1']);
  });

  it('orders external tasks within each project group by customOrder and default priority/due', () => {
    const local1 = makeTask({ id: 'ENG-1' });
    const ctrl1 = makeTask({
      id: 'CTRL-1',
      priorityVal: 1,
      isExternal: true,
      projectId: 'proj-ctrl',
      projectName: 'Controls',
    });
    const ctrl2 = makeTask({
      id: 'CTRL-2',
      priorityVal: 3,
      isExternal: true,
      projectId: 'proj-ctrl',
      projectName: 'Controls',
    });

    const defaultOrdered = mergeTasksWithExternalOrder([local1], [ctrl2, ctrl1], []);
    expect(defaultOrdered.map((t) => t.id)).toEqual(['ENG-1', 'CTRL-1', 'CTRL-2']);

    // Custom order reorders within Controls without mixing into primary project
    const customOrdered = mergeTasksWithExternalOrder(
      [local1],
      [ctrl1, ctrl2],
      ['uuid-CTRL-2', 'uuid-ENG-1', 'uuid-CTRL-1'],
    );
    expect(customOrdered.map((t) => t.id)).toEqual(['ENG-1', 'CTRL-2', 'CTRL-1']);
  });

  it('returns local tasks in customOrder when there are no external tasks', () => {
    const local1 = makeTask({ id: 'ENG-1' });
    const local2 = makeTask({ id: 'ENG-2' });
    const ordered = mergeTasksWithExternalOrder([local1, local2], [], ['uuid-ENG-2', 'uuid-ENG-1']);
    expect(ordered.map((t) => t.id)).toEqual(['ENG-2', 'ENG-1']);
  });
});

describe('filterExternalTasks', () => {
  const localAlice = makeTask({ id: 'ENG-1', assignee: 'Alice', blockedBy: ['CTRL-1'] });
  const localBob = makeTask({ id: 'ENG-2', assignee: 'Bob', blocks: ['COMM-1'] });
  const extBlocker = makeTask({
    id: 'CTRL-1',
    title: 'Wire PLC cabinet',
    assignee: 'Carol',
    projectName: 'Controls',
    isExternal: true,
    blocks: ['ENG-1'],
  });
  const extDone = makeTask({
    id: 'COMM-1',
    title: 'Sign off checklist',
    assignee: 'Dan',
    projectName: 'Commissioning',
    status: 'Done',
    statusType: 'completed',
    completedAt: '2026-05-01T00:00:00Z',
    isExternal: true,
    blockedBy: ['ENG-2'],
  });

  it('returns empty array when showExternal is false', () => {
    expect(filterExternalTasks([extBlocker, extDone], [localAlice, localBob], defaultFilters(), false)).toEqual([]);
  });

  it('keeps external task visible only when linked to a visible local task (or matching search)', () => {
    // Only Alice's local task is visible -> CTRL-1 stays visible, COMM-1 is hidden
    const visible = filterExternalTasks([extBlocker, extDone], [localAlice], defaultFilters(), true);
    expect(visible.map((t) => t.id)).toEqual(['CTRL-1']);

    // Direct search on external project/title surfaces matching external task
    const searchMatch = filterExternalTasks([extBlocker, extDone], [], defaultFilters({ search: 'Controls' }), true);
    expect(searchMatch.map((t) => t.id)).toEqual(['CTRL-1']);
  });

  it('hides completed external tasks when showCompleted is false', () => {
    const visible = filterExternalTasks(
      [extBlocker, extDone],
      [localAlice, localBob],
      defaultFilters({ showCompleted: false }),
      true,
    );
    expect(visible.map((t) => t.id)).toEqual(['CTRL-1']);
  });
});

describe('pruneUnlinkedExternalTasks', () => {
  it('removes external tasks with no remaining links to local tasks', () => {
    const local1 = makeTask({ id: 'ENG-1', blockedBy: ['CTRL-1'] });
    const extLinked = makeTask({ id: 'CTRL-1', isExternal: true, blocks: ['ENG-1'] });
    const extOrphan = makeTask({ id: 'COMM-9', isExternal: true, blockedBy: [] });

    expect(pruneUnlinkedExternalTasks([extLinked, extOrphan], [local1]).map((t) => t.id)).toEqual(['CTRL-1']);
  });
});
