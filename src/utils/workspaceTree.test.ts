import { describe, expect, it } from 'vitest';
import { makeFilters, makeInitiative, makeMilestone, makeProject, makeTask as buildTask } from '@/test/factories';
import type { InitiativeNode, Task } from '@/types';
import {
  buildBreadcrumbSegments,
  buildWorkspaceTreeRows,
  collectExpandableRowKeys,
  computeDescendantDateSpan,
  getInitiativeSearchSubtitle,
  getMemberProjectIds,
  getProjectSearchSubtitle,
  type LoadedProjectTasks,
} from './workspaceTree';

const defaultFilters = makeFilters();

const makeInit = (overrides: Partial<InitiativeNode> & { id: string; name: string }): InitiativeNode =>
  makeInitiative(overrides);

const makeTask = (overrides: Partial<Task> & { id: string; uuid: string; title: string }): Task =>
  buildTask({
    due: '2026-06-15',
    startDate: '2026-06-01',
    status: 'In Progress',
    statusType: 'started',
    assigneeId: 'user-1',
    projectId: 'proj-1',
    projectName: 'Ops MVP',
    ...overrides,
  });

function makeLoaded(tasks: Task[], unscheduledTasks: Task[] = []): LoadedProjectTasks {
  return {
    tasks,
    unscheduledTasks,
    externalTasks: [],
    externalUnscheduledTasks: [],
    fetchedAt: 1000,
  };
}

