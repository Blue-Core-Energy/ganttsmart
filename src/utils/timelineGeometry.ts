import type { CSSProperties } from 'react';
import type { TimeScale } from '@/types';
import { daysBetween, parseIsoLocal } from './date';
import { DEFAULT_ROW_DENSITY, type RowDensity } from './ganttLayout';

/** Minimum interactive/visual width of a Gantt bar on the timeline, in px. */
export const MIN_BAR_VISUAL_WIDTH = 20;

/** Horizontal visual inset applied per bar edge at larger zoom levels (6px gap between consecutive bars). */
export const BAR_EDGE_INSET_PX = 3;

/** Per-side horizontal visual inset in px: constant 3px (6px total gap) at dayWidth >= 12, proportional below. */
export function barEdgeInset(dayWidth: number): number {
  return Math.min(BAR_EDGE_INSET_PX, Math.max(0, dayWidth * 0.25));
}

/** Height of a milestone label pill/diamond row band, in px. */
export const MILESTONE_LABEL_HEIGHT = 16;

/** Horizontal padding around the milestone diamond used for collision footprint, in px. */
const MILESTONE_FOOTPRINT_PAD = 8;

const MS_PER_DAY = 86_400_000;

const GRID_LINE_COLOR = 'color-mix(in srgb, var(--color-border-primary) 30%, transparent)';
const GRID_WEEKEND_COLOR = 'color-mix(in srgb, var(--color-bg-hover) 30%, transparent)';

export interface TimelineGeometryInput {
  chartStart: Date;
  totalDays: number;
  dayWidth: number;
  timeScale: TimeScale;
  fixedColsWidth: number;
  today?: Date;
  density?: RowDensity;
}

interface BarGeometryRect {
  /** Left edge relative to the timeline origin (clamped to `>= 0`), in px. */
  left: number;
  /** Logical bar width (floored at `dayWidth`), in px. */
  width: number;
  /** Logical right edge (`left + width`) relative to the timeline origin, in px. */
  right: number;
  /** Rendered visual width (`Math.max(width, MIN_BAR_VISUAL_WIDTH)`), in px. */
  visualWidth: number;
  /** Visual right edge (`left + visualWidth`) relative to the timeline origin, in px. */
  visualRight: number;
}

interface MilestoneGeometryRect {
  /** Diamond center X relative to the timeline origin, in px. */
  x: number;
  /** Collision footprint left edge relative to the timeline origin, in px. */
  left: number;
  /** Collision footprint right edge relative to the timeline origin, in px. */
  right: number;
  /** Collision footprint width (`right - left`), in px. */
  width: number;
  /** Top Y offset within the row, in px. */
  top: number;
  /** Bottom Y offset within the row (`top + height`), in px. */
  bottom: number;
  /** Height of the milestone band (`MILESTONE_LABEL_HEIGHT`), in px. */
  height: number;
  /** True when the label flips to the left of the diamond to avoid right-edge clipping. */
  flipped: boolean;
}

interface SpanGeometryRect {
  /** Left edge relative to the timeline origin, in px. */
  left: number;
  /** Width in px. */
  width: number;
  /** Right edge (`left + width`) relative to the timeline origin, in px. */
  right: number;
}

interface TodayGeometryRect {
  offset: number;
  showCell: boolean;
  showLine: boolean;
  /** Day-cell left edge relative to the timeline origin, in px. */
  left: number;
  /** Day-cell width (`dayWidth`), in px. */
  width: number;
  /** Center line X relative to the timeline origin (for week/month/quarter scales), in px. */
  lineLeft: number;
}

/**
 * Single source of truth for converting between calendar dates/day-offsets and pixel
 * coordinates on the Gantt timeline.
 *
 * Invariants:
 * - All `x` / `left` / `right` coordinates returned by `xForDay`, `xForDate`, `barRect`,
 *   `milestoneRect`, `spanRect`, and `todayRect` are relative to the **timeline origin**
 *   (day 0); callers positioning in full-table coordinates add `fixedColsWidth`.
 * - `contentWidth = fixedColsWidth + timelineWidth` and the pointer-anchored scroll helpers
 *   (`anchorDayOffsetAt`, `anchoredScrollLeftFor`) operate in **scroll-container coordinates**
 *   (which include `fixedColsWidth`).
 * - Bar widths are floored at `dayWidth`; day ranges are inclusive of both endpoints;
 *   negative bar `left` clamps to `0` while trimming `width` down to at most the `dayWidth` floor.
 * - Visible milestones satisfy `0 <= dayOffset < totalDays` (strictly `< totalDays`).
 */
