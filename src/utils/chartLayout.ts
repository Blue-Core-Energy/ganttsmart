import type { ActiveScope, GanttRowItem, Milestone, Task } from '@/types';
import { estimateNarrowBarLabelWidth, resolveBarDrag } from './barDrag';
import { compact } from './compact';
import type { BarRect, ObstacleRect } from './dependencyArrows';
import { type RowDensity } from './ganttLayout';
import {
  assignMilestoneLanes,
  classifyMilestones,
  estimateMilestoneWidth,
  type ClassifiedMilestone,
} from './milestones';
import { projectBarId, type ProjectGroup } from './projectGroups';
import type { TimelineGeometry } from './timelineGeometry';
import { taskToRow } from './workspaceTree';

export type PositionedMilestone = ClassifiedMilestone & { dayOffset: number };

export type ChartRowSlot =
  | {
      kind: 'milestone-header';
      rowKey: string;
      top: number;
      height: number;
      milestones: PositionedMilestone[];
      lanes: ReadonlyMap<string, 0 | 1>;
      isExpanded: boolean;
      milestoneCount: number;
      scheduledCount: number;
    }
  | {
      kind: 'project-group';
      rowKey: string;
      top: number;
      height: number;
      group: ProjectGroup;
      isCollapsed: boolean;
      milestones: PositionedMilestone[];
      lanes: ReadonlyMap<string, 0 | 1>;
      summaryRect: { left: number; width: number; height: number } | null;
    }
  | {
      kind: 'row';
      rowKey: string;
      top: number;
      height: number;
      row: GanttRowItem;
    };

export interface ChartLayout {
  rowSlots: ChartRowSlot[];
  bars: BarRect[];
  milestoneAnchors: BarRect[];
  obstacles: ObstacleRect[];
  contentHeight: number;
}

export interface BuildChartLayoutInput {
  rows: readonly GanttRowItem[];
  projectGroups: readonly ProjectGroup[];
  scheduledMilestones?: readonly ClassifiedMilestone[];
  unscheduledMilestones?: readonly Milestone[];
  milestonesExpanded?: boolean;
  collapsed: ReadonlySet<string>;
  scope: ActiveScope | undefined;
  geometry: TimelineGeometry;
  today?: Date;
  headerHeight?: number;
  knownTasks?: readonly Task[];
  hasScheduledContent?: boolean;
  density?: RowDensity;
}

function milestoneToRow(m: ClassifiedMilestone | Milestone): GanttRowItem {
  const effectiveDate = 'effectiveTargetDate' in m ? (m.effectiveTargetDate ?? '') : (m.targetDate ?? '');
  const isDerived = Boolean(m.isTargetImplicit);
  return compact({
    rowKey: `ms:${m.id}`,
    kind: 'milestone' as const,
    id: 'MS',
    uuid: m.id,
    title: m.name,
    description: m.description ?? '',
    startDate: null,
    due: effectiveDate,
    ...(isDerived ? { isDueImplicit: true, isMilestoneDerived: true } : {}),
    ...(!effectiveDate ? { isUnscheduled: true } : {}),
    ...(m.derivedIssueCount !== undefined ? { derivedIssueCount: m.derivedIssueCount } : {}),
    status: '',
    statusType: '',
    priorityVal: 0,
    priority: 'None',
    assignee: '',
    assigneeId: null,
    url: '',
    depth: 1,
    childCount: 0,
    isExpandable: false,
    isExpanded: false,
    teamId: '',
    projectId: null,
    projectName: null,
    milestoneId: m.id,
    blocks: [],
    blockedBy: [],
    progress: 0,
    totalChildren: 0,
    completedChildren: 0,
  });
}

/**
 * Derive the full chart row order, cumulative vertical coordinates, bar rectangles, and
 * arrow obstacle rectangles in a single pure pass. Consumed by both the table render path
 * (`rowSlots`) and `<DependencyArrows>` (`bars`, `obstacles`, `contentHeight`) so the
 * visual pixels and the routing model cannot diverge.
 */
