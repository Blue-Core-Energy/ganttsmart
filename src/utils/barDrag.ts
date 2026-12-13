import type { GanttRowItem } from '@/types';
import {
  addDays,
  daysBetween,
  formatDateCompact,
  formatIsoDate,
  moveTaskDatesPreservingWorkdays,
  parseIsoLocal,
  type WorkCalendar,
} from './date';
import { isTaskDone } from './tasks';
import { barEdgeInset, MIN_BAR_VISUAL_WIDTH, type TimelineGeometry } from './timelineGeometry';

type BarDragMode = 'none' | 'due' | 'start' | 'move';

export interface ResolveBarDragInput {
  row: Pick<
    GanttRowItem,
    | 'kind'
    | 'due'
    | 'startDate'
    | 'statusType'
    | 'completedAt'
    | 'totalChildren'
    | 'completedChildren'
    | 'isDuePlaceholder'
  > & { title?: string };
  geometry: TimelineGeometry;
  today: Date;
  calendar?: WorkCalendar | undefined;
  dragDelta?: number;
  startDragDelta?: number;
  moveDelta?: number;
  mode?: BarDragMode;
  includeYear?: boolean;
}

export interface ResolvedBarDrag {
  /** Bar left edge relative to the timeline origin, in px. */
  left: number;
  /** Logical bar width (floored at `geometry.dayWidth`), in px. */
  width: number;
  /** Rendered visual width (`Math.max(width, MIN_BAR_VISUAL_WIDTH)`), in px. */
  visualWidth: number;
  /** Visual right edge (`left + visualWidth`) relative to the timeline origin, in px. */
  visualRight: number;
  /** True when the bar is too narrow to show its title inside and renders a floating label pill instead. */
  isNarrow: boolean;
  /** Text shown inside wide bars (at rest) or beside narrow bars / during drag feedback. */
  label: string;
}

/** Whether a bar is too narrow for inline text and falls back to a floating label pill. */
function isNarrowBarWidth(barWidth: number, dayWidth: number): boolean {
  const logicalWidth = barWidth + 2 * barEdgeInset(dayWidth);
  return logicalWidth < Math.max(dayWidth * 1.8, 48);
}

/** Estimated pixel width of a floating narrow-bar label pill for arrow obstacle avoidance. */
export function estimateNarrowBarLabelWidth(labelText: string): number {
  return Math.max(24, labelText.length * 6.5 + 14);
}

/** Resting bar label shared by `GanttRow` and `buildChartLayout` so obstacle sizing never drifts. */
export function resolveRestBarLabel(
  row: Pick<
    GanttRowItem,
    'due' | 'statusType' | 'completedAt' | 'totalChildren' | 'completedChildren' | 'isDuePlaceholder'
  > & { title?: string },
  today: Date,
): string {
  if (isTaskDone(row)) return row.title || 'Done';
  if (row.totalChildren > 0) return `${row.completedChildren}/${row.totalChildren}`;
  if (row.isDuePlaceholder) return 'Ongoing';
  const dueDate = row.due ? parseIsoLocal(row.due) : null;
  const daysLeft = dueDate ? daysBetween(today, dueDate) : 0;
  return daysLeft < 0 ? `${Math.abs(daysLeft)}d late` : `${daysLeft}d`;
}

/** Shared fallback start date for start-edge drag, move drag, and keyboard nudging. */
export function resolveBarStartBaseDate({
  startDate,
  dueDate,
  isDone,
  overdue,
  today,
}: {
  startDate: Date | null;
  dueDate: Date | null;
  isDone: boolean;
  overdue: boolean;
  today: Date;
}): Date {
  if (startDate) return startDate;
  if (!dueDate) return today;
  if (isDone || overdue) return dueDate;
  return today <= dueDate ? today : dueDate;
}

/**
 * Resolve a bar's live pixel geometry (`left`, `width`, `visualRight`) and label across
 * resting state and active edge/move drags. Shared by `GanttRow` render, `rAF` arrow
 * tracking, and `buildChartLayout`.
 */
