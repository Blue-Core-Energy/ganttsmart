import { describe, expect, it } from 'vitest';
import { makeFilters, makeInitiative, makeMilestone, makeProject, makeTask } from '@/test/factories';
import type { ActiveScope, InitiativeNode, ProjectNode, Task } from '@/types';
import { buildTimeCells } from '@/utils/date';
import { assignMilestoneLanes, classifyMilestones } from '@/utils/milestones';
import { computeDepViolations } from '@/utils/tasks';
import { buildWorkspaceTreeRows, type LoadedProjectTasks } from '@/utils/workspaceTree';

const EMPTY_FILTERS = makeFilters();

function buildWorkspaceFixture(projectCount: number, tasksPerProject: number) {
  const rootInitId = 'init-root';
  const initiativesById = new Map<string, InitiativeNode>([
    [
      rootInitId,
      makeInitiative({
        id: rootInitId,
        name: 'Root Program',
        slugId: 'ROOT',
        health: null,
        startDate: '2026-04-01',
        ownerId: 'u-1',
      }),
    ],
  ]);

  const projectsById = new Map<string, ProjectNode>();
  const tasksByProjectId = new Map<string, LoadedProjectTasks>();
  const expandedRowKeys = new Set<string>([`init:${rootInitId}`]);
  const allTasks: Task[] = [];

  const subInitCount = Math.max(1, Math.floor(projectCount / 4));
  for (let s = 0; s < subInitCount; s++) {
    const subId = `sub-${s}`;
    initiativesById.set(
      subId,
      makeInitiative({
        id: subId,
        name: `Sub-Initiative ${s}`,
        slugId: `SUB-${s}`,
        health: null,
        startDate: '2026-04-01',
        ownerId: 'u-1',
        parentInitiativeId: rootInitId,
      }),
    );
    expandedRowKeys.add(`init:${subId}`);
  }

  for (let p = 0; p < projectCount; p++) {
    const pid = `proj-${p}`;
    const parentSubId = `sub-${p % subInitCount}`;
    projectsById.set(
      pid,
      makeProject({
        id: pid,
        name: `Project ${p}`,
        slugId: `P-${p}`,
        startDate: '2026-04-01',
        targetDate: '2026-08-31',
        leadId: 'u-1',
        leadName: 'Alice',
        initiativeIds: [parentSubId],
        milestones: [
          makeMilestone({
            id: `ms-${p}`,
            name: `Milestone ${p}`,
            targetDate: '2026-06-15',
            sortOrder: p,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z',
          }),
        ],
      }),
    );
    expandedRowKeys.add(`init:${parentSubId}/proj:${pid}`);

    const tasks: Task[] = [];
    for (let t = 0; t < tasksPerProject; t++) {
      const idx = p * tasksPerProject + t;
      const id = `ENG-${idx}`;
      const nextId = t + 1 < tasksPerProject ? `ENG-${idx + 1}` : null;
      const prevId = t > 0 ? `ENG-${idx - 1}` : null;
      const isUnsched = t === tasksPerProject - 1;
      const task = makeTask({
        id,
        uuid: `uuid-${idx}`,
        title: `Task ${idx}`,
        startDate: isUnsched ? null : '2026-05-01',
        due: isUnsched ? '' : '2026-05-20',
        ...(isUnsched ? { isUnscheduled: true } : {}),
        priorityVal: (idx % 4) + 1,
        status: 'In Progress',
        statusType: 'started',
        assignee: idx % 2 === 0 ? 'Alice' : 'Bob',
        projectId: pid,
        projectName: `Project ${p}`,
        milestoneId: `ms-${p}`,
        blocks: nextId ? [nextId] : [],
        blockedBy: prevId ? [prevId] : [],
      });
      tasks.push(task);
      allTasks.push(task);
    }

    tasksByProjectId.set(pid, {
      tasks: tasks.filter((t) => !t.isUnscheduled),
      unscheduledTasks: tasks.filter((t) => t.isUnscheduled),
      externalTasks: [],
      externalUnscheduledTasks: [],
      externalProjects: [],
      fetchedAt: 1,
    });
  }

  const activeScope: ActiveScope = { kind: 'initiative', id: rootInitId };
  return { activeScope, initiativesById, projectsById, tasksByProjectId, expandedRowKeys, allTasks };
}

