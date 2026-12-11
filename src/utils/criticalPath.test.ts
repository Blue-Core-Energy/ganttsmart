import { describe, expect, it } from 'vitest';
import { makeTask } from '@/test/factories';
import type { DayOff, Task } from '@/types';
import { computeCriticalPath } from './criticalPath';

// Reference calendar (March 2026):
// Mon Mar 2, Tue 3, Wed 4, Thu 5, Fri 6, [Sat 7, Sun 8]
// Mon Mar 9, Tue 10, Wed 11, Thu 12, Fri 13, [Sat 14, Sun 15]
// Mon Mar 16, Tue 17, Wed 18, Thu 19, Fri 20

describe('computeCriticalPath', () => {
  it('returns empty result for empty, done, canceled, or unscheduled tasks', () => {
    expect(computeCriticalPath({ tasks: [] })).toEqual({
      criticalTaskIds: new Set(),
      criticalEdgeKeys: new Set(),
      projectFinishDate: null,
      metricsById: new Map(),
      cycleSkippedIds: [],
    });

    const doneTask = makeTask({
      id: 'D-1',
      status: 'Done',
      statusType: 'completed',
      completedAt: '2026-03-04T12:00:00Z',
      startDate: '2026-03-02',
      due: '2026-03-04',
    });
    const canceledTask = makeTask({
      id: 'C-1',
      status: 'Canceled',
      statusType: 'canceled',
      startDate: '2026-03-02',
      due: '2026-03-05',
    });
    const unscheduled = makeTask({
      id: 'U-1',
      isUnscheduled: true,
      startDate: null,
      due: '',
    });
    const unscheduledExt = makeTask({
      id: 'UE-1',
      isExternal: true,
      isUnscheduledExternal: true,
      startDate: null,
      due: '',
    });

    const res = computeCriticalPath({ tasks: [doneTask, canceledTask, unscheduled, unscheduledExt] });
    expect(res.projectFinishDate).toBeNull();
    expect(res.criticalTaskIds.size).toBe(0);
    expect(res.metricsById.size).toBe(0);
  });

  it('marks only the latest-ending independent task(s) as critical when there are zero dependencies', () => {
    const early = makeTask({ id: 'A', startDate: '2026-03-02', due: '2026-03-03' }); // Tue
    const latest1 = makeTask({ id: 'B', startDate: '2026-03-02', due: '2026-03-06' }); // Fri
    const latest2 = makeTask({ id: 'C', startDate: null, due: '2026-03-06' }); // Fri (due-only, dur=1)

    const res = computeCriticalPath({ tasks: [early, latest1, latest2] });

    expect(res.projectFinishDate).toBe('2026-03-06');
    expect([...res.criticalTaskIds].sort()).toEqual(['B', 'C']);
    expect(res.criticalEdgeKeys.size).toBe(0);

    // Early finishes Tue Mar 3 vs LF Fri Mar 6 -> Wed 4, Thu 5, Fri 6 = 3 workdays float
    expect(res.metricsById.get('A')).toEqual({
      es: '2026-03-02',
      ef: '2026-03-03',
      ls: '2026-03-05',
      lf: '2026-03-06',
      totalFloat: 3,
    });
    expect(res.metricsById.get('C')).toEqual({
      es: '2026-03-06',
      ef: '2026-03-06',
      ls: '2026-03-06',
      lf: '2026-03-06',
      totalFloat: 0,
    });
  });

  it('computes linear chains accurately and excludes tasks with slack before a pinned successor', () => {
    const a = makeTask({ id: 'A', startDate: '2026-03-02', due: '2026-03-03', blocks: ['B'] });
    const b = makeTask({
      id: 'B',
      startDate: '2026-03-04',
      due: '2026-03-06',
      blockedBy: ['A'],
      blocks: ['C'],
    });
    const c = makeTask({ id: 'C', startDate: '2026-03-09', due: '2026-03-10', blockedBy: ['B'] });

    const tight = computeCriticalPath({ tasks: [a, b, c] });
    expect(tight.projectFinishDate).toBe('2026-03-10');
    expect([...tight.criticalTaskIds].sort()).toEqual(['A', 'B', 'C']);
    expect([...tight.criticalEdgeKeys].sort()).toEqual(['A->B', 'B->C']);

    // Gap between A (ends Tue Mar 3) and explicitly pinned B (starts Thu Mar 5) gives A 1 workday of float
    const pinnedB = makeTask({
      id: 'B',
      startDate: '2026-03-05',
      due: '2026-03-06',
      blockedBy: ['A'],
      blocks: ['C'],
    });
    const withGap = computeCriticalPath({ tasks: [a, pinnedB, c] });
    expect([...withGap.criticalTaskIds].sort()).toEqual(['B', 'C']);
    expect([...withGap.criticalEdgeKeys].sort()).toEqual(['B->C']);
    expect(withGap.metricsById.get('A')?.totalFloat).toBe(1);
  });

  it('identifies the critical path in a diamond DAG with slack and excludes redundant transitive shortcuts', () => {
    // A (Mar 2-3) -> B (Mar 4-6, 3wd) -> D (Mar 9-10)
    // A (Mar 2-3) -> C (Mar 4-4, 1wd) -> D (Mar 9-10)
    // Plus redundant shortcut A -> D
    const a = makeTask({ id: 'A', startDate: '2026-03-02', due: '2026-03-03', blocks: ['B', 'C', 'D'] });
    const b = makeTask({
      id: 'B',
      startDate: '2026-03-04',
      due: '2026-03-06',
      blockedBy: ['A'],
      blocks: ['D'],
    });
    const c = makeTask({
      id: 'C',
      startDate: '2026-03-04',
      due: '2026-03-04',
      blockedBy: ['A'],
      blocks: ['D'],
    });
    const d = makeTask({ id: 'D', startDate: '2026-03-09', due: '2026-03-10', blockedBy: ['A', 'B', 'C'] });

    const res = computeCriticalPath({ tasks: [a, b, c, d] });
    expect(res.projectFinishDate).toBe('2026-03-10');
    expect([...res.criticalTaskIds].sort()).toEqual(['A', 'B', 'D']);
    expect([...res.criticalEdgeKeys].sort()).toEqual(['A->B', 'B->D']);
    expect(res.metricsById.get('C')?.totalFloat).toBe(2);
  });

  it('highlights all tied parallel critical chains in a balanced diamond DAG', () => {
    const a = makeTask({ id: 'A', startDate: '2026-03-02', due: '2026-03-03', blocks: ['B', 'C'] });
    const b = makeTask({
      id: 'B',
      startDate: '2026-03-04',
      due: '2026-03-06',
      blockedBy: ['A'],
      blocks: ['D'],
    });
    const c = makeTask({
      id: 'C',
      startDate: '2026-03-04',
      due: '2026-03-06',
      blockedBy: ['A'],
      blocks: ['D'],
    });
    const d = makeTask({ id: 'D', startDate: '2026-03-09', due: '2026-03-10', blockedBy: ['B', 'C'] });

    const res = computeCriticalPath({ tasks: [a, b, c, d] });
    expect([...res.criticalTaskIds].sort()).toEqual(['A', 'B', 'C', 'D']);
    expect([...res.criticalEdgeKeys].sort()).toEqual(['A->B', 'A->C', 'B->D', 'C->D']);
  });

  it('respects weekends and company-wide / per-assignee Days Off', () => {
    const daysOff: DayOff[] = [
      { id: 'd1', label: 'Company Holiday', startDate: '2026-03-05', endDate: '2026-03-05', assigneeName: null },
      { id: 'd2', label: 'Bob PTO', startDate: '2026-03-06', endDate: '2026-03-06', assigneeName: 'Bob' },
    ];
    // A (Alice): Mon Mar 2 - Wed Mar 4 (3wd)
    // B (Bob, 2wd): Thu Mar 5 is company holiday, Fri Mar 6 is Bob PTO, Sat/Sun weekend -> Mon Mar 9 - Tue Mar 10
    // C (Alice, 2wd): Thu Mar 5 is company holiday -> Fri Mar 6 - Mon Mar 9 (1wd earlier than B!)
    const a = makeTask({
      id: 'A',
      assignee: 'Alice',
      startDate: '2026-03-02',
      due: '2026-03-04',
      blocks: ['B', 'C'],
    });
    const b = makeTask({
      id: 'B',
      assignee: 'Bob',
      startDate: '2026-03-09',
      due: '2026-03-10',
      blockedBy: ['A'],
    });
    const c = makeTask({
      id: 'C',
      assignee: 'Alice',
      startDate: '2026-03-06',
      due: '2026-03-09',
      blockedBy: ['A'],
    });

    const res = computeCriticalPath({ tasks: [a, b, c], daysOff });
    expect(res.projectFinishDate).toBe('2026-03-10');
    // B is critical (finishes Tue Mar 10); C has 1wd float (Tue Mar 10) because Alice works Fri Mar 6;
    // A can slip 1wd to Fri Mar 6 without delaying B (since Thu Mar 5 is company holiday and Fri Mar 6 is Bob PTO).
    expect(res.metricsById.get('B')?.totalFloat).toBe(0);
    expect(res.metricsById.get('C')?.totalFloat).toBe(1);
    expect(res.metricsById.get('A')?.totalFloat).toBe(1);
    expect([...res.criticalTaskIds]).toEqual(['B']);

    // When A extends to Fri Mar 6 (Mon, Tue, Wed, Fri = 4wd), C is pushed to Mon Mar 9 - Tue Mar 10, tying with B
    const aLate = makeTask({
      id: 'A',
      assignee: 'Alice',
      startDate: '2026-03-02',
      due: '2026-03-06',
      blocks: ['B', 'C'],
    });
    const resLate = computeCriticalPath({ tasks: [aLate, b, c], daysOff });
    expect(resLate.projectFinishDate).toBe('2026-03-10');
    expect([...resLate.criticalTaskIds].sort()).toEqual(['A', 'B', 'C']);
    expect([...resLate.criticalEdgeKeys].sort()).toEqual(['A->B', 'A->C']);
  });

  it('ignores Done/unscheduled tasks and edges connected to them', () => {
    const doneBlocker = makeTask({
      id: 'DONE-1',
      status: 'Done',
      statusType: 'completed',
      startDate: '2026-03-02',
      due: '2026-03-20',
      blocks: ['A'],
    });
    const a = makeTask({ id: 'A', startDate: '2026-03-02', due: '2026-03-03', blockedBy: ['DONE-1'], blocks: ['B'] });
    const b = makeTask({ id: 'B', startDate: '2026-03-04', due: '2026-03-05', blockedBy: ['A'] });

    const res = computeCriticalPath({ tasks: [doneBlocker, a, b] });
    expect(res.projectFinishDate).toBe('2026-03-05');
    expect([...res.criticalTaskIds].sort()).toEqual(['A', 'B']);
    expect([...res.criticalEdgeKeys].sort()).toEqual(['A->B']);
    expect(res.metricsById.has('DONE-1')).toBe(false);
  });

  it('handles cycles safely without infinite loops while still evaluating acyclic tasks', () => {
    const a = makeTask({ id: 'A', startDate: '2026-03-02', due: '2026-03-03', blocks: ['B', 'X'] });
    const b = makeTask({ id: 'B', startDate: '2026-03-04', due: '2026-03-05', blockedBy: ['A'] });
    const x = makeTask({ id: 'X', startDate: '2026-03-02', due: '2026-03-04', blockedBy: ['A', 'Y'], blocks: ['Y'] });
    const y = makeTask({ id: 'Y', startDate: '2026-03-05', due: '2026-03-06', blockedBy: ['X'], blocks: ['X'] });

    const res = computeCriticalPath({ tasks: [a, b, x, y] });
    expect([...res.cycleSkippedIds].sort()).toEqual(['X', 'Y']);
    expect(res.projectFinishDate).toBe('2026-03-05');
    expect([...res.criticalTaskIds].sort()).toEqual(['A', 'B']);
    expect([...res.criticalEdgeKeys].sort()).toEqual(['A->B']);
  });

  it('is prototype-collision safe for task IDs matching Object.prototype keys', () => {
    const protoTask = makeTask({
      id: '__proto__',
      startDate: '2026-03-02',
      due: '2026-03-03',
      blocks: ['constructor'],
    });
    const ctorTask = makeTask({
      id: 'constructor',
      startDate: '2026-03-04',
      due: '2026-03-05',
      blockedBy: ['__proto__'],
    });

    const res = computeCriticalPath({ tasks: [protoTask, ctorTask] });
    expect([...res.criticalTaskIds].sort()).toEqual(['__proto__', 'constructor']);
    expect([...res.criticalEdgeKeys]).toEqual(['__proto__->constructor']);
  });

  it('scales O(V + E) sub-quadratically from 200 to 2,000 tasks', () => {
    const buildChain = (count: number): Task[] => {
      const tasks: Task[] = [];
      for (let i = 0; i < count; i++) {
        const id = `T-${i}`;
        const prev = i > 0 ? [`T-${i - 1}`] : [];
        const next = i + 1 < count ? [`T-${i + 1}`] : [];
        tasks.push(
          makeTask({
            id,
            uuid: `u-${i}`,
            startDate: '2026-03-02',
            due: '2026-03-03',
            blockedBy: prev,
            blocks: next,
          }),
        );
      }
      return tasks;
    };

    const small = buildChain(200);
    const large = buildChain(2000);

    // Warm up JIT
    computeCriticalPath({ tasks: small });

    const t0 = performance.now();
    const resSmall = computeCriticalPath({ tasks: small });
    const elapsedSmall = performance.now() - t0;

    const t1 = performance.now();
    const resLarge = computeCriticalPath({ tasks: large });
    const elapsedLarge = performance.now() - t1;

    expect(resSmall.criticalTaskIds.size).toBe(200);
    expect(resLarge.criticalTaskIds.size).toBe(2000);
    const ratio = elapsedLarge / Math.max(elapsedSmall, 1);
    expect(ratio).toBeLessThan(30);
    expect(elapsedLarge).toBeLessThan(1000);
  });
});