export function resolveBarDrag({
  row,
  geometry,
  today,
  calendar,
  dragDelta = 0,
  startDragDelta = 0,
  moveDelta = 0,
  mode = 'none',
  includeYear = false,
}: ResolveBarDragInput): ResolvedBarDrag {
  if (!row.due) {
    return {
      left: 0,
      width: 0,
      visualWidth: 0,
      visualRight: 0,
      isNarrow: false,
      label: '',
    };
  }

  const dueDate = parseIsoLocal(row.due);
  const startDate = row.startDate ? parseIsoLocal(row.startDate) : null;
  const isDone = isTaskDone(row);
  const isIssueRow = row.kind === 'issue';
  const overdue = !row.isDuePlaceholder && daysBetween(today, dueDate) < 0;

  const baseRect = geometry.barRect({ startDate, dueDate, isDone, today });
  const barStartBaseDate = resolveBarStartBaseDate({ startDate, dueDate, isDone, overdue, today });

  const moveDays = mode === 'move' ? geometry.dayDeltaForPixels(moveDelta) : 0;
  const movedPreview =
    mode === 'move' && moveDays !== 0
      ? isIssueRow
        ? moveTaskDatesPreservingWorkdays(barStartBaseDate, dueDate, moveDays, calendar)
        : { start: addDays(barStartBaseDate, moveDays), due: addDays(dueDate, moveDays) }
      : null;

  let left: number;
  let width: number;
  if (movedPreview) {
    const previewRect = geometry.barRect({
      startDate: movedPreview.start,
      dueDate: movedPreview.due,
      isDone: false,
      today,
    });
    left = previewRect.left;
    width = previewRect.width;
  } else {
    const minBarWidth = Math.max(1, geometry.dayWidth - 2 * barEdgeInset(geometry.dayWidth));
    const maxStartDragPx = Math.max(0, baseRect.width - minBarWidth);
    const clampedStartDragDelta = Math.min(startDragDelta, maxStartDragPx);
    width = Math.max(baseRect.width + dragDelta - clampedStartDragDelta, minBarWidth);
    left = baseRect.left + clampedStartDragDelta + moveDelta;
  }

  const todayYear = today.getFullYear();
  const formatCompact = (d: Date) => formatDateCompact(formatIsoDate(d), includeYear || d.getFullYear() !== todayYear);

  let label: string;
  if (mode === 'due') {
    const minDragDays = startDate ? Math.min(0, -daysBetween(startDate, dueDate)) : null;
    const rawDays = geometry.dayDeltaForPixels(dragDelta);
    const dragDays = minDragDays !== null ? Math.max(rawDays, minDragDays) : rawDays;
    label = dragDays !== 0 ? formatCompact(addDays(dueDate, dragDays)) : resolveRestBarLabel(row, today);
  } else if (mode === 'start') {
    const maxStartDragDays = Math.max(0, daysBetween(barStartBaseDate, dueDate));
    const rawDays = geometry.dayDeltaForPixels(startDragDelta);
    const startDragDays = Math.min(rawDays, maxStartDragDays);
    label =
      startDragDays !== 0 ? formatCompact(addDays(barStartBaseDate, startDragDays)) : resolveRestBarLabel(row, today);
  } else if (movedPreview) {
    const sLabel = formatCompact(movedPreview.start);
    const dLabel = formatCompact(movedPreview.due);
    label =
      'workdays' in movedPreview && movedPreview.workdays > 0
        ? `${sLabel} → ${dLabel} (${movedPreview.workdays}d)`
        : `${sLabel} → ${dLabel}`;
  } else {
    label = resolveRestBarLabel(row, today);
  }

  const visualWidth = Math.max(width, MIN_BAR_VISUAL_WIDTH);
  return {
    left,
    width,
    visualWidth,
    visualRight: left + visualWidth,
    isNarrow: isNarrowBarWidth(width, geometry.dayWidth),
    label,
  };
}
