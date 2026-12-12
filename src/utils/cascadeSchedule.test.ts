import { describe, expect, it } from 'vitest';
import { makeTask } from '@/test/factories';
import type { DayOff, Task } from '@/types';
import { planCascadeSchedule, planRelationCascade } from './cascadeSchedule';

// Reference week: March 2026
// Mon 2026-03-02, Tue 03, Wed 04, Thu 05, Fri 06, Sat 07, Sun 08
// Mon 2026-03-09, Tue 10, Wed 11, Thu 12, Fri 13, Sat 14, Sun 15
// Mon 2026-03-16, Tue 17, Wed 18, Thu 19, Fri 20

describe('cascadeSchedule', () => {
  it('returns empty result for unknown taskUuid or no-op edit', () => {
    const t1 = makeTask({ id: 'ENG-1', uuid: 'u-1', startDate: '2026-03-02', due: '2026-03-04' });
    expect(planCascadeSchedule({ tasks: [t1], edit: { taskUuid: 'missing', due: '2026-03-06' } })).toEqual({
      updates: [],
      cycleSkippedIds: [],
      blockedByReadOnlyExternalIds: [],
    });
    expect(planCascadeSchedule({ tasks: [t1], edit: { taskUuid: 'u-1', due: '2026-03-04' } })).toEqual({
      updates: [],
      cycleSkippedIds: [],
      blockedByReadOnlyExternalIds: [],
    });
  });

  it('pushes out a linear chain preserving workday durations and skipping weekends', () => {
    // A: Mon Mar 2 - Wed Mar 4 (3wd)
    // B: Thu Mar 5 - Fri Mar 6 (2wd)
    // C: Mon Mar 9 - Wed Mar 11 (3wd)
    const a = makeTask({ id: 'A', uuid: 'u-a', startDate: '2026-03-02', due: '2026-03-04', blocks: ['B'] });
    const b = makeTask({
      id: 'B',
      uuid: 'u-b',
      startDate: '2026-03-05',
      due: '2026-03-06',
      blockedBy: ['A'],
      blocks: ['C'],
    });
    const c = makeTask({ id: 'C', uuid: 'u-c', startDate: '2026-03-09', due: '2026-03-11', blockedBy: ['B'] });

    // Extend A's due date to Fri Mar 6
    const plan = planCascadeSchedule({
      tasks: [a, b, c],
      edit: { taskUuid: 'u-a', due: '2026-03-06' },
    });

    expect(plan.cycleSkippedIds).toEqual([]);
    expect(plan.blockedByReadOnlyExternalIds).toEqual([]);
    expect(
      plan.updates.map((u) => ({
        id: u.task.id,
        start: u.nextStartDate,
        due: u.nextDue,
        promoted: u.promoted,
      })),
    ).toEqual([
      { id: 'A', start: '2026-03-02', due: '2026-03-06', promoted: false },
      // B (2wd): skips Sat/Sun -> Mon Mar 9 - Tue Mar 10
      { id: 'B', start: '2026-03-09', due: '2026-03-10', promoted: false },
      // C (3wd): Wed Mar 11 - Fri Mar 13
      { id: 'C', start: '2026-03-11', due: '2026-03-13', promoted: false },
    ]);
  });

  it('preserves slack on non-overlapping successors when pushing out', () => {
    // A: Mon Mar 2 - Tue Mar 3
    // B: Mon Mar 9 - Tue Mar 10 (has slack after A)
    const a = makeTask({ id: 'A', uuid: 'u-a', startDate: '2026-03-02', due: '2026-03-03', blocks: ['B'] });
    const b = makeTask({ id: 'B', uuid: 'u-b', startDate: '2026-03-09', due: '2026-03-10', blockedBy: ['A'] });

    // Move A due to Thu Mar 5 -> earliestAllowedStart for B is Fri Mar 6 <= B.startDate (Mar 9)
    const plan = planCascadeSchedule({
      tasks: [a, b],
      edit: { taskUuid: 'u-a', due: '2026-03-05' },
    });

    expect(plan.updates.map((u) => u.task.id)).toEqual(['A']);
  });

  it('pulls in downstream chain when predecessor moves earlier, preserving workday durations', () => {
    // A: Mon Mar 2 - Fri Mar 6 (5wd)
    // B: Mon Mar 9 - Tue Mar 10 (2wd)
    // C: Wed Mar 11 - Fri Mar 13 (3wd)
    const a = makeTask({ id: 'A', uuid: 'u-a', startDate: '2026-03-02', due: '2026-03-06', blocks: ['B'] });
    const b = makeTask({
      id: 'B',
      uuid: 'u-b',
      startDate: '2026-03-09',
      due: '2026-03-10',
      blockedBy: ['A'],
      blocks: ['C'],
    });
    const c = makeTask({ id: 'C', uuid: 'u-c', startDate: '2026-03-11', due: '2026-03-13', blockedBy: ['B'] });

    // Pull A earlier to due Wed Mar 4
    const plan = planCascadeSchedule({
      tasks: [a, b, c],
      edit: { taskUuid: 'u-a', due: '2026-03-04' },
    });

    expect(plan.updates.map((u) => ({ id: u.task.id, start: u.nextStartDate, due: u.nextDue }))).toEqual([
      { id: 'A', start: '2026-03-02', due: '2026-03-04' },
      { id: 'B', start: '2026-03-05', due: '2026-03-06' },
      { id: 'C', start: '2026-03-09', due: '2026-03-11' },
    ]);
  });

  it('does not pull in successors when only predecessor startDate changes (due unchanged)', () => {
    const a = makeTask({ id: 'A', uuid: 'u-a', startDate: '2026-03-04', due: '2026-03-06', blocks: ['B'] });
    const b = makeTask({ id: 'B', uuid: 'u-b', startDate: '2026-03-12', due: '2026-03-13', blockedBy: ['A'] });

    const plan = planCascadeSchedule({
      tasks: [a, b],
      edit: { taskUuid: 'u-a', startDate: '2026-03-02' },
    });

    expect(plan.updates.map((u) => u.task.id)).toEqual(['A']);
  });

  it('handles diamond DAGs: latest predecessor wins and pull-in never violates parallel predecessor', () => {
    // Diamond: A -> B -> D and A -> C -> D
    // A: Mar 2 - Mar 6
    // B: Mar 9 - Mar 10 (2wd)
    // C: Mar 9 - Mar 13 (5wd, longer branch)
    // D: Mar 16 - Mar 17 (2wd)
    const a = makeTask({ id: 'A', uuid: 'u-a', startDate: '2026-03-02', due: '2026-03-06', blocks: ['B', 'C'] });
    const b = makeTask({
      id: 'B',
      uuid: 'u-b',
      startDate: '2026-03-09',
      due: '2026-03-10',
      blockedBy: ['A'],
      blocks: ['D'],
    });
    const c = makeTask({
      id: 'C',
      uuid: 'u-c',
      startDate: '2026-03-09',
      due: '2026-03-13',
      blockedBy: ['A'],
      blocks: ['D'],
    });
    const d = makeTask({ id: 'D', uuid: 'u-d', startDate: '2026-03-16', due: '2026-03-17', blockedBy: ['B', 'C'] });

    // Pull B earlier directly to Mar 3 - Mar 4: C still ends Mar 13, so D must NOT pull in before Mar 16!
    const pullBOnly = planCascadeSchedule({
      tasks: [a, b, c, d],
      edit: { taskUuid: 'u-b', startDate: '2026-03-03', due: '2026-03-04' },
    });
    expect(pullBOnly.updates.map((u) => ({ id: u.task.id, start: u.nextStartDate, due: u.nextDue }))).toEqual([
      { id: 'B', start: '2026-03-03', due: '2026-03-04' },
    ]);

    // Pull A earlier to Mar 4: both B and C pull in, so D pulls in to right after C's new due!
    const pullA = planCascadeSchedule({
      tasks: [a, b, c, d],
      edit: { taskUuid: 'u-a', due: '2026-03-04' },
    });
    expect(pullA.updates.map((u) => ({ id: u.task.id, start: u.nextStartDate, due: u.nextDue }))).toEqual([
      { id: 'A', start: '2026-03-02', due: '2026-03-04' },
      { id: 'B', start: '2026-03-05', due: '2026-03-06' },
      // C (5wd): Thu 5, Fri 6, Mon 9, Tue 10, Wed 11
      { id: 'C', start: '2026-03-05', due: '2026-03-11' },
      // D (2wd): Thu 12, Fri 13
      { id: 'D', start: '2026-03-12', due: '2026-03-13' },
    ]);
  });

  it('respects company-wide and per-assignee Days Off on downstream tasks', () => {
    const daysOff: DayOff[] = [
      { id: 'd1', label: 'Company Holiday', startDate: '2026-03-05', endDate: '2026-03-05', assigneeName: null },
      { id: 'd2', label: 'Bob PTO', startDate: '2026-03-06', endDate: '2026-03-06', assigneeName: 'Bob' },
    ];
    const a = makeTask({
      id: 'A',
      uuid: 'u-a',
      assignee: 'Alice',
      startDate: '2026-03-02',
      due: '2026-03-03',
      blocks: ['B', 'C'],
    });
    // B is assigned to Bob: Thu Mar 5 (company holiday) + Fri Mar 6 (Bob PTO) + Sat/Sun -> starts Mon Mar 9
    const b = makeTask({
      id: 'B',
      uuid: 'u-b',
      assignee: 'Bob',
      startDate: '2026-03-04',
      due: '2026-03-04', // 1wd
      blockedBy: ['A'],
    });
    // C is assigned to Alice: Thu Mar 5 (company holiday) -> starts Fri Mar 6, 2wd (Fri Mar 6, Mon Mar 9)
    const c = makeTask({
      id: 'C',
      uuid: 'u-c',
      assignee: 'Alice',
      startDate: '2026-03-04',
      due: '2026-03-06', // Wed Mar 4 + Fri Mar 6 = 2wd (since Thu Mar 5 is company holiday)
      blockedBy: ['A'],
    });

    // Move A's due from Mar 3 to Mar 4
    const plan = planCascadeSchedule({
      tasks: [a, b, c],
      edit: { taskUuid: 'u-a', due: '2026-03-04' },
      daysOff,
    });

    expect(plan.updates.map((u) => ({ id: u.task.id, start: u.nextStartDate, due: u.nextDue }))).toEqual([
      { id: 'A', start: '2026-03-02', due: '2026-03-04' },
      { id: 'B', start: '2026-03-09', due: '2026-03-09' },
      { id: 'C', start: '2026-03-06', due: '2026-03-09' },
    ]);
  });

  it('skips Done, Canceled/Duplicate, unscheduled, and read-only external tasks while external blockers still constrain local tasks', () => {
    const a = makeTask({
      id: 'A',
      uuid: 'u-a',
      startDate: '2026-03-02',
      due: '2026-03-03',
      blocks: ['DONE', 'CANC', 'UNSCH', 'EXT-LOCKED'],
    });
    const done = makeTask({
      id: 'DONE',
      uuid: 'u-done',
      status: 'Done',
      statusType: 'completed',
      completedAt: '2026-03-01T00:00:00Z',
      startDate: '2026-03-04',
      due: '2026-03-05',
      blockedBy: ['A'],
      blocks: ['AFTER-DONE'],
    });
    const afterDone = makeTask({
      id: 'AFTER-DONE',
      uuid: 'u-after-done',
      startDate: '2026-03-06',
      due: '2026-03-06',
      blockedBy: ['DONE'],
    });
    const canceled = makeTask({
      id: 'CANC',
      uuid: 'u-canc',
      status: 'Canceled',
      statusType: 'canceled',
      startDate: '2026-03-04',
      due: '2026-03-05',
      blockedBy: ['A'],
    });
    const unscheduled = makeTask({
      id: 'UNSCH',
      uuid: 'u-unsch',
      isUnscheduled: true,
      startDate: null,
      due: '',
      blockedBy: ['A'],
    });
    const extLocked = makeTask({
      id: 'EXT-LOCKED',
      uuid: 'u-ext',
      isExternal: true,
      startDate: '2026-03-04',
      due: '2026-03-11',
      blockedBy: ['A'],
      blocks: ['LOCAL-AFTER-EXT'],
    });
    const localAfterExt = makeTask({
      id: 'LOCAL-AFTER-EXT',
      uuid: 'u-local-ext',
      startDate: '2026-03-09',
      due: '2026-03-10',
      blockedBy: ['EXT-LOCKED'],
    });

    // Move A to due Mar 6: Done/Canceled/Unscheduled/External-Locked must not move,
    // AFTER-DONE ignores Done predecessor, and LOCAL-AFTER-EXT is still constrained by EXT-LOCKED (due Mar 11 -> Mar 12)
    const plan = planCascadeSchedule({
      tasks: [a, done, afterDone, canceled, unscheduled, extLocked, localAfterExt],
      edit: { taskUuid: 'u-a', due: '2026-03-06' },
      allowExternalEdits: false,
    });

    expect(plan.blockedByReadOnlyExternalIds).toEqual(['EXT-LOCKED']);
    expect(plan.updates.map((u) => ({ id: u.task.id, start: u.nextStartDate, due: u.nextDue }))).toEqual([
      { id: 'A', start: '2026-03-02', due: '2026-03-06' },
      { id: 'LOCAL-AFTER-EXT', start: '2026-03-12', due: '2026-03-13' },
    ]);

    // With allowExternalEdits: true, EXT-LOCKED does cascade!
    const unlockedPlan = planCascadeSchedule({
      tasks: [a, extLocked, localAfterExt],
      edit: { taskUuid: 'u-a', due: '2026-03-06' },
      allowExternalEdits: true,
    });
    expect(unlockedPlan.blockedByReadOnlyExternalIds).toEqual([]);
    expect(unlockedPlan.updates.map((u) => ({ id: u.task.id, start: u.nextStartDate, due: u.nextDue }))).toEqual([
      { id: 'A', start: '2026-03-02', due: '2026-03-06' },
      // EXT-LOCKED was Mar 4..Mar 11 = 6wd -> starts Mon Mar 9, 6wd = Mon Mar 16
      { id: 'EXT-LOCKED', start: '2026-03-09', due: '2026-03-16' },
      // LOCAL-AFTER-EXT (2wd) -> Tue Mar 17 - Wed Mar 18
      { id: 'LOCAL-AFTER-EXT', start: '2026-03-17', due: '2026-03-18' },
    ]);
  });

  it('rejects editing a read-only external seed task and treats missing downstream startDate as 1 workday', () => {
    const extSeed = makeTask({
      id: 'EXT-1',
      uuid: 'u-ext-1',
      isExternal: true,
      startDate: '2026-03-02',
      due: '2026-03-04',
    });
    const blocked = planCascadeSchedule({
      tasks: [extSeed],
      edit: { taskUuid: 'u-ext-1', due: '2026-03-06' },
      allowExternalEdits: false,
    });
    expect(blocked.updates).toEqual([]);
    expect(blocked.blockedByReadOnlyExternalIds).toEqual(['EXT-1']);

    const a = makeTask({ id: 'A', uuid: 'u-a', startDate: '2026-03-02', due: '2026-03-03', blocks: ['B'] });
    const bNoStart = makeTask({ id: 'B', uuid: 'u-b', startDate: null, due: '2026-03-04', blockedBy: ['A'] });
    const noStartPlan = planCascadeSchedule({
      tasks: [a, bNoStart],
      edit: { taskUuid: 'u-a', due: '2026-03-05' },
    });
    expect(noStartPlan.updates.map((u) => ({ id: u.task.id, start: u.nextStartDate, due: u.nextDue }))).toEqual([
      { id: 'A', start: '2026-03-02', due: '2026-03-05' },
      { id: 'B', start: '2026-03-06', due: '2026-03-06' },
    ]);

    // Due-only task with future slack is NOT pulled backward on push-out, start-only edit, or non-overlapping relation
    const bSlack = makeTask({
      id: 'B',
      uuid: 'u-b',
      startDate: null,
      due: '2026-03-20',
      blockedBy: ['A'],
      blocks: ['C'],
    });
    const cAfterSlack = makeTask({
      id: 'C',
      uuid: 'u-c',
      startDate: '2026-03-23',
      due: '2026-03-24',
      blockedBy: ['B'],
    });
    const pushSlack = planCascadeSchedule({
      tasks: [a, bSlack, cAfterSlack],
      edit: { taskUuid: 'u-a', due: '2026-03-04' },
    });
    expect(pushSlack.updates.map((u) => u.task.id)).toEqual(['A']);

    const startOnlySlack = planCascadeSchedule({
      tasks: [a, bSlack, cAfterSlack],
      edit: { taskUuid: 'u-a', startDate: '2026-03-03' },
    });
    expect(startOnlySlack.updates.map((u) => u.task.id)).toEqual(['A']);

    const relNonOverlap = planRelationCascade({
      tasks: [
        makeTask({ id: 'A', uuid: 'u-a', startDate: '2026-03-02', due: '2026-03-03' }),
        makeTask({ id: 'B', uuid: 'u-b', startDate: null, due: '2026-03-20' }),
      ],
      addedEdges: [{ sourceId: 'A', targetId: 'B' }],
    });
    expect(relNonOverlap.updates).toEqual([]);

    // Due-only task with slack DOES pull in when predecessor due moves earlier
    const pullDueOnly = planCascadeSchedule({
      tasks: [
        makeTask({ id: 'A', uuid: 'u-a', startDate: '2026-03-02', due: '2026-03-10', blocks: ['B'] }),
        makeTask({ id: 'B', uuid: 'u-b', startDate: null, due: '2026-03-11', blockedBy: ['A'] }),
      ],
      edit: { taskUuid: 'u-a', due: '2026-03-03' },
    });
    expect(pullDueOnly.updates.map((u) => ({ id: u.task.id, start: u.nextStartDate, due: u.nextDue }))).toEqual([
      { id: 'A', start: '2026-03-02', due: '2026-03-03' },
      { id: 'B', start: '2026-03-04', due: '2026-03-04' },
    ]);
  });

  it('promotes unscheduled seed task and cascades downstream', () => {
    const a = makeTask({ id: 'A', uuid: 'u-a', isUnscheduled: true, startDate: null, due: '', blocks: ['B'] });
    const b = makeTask({ id: 'B', uuid: 'u-b', startDate: '2026-03-04', due: '2026-03-05', blockedBy: ['A'] });

    const plan = planCascadeSchedule({
      tasks: [a, b],
      edit: { taskUuid: 'u-a', due: '2026-03-06' },
    });

    expect(
      plan.updates.map((u) => ({ id: u.task.id, start: u.nextStartDate, due: u.nextDue, promoted: u.promoted })),
    ).toEqual([
      { id: 'A', start: null, due: '2026-03-06', promoted: true },
      { id: 'B', start: '2026-03-09', due: '2026-03-10', promoted: false },
    ]);
  });

  it('cascades on newly added dependencies via planRelationCascade and addedEdge option', () => {
    const a = makeTask({ id: 'A', uuid: 'u-a', startDate: '2026-03-02', due: '2026-03-06' });
    const b = makeTask({ id: 'B', uuid: 'u-b', startDate: '2026-03-04', due: '2026-03-05', blocks: ['C'] });
    const c = makeTask({ id: 'C', uuid: 'u-c', startDate: '2026-03-06', due: '2026-03-09', blockedBy: ['B'] });

    const relPlan = planRelationCascade({
      tasks: [a, b, c],
      addedEdges: [{ sourceId: 'A', targetId: 'B' }],
    });

    expect(relPlan.updates.map((u) => ({ id: u.task.id, start: u.nextStartDate, due: u.nextDue }))).toEqual([
      { id: 'B', start: '2026-03-09', due: '2026-03-10' },
      { id: 'C', start: '2026-03-11', due: '2026-03-12' },
    ]);

    // Same via addedEdge option on planCascadeSchedule with no-op edit on A
    const viaOption = planCascadeSchedule({
      tasks: [a, b, c],
      edit: { taskUuid: 'u-a', due: '2026-03-06' },
      addedEdge: { sourceId: 'A', targetId: 'B' },
    });
    expect(viaOption.updates.map((u) => ({ id: u.task.id, start: u.nextStartDate, due: u.nextDue }))).toEqual([
      { id: 'B', start: '2026-03-09', due: '2026-03-10' },
      { id: 'C', start: '2026-03-11', due: '2026-03-12' },
    ]);

    // No-op edit on A with addedEdge A -> B must NOT evaluate P -> A or unrelated A -> X
    const p = makeTask({ id: 'P', uuid: 'u-p', startDate: '2026-03-02', due: '2026-03-10', blocks: ['A'] });
    const aWithP = makeTask({
      id: 'A',
      uuid: 'u-a',
      startDate: '2026-03-02',
      due: '2026-03-06',
      blockedBy: ['P'],
      blocks: ['X'],
    });
    const x = makeTask({ id: 'X', uuid: 'u-x', startDate: '2026-03-02', due: '2026-03-03', blockedBy: ['A'] });
    const noopOption = planCascadeSchedule({
      tasks: [p, aWithP, b, c, x],
      edit: { taskUuid: 'u-a', due: '2026-03-06' },
      addedEdge: { sourceId: 'A', targetId: 'B' },
    });
    expect(noopOption.updates.map((u) => u.task.id)).toEqual(['B', 'C']);
  });

  it('terminates cleanly on dependency cycles and reports cycleSkippedIds', () => {
    const a = makeTask({ id: 'A', uuid: 'u-a', startDate: '2026-03-02', due: '2026-03-03', blocks: ['B'] });
    const b = makeTask({
      id: 'B',
      uuid: 'u-b',
      startDate: '2026-03-02',
      due: '2026-03-03',
      blockedBy: ['A', 'C'],
      blocks: ['C'],
    });
    const c = makeTask({
      id: 'C',
      uuid: 'u-c',
      startDate: '2026-03-02',
      due: '2026-03-03',
      blockedBy: ['B'],
      blocks: ['B', 'D'],
    });
    const d = makeTask({ id: 'D', uuid: 'u-d', startDate: '2026-03-02', due: '2026-03-03', blockedBy: ['C'] });

    const plan = planCascadeSchedule({
      tasks: [a, b, c, d],
      edit: { taskUuid: 'u-a', due: '2026-03-06' },
    });

    expect(plan.updates.map((u) => u.task.id)).toEqual(['A']);
    expect(plan.cycleSkippedIds.sort()).toEqual(['B', 'C', 'D']);
  });

  it('handles asymmetric blocks/blockedBy edges and prototype-colliding IDs safely', () => {
    const a = makeTask({
      id: 'constructor',
      uuid: 'u-ctor',
      startDate: '2026-03-02',
      due: '2026-03-03',
      blocks: ['toString'], // only blocks specified on A
    });
    const b = makeTask({
      id: 'toString',
      uuid: 'u-str',
      startDate: '2026-03-04',
      due: '2026-03-04',
      blockedBy: [], // omitted on B
    });
    const c = makeTask({
      id: '__proto__',
      uuid: 'u-proto',
      startDate: '2026-03-05',
      due: '2026-03-05',
      blockedBy: ['toString'], // only blockedBy specified on C
    });

    const plan = planCascadeSchedule({
      tasks: [a, b, c],
      edit: { taskUuid: 'u-ctor', due: '2026-03-05' },
    });

    expect(plan.updates.map((u) => ({ id: u.task.id, start: u.nextStartDate, due: u.nextDue }))).toEqual([
      { id: 'constructor', start: '2026-03-02', due: '2026-03-05' },
      { id: 'toString', start: '2026-03-06', due: '2026-03-06' },
      { id: '__proto__', start: '2026-03-09', due: '2026-03-09' },
    ]);
  });

  it('scales linearly O(V + E) from 200 to 2,000 tasks', () => {
    const buildChain = (count: number): Task[] =>
      Array.from({ length: count }, (_, i) =>
        makeTask({
          id: `T-${i}`,
          uuid: `u-${i}`,
          startDate: '2026-03-02',
          due: '2026-03-02',
          blocks: i + 1 < count ? [`T-${i + 1}`] : [],
          blockedBy: i > 0 ? [`T-${i - 1}`] : [],
        }),
      );

    const smallTasks = buildChain(200);
    const largeTasks = buildChain(2000);

    // Warm up JIT
    planCascadeSchedule({ tasks: smallTasks, edit: { taskUuid: 'u-0', due: '2026-03-03' } });

    const t0 = performance.now();
    const smallRes = planCascadeSchedule({ tasks: smallTasks, edit: { taskUuid: 'u-0', due: '2026-03-03' } });
    const smallMs = Math.max(0.05, performance.now() - t0);

    const t1 = performance.now();
    const largeRes = planCascadeSchedule({ tasks: largeTasks, edit: { taskUuid: 'u-0', due: '2026-03-03' } });
    const largeMs = performance.now() - t1;

    expect(smallRes.updates).toHaveLength(200);
    expect(largeRes.updates).toHaveLength(2000);
    expect(largeMs).toBeLessThan(200);
    expect(largeMs / smallMs).toBeLessThan(30);
  });
});
