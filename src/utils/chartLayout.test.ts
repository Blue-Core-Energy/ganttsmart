import { describe, expect, it } from 'vitest';
import { makeIssueRow, makeMilestone, makeRow, makeTask } from '@/test/factories';
import type { ActiveScope } from '@/types';
import { estimateNarrowBarLabelWidth } from './barDrag';
import { buildChartLayout } from './chartLayout';
import { parseIsoLocal } from './date';
import { BAR_HEIGHT, computeLayoutDensity, MILESTONE_ROW_HEIGHT, ROW_HEIGHT } from './ganttLayout';
import { classifyMilestones, estimateMilestoneWidth } from './milestones';
import { buildProjectGroups, projectBarId } from './projectGroups';
import { createTimelineGeometry, MILESTONE_LABEL_HEIGHT, MIN_BAR_VISUAL_WIDTH } from './timelineGeometry';

const d = (iso: string) => parseIsoLocal(iso);

describe('buildChartLayout', () => {
  const chartStart = d('2026-05-01');
  const today = d('2026-05-10');
  const dayWidth = 20;
  const fixedColsWidth = 300;
  const headerHeight = 64;

  const geometry = createTimelineGeometry({
    chartStart,
    totalDays: 30, // dayOffsets 0..29 (May 1 .. May 30); May 31 is dayOffset 30 === totalDays
    dayWidth,
    timeScale: 'day',
    fixedColsWidth,
    today,
  });

  const projectScope: ActiveScope = { kind: 'project', id: 'proj-1' };
  const initiativeScope: ActiveScope = { kind: 'initiative', id: 'init-1' };

  it('returns empty layout when there is no scheduled content', () => {
    const layout = buildChartLayout({
      rows: [],
      projectGroups: [],
      collapsed: new Set(),
      scope: projectScope,
      geometry,
      today,
      headerHeight,
    });
    expect(layout).toEqual({ rowSlots: [], bars: [], milestoneAnchors: [], obstacles: [], contentHeight: 0 });
  });

  it('lays out single-project scope with pinned milestone header, cumulative row tops, bars, and narrow-bar labels', () => {
    const wideTask = makeTask({
      id: 'ENG-1',
      uuid: 'u-1',
      startDate: '2026-05-03',
      due: '2026-05-08', // 6 days = 120px (wide)
    });
    const narrowOngoingProjectRow = makeRow({
      kind: 'issue',
      id: 'ENG-2',
      uuid: 'u-2',
      rowKey: 'ENG-2',
      startDate: '2026-05-10',
      due: '2026-05-10', // 1 day = 20px (< 48px -> narrow)
      isDuePlaceholder: true,
    });

    const rows = [makeIssueRow(wideTask), narrowOngoingProjectRow];
    const groups = buildProjectGroups({
      primaryProject: { id: 'proj-1', name: 'Core', startDate: '2026-05-01', targetDate: '2026-05-30' },
      tasks: [wideTask],
      unscheduledTasks: [],
      scheduledMilestones: [],
      unscheduledMilestones: [],
      today,
    });

    const inBoundsMs = classifyMilestones({
      milestones: [
        makeMilestone({ id: 'ms-in', name: 'In Bounds', targetDate: '2026-05-30' }),
        makeMilestone({ id: 'ms-edge', name: 'At Edge', targetDate: '2026-05-31' }), // dayOffset === 30 === totalDays
      ],
      tasks: [],
      today,
    }).scheduled;

    const layout = buildChartLayout({
      rows,
      projectGroups: groups,
      scheduledMilestones: inBoundsMs,
      collapsed: new Set(),
      scope: projectScope,
      geometry,
      today,
      headerHeight,
    });

    // Row slots: milestone header + 2 issue rows
    const row0Top = headerHeight + MILESTONE_ROW_HEIGHT;
    const row1Top = row0Top + ROW_HEIGHT;
    expect(layout.rowSlots.map((s) => ({ kind: s.kind, rowKey: s.rowKey, top: s.top, height: s.height }))).toEqual([
      { kind: 'milestone-header', rowKey: '__milestone-row__', top: headerHeight, height: MILESTONE_ROW_HEIGHT },
      { kind: 'row', rowKey: 'ENG-1', top: row0Top, height: ROW_HEIGHT },
      { kind: 'row', rowKey: 'ENG-2', top: row1Top, height: ROW_HEIGHT },
    ]);
    expect(layout.contentHeight).toBe(headerHeight + MILESTONE_ROW_HEIGHT + 2 * ROW_HEIGHT);

    // Pinned milestone row excludes dayOffset === totalDays
    const headerSlot = layout.rowSlots[0];
    expect(headerSlot?.kind).toBe('milestone-header');
    if (headerSlot?.kind === 'milestone-header') {
      expect(headerSlot.milestones.map((m) => m.id)).toEqual(['ms-in']);
    }

    // Bars match row centers and fixedColsWidth origin (with 3px visual edge inset)
    expect(layout.bars).toEqual([
      {
        rowKey: 'ENG-1',
        id: 'ENG-1',
        left: fixedColsWidth + 2 * dayWidth + 3,
        right: fixedColsWidth + 8 * dayWidth - 3,
        top: row0Top + (ROW_HEIGHT - BAR_HEIGHT) / 2,
        bottom: row0Top + (ROW_HEIGHT + BAR_HEIGHT) / 2,
        centerY: row0Top + ROW_HEIGHT / 2,
        connectable: true,
      },
      {
        rowKey: 'ENG-2',
        id: 'ENG-2',
        left: fixedColsWidth + 9 * dayWidth + 3,
        right: fixedColsWidth + 9 * dayWidth + 3 + MIN_BAR_VISUAL_WIDTH,
        top: row1Top + (ROW_HEIGHT - BAR_HEIGHT) / 2,
        bottom: row1Top + (ROW_HEIGHT + BAR_HEIGHT) / 2,
        centerY: row1Top + ROW_HEIGHT / 2,
        connectable: true,
      },
    ]);

    // Narrow bar label obstacle uses 'Ongoing' for isDuePlaceholder (regression check vs old drift bug)
    const labelObs = layout.obstacles.find((o) => o.kind === 'label');
    expect(labelObs).toEqual({
      left: fixedColsWidth + 9 * dayWidth + 3 + MIN_BAR_VISUAL_WIDTH + 6,
      right: fixedColsWidth + 9 * dayWidth + 3 + MIN_BAR_VISUAL_WIDTH + 6 + estimateNarrowBarLabelWidth('Ongoing'),
      top: row1Top + ROW_HEIGHT / 2 - 9,
      bottom: row1Top + ROW_HEIGHT / 2 + 9,
      ownerId: 'ENG-2',
      kind: 'label',
    });
  });

  it('lays out grouped multi-project scope with summary bars, milestone obstacles (< totalDays), and collapse state', () => {
    const primaryTask = makeTask({
      id: 'ENG-1',
      uuid: 'u-1',
      projectId: 'proj-1',
      projectName: 'Core',
      startDate: '2026-05-02',
      due: '2026-05-08',
    });
    const extTask = makeTask({
      id: 'EXT-1',
      uuid: 'u-ext',
      isExternal: true,
      projectId: 'proj-2',
      projectName: 'Platform',
      startDate: '2026-05-04',
      due: '2026-05-12',
    });

    const primaryMilestones = classifyMilestones({
      milestones: [
        makeMilestone({ id: 'ms-ok', name: 'Beta', targetDate: '2026-05-20' }),
        makeMilestone({ id: 'ms-edge', name: 'Edge', targetDate: '2026-05-31' }), // excluded (< totalDays)
      ],
      tasks: [primaryTask],
      today,
    }).scheduled;

    const groups = buildProjectGroups({
      primaryProject: { id: 'proj-1', name: 'Core', startDate: '2026-05-01', targetDate: '2026-05-25' },
      tasks: [primaryTask, extTask],
      unscheduledTasks: [],
      scheduledMilestones: primaryMilestones,
      unscheduledMilestones: [],
      externalProjects: [
        {
          id: 'proj-2',
          name: 'Platform',
          startDate: '2026-05-03',
          targetDate: '2026-05-20',
          milestones: [makeMilestone({ id: 'ms-ext', name: 'GA', targetDate: '2026-05-18' })],
        },
      ],
      today,
    });

    const rows = [makeIssueRow(primaryTask), makeIssueRow(extTask)];

    // Expanded: proj-1 group -> ENG-1 -> proj-2 group -> EXT-1
    const expanded = buildChartLayout({
      rows,
      projectGroups: groups,
      collapsed: new Set(),
      scope: projectScope,
      geometry,
      today,
      headerHeight: 0,
    });

    const g2Top = MILESTONE_ROW_HEIGHT + ROW_HEIGHT;
    const extTop = g2Top + MILESTONE_ROW_HEIGHT;
    expect(expanded.rowSlots.map((s) => ({ kind: s.kind, rowKey: s.rowKey, top: s.top }))).toEqual([
      { kind: 'project-group', rowKey: projectBarId('proj-1'), top: 0 },
      { kind: 'row', rowKey: 'ENG-1', top: MILESTONE_ROW_HEIGHT },
      { kind: 'project-group', rowKey: projectBarId('proj-2'), top: g2Top },
      { kind: 'row', rowKey: 'EXT-1', top: extTop },
    ]);
    expect(expanded.contentHeight).toBe(extTop + ROW_HEIGHT);

    // Summary bars are non-connectable; issue bars are connectable
    expect(expanded.bars.map((b) => ({ id: b.id, connectable: b.connectable }))).toEqual([
      { id: projectBarId('proj-1'), connectable: false },
      { id: 'ENG-1', connectable: true },
      { id: projectBarId('proj-2'), connectable: false },
      { id: 'EXT-1', connectable: true },
    ]);

    // Milestone obstacles strictly exclude ms-edge (dayOffset === totalDays)
    const milestoneObstacles = expanded.obstacles.filter((o) => o.kind === 'milestone');
    expect(milestoneObstacles).toHaveLength(2); // ms-ok + ms-ext
    expect(milestoneObstacles[0]?.ownerId).toBe(projectBarId('proj-1'));
    expect(milestoneObstacles[0]?.right).toBe(
      fixedColsWidth + 19 * dayWidth + dayWidth / 2 + estimateMilestoneWidth('Beta') + 8,
    );

    // Collapsing proj-2 omits EXT-1 slot and bar, shifting contentHeight down by ROW_HEIGHT
    const collapsed = buildChartLayout({
      rows,
      projectGroups: groups,
      collapsed: new Set(['proj-2']),
      scope: projectScope,
      geometry,
      today,
      headerHeight: 0,
    });
    expect(collapsed.rowSlots.map((s) => s.rowKey)).toEqual([projectBarId('proj-1'), 'ENG-1', projectBarId('proj-2')]);
    expect(collapsed.contentHeight).toBe(extTop);
    expect(collapsed.bars.map((b) => b.id)).toEqual([projectBarId('proj-1'), 'ENG-1', projectBarId('proj-2')]);
  });

  it('lays out initiative scope with non-connectable project rows, inline milestone obstacles, and external groups', () => {
    const projRow = makeRow({
      kind: 'project',
      id: 'PROJ-1',
      uuid: 'proj-1',
      rowKey: 'proj:proj-1',
      projectId: 'proj-1',
      startDate: '2026-05-02',
      due: '2026-05-20',
      milestones: [
        makeMilestone({ id: 'ms-inline', name: 'Cutover', targetDate: '2026-05-15' }),
        makeMilestone({ id: 'ms-edge', name: 'Excluded', targetDate: '2026-05-31' }),
      ],
    });
    const extTask = makeTask({
      id: 'EXT-5',
      uuid: 'u-ext-5',
      isExternal: true,
      projectId: 'proj-ext',
      projectName: 'Infra',
      startDate: '2026-05-05',
      due: '2026-05-12',
    });

    const groups = buildProjectGroups({
      primaryProject: { id: '__workspace__', name: 'Workspace' },
      tasks: [extTask],
      unscheduledTasks: [],
      scheduledMilestones: [],
      unscheduledMilestones: [],
      externalProjects: [
        { id: 'proj-ext', name: 'Infra', startDate: '2026-05-04', targetDate: '2026-05-15', milestones: [] },
      ],
      today,
    });

    const layout = buildChartLayout({
      rows: [projRow],
      projectGroups: groups,
      collapsed: new Set(),
      scope: initiativeScope,
      geometry,
      today,
      headerHeight: 50,
    });

    expect(layout.rowSlots.map((s) => ({ kind: s.kind, rowKey: s.rowKey, top: s.top }))).toEqual([
      { kind: 'row', rowKey: 'proj:proj-1', top: 50 },
      { kind: 'project-group', rowKey: projectBarId('proj-ext'), top: 50 + ROW_HEIGHT },
      { kind: 'row', rowKey: 'EXT-5', top: 50 + ROW_HEIGHT + MILESTONE_ROW_HEIGHT },
    ]);
    expect(layout.contentHeight).toBe(50 + 2 * ROW_HEIGHT + MILESTONE_ROW_HEIGHT);

    expect(layout.bars.map((b) => ({ id: b.id, connectable: b.connectable }))).toEqual([
      { id: 'proj:proj-1', connectable: false },
      { id: projectBarId('proj-ext'), connectable: false },
      { id: 'EXT-5', connectable: true },
    ]);

    // Single inline milestone is vertically centered in ROW_HEIGHT and excludes dayOffset === totalDays
    const inlineMsObs = layout.obstacles.filter((o) => o.kind === 'milestone' && o.ownerId === 'proj:proj-1');
    expect(inlineMsObs).toHaveLength(1);
    expect(inlineMsObs[0]?.top).toBe(50 + Math.floor((ROW_HEIGHT - MILESTONE_LABEL_HEIGHT) / 2));
  });

  it('scales rowSlots, bars, summaryRect height, and obstacles across Compact, Standard, and Comfortable densities', () => {
    const t1 = makeTask({ id: 'ENG-1', uuid: 'u-1', startDate: '2026-05-02', due: '2026-05-08' });
    const t2 = makeTask({
      id: 'EXT-1',
      uuid: 'u-ext',
      isExternal: true,
      projectId: 'proj-2',
      projectName: 'Platform',
      startDate: '2026-05-04',
      due: '2026-05-12',
    });
    const groups = buildProjectGroups({
      primaryProject: { id: 'proj-1', name: 'Core', startDate: '2026-05-01', targetDate: '2026-05-25' },
      tasks: [t1, t2],
      unscheduledTasks: [],
      scheduledMilestones: [],
      unscheduledMilestones: [],
      externalProjects: [
        { id: 'proj-2', name: 'Platform', startDate: '2026-05-03', targetDate: '2026-05-20', milestones: [] },
      ],
      today,
    });
    const rows = [makeIssueRow(t1), makeIssueRow(t2)];

    for (const [vh, expectedSummaryH] of [
      [720, 16],
      [900, 20],
      [1440, 22],
    ] as const) {
      const density = computeLayoutDensity(vh);
      const tieredGeom = createTimelineGeometry({
        chartStart,
        totalDays: 30,
        dayWidth,
        timeScale: 'day',
        fixedColsWidth,
        today,
        density,
      });
      const layout = buildChartLayout({
        rows,
        projectGroups: groups,
        collapsed: new Set(),
        scope: projectScope,
        geometry: tieredGeom,
        today,
        headerHeight: 0,
        density,
      });

      const groupSlot = layout.rowSlots[0];
      expect(groupSlot?.kind).toBe('project-group');
      if (groupSlot?.kind === 'project-group') {
        expect(groupSlot.height).toBe(density.milestoneRowHeight);
        expect(groupSlot.summaryRect?.height).toBe(expectedSummaryH);
      }

      const rowSlot = layout.rowSlots[1];
      expect(rowSlot).toMatchObject({ kind: 'row', top: density.milestoneRowHeight, height: density.rowHeight });

      const issueBar = layout.bars.find((b) => b.id === 'ENG-1');
      expect(issueBar).toBeDefined();
      if (issueBar) {
        expect(issueBar.bottom - issueBar.top).toBe(density.barHeight);
        expect(issueBar.centerY).toBe(density.milestoneRowHeight + density.rowHeight / 2);
      }

      expect(layout.contentHeight).toBe(2 * density.milestoneRowHeight + 2 * density.rowHeight);
    }
  });

  it('emits unscheduled rowSlots without bars/obstacles and expands milestone sub-rows in Project scope', () => {
    const sched = makeTask({ id: 'ENG-1', uuid: 'u-1', startDate: '2026-05-03', due: '2026-05-08' });
    const unsched = makeRow({
      rowKey: 'ENG-2',
      kind: 'issue',
      id: 'ENG-2',
      uuid: 'u-2',
      startDate: null,
      due: '',
      isUnscheduled: true,
    });
    const scheduledMs = classifyMilestones({
      milestones: [makeMilestone({ id: 'ms-1', name: 'Beta', targetDate: '2026-05-20' })],
      tasks: [sched],
      today,
    }).scheduled;
    const unscheduledMs = [makeMilestone({ id: 'ms-2', name: 'Future', targetDate: null })];

    const collapsed = buildChartLayout({
      rows: [makeIssueRow(sched), unsched],
      projectGroups: [],
      scheduledMilestones: scheduledMs,
      unscheduledMilestones: unscheduledMs,
      milestonesExpanded: false,
      collapsed: new Set(),
      scope: projectScope,
      geometry,
      today,
      headerHeight,
    });
    expect(collapsed.rowSlots.map((s) => [s.kind, s.rowKey])).toEqual([
      ['milestone-header', '__milestone-row__'],
      ['row', 'ENG-1'],
      ['row', 'ENG-2'],
    ]);
    expect(collapsed.bars.map((b) => b.id)).toEqual(['ENG-1']);
    expect(collapsed.obstacles.map((o) => o.ownerId)).toEqual(['ENG-1']);

    const expanded = buildChartLayout({
      rows: [makeIssueRow(sched), unsched],
      projectGroups: [],
      scheduledMilestones: scheduledMs,
      unscheduledMilestones: unscheduledMs,
      milestonesExpanded: true,
      collapsed: new Set(),
      scope: projectScope,
      geometry,
      today,
      headerHeight,
    });
    expect(expanded.rowSlots.map((s) => [s.kind, s.rowKey])).toEqual([
      ['milestone-header', '__milestone-row__'],
      ['row', 'ms:ms-1'],
      ['row', 'ms:ms-2'],
      ['row', 'ENG-1'],
      ['row', 'ENG-2'],
    ]);
    expect(expanded.bars.map((b) => ({ id: b.id, connectable: b.connectable }))).toEqual([
      { id: 'ms:ms-1', connectable: false },
      { id: 'ENG-1', connectable: true },
    ]);
    expect(expanded.contentHeight).toBe(headerHeight + MILESTONE_ROW_HEIGHT + 4 * ROW_HEIGHT);
  });

  it('includes external unscheduled tasks in initiative/workspace project-group slots', () => {
    const extUnsched = makeTask({
      id: 'EXT-U1',
      uuid: 'u-ext-u1',
      isExternal: true,
      isUnscheduledExternal: true,
      projectId: 'proj-ext',
      projectName: 'External',
      due: '',
      startDate: null,
    });
    const layout = buildChartLayout({
      rows: [],
      projectGroups: [
        {
          id: 'proj-ext',
          name: 'External',
          isPrimary: false,
          startDate: null,
          targetDate: null,
          summaryStart: null,
          summaryEnd: null,
          tasks: [],
          unscheduledTasks: [extUnsched],
          scheduledMilestones: [],
          unscheduledMilestones: [],
        },
      ],
      collapsed: new Set(),
      scope: { kind: 'initiative', id: 'init-1' },
      geometry,
      today,
      headerHeight: 50,
    });
    expect(layout.rowSlots.map((s) => [s.kind, s.rowKey])).toEqual([
      ['project-group', projectBarId('proj-ext')],
      ['row', 'EXT-U1'],
    ]);
    expect(layout.bars).toEqual([]);
  });

  it('exposes inline project milestone diamond anchors in milestoneAnchors for initiative/workspace rows (IT-231)', () => {
    const geometry = createTimelineGeometry({
      chartStart: new Date('2026-05-01T00:00:00'),
      totalDays: 30,
      dayWidth: 20,
      timeScale: 'day',
      fixedColsWidth: 300,
      today,
    });
    const projRow = makeRow({
      rowKey: 'init:init-1/proj:proj-1',
      kind: 'project',
      id: 'PROJ-1',
      uuid: 'proj-1',
      title: 'Project Alpha',
      projectId: 'proj-1',
      startDate: '2026-05-02',
      due: '2026-05-25',
      milestones: [
        makeMilestone({ id: 'ms-1', name: 'Beta', targetDate: '2026-05-10' }),
        makeMilestone({ id: 'ms-unsched', name: 'Undated', targetDate: null }),
      ],
    });

    const layout = buildChartLayout({
      rows: [projRow],
      projectGroups: [],
      collapsed: new Set(),
      scope: { kind: 'initiative', id: 'init-1' },
      geometry,
      today,
      headerHeight: 40,
    });

    expect(layout.milestoneAnchors).toHaveLength(1);
    const anchor = layout.milestoneAnchors[0];
    // 2026-05-10 is dayOffset 9 -> x = 300 + 9*20 + 10 = 490
    expect(anchor).toEqual({
      rowKey: 'init:init-1/proj:proj-1::ms:ms-1',
      id: 'ms:ms-1',
      left: 483,
      right: 497,
      top: 51,
      bottom: 65,
      centerY: 58,
      connectable: false,
    });
    // Bars registry stays strictly project/issue bars without milestone anchors
    expect(layout.bars.map((b) => b.rowKey)).toEqual(['init:init-1/proj:proj-1']);

    // Multi-lane inline milestones on the same project row use lane-shifted centerY
    const multiRow = makeRow({
      rowKey: 'init:init-1/proj:proj-multi',
      kind: 'project',
      id: 'PROJ-2',
      uuid: 'proj-multi',
      title: 'Project Multi',
      projectId: 'proj-multi',
      startDate: '2026-05-02',
      due: '2026-05-25',
      milestones: [
        makeMilestone({ id: 'ms-a', name: 'Very Long Alpha Milestone', targetDate: '2026-05-10' }),
        makeMilestone({ id: 'ms-b', name: 'Very Long Beta Milestone', targetDate: '2026-05-11' }),
      ],
    });
    const multiLayout = buildChartLayout({
      rows: [multiRow],
      projectGroups: [],
      collapsed: new Set(),
      scope: { kind: 'initiative', id: 'init-1' },
      geometry,
      today,
      headerHeight: 40,
    });
    expect(multiLayout.milestoneAnchors).toHaveLength(2);
    const [a0, a1] = multiLayout.milestoneAnchors;
    expect(a0?.centerY).not.toBe(a1?.centerY);
    const expectedCy0 =
      40 + geometry.milestoneRect({ dayOffset: 9, labelWidth: 100, lane: 0, hasMultipleLanes: true }).top + 8;
    const expectedCy1 =
      40 + geometry.milestoneRect({ dayOffset: 10, labelWidth: 100, lane: 1, hasMultipleLanes: true }).top + 8;
    expect(a0?.centerY).toBe(expectedCy0);
    expect(a1?.centerY).toBe(expectedCy1);
  });
});
