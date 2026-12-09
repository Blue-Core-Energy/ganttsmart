import type { ActiveScope, GanttRowItem, Task } from '@/types';
import { estimateNarrowBarLabelWidth, resolveBarDrag } from './barDrag';
import { compact } from './compact';
import type { BarRect, ObstacleRect } from './dependencyArrows';
import { BAR_HEIGHT, MILESTONE_ROW_HEIGHT, ROW_HEIGHT } from './ganttLayout';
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
      summaryRect: { left: number; width: number } | null;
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
  obstacles: ObstacleRect[];
  contentHeight: number;
}

export interface BuildChartLayoutInput {
  rows: readonly GanttRowItem[];
  projectGroups: readonly ProjectGroup[];
  scheduledMilestones?: readonly ClassifiedMilestone[];
  collapsed: ReadonlySet<string>;
  scope: ActiveScope | undefined;
  geometry: TimelineGeometry;
  today?: Date;
  headerHeight?: number;
  knownTasks?: readonly Task[];
  hasScheduledContent?: boolean;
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
  collapsed,
  scope,
  geometry,
  today: inputToday,
  headerHeight = 0,
  knownTasks = [],
  hasScheduledContent,
}: BuildChartLayoutInput): ChartLayout {
  const isProjectScope = !scope || scope.kind === 'project';
  const isGroupedByProject = projectGroups.length >= 2;
  const hasContent =
    hasScheduledContent ??
    (rows.length > 0 ||
      (!isProjectScope && projectGroups.some((g) => !g.isPrimary && g.tasks.some((t) => t.isExternal))));

  if (!hasContent) {
    return { rowSlots: [], bars: [], obstacles: [], contentHeight: 0 };
  }

  const today = inputToday ?? geometry.today;
  const rowSlots: ChartRowSlot[] = [];
  const bars: BarRect[] = [];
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
  ) => {
    for (const m of items) {
      const width = estimateMilestoneWidth(m.name);
      const lane = lanes.get(m.id) ?? 0;
      const msRect = geometry.milestoneRect({
        dayOffset: m.dayOffset,
        labelWidth: width,
        lane,
        hasMultipleLanes,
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
    const cy = rowTop + ROW_HEIGHT / 2;
    const barId = row.kind === 'issue' ? row.id : row.rowKey;

    if (row.due) {
      const resolved = resolveBarDrag({ row, geometry, today, mode: 'none' });
      const left = geometry.fixedColsWidth + resolved.left;
      const right = geometry.fixedColsWidth + resolved.visualRight;
      const top = cy - BAR_HEIGHT / 2;
      const bottom = cy + BAR_HEIGHT / 2;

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
        addMilestoneObstacles(inRange, lanes, rowTop, lanes.size > 1, row.rowKey);
      }
    }

    rowSlots.push({
      kind: 'row',
      rowKey: row.rowKey,
      top: rowTop,
      height: ROW_HEIGHT,
      row,
    });
    y += ROW_HEIGHT;
  };

  const addProjectGroupSlot = (group: ProjectGroup) => {
    const rowTop = y;
    const isCollapsed = collapsed.has(group.id);
    const barId = projectBarId(group.id);
    let summaryRect: { left: number; width: number } | null = null;

    if (group.summaryStart && group.summaryEnd) {
      const rect = geometry.barRect({
        startDate: group.summaryStart,
        dueDate: group.summaryEnd,
        isDone: false,
      });
      const left = geometry.fixedColsWidth + rect.left;
      const right = geometry.fixedColsWidth + rect.right;
      const cy = rowTop + MILESTONE_ROW_HEIGHT / 2;
      const top = cy - 11;
      const bottom = cy + 11;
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
        summaryRect = { left: rect.left, width: rect.width };
      }
    }

    const inRange = milestonesInRange(group.scheduledMilestones);
    const lanes = assignMilestoneLanes(inRange, geometry.dayWidth, geometry.timelineWidth);
    if (inRange.length > 0) {
      addMilestoneObstacles(inRange, lanes, rowTop, true, barId);
    }

    rowSlots.push({
      kind: 'project-group',
      rowKey: barId,
      top: rowTop,
      height: MILESTONE_ROW_HEIGHT,
      group,
      isCollapsed,
      milestones: inRange,
      lanes,
      summaryRect,
    });
    y += MILESTONE_ROW_HEIGHT;
  };

  if (!isProjectScope) {
    for (const row of rows) {
      addRowSlot(row);
    }
    for (const group of projectGroups) {
      if (group.isPrimary || !group.tasks.some((t) => t.isExternal)) continue;
      addProjectGroupSlot(group);
      if (!collapsed.has(group.id)) {
        for (const t of group.tasks) {
          if (!t.isExternal) continue;
          addRowSlot(taskToRow(t, t.id, 0, 0, false, false));
        }
      }
    }
  } else if (!isGroupedByProject) {
    const inRange = milestonesInRange(scheduledMilestones);
    const lanes = assignMilestoneLanes(inRange, geometry.dayWidth, geometry.timelineWidth);
    rowSlots.push({
      kind: 'milestone-header',
      rowKey: '__milestone-row__',
      top: y,
      height: MILESTONE_ROW_HEIGHT,
      milestones: inRange,
      lanes,
    });
    y += MILESTONE_ROW_HEIGHT;
    for (const row of rows) {
      addRowSlot(row);
    }
  } else {
    for (const group of projectGroups) {
      addProjectGroupSlot(group);
      if (!collapsed.has(group.id)) {
        const groupTaskUuids = new Set(group.tasks.map((t) => t.uuid));
        for (const row of rows) {
          if (!groupTaskUuids.has(row.uuid)) continue;
          addRowSlot(row);
        }
      }
    }
  }

  return { rowSlots, bars, obstacles, contentHeight: y };
}