describe('workspaceTree and chart-body complexity ratchets', () => {
  it('buildWorkspaceTreeRows scales sub-quadratically from 10x20 (200 tasks) to 100x20 (2,000 tasks)', () => {
    const small = buildWorkspaceFixture(10, 20);
    const large = buildWorkspaceFixture(100, 20);

    // Warm up JIT
    buildWorkspaceTreeRows({
      activeScope: small.activeScope,
      initiativesById: small.initiativesById,
      projectsById: small.projectsById,
      tasksByProjectId: small.tasksByProjectId,
      expandedRowKeys: small.expandedRowKeys,
      customOrder: [],
      filters: EMPTY_FILTERS,
    });

    const t0 = performance.now();
    const resSmall = buildWorkspaceTreeRows({
      activeScope: small.activeScope,
      initiativesById: small.initiativesById,
      projectsById: small.projectsById,
      tasksByProjectId: small.tasksByProjectId,
      expandedRowKeys: small.expandedRowKeys,
      customOrder: [],
      filters: EMPTY_FILTERS,
    });
    const elapsedSmall = performance.now() - t0;

    const t1 = performance.now();
    const resLarge = buildWorkspaceTreeRows({
      activeScope: large.activeScope,
      initiativesById: large.initiativesById,
      projectsById: large.projectsById,
      tasksByProjectId: large.tasksByProjectId,
      expandedRowKeys: large.expandedRowKeys,
      customOrder: [],
      filters: EMPTY_FILTERS,
    });
    const elapsedLarge = performance.now() - t1;

    expect(resSmall.rows.length).toBeGreaterThan(200);
    expect(resLarge.rows.length).toBeGreaterThan(2000);
    // 10x input: O(n^2) would approach ~100x slower; linearithmic stays well under 30x
    const ratio = elapsedLarge / Math.max(elapsedSmall, 2);
    expect(ratio).toBeLessThan(30);
    expect(elapsedLarge).toBeLessThan(1500);
  });

  it('sorted buildWorkspaceTreeRows (duration asc) scales sub-quadratically from 200 to 2,000 tasks', () => {
    const small = buildWorkspaceFixture(10, 20);
    const large = buildWorkspaceFixture(100, 20);
    const sortRules = [{ key: 'duration' as const, direction: 'asc' as const }];

    buildWorkspaceTreeRows({
      activeScope: small.activeScope,
      initiativesById: small.initiativesById,
      projectsById: small.projectsById,
      tasksByProjectId: small.tasksByProjectId,
      expandedRowKeys: small.expandedRowKeys,
      customOrder: [],
      filters: EMPTY_FILTERS,
      sortRules,
    });

    const t0 = performance.now();
    buildWorkspaceTreeRows({
      activeScope: small.activeScope,
      initiativesById: small.initiativesById,
      projectsById: small.projectsById,
      tasksByProjectId: small.tasksByProjectId,
      expandedRowKeys: small.expandedRowKeys,
      customOrder: [],
      filters: EMPTY_FILTERS,
      sortRules,
    });
    const elapsedSmall = performance.now() - t0;

    const t1 = performance.now();
    const resLarge = buildWorkspaceTreeRows({
      activeScope: large.activeScope,
      initiativesById: large.initiativesById,
      projectsById: large.projectsById,
      tasksByProjectId: large.tasksByProjectId,
      expandedRowKeys: large.expandedRowKeys,
      customOrder: [],
      filters: EMPTY_FILTERS,
      sortRules,
    });
    const elapsedLarge = performance.now() - t1;

    expect(resLarge.rows.length).toBeGreaterThan(2000);
    const ratio = elapsedLarge / Math.max(elapsedSmall, 2);
    expect(ratio).toBeLessThan(30);
    expect(elapsedLarge).toBeLessThan(1500);
  });

  it('non-memoized GanttChart body helpers (violations, milestones, time cells) scale sub-quadratically 10x', () => {
    const small = buildWorkspaceFixture(10, 20);
    const large = buildWorkspaceFixture(100, 20);
    const today = new Date(2026, 4, 10);
    const chartStart = new Date(2026, 3, 1);

    const runChartBody = (tasks: Task[], projectsById: ReadonlyMap<string, ProjectNode>, totalDays: number) => {
      const violations = computeDepViolations(tasks, today);
      const milestones = Array.from(projectsById.values()).flatMap((p) => p.milestones);
      const classified = classifyMilestones({ milestones, tasks, projectTargetDate: '2026-08-31', today });
      const lanes = assignMilestoneLanes(
        classified.scheduled.map((m, idx) => ({ id: m.id, name: m.name, dayOffset: idx % 90 })),
        28,
        totalDays * 28,
      );
      const cells = buildTimeCells(chartStart, totalDays, 'day');
      return { violations, lanes, cells };
    };

    // Warm up JIT
    runChartBody(small.allTasks, small.projectsById, 120);

    const t0 = performance.now();
    runChartBody(small.allTasks, small.projectsById, 120);
    const elapsedSmall = performance.now() - t0;

    const t1 = performance.now();
    const resLarge = runChartBody(large.allTasks, large.projectsById, 1200);
    const elapsedLarge = performance.now() - t1;

    expect(resLarge.cells).toHaveLength(1200);
    expect(resLarge.lanes.size).toBe(100);
    const ratio = elapsedLarge / Math.max(elapsedSmall, 2);
    expect(ratio).toBeLessThan(30);
    expect(elapsedLarge).toBeLessThan(1000);
  });
});