export interface TimelineGeometry {
  readonly chartStart: Date;
  readonly chartStartMs: number;
  readonly totalDays: number;
  readonly dayWidth: number;
  readonly timeScale: TimeScale;
  readonly fixedColsWidth: number;
  readonly today: Date;
  readonly density: RowDensity;
  readonly timelineWidth: number;
  readonly contentWidth: number;

  xForDay(offset: number): number;
  xForDate(date: Date | string): number;
  dayOffsetForDate(date: Date | string): number;
  dayAtX(x: number): number;
  dayDeltaForPixels(px: number): number;
  isDayOffsetInRange(offset: number): boolean;

  barRect(params: {
    startDate: Date | string | null;
    dueDate: Date | string;
    isDone?: boolean;
    today?: Date;
  }): BarGeometryRect;

  milestoneRect(params: {
    dayOffset: number;
    labelWidth: number;
    lane: 0 | 1;
    hasMultipleLanes?: boolean;
    rowHeight?: number;
  }): MilestoneGeometryRect;

  spanRect(params: { offset: number; days: number }): SpanGeometryRect;
  todayRect(todayOverride?: Date): TodayGeometryRect | null;
  /**
   * Scroll position that brings today's date into view on initial open / scope switch.
   * Returns `null` when today is outside `[chartStart, chartStart + totalDays)`.
   */
  scrollLeftForToday(viewportWidth: number, maxScrollLeft?: number, frozenColsWidth?: number): number | null;
  gridBackgroundStyle(): CSSProperties | undefined;

  anchorDayOffsetAt(pointerOffsetX: number, scrollLeft: number): number;
  anchoredScrollLeftFor(anchorDayOffset: number, pointerOffsetX: number, maxScrollLeft?: number): number;
}

function toLocalDate(date: Date | string): Date {
  return typeof date === 'string' ? parseIsoLocal(date) : date;
}

function defaultLocalToday(): Date {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return now;
}

/**
 * Decides whether the milestone name should flip to the left of the diamond
 * so it is not clipped off the right edge of the timeline.
 * Also guards against flipping left when the left side has less space than the right.
 */
export function isMilestoneLabelFlipped(x: number, timelineWidth: number, labelWidth = 140): boolean {
  return x + labelWidth > timelineWidth && x > timelineWidth - x;
}

/** Horizontal collision bounds `[left, right]` around a milestone diamond at timeline-relative `x`. */
export function milestoneHorizontalBounds(
  x: number,
  timelineWidth: number,
  labelWidth: number,
): { left: number; right: number; flipped: boolean } {
  const flipped = isMilestoneLabelFlipped(x, timelineWidth, labelWidth);
  const left = flipped ? x - labelWidth - MILESTONE_FOOTPRINT_PAD : x - MILESTONE_FOOTPRINT_PAD;
  const right = flipped ? x + MILESTONE_FOOTPRINT_PAD : x + labelWidth + MILESTONE_FOOTPRINT_PAD;
  return { left, right, flipped };
}

/** CSS repeating-linear-gradient background for day/week timeline cells (avoids per-day DOM nodes). */
function timelineGridBackgroundStyle(
  chartStart: Date,
  dayWidth: number,
  timeScale: TimeScale,
): CSSProperties | undefined {
  if (timeScale === 'day') {
    const satOffsetPx = ((6 - chartStart.getDay() + 7) % 7) * dayWidth;
    const lineStop = Math.max(0, dayWidth - 1);
    return {
      backgroundImage: `repeating-linear-gradient(to right, transparent 0, transparent ${lineStop}px, ${GRID_LINE_COLOR} ${lineStop}px, ${GRID_LINE_COLOR} ${dayWidth}px), repeating-linear-gradient(to right, ${GRID_WEEKEND_COLOR} 0, ${GRID_WEEKEND_COLOR} ${2 * dayWidth}px, transparent ${2 * dayWidth}px, transparent ${7 * dayWidth}px)`,
      backgroundSize: `${dayWidth}px 100%, ${7 * dayWidth}px 100%`,
      backgroundPosition: `0 0, ${satOffsetPx}px 0`,
    };
  }
  if (timeScale === 'week') {
    const weekWidth = 7 * dayWidth;
    const monOffsetPx = ((1 - chartStart.getDay() + 7) % 7) * dayWidth;
    const lineStop = Math.max(0, weekWidth - 1);
    return {
      backgroundImage: `repeating-linear-gradient(to right, transparent 0, transparent ${lineStop}px, ${GRID_LINE_COLOR} ${lineStop}px, ${GRID_LINE_COLOR} ${weekWidth}px)`,
      backgroundSize: `${weekWidth}px 100%`,
      backgroundPosition: `${monOffsetPx}px 0`,
    };
  }
  return undefined;
}