describe('workspaceTree', () => {
  const initRoot = makeInit({ id: 'init-root', slugId: 'I-7', name: 'BC15 Gen 1' });
  const initOps = makeInit({
    id: 'init-ops',
    slugId: 'I-13',
    name: 'Operations Software',
    parentInitiativeId: 'init-root',
  });
  const initNoDates = makeInit({
    id: 'init-empty',
    slugId: 'I-99',
    name: 'Undated Sub-init',
    parentInitiativeId: 'init-root',
  });

  const projOps = makeProject({
    id: 'proj-ops',
    name: 'Ops MVP',
    startDate: '2026-04-01',
    targetDate: '2026-09-30',
    initiativeIds: ['init-ops'],
  });
  const projShared = makeProject({
    id: 'proj-shared',
    name: 'Shared Core',
    startDate: '2026-03-01',
    targetDate: '2026-12-31',
    initiativeIds: ['init-root', 'init-ops'],
  });
  const projStandalone = makeProject({
    id: 'proj-solo',
    name: 'Standalone Tool',
    startDate: '2026-05-01',
    targetDate: '2026-05-30',
    initiativeIds: [],
  });

  const initiativesById = new Map([
    [initRoot.id, initRoot],
    [initOps.id, initOps],
    [initNoDates.id, initNoDates],
  ]);
  const projectsById = new Map([
    [projOps.id, projOps],
    [projShared.id, projShared],
    [projStandalone.id, projStandalone],
  ]);

  describe('buildBreadcrumbSegments & search subtitles', () => {
    it('builds Initiative root, None, Initiative -> Sub-initiative -> Project, and standalone None -> Project segments', () => {
      expect(buildBreadcrumbSegments({ kind: 'workspace', id: '' }, initiativesById, projectsById)).toEqual([
        { scope: { kind: 'workspace', id: '' }, label: 'Initiative' },
      ]);
      expect(buildBreadcrumbSegments({ kind: 'none', id: '' }, initiativesById, projectsById)).toEqual([
        { scope: { kind: 'none', id: '' }, label: 'None' },
      ]);

      const initSegs = buildBreadcrumbSegments({ kind: 'initiative', id: 'init-ops' }, initiativesById, projectsById);
      expect(initSegs.map((s) => s.label)).toEqual(['BC15 Gen 1', 'Operations Software']);
      expect(initSegs[0]?.scope).toEqual({ kind: 'initiative', id: 'init-root' });

      const projSegs = buildBreadcrumbSegments({ kind: 'project', id: 'proj-ops' }, initiativesById, projectsById);
      expect(projSegs.map((s) => s.label)).toEqual(['BC15 Gen 1', 'Operations Software', 'Ops MVP']);
      expect(projSegs[0]?.scope).toEqual({ kind: 'initiative', id: 'init-root' });

      const soloSegs = buildBreadcrumbSegments({ kind: 'project', id: 'proj-solo' }, initiativesById, projectsById);
      expect(soloSegs.map((s) => s.label)).toEqual(['None', 'Standalone Tool']);
      expect(soloSegs[0]?.scope).toEqual({ kind: 'none', id: '' });
    });

    it('uses preferredInitiativePath when a project belongs to multiple initiatives', () => {
      const segs = buildBreadcrumbSegments({ kind: 'project', id: 'proj-shared' }, initiativesById, projectsById, [
        'init-root',
        'init-ops',
      ]);
      expect(segs.map((s) => s.label)).toEqual(['BC15 Gen 1', 'Operations Software', 'Shared Core']);
    });

    it('formats search subtitles for nested initiatives and projects', () => {
      expect(getInitiativeSearchSubtitle('init-root', initiativesById)).toBe('Workspace');
      expect(getInitiativeSearchSubtitle('init-ops', initiativesById)).toBe('BC15 Gen 1');
      expect(getProjectSearchSubtitle(projOps, initiativesById)).toBe('BC15 Gen 1 / Operations Software');
      expect(getProjectSearchSubtitle(projStandalone, initiativesById)).toBe('Workspace');
    });
  });

  describe('computeDescendantDateSpan & getMemberProjectIds', () => {
    it('rolls up minStart and maxEnd across sub-initiatives and projects', () => {
      expect(computeDescendantDateSpan('init-root', initiativesById, projectsById)).toEqual({
        minStart: '2026-03-01',
        maxEnd: '2026-12-31',
      });
      expect(computeDescendantDateSpan('init-empty', initiativesById, projectsById)).toEqual({
        minStart: null,
        maxEnd: null,
      });
    });

    it('collects descendant member projects for an initiative and standalone projects for none scope', () => {
      const ids = getMemberProjectIds({ kind: 'initiative', id: 'init-root' }, initiativesById, projectsById);
      expect([...ids].sort()).toEqual(['proj-ops', 'proj-shared']);
      const noneIds = getMemberProjectIds({ kind: 'none', id: '' }, initiativesById, projectsById);
      expect([...noneIds]).toEqual(['proj-solo']);
    });
  });

  describe('buildWorkspaceTreeRows (selected level - 1 collapse)', () => {
    it('shows direct issues at depth 0 and collapses sub-issues by default in Project scope', () => {
      const parent = makeTask({
        id: 'ENG-1',
        uuid: 'u-1',
        title: 'Parent Issue',
        totalChildren: 1,
        projectId: 'proj-ops',
      });
      const child = makeTask({
        id: 'ENG-2',
        uuid: 'u-2',
        title: 'Child Sub-issue',
        parentId: 'ENG-1',
        projectId: 'proj-ops',
      });
      const tasksByProjectId = new Map([['proj-ops', makeLoaded([parent, child])]]);

      const collapsed = buildWorkspaceTreeRows({
        activeScope: { kind: 'project', id: 'proj-ops' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: defaultFilters,
      });

      expect(collapsed.rows.map((r) => r.id)).toEqual(['ENG-1']);
      expect(collapsed.rows[0]?.isExpandable).toBe(true);
      expect(collapsed.rows[0]?.isExpanded).toBe(false);
      expect(collapsed.hiddenInto.get('ENG-2')).toBe('ENG-1');

      const expanded = buildWorkspaceTreeRows({
        activeScope: { kind: 'project', id: 'proj-ops' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        expandedRowKeys: new Set(['ENG-1']),
        customOrder: [],
        filters: defaultFilters,
      });

      expect(expanded.rows.map((r) => [r.id, r.depth])).toEqual([
        ['ENG-1', 0],
        ['ENG-2', 1],
      ]);
      expect(expanded.hiddenInto.size).toBe(0);
    });

    it('shows direct sub-initiatives and projects collapsed by default in Initiative scope and classifies dateless leaves as unscheduled', () => {
      const t1 = makeTask({ id: 'OPS-1', uuid: 'o-1', title: 'Build telemetry', projectId: 'proj-ops' });
      const tasksByProjectId = new Map([['proj-ops', makeLoaded([t1])]]);

      const res = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: defaultFilters,
      });

      expect(
        res.rows.map((r) => [r.kind, r.title, r.startDate, r.due, r.isStartImplicit, r.isDueImplicit, r.isUnscheduled]),
      ).toEqual([
        ['initiative', 'Operations Software', '2026-03-01', '2026-12-31', true, true, undefined],
        ['initiative', 'Undated Sub-init', null, '', undefined, undefined, true],
        ['project', 'Shared Core', '2026-03-01', '2026-12-31', undefined, undefined, undefined],
      ]);
      // Loaded issue inside collapsed sub-initiative rolls up to the sub-initiative bar
      expect(res.hiddenInto.get('OPS-1')).toBe('init:init-ops');
      expect(res.unloadedProjectIds).toEqual(['proj-shared']);
    });

    it('expands sub-initiative -> project -> issues using distinct path-qualified rowKeys for shared projects', () => {
      const sharedTask = makeTask({ id: 'CORE-1', uuid: 'c-1', title: 'Core API', projectId: 'proj-shared' });
      const tasksByProjectId = new Map([['proj-shared', makeLoaded([sharedTask])]]);

      const expandedKeys = new Set(['init:init-ops', 'init:init-ops/proj:proj-shared', 'proj:proj-shared']);

      const res = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        expandedRowKeys: expandedKeys,
        customOrder: [],
        filters: defaultFilters,
      });

      expect(res.rows.map((r) => [r.rowKey, r.depth])).toEqual([
        ['init:init-ops', 0],
        ['init:init-ops/proj:proj-ops', 1],
        ['init:init-ops/proj:proj-shared', 1],
        ['init:init-ops/proj:proj-shared/CORE-1', 2],
        ['init:init-empty', 0],
        ['proj:proj-shared', 0],
        ['proj:proj-shared/CORE-1', 1],
      ]);
    });

    it('auto-reveals matching descendants when search filter is active', () => {
      const t1 = makeTask({ id: 'OPS-42', uuid: 'o-42', title: 'Turbine valve check', projectId: 'proj-ops' });
      const tasksByProjectId = new Map([['proj-ops', makeLoaded([t1])]]);

      const res = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: { ...defaultFilters, search: 'valve' },
      });

      expect(res.rows.map((r) => [r.kind, r.title])).toEqual([
        ['initiative', 'Operations Software'],
        ['project', 'Ops MVP'],
        ['issue', 'Turbine valve check'],
      ]);
    });

    it('preserves projectName search asymmetry: project row matches projectName while local issue rows omit it', () => {
      const issue = makeTask({
        id: 'OPS-42',
        uuid: 'o-42',
        title: 'Turbine valve check',
        projectId: 'proj-ops',
        projectName: 'Ops MVP',
      });
      const tasksByProjectId = new Map([['proj-ops', makeLoaded([issue])]]);

      const res = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: { ...defaultFilters, search: 'Ops MVP' },
      });

      expect(res.rows.map((r) => [r.kind, r.title])).toEqual([
        ['initiative', 'Operations Software'],
        ['project', 'Ops MVP'],
      ]);
    });

    it('maps project slugId uppercased to row id, falls back to PROJ when missing, and matches search by slugId', () => {
      const withSlug = makeProject({
        id: 'proj-with-slug',
        slugId: '5114378da6de',
        name: 'GanttSmart Core',
        startDate: '2026-04-01',
        targetDate: '2026-08-01',
        initiativeIds: ['init-root'],
      });
      const withoutSlug = makeProject({
        id: 'proj-no-slug',
        slugId: null,
        name: 'Legacy Project',
        startDate: '2026-04-01',
        targetDate: '2026-08-01',
        initiativeIds: ['init-root'],
      });
      const slugProjects = new Map(projectsById);
      slugProjects.set(withSlug.id, withSlug);
      slugProjects.set(withoutSlug.id, withoutSlug);

      const res = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById: slugProjects,
        tasksByProjectId: new Map(),
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: defaultFilters,
      });

      expect(res.rows.find((r) => r.uuid === 'proj-with-slug')?.id).toBe('5114378DA6DE');
      expect(res.rows.find((r) => r.uuid === 'proj-no-slug')?.id).toBe('PROJ');

      // Search filter matches project row by its slugId (case-insensitive)
      const searchRes = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById: slugProjects,
        tasksByProjectId: new Map(),
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: { ...defaultFilters, search: '5114378da6de' },
      });
      expect(searchRes.rows.map((r) => r.uuid)).toEqual(['proj-with-slug']);
    });

    it('renders top-level initiatives and standalone projects at Workspace root and only standalone projects in None scope', () => {
      const res = buildWorkspaceTreeRows({
        activeScope: { kind: 'workspace', id: '' },
        initiativesById,
        projectsById,
        tasksByProjectId: new Map(),
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: defaultFilters,
      });

      expect(res.rows.map((r) => [r.kind, r.title])).toEqual([
        ['initiative', 'BC15 Gen 1'],
        ['project', 'Standalone Tool'],
      ]);

      const noneRes = buildWorkspaceTreeRows({
        activeScope: { kind: 'none', id: '' },
        initiativesById,
        projectsById,
        tasksByProjectId: new Map(),
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: defaultFilters,
      });

      expect(noneRes.rows.map((r) => [r.kind, r.title])).toEqual([['project', 'Standalone Tool']]);
    });

    it('preserves hiddenInto roll-ups for collapsed sub-issues inside an expanded unscheduled project', () => {
      const undatedProj = makeProject({
        id: 'proj-undated',
        name: 'Undated Project',
        startDate: null,
        targetDate: null,
        initiativeIds: ['init-root'],
      });
      const parent = makeTask({
        id: 'UND-1',
        uuid: 'u-und-1',
        title: 'Parent Issue',
        totalChildren: 1,
        projectId: 'proj-undated',
      });
      const child = makeTask({
        id: 'UND-2',
        uuid: 'u-und-2',
        title: 'Child Issue',
        parentId: 'UND-1',
        projectId: 'proj-undated',
      });
      const projectsWithUndated = new Map(projectsById);
      projectsWithUndated.set(undatedProj.id, undatedProj);
      const tasksByProjectId = new Map([['proj-undated', makeLoaded([parent, child])]]);

      const res = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById: projectsWithUndated,
        tasksByProjectId,
        expandedRowKeys: new Set(['proj:proj-undated']),
        customOrder: [],
        filters: defaultFilters,
      });

      const undatedProjRow = res.rows.find((r) => r.rowKey === 'proj:proj-undated');
      expect(undatedProjRow?.isUnscheduled).toBe(true);
      expect(undatedProjRow?.due).toBe('');
      expect(res.rows.map((r) => r.id)).toContain('UND-1');
      expect(res.rows.map((r) => r.id)).not.toContain('UND-2');
      expect(res.hiddenInto.get('UND-2')).toBe('proj:proj-undated/UND-1');
    });

    it('emits undated issues inline inside loaded projects in initiative scope (deduplicated) and copies milestoneId', () => {
      const sched = makeTask({
        id: 'OPS-1',
        uuid: 'u-ops-1',
        title: 'Scheduled',
        projectId: 'proj-ops',
        milestoneId: 'ms-1',
      });
      const unsched = makeTask({
        id: 'OPS-2',
        uuid: 'u-ops-2',
        title: 'Undated Task',
        due: '2026-01-01',
        startDate: null,
        isUnscheduled: true,
        projectId: 'proj-ops',
        milestoneId: 'ms-2',
      });
      const tasksByProjectId = new Map([['proj-ops', makeLoaded([sched], [unsched])]]);

      const res = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        expandedRowKeys: new Set(['init:init-ops', 'init:init-ops/proj:proj-ops']),
        customOrder: [],
        filters: defaultFilters,
      });

      const ops1 = res.rows.find((r) => r.id === 'OPS-1');
      const ops2 = res.rows.find((r) => r.id === 'OPS-2');
      expect(ops1?.milestoneId).toBe('ms-1');
      expect(ops2?.isUnscheduled).toBe(true);
      expect(ops2?.due).toBe('');
      expect(ops2?.milestoneId).toBe('ms-2');
      expect(res.rows.filter((r) => r.uuid === 'u-ops-2')).toHaveLength(1);
    });

    it('sets isAutoExpanded under active filters for matching descendants (including inline unscheduled issues), keeping collapsed/unloaded rows unlocked', () => {
      const parentIssue = makeTask({
        id: 'OPS-10',
        uuid: 'u-ops-10',
        title: 'Valve assembly',
        totalChildren: 1,
        projectId: 'proj-ops',
      });
      const subIssue = makeTask({
        id: 'OPS-11',
        uuid: 'u-ops-11',
        title: 'Valve seal test',
        parentId: 'OPS-10',
        projectId: 'proj-ops',
      });
      const unschedMatch = makeTask({
        id: 'CORE-99',
        uuid: 'u-core-99',
        title: 'Valve spare parts',
        due: '',
        startDate: null,
        isUnscheduled: true,
        projectId: 'proj-shared',
      });

      const initUnschedOnly = makeInit({
        id: 'init-unsched-only',
        slugId: 'I-55',
        name: 'Unscheduled Match Container',
        startDate: '2026-04-01',
        targetDate: '2026-08-01',
        parentInitiativeId: 'init-root',
      });
      const projUnschedOnly = makeProject({
        id: 'proj-unsched-only',
        name: 'Spares Project',
        startDate: null,
        targetDate: null,
        initiativeIds: ['init-unsched-only'],
      });
      const initSchedProjUnschedIssue = makeInit({
        id: 'init-sched-proj-unsched-issue',
        slugId: 'I-56',
        name: 'Parent With Dated Proj',
        startDate: '2026-04-01',
        targetDate: '2026-08-01',
        parentInitiativeId: 'init-root',
      });
      const projDatedUnschedIssue = makeProject({
        id: 'proj-dated-unsched-issue',
        name: 'Dated Project Unscheduled Hit',
        startDate: '2026-04-01',
        targetDate: '2026-08-01',
        initiativeIds: ['init-sched-proj-unsched-issue'],
      });
      const unschedMatchDatedProj = makeTask({
        id: 'DATED-U1',
        uuid: 'u-dated-u1',
        title: 'Valve gasket',
        due: '',
        startDate: null,
        isUnscheduled: true,
        projectId: 'proj-dated-unsched-issue',
      });

      const extInits = new Map(initiativesById);
      extInits.set(initUnschedOnly.id, initUnschedOnly);
      extInits.set(initSchedProjUnschedIssue.id, initSchedProjUnschedIssue);
      const extProjs = new Map(projectsById);
      extProjs.set(projUnschedOnly.id, projUnschedOnly);
      extProjs.set(projDatedUnschedIssue.id, projDatedUnschedIssue);

      const tasksByProjectId = new Map([
        ['proj-ops', makeLoaded([parentIssue, subIssue])],
        ['proj-unsched-only', makeLoaded([], [unschedMatch])],
        ['proj-dated-unsched-issue', makeLoaded([], [unschedMatchDatedProj])],
        // proj-shared intentionally unloaded
      ]);

      const projUnloadedMatch = makeProject({
        id: 'proj-unloaded-valve',
        name: 'Valve Unloaded',
        startDate: '2026-04-01',
        targetDate: '2026-08-01',
        initiativeIds: ['init-root'],
      });
      extProjs.set(projUnloadedMatch.id, projUnloadedMatch);

      const unexpandedRes = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById: extInits,
        projectsById: extProjs,
        tasksByProjectId,
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: { ...defaultFilters, search: 'valve' },
      });

      const byKey = new Map(unexpandedRes.rows.map((r) => [r.rowKey, r]));

      // Scheduled descendant match auto-expands init-ops, proj-ops, and parent issue OPS-10
      expect(byKey.get('init:init-ops')?.isExpanded).toBe(true);
      expect(byKey.get('init:init-ops')?.isAutoExpanded).toBe(true);
      expect(byKey.get('init:init-ops/proj:proj-ops')?.isExpanded).toBe(true);
      expect(byKey.get('init:init-ops/proj:proj-ops')?.isAutoExpanded).toBe(true);
      expect(byKey.get('init:init-ops/proj:proj-ops/OPS-10')?.isExpanded).toBe(true);
      expect(byKey.get('init:init-ops/proj:proj-ops/OPS-10')?.isAutoExpanded).toBe(true);
      expect(byKey.get('init:init-ops/proj:proj-ops/OPS-11')?.isAutoExpanded).toBe(false);

      // Collapsed/unloaded matching project stays collapsed and unlocked
      expect(byKey.get('proj:proj-unloaded-valve')?.isExpanded).toBe(false);
      expect(byKey.get('proj:proj-unloaded-valve')?.isAutoExpanded).toBe(false);

      // Project with a matching inline unscheduled issue auto-expands to reveal DATED-U1
      expect(byKey.get('init:init-sched-proj-unsched-issue/proj:proj-dated-unsched-issue')?.isExpanded).toBe(true);
      expect(byKey.get('init:init-sched-proj-unsched-issue/proj:proj-dated-unsched-issue')?.isAutoExpanded).toBe(true);
      expect(
        byKey.get('init:init-sched-proj-unsched-issue/proj:proj-dated-unsched-issue/DATED-U1')?.isUnscheduled,
      ).toBe(true);

      // Unscheduled project with a matching inline unscheduled issue auto-expands to reveal CORE-99
      expect(byKey.get('init:init-unsched-only')?.isExpanded).toBe(true);
      expect(byKey.get('init:init-unsched-only')?.isAutoExpanded).toBe(true);
      expect(byKey.get('init:init-unsched-only/proj:proj-unsched-only/CORE-99')?.isUnscheduled).toBe(true);

      // Single-project scope also marks parent issue isAutoExpanded when filtering
      const singleProjRes = buildWorkspaceTreeRows({
        activeScope: { kind: 'project', id: 'proj-ops' },
        initiativesById: extInits,
        projectsById: extProjs,
        tasksByProjectId,
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: { ...defaultFilters, search: 'valve' },
      });
      expect(singleProjRes.rows.find((r) => r.id === 'OPS-10')?.isAutoExpanded).toBe(true);
      expect(singleProjRes.rows.find((r) => r.id === 'OPS-11')?.isAutoExpanded).toBe(false);

      // Collapsed initiative with an unscheduled child project matching only on name maps loaded sibling tasks in hiddenInto
      const mixedInit = makeInit({ id: 'init-mixed', name: 'Mixed', targetDate: '2027-06-01' });
      const mixedInits = new Map(extInits);
      mixedInits.set('init-mixed', mixedInit);
      const mixedSchedProj = makeProject({
        id: 'proj-mixed-sched',
        name: 'Mixed Scheduled',
        startDate: '2026-03-01',
        targetDate: '2026-05-01',
        initiativeIds: ['init-mixed'],
      });
      const mixedUnschedProj = makeProject({
        id: 'proj-mixed-unsched',
        name: 'Valve Unscheduled Project',
        initiativeIds: ['init-mixed'],
      });
      const mixedProjs = new Map(extProjs);
      mixedProjs.set('proj-mixed-sched', mixedSchedProj);
      mixedProjs.set('proj-mixed-unsched', mixedUnschedProj);
      const mixedTasks = new Map(tasksByProjectId);
      mixedTasks.set('proj-mixed-sched', {
        tasks: [makeTask({ id: 'MIX-1', uuid: 'u-mix-1', title: 'Hidden sibling', projectId: 'proj-mixed-sched' })],
        unscheduledTasks: [],
        externalTasks: [],
        externalUnscheduledTasks: [],
        externalProjects: [],
        fetchedAt: 1,
      });
      const mixedRes = buildWorkspaceTreeRows({
        activeScope: { kind: 'workspace', id: '' },
        initiativesById: mixedInits,
        projectsById: mixedProjs,
        tasksByProjectId: mixedTasks,
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: { ...defaultFilters, search: 'valve' },
      });
      expect(mixedRes.rows.find((r) => r.rowKey === 'init:init-mixed')?.isExpanded).toBe(true);
      expect(mixedRes.rows.some((r) => r.rowKey === 'init:init-mixed/proj:proj-mixed-unsched')).toBe(true);
    });

    it('clears hiddenInto for visible issues in multi-parent hierarchies and keeps collapsed parent issue stand-in using rowKey/pId', () => {
      const parentIssue = makeTask({
        id: 'CORE-1',
        uuid: 'u-core-1',
        title: 'Shared Parent',
        totalChildren: 1,
        projectId: 'proj-shared',
      });
      const childIssue = makeTask({
        id: 'CORE-2',
        uuid: 'u-core-2',
        title: 'Shared Child',
        parentId: 'CORE-1',
        projectId: 'proj-shared',
      });
      const tasksByProjectId = new Map([['proj-shared', makeLoaded([parentIssue, childIssue])]]);

      // proj-shared belongs to both init-ops (collapsed) and init-root (direct child).
      // When direct proj:proj-shared is expanded (CORE-1 visible, CORE-2 collapsed under CORE-1):
      const res = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        expandedRowKeys: new Set(['proj:proj-shared']),
        customOrder: [],
        filters: defaultFilters,
      });

      // CORE-1 is visible in rows, so hiddenInto must NOT reroute it to collapsed init:init-ops
      expect(res.rows.map((r) => r.rowKey)).toContain('proj:proj-shared/CORE-1');
      expect(res.hiddenInto.has('CORE-1')).toBe(false);
      // When direct proj:proj-shared/CORE-1 is also expanded, CORE-2 is visible too and cleared from hiddenInto
      const expandedChild = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        expandedRowKeys: new Set(['proj:proj-shared', 'proj:proj-shared/CORE-1']),
        customOrder: [],
        filters: defaultFilters,
      });
      expect(expandedChild.rows.map((r) => r.rowKey)).toContain('proj:proj-shared/CORE-2');
      expect(expandedChild.hiddenInto.has('CORE-1')).toBe(false);
      expect(expandedChild.hiddenInto.has('CORE-2')).toBe(false);

      // When init-ops IS expanded and init:init-ops/proj:proj-shared is expanded with CORE-1 collapsed,
      // and direct proj:proj-shared is collapsed, CORE-2 rolls up to ${rowKey}/${pId} if not already mapped
      const expandedInSubInit = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        expandedRowKeys: new Set(['init:init-ops', 'init:init-ops/proj:proj-shared']),
        customOrder: [],
        filters: defaultFilters,
      });
      expect(expandedInSubInit.rows.map((r) => r.rowKey)).toContain('init:init-ops/proj:proj-shared/CORE-1');
      expect(expandedInSubInit.hiddenInto.has('CORE-1')).toBe(false);
      expect(expandedInSubInit.hiddenInto.get('CORE-2')).toBe('init:init-ops/proj:proj-shared/CORE-1');
    });

    it('marks ongoing projects and initiatives with past startDate and targetDate === null as isDuePlaceholder', () => {
      const ongoingProj = makeProject({
        id: 'proj-ongoing',
        name: 'Ongoing Project',
        startDate: '2025-01-01',
        targetDate: null,
        statusType: 'started',
        initiativeIds: [],
      });
      const ongoingInit = makeInit({
        id: 'init-ongoing',
        name: 'Ongoing Initiative',
        startDate: '2025-01-01',
        targetDate: null,
        statusType: 'started',
      });
      const initWithChildTarget = makeInit({
        id: 'init-child-target',
        name: 'Initiative With Child Target',
        startDate: '2025-01-01',
        targetDate: null,
        statusType: 'started',
      });
      const childWithTarget = makeProject({
        id: 'proj-child-target',
        name: 'Child Target Project',
        startDate: '2025-02-01',
        targetDate: '2025-06-01',
        initiativeIds: ['init-child-target'],
      });

      const res = buildWorkspaceTreeRows({
        activeScope: { kind: 'workspace', id: '' },
        initiativesById: new Map([
          [ongoingInit.id, ongoingInit],
          [initWithChildTarget.id, initWithChildTarget],
        ]),
        projectsById: new Map([
          [ongoingProj.id, ongoingProj],
          [childWithTarget.id, childWithTarget],
        ]),
        tasksByProjectId: new Map(),
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: defaultFilters,
      });

      const projRow = res.rows.find((r) => r.uuid === 'proj-ongoing');
      expect(projRow?.isDuePlaceholder).toBe(true);
      expect(projRow?.isDueImplicit).toBe(true);
      expect(projRow?.due).toBe('2025-01-01');

      const initRow = res.rows.find((r) => r.uuid === 'init-ongoing');
      expect(initRow?.isDuePlaceholder).toBe(true);
      expect(initRow?.isDueImplicit).toBe(true);
      expect(initRow?.due).toBe('2025-01-01');

      const childTargetInitRow = res.rows.find((r) => r.uuid === 'init-child-target');
      expect(childTargetInitRow?.isDuePlaceholder).toBeUndefined();
      expect(childTargetInitRow?.isDueImplicit).toBe(true);
      expect(childTargetInitRow?.due).toBe('2025-06-01');
    });

    it('emits projectHiddenInto for collapsed initiatives and applies visible-row safety net for shared projects (IT-226)', () => {
      // In init-root scope: init-ops is collapsed; proj-ops is only under init-ops,
      // while proj-shared is under BOTH init-ops (collapsed) and init-root (visible directly).
      const collapsedRes = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById,
        tasksByProjectId: new Map(),
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: defaultFilters,
      });

      expect(collapsedRes.projectHiddenInto.get('proj:proj-ops')).toBe('init:init-ops');
      // Safety net: proj-shared is directly visible at proj:proj-shared, so it must NOT be remapped
      expect(collapsedRes.projectHiddenInto.has('proj:proj-shared')).toBe(false);

      // Expanding init-ops makes proj-ops visible and removes it from projectHiddenInto
      const expandedRes = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById,
        tasksByProjectId: new Map(),
        expandedRowKeys: new Set(['init:init-ops']),
        customOrder: [],
        filters: defaultFilters,
      });
      expect(expandedRes.projectHiddenInto.has('proj:proj-ops')).toBe(false);
      expect(expandedRes.projectHiddenInto.has('proj:proj-shared')).toBe(false);

      // In workspace scope with init-root collapsed, both proj-ops (2 levels deep) and proj-shared roll up to init:init-root
      const workspaceCollapsed = buildWorkspaceTreeRows({
        activeScope: { kind: 'workspace', id: '' },
        initiativesById,
        projectsById,
        tasksByProjectId: new Map(),
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: defaultFilters,
      });
      expect(workspaceCollapsed.projectHiddenInto.get('proj:proj-ops')).toBe('init:init-root');
      expect(workspaceCollapsed.projectHiddenInto.get('proj:proj-shared')).toBe('init:init-root');

      // Project scope returns empty projectHiddenInto
      const projectScopeRes = buildWorkspaceTreeRows({
        activeScope: { kind: 'project', id: 'proj-ops' },
        initiativesById,
        projectsById,
        tasksByProjectId: new Map([['proj-ops', makeLoaded([])]]),
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: defaultFilters,
      });
      expect(projectScopeRes.projectHiddenInto.size).toBe(0);
    });
  });

  describe('collectExpandableRowKeys (IT-291)', () => {
    it('collects __milestones__ (when milestones exist) and parent issues in Project scope, respecting filters', () => {
      const projWithMs = makeProject({
        id: 'proj-ms',
        name: 'Project With MS',
        milestones: [makeMilestone({ id: 'ms-1', name: 'Beta' })],
      });
      const projs = new Map(projectsById);
      projs.set(projWithMs.id, projWithMs);

      const parent = makeTask({ id: 'ENG-1', uuid: 'u-1', title: 'Parent', projectId: 'proj-ms' });
      const child = makeTask({
        id: 'ENG-2',
        uuid: 'u-2',
        title: 'Done Child',
        parentId: 'ENG-1',
        status: 'Done',
        statusType: 'completed',
        projectId: 'proj-ms',
      });
      const nestedParent = makeTask({ id: 'ENG-3', uuid: 'u-3', title: 'Active Parent', projectId: 'proj-ms' });
      const nestedChild = makeTask({
        id: 'ENG-4',
        uuid: 'u-4',
        title: 'Active Child',
        parentId: 'ENG-3',
        projectId: 'proj-ms',
      });
      const leaf = makeTask({ id: 'ENG-5', uuid: 'u-5', title: 'Leaf', projectId: 'proj-ms' });

      const tasksByProjectId = new Map([
        ['proj-ms', makeLoaded([parent, child, nestedParent, nestedChild, leaf])],
        ['proj-ops', makeLoaded([makeTask({ id: 'OPS-1', uuid: 'u-ops-1', title: 'Flat', projectId: 'proj-ops' })])],
      ]);

      const keys = collectExpandableRowKeys({
        activeScope: { kind: 'project', id: 'proj-ms' },
        initiativesById,
        projectsById: projs,
        tasksByProjectId,
        filters: defaultFilters,
      });
      expect([...keys].sort()).toEqual(['ENG-1', 'ENG-3', '__milestones__']);

      // Hiding completed tasks drops ENG-1 because its only child is Done
      const activeOnlyKeys = collectExpandableRowKeys({
        activeScope: { kind: 'project', id: 'proj-ms' },
        initiativesById,
        projectsById: projs,
        tasksByProjectId,
        filters: { ...defaultFilters, showCompleted: false },
      });
      expect([...activeOnlyKeys].sort()).toEqual(['ENG-3', '__milestones__']);

      // Project with 0 milestones and 0 parent issues yields empty set
      const emptyKeys = collectExpandableRowKeys({
        activeScope: { kind: 'project', id: 'proj-ops' },
        initiativesById,
        projectsById: projs,
        tasksByProjectId,
        filters: defaultFilters,
      });
      expect(emptyKeys.size).toBe(0);
    });

    it('collects initiatives (non-empty only), projects (loaded & unloaded), and loaded parent issues across Workspace/Initiative/None scopes', () => {
      const parentIssue = makeTask({ id: 'OPS-1', uuid: 'u-ops-1', title: 'Parent OPS', projectId: 'proj-ops' });
      const childIssue = makeTask({
        id: 'OPS-2',
        uuid: 'u-ops-2',
        title: 'Child OPS',
        parentId: 'OPS-1',
        projectId: 'proj-ops',
      });
      const sharedParent = makeTask({ id: 'CORE-1', uuid: 'u-core-1', title: 'Parent Core', projectId: 'proj-shared' });
      const sharedChild = makeTask({
        id: 'CORE-2',
        uuid: 'u-core-2',
        title: 'Child Core',
        parentId: 'CORE-1',
        projectId: 'proj-shared',
      });
      const soloParent = makeTask({ id: 'SOLO-1', uuid: 'u-solo-1', title: 'Solo Parent', projectId: 'proj-solo' });
      const soloChild = makeTask({
        id: 'SOLO-2',
        uuid: 'u-solo-2',
        title: 'Solo Child',
        parentId: 'SOLO-1',
        projectId: 'proj-solo',
      });

      const tasksByProjectId = new Map([
        ['proj-ops', makeLoaded([parentIssue, childIssue])],
        ['proj-shared', makeLoaded([sharedParent, sharedChild])],
        ['proj-solo', makeLoaded([soloParent, soloChild])],
      ]);

      // Initiative scope (init-root): init-empty has 0 children so omitted; shared project under both paths collected
      const initKeys = collectExpandableRowKeys({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        filters: defaultFilters,
      });
      expect([...initKeys].sort()).toEqual([
        'init:init-ops',
        'init:init-ops/proj:proj-ops',
        'init:init-ops/proj:proj-ops/OPS-1',
        'init:init-ops/proj:proj-shared',
        'init:init-ops/proj:proj-shared/CORE-1',
        'proj:proj-shared',
        'proj:proj-shared/CORE-1',
      ]);

      // Workspace scope includes init:init-root and standalone proj:proj-solo
      const wsKeys = collectExpandableRowKeys({
        activeScope: { kind: 'workspace', id: '' },
        initiativesById,
        projectsById,
        tasksByProjectId: new Map([['proj-ops', makeLoaded([parentIssue, childIssue])]]),
        filters: defaultFilters,
      });
      expect(wsKeys.has('init:init-root')).toBe(true);
      expect(wsKeys.has('init:init-root/init:init-ops/proj:proj-ops/OPS-1')).toBe(true);
      expect(wsKeys.has('proj:proj-solo')).toBe(true);
      expect(wsKeys.has('init:init-root/init:init-empty')).toBe(false);

      // None scope only includes standalone projects and their parent issues
      const noneKeys = collectExpandableRowKeys({
        activeScope: { kind: 'none', id: '' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        filters: defaultFilters,
      });
      expect([...noneKeys].sort()).toEqual(['proj:proj-solo', 'proj:proj-solo/SOLO-1']);

      // Search filter matching only the leaf child omits the filtered-out parent issue
      const leafMatchKeys = collectExpandableRowKeys({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        filters: { ...defaultFilters, search: 'Child OPS' },
      });
      expect([...leafMatchKeys].sort()).toEqual(['init:init-ops', 'init:init-ops/proj:proj-ops']);

      // Search filter matching both parent and child preserves the expandable parent key in matching branch
      const filteredKeys = collectExpandableRowKeys({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        filters: { ...defaultFilters, search: 'OPS' },
      });
      expect([...filteredKeys].sort()).toEqual([
        'init:init-ops',
        'init:init-ops/proj:proj-ops',
        'init:init-ops/proj:proj-ops/OPS-1',
      ]);
    });
  });

  describe('sibling-level sorting (IT-288)', () => {
    it('sorts top-level issues and sub-issues at each sibling level while preserving parent-child hierarchy in Project scope', () => {
      const p1 = makeTask({
        id: 'ENG-10',
        uuid: 'u-10',
        title: 'Parent Late',
        due: '2026-06-20',
        projectId: 'proj-ops',
      });
      const c1 = makeTask({
        id: 'ENG-11',
        uuid: 'u-11',
        title: 'Child B',
        parentId: 'ENG-10',
        due: '2026-06-08',
        projectId: 'proj-ops',
      });
      const c2 = makeTask({
        id: 'ENG-12',
        uuid: 'u-12',
        title: 'Child A',
        parentId: 'ENG-10',
        due: '2026-06-02',
        projectId: 'proj-ops',
      });
      const p2 = makeTask({ id: 'ENG-2', uuid: 'u-2', title: 'Top Early', due: '2026-06-05', projectId: 'proj-ops' });
      const unsched = makeTask({
        id: 'ENG-3',
        uuid: 'u-3',
        title: 'Unscheduled',
        due: '',
        startDate: null,
        isUnscheduled: true,
        projectId: 'proj-ops',
      });

      const tasksByProjectId = new Map([['proj-ops', makeLoaded([p1, c1, c2, p2], [unsched])]]);

      const asc = buildWorkspaceTreeRows({
        activeScope: { kind: 'project', id: 'proj-ops' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        expandedRowKeys: new Set(['ENG-10']),
        customOrder: [],
        filters: defaultFilters,
        sortRules: [{ key: 'due', direction: 'asc' }],
      });
      // Top-level siblings: ENG-2 (Jun 5) -> ENG-10 (Jun 20, with children sorted C2 Jun 2 -> C1 Jun 8) -> ENG-3 (unscheduled last)
      expect(asc.rows.map((r) => [r.id, r.depth])).toEqual([
        ['ENG-2', 0],
        ['ENG-10', 0],
        ['ENG-12', 1],
        ['ENG-11', 1],
        ['ENG-3', 0],
      ]);

      const desc = buildWorkspaceTreeRows({
        activeScope: { kind: 'project', id: 'proj-ops' },
        initiativesById,
        projectsById,
        tasksByProjectId,
        expandedRowKeys: new Set(['ENG-10']),
        customOrder: [],
        filters: defaultFilters,
        sortRules: [{ key: 'due', direction: 'desc' }],
      });
      // Top-level desc: ENG-10 (Jun 20, children C1 Jun 8 -> C2 Jun 2) -> ENG-2 (Jun 5) -> ENG-3 (unscheduled STILL last)
      expect(desc.rows.map((r) => [r.id, r.depth])).toEqual([
        ['ENG-10', 0],
        ['ENG-11', 1],
        ['ENG-12', 1],
        ['ENG-2', 0],
        ['ENG-3', 0],
      ]);
    });

    it('sorts initiatives, projects, and expanded project issues independently at each sibling level in Initiative scope', () => {
      const subEarly = makeInit({
        id: 'sub-early',
        slugId: 'S-1',
        name: 'Sub Early',
        parentInitiativeId: 'init-root',
        targetDate: '2026-07-01',
      });
      const subLate = makeInit({
        id: 'sub-late',
        slugId: 'S-2',
        name: 'Sub Late',
        parentInitiativeId: 'init-root',
        targetDate: '2026-10-01',
      });
      const projMid = makeProject({
        id: 'proj-mid',
        slugId: 'P-1',
        name: 'Proj Mid',
        initiativeIds: ['init-root'],
        startDate: '2026-05-01',
        targetDate: '2026-08-15',
      });
      const tLate = makeTask({ id: 'P1-2', uuid: 'u-p2', title: 'Second', due: '2026-08-10', projectId: 'proj-mid' });
      const tEarly = makeTask({ id: 'P1-1', uuid: 'u-p1', title: 'First', due: '2026-08-01', projectId: 'proj-mid' });

      const inits = new Map([
        [initRoot.id, initRoot],
        [subEarly.id, subEarly],
        [subLate.id, subLate],
      ]);
      const projs = new Map([[projMid.id, projMid]]);
      const tasksMap = new Map([['proj-mid', makeLoaded([tLate, tEarly])]]);

      const res = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById: inits,
        projectsById: projs,
        tasksByProjectId: tasksMap,
        expandedRowKeys: new Set(['proj:proj-mid']),
        customOrder: [],
        filters: defaultFilters,
        sortRules: [{ key: 'due', direction: 'asc' }],
      });

      expect(res.rows.map((r) => [r.id, r.depth])).toEqual([
        ['S-1', 0],
        ['P-1', 0],
        ['P1-1', 1],
        ['P1-2', 1],
        ['S-2', 0],
      ]);
    });

    it('uses daysOff when sorting by duration', () => {
      const tA = makeTask({
        id: 'ENG-1',
        uuid: 'u-1',
        title: 'Alice task',
        assignee: 'Alice',
        startDate: '2026-05-04',
        due: '2026-05-08', // 5 workdays normally, 2 with Alice PTO
        projectId: 'proj-ops',
      });
      const tB = makeTask({
        id: 'ENG-2',
        uuid: 'u-2',
        title: 'Bob task',
        assignee: 'Bob',
        startDate: '2026-05-04',
        due: '2026-05-06', // 3 workdays
        projectId: 'proj-ops',
      });
      const res = buildWorkspaceTreeRows({
        activeScope: { kind: 'project', id: 'proj-ops' },
        initiativesById,
        projectsById,
        tasksByProjectId: new Map([['proj-ops', makeLoaded([tA, tB])]]),
        expandedRowKeys: new Set(),
        customOrder: [],
        filters: defaultFilters,
        sortRules: [{ key: 'duration', direction: 'asc' }],
        daysOff: [
          { id: 'd1', label: 'Alice PTO', startDate: '2026-05-05', endDate: '2026-05-07', assigneeName: 'Alice' },
        ],
      });
      expect(res.rows.map((r) => r.id)).toEqual(['ENG-1', 'ENG-2']);
    });

    it('applies multi-rule sibling tie-breaking at each hierarchy level (IT-296)', () => {
      const p1 = makeTask({
        id: 'ENG-10',
        uuid: 'u-10',
        title: 'Parent',
        priorityVal: 2,
        due: '2026-06-20',
        projectId: 'proj-ops',
      });
      const c1 = makeTask({
        id: 'ENG-12',
        uuid: 'u-12',
        title: 'Child same due higher id',
        parentId: 'ENG-10',
        priorityVal: 2,
        due: '2026-06-05',
        projectId: 'proj-ops',
      });
      const c2 = makeTask({
        id: 'ENG-11',
        uuid: 'u-11',
        title: 'Child same due lower id',
        parentId: 'ENG-10',
        priorityVal: 2,
        due: '2026-06-05',
        projectId: 'proj-ops',
      });
      const cUrgent = makeTask({
        id: 'ENG-13',
        uuid: 'u-13',
        title: 'Child urgent late due',
        parentId: 'ENG-10',
        priorityVal: 1,
        due: '2026-06-15',
        projectId: 'proj-ops',
      });
      const p2 = makeTask({
        id: 'ENG-2',
        uuid: 'u-2',
        title: 'Top same priority earlier due',
        priorityVal: 2,
        due: '2026-06-10',
        projectId: 'proj-ops',
      });
      const p3 = makeTask({
        id: 'ENG-1',
        uuid: 'u-1',
        title: 'Top urgent later due',
        priorityVal: 1,
        due: '2026-06-25',
        projectId: 'proj-ops',
      });

      const res = buildWorkspaceTreeRows({
        activeScope: { kind: 'project', id: 'proj-ops' },
        initiativesById,
        projectsById,
        tasksByProjectId: new Map([['proj-ops', makeLoaded([p1, c1, c2, cUrgent, p2, p3])]]),
        expandedRowKeys: new Set(['ENG-10']),
        customOrder: [],
        filters: defaultFilters,
        sortRules: [
          { key: 'priority', direction: 'asc' },
          { key: 'due', direction: 'asc' },
          { key: 'id', direction: 'asc' },
        ],
      });

      expect(res.rows.map((r) => [r.id, r.depth])).toEqual([
        ['ENG-1', 0],
        ['ENG-2', 0],
        ['ENG-10', 0],
        ['ENG-13', 1],
        ['ENG-11', 1],
        ['ENG-12', 1],
      ]);
    });
  });

  describe('project dependency table cells (IT-229)', () => {
    it('populates blocks and blockedBy on project rows with related project names for finish-to-start relations', () => {
      const res = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById,
        tasksByProjectId: new Map(),
        expandedRowKeys: new Set(['init:init-ops']),
        customOrder: [],
        filters: defaultFilters,
        projectRelations: [
          {
            id: 'r-fs',
            projectId: 'proj-ops',
            relatedProjectId: 'proj-shared',
            anchorType: 'end',
            relatedAnchorType: 'start',
            projectMilestoneId: null,
            relatedProjectMilestoneId: null,
          },
          {
            id: 'r-ms',
            projectId: 'proj-shared',
            relatedProjectId: 'proj-ops',
            anchorType: 'milestone',
            relatedAnchorType: 'start',
            projectMilestoneId: 'ms-1',
            relatedProjectMilestoneId: null,
          },
        ],
      });

      const opsRow = res.rows.find((r) => r.kind === 'project' && r.projectId === 'proj-ops');
      const sharedRow = res.rows.find((r) => r.kind === 'project' && r.projectId === 'proj-shared');
      expect(opsRow?.blocks).toEqual(['Shared Core']);
      expect(opsRow?.blockedBy).toEqual(['Shared Core']);
      expect(sharedRow?.blockedBy).toEqual(['Ops MVP']);
      expect(sharedRow?.blocks).toEqual(['Ops MVP']);

      const ssRes = buildWorkspaceTreeRows({
        activeScope: { kind: 'initiative', id: 'init-root' },
        initiativesById,
        projectsById,
        tasksByProjectId: new Map(),
        expandedRowKeys: new Set(['init:init-ops']),
        customOrder: [],
        filters: defaultFilters,
        projectRelations: [
          {
            id: 'r-ss',
            projectId: 'proj-ops',
            relatedProjectId: 'proj-shared',
            anchorType: 'start',
            relatedAnchorType: 'start',
            projectMilestoneId: null,
            relatedProjectMilestoneId: null,
          },
        ],
      });
      expect(ssRes.rows.find((r) => r.kind === 'project' && r.projectId === 'proj-ops')?.blocks).toEqual([
        'Shared Core',
      ]);
      expect(ssRes.rows.find((r) => r.kind === 'project' && r.projectId === 'proj-shared')?.blockedBy).toEqual([
        'Ops MVP',
      ]);
    });
  });
});