export function buildChartLayout({
  rows,
  projectGroups,
  scheduledMilestones = [],
  unscheduledMilestones = [],
  milestonesExpanded = false,
  collapsed,
  scope,
  geometry,
  today: inputToday,
  headerHeight = 0,
  knownTasks = [],
  hasScheduledContent,
  density: inputDensity,
}: BuildChartLayoutInput): ChartLayout {
  const density = inputDensity ?? geometry.density;
  const { rowHeight, barHeight, milestoneRowHeight } = density;
  const summaryHalfH = Math.floor((barHeight - 4) / 2);
  const isProjectScope = !scope || scope.kind === 'project';
  const isGroupedByProject = projectGroups.length >= 2;
  const hasContent =
    hasScheduledContent ??
    (rows.length > 0 ||
      (isProjectScope && !isGroupedByProject && (scheduledMilestones.length > 0 || unscheduledMilestones.length > 0)) ||
      (!isProjectScope &&
        projectGroups.some(
          (g) => !g.isPrimary && (g.tasks.some((t) => t.isExternal) || g.unscheduledTasks.some((t) => t.isExternal)),
        )));

  if (!hasContent) {
    return { rowSlots: [], bars: [], milestoneAnchors: [], obstacles: [], contentHeight: 0 };
  }

  const today = inputToday ?? geometry.today;
  const rowSlots: ChartRowSlot[] = [];
  const bars: BarRect[] = [];
  const milestoneAnchors: BarRect[] = [];
  const obstacles: ObstacleRect[] = [];
  let y = headerHeight;

  const primaryTasksByProject = new Map<string, Task[]>();
  if (!isProjectScope && knownTasks.length > 0) {
    for (const t of knownTasks) {
      if (t.isExternal || !t.projectId) continue;
      let list = primaryTasksByProject.get(t.projectId);
      if (!list) {
        list = [];
        primaryTasksByProject.set(t.projectId, list);
      }
      list.push(t);
    }
  }

  const milestonesInRange = (items: readonly ClassifiedMilestone[]): PositionedMilestone[] =>
    items
      .map((m) => ({ ...m, dayOffset: geometry.dayOffsetForDate(m.effectiveTargetDate) }))
      .filter((m) => geometry.isDayOffsetInRange(m.dayOffset));

  const addMilestoneObstacles = (
    items: readonly PositionedMilestone[],
    lanes: ReadonlyMap<string, 0 | 1>,
    rowTop: number,
    hasMultipleLanes: boolean,
    ownerId?: string,
    slotHeight = milestoneRowHeight,
  ) => {
    for (const m of items) {
      const width = estimateMilestoneWidth(m.name);
      const lane = lanes.get(m.id) ?? 0;
      const msRect = geometry.milestoneRect({
        dayOffset: m.dayOffset,
        labelWidth: width,
        lane,
        hasMultipleLanes,
        rowHeight: slotHeight,
      });
      obstacles.push(
        compact({
          left: geometry.fixedColsWidth + msRect.left,
          right: geometry.fixedColsWidth + msRect.right,
          top: rowTop + msRect.top,
          bottom: rowTop + msRect.bottom,
          ownerId,
          kind: 'milestone' as const,
        }),
      );
    }
  };

  const addRowSlot = (row: GanttRowItem) => {
    const rowTop = y;
    const cy = rowTop + rowHeight / 2;
    const barId = row.kind === 'issue' ? row.id : row.rowKey;

    if (row.due && !row.isUnscheduled) {
      const resolved = resolveBarDrag({ row, geometry, today, mode: 'none' });
      const left = geometry.fixedColsWidth + resolved.left;
      const right = geometry.fixedColsWidth + resolved.visualRight;
      const top = cy - barHeight / 2;
      const bottom = cy + barHeight / 2;

      if (right > left) {
        bars.push({
          rowKey: row.rowKey,
          id: barId,
          left,
          right,
          top,
          bottom,
          centerY: cy,
          connectable: row.kind === 'issue',
        });
        obstacles.push({ left, right, top, bottom, ownerId: barId, kind: 'bar' });

        if (resolved.isNarrow) {
          const estLabelWidth = estimateNarrowBarLabelWidth(resolved.label);
          const labelLeft = right + 6;
          obstacles.push({
            left: labelLeft,
            right: labelLeft + estLabelWidth,
            top: cy - 9,
            bottom: cy + 9,
            ownerId: barId,
            kind: 'label',
          });
        }
      }
    }

    if (!isProjectScope && row.kind === 'project' && row.milestones && row.milestones.length > 0) {
      const projectTasks = row.projectId ? (primaryTasksByProject.get(row.projectId) ?? []) : [];
      const { scheduled } = classifyMilestones({
        milestones: row.milestones,
        tasks: projectTasks,
        projectTargetDate: row.due || null,
        today,
      });
      const inRange = milestonesInRange(scheduled);
      if (inRange.length > 0) {
        const lanes = assignMilestoneLanes(inRange, geometry.dayWidth, geometry.timelineWidth);
        const hasMultipleLanes = lanes.size > 1;
        addMilestoneObstacles(inRange, lanes, rowTop, hasMultipleLanes, row.rowKey, rowHeight);
        for (const m of inRange) {
          const width = estimateMilestoneWidth(m.name);
          const lane = lanes.get(m.id) ?? 0;
          const msRect = geometry.milestoneRect({
            dayOffset: m.dayOffset,
            labelWidth: width,
            lane,
            hasMultipleLanes,
            rowHeight,
          });
          const diamondX = geometry.fixedColsWidth + msRect.x;
          const diamondCy = hasMultipleLanes ? rowTop + msRect.top + msRect.height / 2 : cy;
          milestoneAnchors.push({
            rowKey: `${row.rowKey}::ms:${m.id}`,
            id: `ms:${m.id}`,
            left: diamondX - 7,
            right: diamondX + 7,
            top: diamondCy - 7,
            bottom: diamondCy + 7,
            centerY: diamondCy,
            connectable: false,
          });
        }
      }
    }

    rowSlots.push({
      kind: 'row',
      rowKey: row.rowKey,
      top: rowTop,
      height: rowHeight,
      row,
    });
    y += rowHeight;
  };

  const addProjectGroupSlot = (group: ProjectGroup) => {
    const rowTop = y;
    const isCollapsed = collapsed.has(group.id);
    const barId = projectBarId(group.id);
    let summaryRect: { left: number; width: number; height: number } | null = null;

    if (group.summaryStart && group.summaryEnd) {
      const rect = geometry.barRect({
        startDate: group.summaryStart,
        dueDate: group.summaryEnd,
        isDone: false,
      });
      const left = geometry.fixedColsWidth + rect.left;
      const right = geometry.fixedColsWidth + rect.right;
      const cy = rowTop + milestoneRowHeight / 2;
      const top = cy - summaryHalfH;
      const bottom = cy + summaryHalfH;
      if (right > left) {
        bars.push({
          rowKey: barId,
          id: barId,
          left,
          right,
          top,
          bottom,
          centerY: cy,
          connectable: false,
        });
        obstacles.push({ left, right, top, bottom, ownerId: barId, kind: 'bar' });
        summaryRect = { left: rect.left, width: rect.width, height: summaryHalfH * 2 };
      }
    }

    const inRange = milestonesInRange(group.scheduledMilestones);
    const lanes = assignMilestoneLanes(inRange, geometry.dayWidth, geometry.timelineWidth);
    if (inRange.length > 0) {
      addMilestoneObstacles(inRange, lanes, rowTop, true, barId, milestoneRowHeight);
    }

    rowSlots.push({
      kind: 'project-group',
      rowKey: barId,
      top: rowTop,
      height: milestoneRowHeight,
      group,
      isCollapsed,
      milestones: inRange,
      lanes,
      summaryRect,
    });
    y += milestoneRowHeight;
  };

  if (!isProjectScope) {
    for (const row of rows) {
      addRowSlot(row);
    }
    for (const group of projectGroups) {
      const hasExtScheduled = group.tasks.some((t) => t.isExternal);
      const hasExtUnscheduled = group.unscheduledTasks.some((t) => t.isExternal);
      if (group.isPrimary || (!hasExtScheduled && !hasExtUnscheduled)) continue;
      addProjectGroupSlot(group);
      if (!collapsed.has(group.id)) {
        for (const t of group.tasks) {
          if (!t.isExternal) continue;
          addRowSlot(taskToRow(t, t.id, 0, 0, false, false));
        }
        for (const t of group.unscheduledTasks) {
          if (!t.isExternal) continue;
          addRowSlot(taskToRow(t, t.id, 0, 0, false, true));
        }
      }
    }
  } else if (!isGroupedByProject) {
    const inRange = milestonesExpanded ? [] : milestonesInRange(scheduledMilestones);
    const lanes = milestonesExpanded
      ? new Map()
      : assignMilestoneLanes(inRange, geometry.dayWidth, geometry.timelineWidth);
    rowSlots.push({
      kind: 'milestone-header',
      rowKey: '__milestone-row__',
      top: y,
      height: milestoneRowHeight,
      milestones: inRange,
      lanes,
      isExpanded: milestonesExpanded,
      milestoneCount: scheduledMilestones.length + unscheduledMilestones.length,
      scheduledCount: scheduledMilestones.length,
    });
    y += milestoneRowHeight;
    if (milestonesExpanded) {
      for (const m of [...scheduledMilestones, ...unscheduledMilestones]) {
        const rowTop = y;
        const msRow = milestoneToRow(m);
        const effectiveDate = 'effectiveTargetDate' in m ? m.effectiveTargetDate : m.targetDate;
        if (effectiveDate) {
          const dayOffset = geometry.dayOffsetForDate(effectiveDate);
          if (geometry.isDayOffsetInRange(dayOffset)) {
            const msX = geometry.fixedColsWidth + geometry.xForDay(dayOffset) + geometry.dayWidth / 2;
            const msCy = rowTop + rowHeight / 2;
            bars.push({
              rowKey: msRow.rowKey,
              id: msRow.rowKey,
              left: msX - 7,
              right: msX + 7,
              top: msCy - 7,
              bottom: msCy + 7,
              centerY: msCy,
              connectable: false,
            });
          }
        }
        rowSlots.push({
          kind: 'row',
          rowKey: msRow.rowKey,
          top: rowTop,
          height: rowHeight,
          row: msRow,
        });
        y += rowHeight;
      }
    }
    for (const row of rows) {
      addRowSlot(row);
    }
  } else {
    for (const group of projectGroups) {
      addProjectGroupSlot(group);
      if (!collapsed.has(group.id)) {
        const groupTaskUuids = new Set([
          ...group.tasks.map((t) => t.uuid),
          ...group.unscheduledTasks.map((t) => t.uuid),
        ]);
        for (const row of rows) {
          if (!groupTaskUuids.has(row.uuid)) continue;
          addRowSlot(row);
        }
      }
    }
  }

  return { rowSlots, bars, milestoneAnchors, obstacles, contentHeight: y };
}