/** Fractional days from the chart start to the date under a pointer. */
export function anchorDayOffset({
  pointerOffsetX,
  scrollLeft,
  fixedColsWidth,
  dayWidth,
}: {
  /** Pointer position relative to the scroll container's left edge */
  pointerOffsetX: number;
  scrollLeft: number;
  fixedColsWidth: number;
  dayWidth: number;
}): number {
  const timelineX = Math.max(0, scrollLeft + pointerOffsetX - fixedColsWidth);
  return timelineX / dayWidth;
}

/** Convert a day offset to a timestamp, so an anchor survives the chart start moving. */
export function dayOffsetToMs(chartStartMs: number, offsetDays: number): number {
  return chartStartMs + offsetDays * MS_PER_DAY;
}

export function msToDayOffset(chartStartMs: number, ms: number): number {
  return (ms - chartStartMs) / MS_PER_DAY;
}

/** Scroll position that puts a given day offset back under the pointer after a zoom. */
export function anchoredScrollLeft({
  anchorDayOffset: offsetDays,
  pointerOffsetX,
  fixedColsWidth,
  dayWidth,
  maxScrollLeft,
}: {
  anchorDayOffset: number;
  pointerOffsetX: number;
  fixedColsWidth: number;
  dayWidth: number;
  maxScrollLeft?: number | undefined;
}): number {
  const target = Math.max(0, fixedColsWidth + offsetDays * dayWidth - pointerOffsetX);
  if (maxScrollLeft !== undefined && Number.isFinite(maxScrollLeft)) {
    return Math.min(target, Math.max(0, maxScrollLeft));
  }
  return target;
}

export function createTimelineGeometry({
  chartStart,
  totalDays,
  dayWidth,
  timeScale,
  fixedColsWidth,
  today: inputToday,
  density = DEFAULT_ROW_DENSITY,
}: TimelineGeometryInput): TimelineGeometry {
  const today = inputToday ?? defaultLocalToday();
  const chartStartMs = chartStart.getTime();
  const timelineWidth = totalDays * dayWidth;
  const contentWidth = fixedColsWidth + timelineWidth;

  const xForDay = (offset: number): number => offset * dayWidth;

  const dayOffsetForDate = (date: Date | string): number => daysBetween(chartStart, toLocalDate(date));

  const xForDate = (date: Date | string): number => dayOffsetForDate(date) * dayWidth;

  const dayAtX = (x: number): number => (x === 0 ? 0 : x / dayWidth);

  const dayDeltaForPixels = (px: number): number => Math.round(px / dayWidth) || 0;

  const isDayOffsetInRange = (offset: number): boolean => offset >= 0 && offset < totalDays;

  const barRect: TimelineGeometry['barRect'] = ({ startDate, dueDate, isDone = false, today: todayOverride }) => {
    const refToday = todayOverride ?? today;
    const resolvedDue = toLocalDate(dueDate);
    const resolvedStart = startDate ? toLocalDate(startDate) : null;
    const overdue = daysBetween(refToday, resolvedDue) < 0;

    let left: number;
    let width: number;
    if (resolvedStart) {
      const startDay = daysBetween(chartStart, resolvedStart);
      const endDay = daysBetween(chartStart, resolvedDue);
      left = startDay * dayWidth;
      width = Math.max((endDay - startDay + 1) * dayWidth, dayWidth);
    } else if (isDone || overdue) {
      // Completed or overdue without an explicit start date: anchor a compact bar ending on dueDate
      const endDay = daysBetween(chartStart, resolvedDue);
      left = (endDay - 1) * dayWidth;
      width = Math.max(2 * dayWidth, dayWidth);
    } else {
      const barStartDay = daysBetween(chartStart, refToday);
      const barEndDay = daysBetween(chartStart, resolvedDue);
      left = barStartDay * dayWidth;
      width = Math.max((barEndDay - barStartDay + 1) * dayWidth, dayWidth);
    }

    const inset = barEdgeInset(dayWidth);
    let clippedLeft = false;
    if (left < 0) {
      width = Math.max(width + left, dayWidth);
      left = 0;
      clippedLeft = true;
    }

    if (inset > 0) {
      if (clippedLeft) {
        width = Math.max(width - inset, 1);
      } else {
        left += inset;
        width = Math.max(width - 2 * inset, 1);
      }
    }

    const visualWidth = Math.max(width, MIN_BAR_VISUAL_WIDTH);
    return {
      left,
      width,
      right: left + width,
      visualWidth,
      visualRight: left + visualWidth,
    };
  };

  const milestoneRect: TimelineGeometry['milestoneRect'] = ({
    dayOffset,
    labelWidth,
    lane,
    hasMultipleLanes = true,
    rowHeight = density.rowHeight,
  }) => {
    const x = dayOffset * dayWidth + dayWidth / 2;
    const { left, right, flipped } = milestoneHorizontalBounds(x, timelineWidth, labelWidth);
    const top = hasMultipleLanes
      ? density.milestoneLaneTops[lane]
      : Math.floor((rowHeight - MILESTONE_LABEL_HEIGHT) / 2);
    return {
      x,
      left,
      right,
      width: right - left,
      top,
      bottom: top + MILESTONE_LABEL_HEIGHT,
      height: MILESTONE_LABEL_HEIGHT,
      flipped,
    };
  };

  const spanRect: TimelineGeometry['spanRect'] = ({ offset, days }) => {
    const left = offset * dayWidth;
    const width = days * dayWidth;
    return { left, width, right: left + width };
  };

  const todayRect: TimelineGeometry['todayRect'] = (todayOverride) => {
    const refToday = todayOverride ?? today;
    const offset = daysBetween(chartStart, refToday);
    if (!isDayOffsetInRange(offset)) return null;
    const left = offset * dayWidth;
    return {
      offset,
      showCell: timeScale === 'day',
      showLine: timeScale !== 'day',
      left,
      width: dayWidth,
      lineLeft: left + dayWidth / 2,
    };
  };

  const scrollLeftForToday = (
    viewportWidth: number,
    maxScrollLeft?: number,
    frozenColsWidth?: number,
  ): number | null => {
    const marker = todayRect();
    if (!marker) return null;

    const clampScroll = (raw: number) => {
      const nonNegative = Math.max(0, raw);
      if (maxScrollLeft !== undefined && Number.isFinite(maxScrollLeft)) {
        return Math.min(nonNegative, Math.max(0, maxScrollLeft));
      }
      return nonNegative;
    };

    if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) {
      return clampScroll(marker.lineLeft - dayWidth * 2);
    }

    // At scrollLeft = 0, day 0 starts at fixedColsWidth. Keep scrollLeft = 0 if today has >=15% trailing room.
    if (viewportWidth > fixedColsWidth && marker.lineLeft <= (viewportWidth - fixedColsWidth) * 0.85) {
      return 0;
    }

    // When scrolled, today's viewport X is `fixedColsWidth + marker.lineLeft - scrollLeft` and the
    // visible timeline pane starts at `paneLeft` (frozen columns only, or all fixedColsWidth if omitted).
    const paneLeft = Math.max(0, Math.min(frozenColsWidth ?? fixedColsWidth, fixedColsWidth));
    if (viewportWidth > paneLeft) {
      const leadPx = Math.round((viewportWidth - paneLeft) * 0.25);
      return clampScroll(fixedColsWidth + marker.lineLeft - (paneLeft + leadPx));
    }

    // Narrow viewport (viewportWidth <= paneLeft): include fixedColsWidth so today lands inside [0, viewportWidth].
    return clampScroll(fixedColsWidth + marker.lineLeft - Math.round(viewportWidth * 0.75));
  };

  const gridBackgroundStyle = (): CSSProperties | undefined =>
    timelineGridBackgroundStyle(chartStart, dayWidth, timeScale);

  const anchorDayOffsetAt = (pointerOffsetX: number, scrollLeft: number): number =>
    anchorDayOffset({ pointerOffsetX, scrollLeft, fixedColsWidth, dayWidth });

  const anchoredScrollLeftFor = (offsetDays: number, pointerOffsetX: number, maxScrollLeft?: number): number =>
    anchoredScrollLeft({ anchorDayOffset: offsetDays, pointerOffsetX, fixedColsWidth, dayWidth, maxScrollLeft });

  return {
    chartStart,
    chartStartMs,
    totalDays,
    dayWidth,
    timeScale,
    fixedColsWidth,
    today,
    density,
    timelineWidth,
    contentWidth,
    xForDay,
    xForDate,
    dayOffsetForDate,
    dayAtX,
    dayDeltaForPixels,
    isDayOffsetInRange,
    barRect,
    milestoneRect,
    spanRect,
    todayRect,
    scrollLeftForToday,
    gridBackgroundStyle,
    anchorDayOffsetAt,
    anchoredScrollLeftFor,
  };
}
