import { describe, expect, it } from 'vitest';
import type { TimeScale } from '@/types';
import { parseIsoLocal } from './date';
import { computeLayoutDensity, DEFAULT_ROW_DENSITY, ROW_HEIGHT } from './ganttLayout';
import {
  anchorDayOffset,
  anchoredScrollLeft,
  BAR_EDGE_INSET_PX,
  barEdgeInset,
  createTimelineGeometry,
  dayOffsetToMs,
  MILESTONE_LABEL_HEIGHT,
  MIN_BAR_VISUAL_WIDTH,
  msToDayOffset,
} from './timelineGeometry';

const d = (iso: string) => parseIsoLocal(iso);

describe('TimelineGeometry', () => {
  const chartStart = d('2026-10-01');
  const today = d('2026-11-13');

  describe.each<{ scale: TimeScale; dayWidth: number; totalDays: number; fixedColsWidth: number }>([
    { scale: 'day', dayWidth: 28, totalDays: 60, fixedColsWidth: 500 },
    { scale: 'week', dayWidth: 10, totalDays: 140, fixedColsWidth: 420 },
    { scale: 'month', dayWidth: 3.5, totalDays: 365, fixedColsWidth: 380 },
    { scale: 'quarter', dayWidth: 1, totalDays: 730, fixedColsWidth: 340 },
  ])('at $scale zoom (dayWidth=$dayWidth)', ({ scale, dayWidth, totalDays, fixedColsWidth }) => {
    const geom = createTimelineGeometry({
      chartStart,
      totalDays,
      dayWidth,
      timeScale: scale,
      fixedColsWidth,
      today,
    });

    it('derives timelineWidth and contentWidth from fixedColsWidth + totalDays * dayWidth', () => {
      expect(geom.timelineWidth).toBe(totalDays * dayWidth);
      expect(geom.contentWidth).toBe(fixedColsWidth + totalDays * dayWidth);
    });

    it('satisfies xForDay(dayAtX(p)) === p round-trip across timeline offsets', () => {
      for (const p of [0, 14, 100, 350.5, geom.timelineWidth - 1, geom.timelineWidth]) {
        expect(geom.xForDay(geom.dayAtX(p))).toBeCloseTo(p, 10);
      }
      for (const offset of [0, 1, 7, 30, totalDays - 1]) {
        const px = geom.xForDay(offset);
        expect(geom.dayAtX(px)).toBe(offset);
        expect(geom.xForDay(geom.dayAtX(px))).toBe(px);
      }
    });

    it('maps dates and day offsets consistently and filters milestones strictly < totalDays', () => {
      expect(geom.dayOffsetForDate(chartStart)).toBe(0);
      expect(geom.xForDate('2026-10-01')).toBe(0);
      expect(geom.xForDate('2026-10-11')).toBe(10 * dayWidth);
      expect(geom.isDayOffsetInRange(-1)).toBe(false);
      expect(geom.isDayOffsetInRange(0)).toBe(true);
      expect(geom.isDayOffsetInRange(totalDays - 1)).toBe(true);
      expect(geom.isDayOffsetInRange(totalDays)).toBe(false);
    });

    it('rounds pixel deltas to whole days without -0', () => {
      expect(Object.is(geom.dayDeltaForPixels(-0.1), -0)).toBe(false);
      expect(geom.dayDeltaForPixels(0)).toBe(0);
      expect(geom.dayDeltaForPixels(dayWidth * 3)).toBe(3);
      expect(geom.dayDeltaForPixels(-dayWidth * 2)).toBe(-2);
    });

    it('computes todayRect according to scale and range', () => {
      const marker = geom.todayRect();
      expect(marker).not.toBeNull();
      if (!marker) return;
      expect(marker.offset).toBe(43);
      expect(marker.left).toBe(43 * dayWidth);
      expect(marker.width).toBe(dayWidth);
      expect(marker.lineLeft).toBe(43 * dayWidth + dayWidth / 2);
      expect(marker.showCell).toBe(scale === 'day');
      expect(marker.showLine).toBe(scale !== 'day');

      expect(geom.todayRect(d('2026-09-30'))).toBeNull();
      const atTotalDays = new Date(chartStart);
      atTotalDays.setDate(atTotalDays.getDate() + totalDays);
      expect(geom.todayRect(atTotalDays)).toBeNull();
    });

    it('produces gridBackgroundStyle for day/week and undefined for month/quarter', () => {
      const bg = geom.gridBackgroundStyle();
      if (scale === 'day' || scale === 'week') {
        expect(bg).toBeDefined();
        expect(bg?.backgroundImage).toContain('repeating-linear-gradient');
      } else {
        expect(bg).toBeUndefined();
      }
    });
  });

  describe('barRect', () => {
    const dayWidth = 28;
    const geom = createTimelineGeometry({
      chartStart,
      totalDays: 90,
      dayWidth,
      timeScale: 'day',
      fixedColsWidth: 400,
      today,
    });

    it('computes inclusive [startDate, dueDate] bars with 3px edge inset (6px consecutive gap) and floors widths cleanly', () => {
      const inset = barEdgeInset(dayWidth);
      expect(inset).toBe(BAR_EDGE_INSET_PX);
      const withStart = geom.barRect({
        startDate: '2026-10-05',
        dueDate: '2026-10-13',
        isDone: false,
      });
      expect(withStart).toEqual({
        left: 4 * dayWidth + inset,
        width: 9 * dayWidth - 2 * inset,
        right: 13 * dayWidth - inset,
        visualWidth: 9 * dayWidth - 2 * inset,
        visualRight: 13 * dayWidth - inset,
      });

      const singleDay = geom.barRect({
        startDate: '2026-10-05',
        dueDate: '2026-10-05',
        isDone: false,
      });
      expect(singleDay.width).toBe(dayWidth - 2 * inset);
      expect(singleDay.visualWidth).toBe(dayWidth - 2 * inset);

      const inverted = geom.barRect({
        startDate: '2026-10-10',
        dueDate: '2026-10-05',
        isDone: false,
      });
      expect(inverted.width).toBe(dayWidth - 2 * inset);
    });

    it('maintains a constant 6px visual gap between consecutive back-to-back bars at larger zoom scales (IT-300)', () => {
      for (const dw of [14, 28, 48, 60]) {
        const g = createTimelineGeometry({
          chartStart,
          totalDays: 60,
          dayWidth: dw,
          timeScale: 'day',
          fixedColsWidth: 400,
          today,
        });
        const barA = g.barRect({ startDate: '2026-10-02', dueDate: '2026-10-05', isDone: false });
        const barB = g.barRect({ startDate: '2026-10-06', dueDate: '2026-10-09', isDone: false });
        expect(barB.left - barA.visualRight).toBe(6);
        expect(barB.left - barA.right).toBe(6);
      }

      // Narrower coarse zoom scales down inset proportionally without inverting 1-day bars
      const weekGeom = createTimelineGeometry({
        chartStart,
        totalDays: 140,
        dayWidth: 8,
        timeScale: 'week',
        fixedColsWidth: 400,
        today,
      });
      const wA = weekGeom.barRect({ startDate: '2026-10-02', dueDate: '2026-10-05', isDone: false });
      const wB = weekGeom.barRect({ startDate: '2026-10-06', dueDate: '2026-10-09', isDone: false });
      expect(wB.left - wA.right).toBe(4);
      const w1d = weekGeom.barRect({ startDate: '2026-10-02', dueDate: '2026-10-02', isDone: false });
      expect(w1d.width).toBe(4);
      expect(w1d.visualWidth).toBe(MIN_BAR_VISUAL_WIDTH);
    });

    it('ends overdue bars verbatim on dueDate instead of extending to today', () => {
      const inset = barEdgeInset(dayWidth);
      const withoutStart = geom.barRect({
        startDate: null,
        dueDate: '2026-10-13',
        isDone: false,
      });
      expect(withoutStart.left).toBe(11 * dayWidth + inset);
      expect(withoutStart.width).toBe(2 * dayWidth - 2 * inset);

      const futureWithoutStart = geom.barRect({
        startDate: null,
        dueDate: '2026-11-16',
        isDone: false,
      });
      expect(futureWithoutStart.left).toBe(43 * dayWidth + inset);
      expect(futureWithoutStart.width).toBe(4 * dayWidth - 2 * inset);
    });

    it('clamps negative left to 0 and enforces MIN_BAR_VISUAL_WIDTH for narrow bars', () => {
      const inset = barEdgeInset(dayWidth);
      const onChartStart = geom.barRect({
        startDate: null,
        dueDate: '2026-10-01',
        isDone: false,
      });
      expect(onChartStart.left).toBe(0);
      expect(onChartStart.width).toBe(dayWidth - inset);

      const beforeChartStart = geom.barRect({
        startDate: '2026-09-25',
        dueDate: '2026-10-03',
        isDone: false,
      });
      // Sep 25..Oct 3 = 9 days, Sep 25 is -6 days -> 9 - 6 = 3 days remaining at left = 0 (right edge inset 3px)
      expect(beforeChartStart.left).toBe(0);
      expect(beforeChartStart.width).toBe(3 * dayWidth - inset);

      const narrowGeom = createTimelineGeometry({
        chartStart,
        totalDays: 365,
        dayWidth: 2,
        timeScale: 'month',
        fixedColsWidth: 400,
        today,
      });
      const narrow = narrowGeom.barRect({
        startDate: '2026-10-05',
        dueDate: '2026-10-07',
        isDone: false,
      });
      expect(narrow.width).toBe(6 - 2 * barEdgeInset(2));
      expect(narrow.visualWidth).toBe(MIN_BAR_VISUAL_WIDTH);
      expect(narrow.visualRight).toBe(narrow.left + MIN_BAR_VISUAL_WIDTH);
    });
  });

  describe('milestoneRect and spanRect', () => {
    const geom = createTimelineGeometry({
      chartStart,
      totalDays: 40,
      dayWidth: 25,
      timeScale: 'day',
      fixedColsWidth: 400,
      today,
    });

    it('positions milestones in lane 0/1 or vertically centered single-lane inline rows', () => {
      const lane0 = geom.milestoneRect({ dayOffset: 4, labelWidth: 100, lane: 0 });
      expect(lane0).toEqual({
        x: 4 * 25 + 12.5,
        left: 112.5 - 8,
        right: 112.5 + 100 + 8,
        width: 116,
        top: DEFAULT_ROW_DENSITY.milestoneLaneTops[0],
        bottom: DEFAULT_ROW_DENSITY.milestoneLaneTops[0] + MILESTONE_LABEL_HEIGHT,
        height: MILESTONE_LABEL_HEIGHT,
        flipped: false,
      });

      const lane1 = geom.milestoneRect({ dayOffset: 4, labelWidth: 100, lane: 1 });
      expect(lane1.top).toBe(DEFAULT_ROW_DENSITY.milestoneLaneTops[1]);

      const rightEdge = geom.milestoneRect({ dayOffset: 38, labelWidth: 120, lane: 0 });
      expect(rightEdge.flipped).toBe(true);
      expect(rightEdge.left).toBe(rightEdge.x - 120 - 8);
      expect(rightEdge.right).toBe(rightEdge.x + 8);

      const singleInline = geom.milestoneRect({
        dayOffset: 4,
        labelWidth: 80,
        lane: 0,
        hasMultipleLanes: false,
      });
      expect(singleInline.top).toBe(Math.floor((ROW_HEIGHT - MILESTONE_LABEL_HEIGHT) / 2));
    });

    it('uses density.milestoneLaneTops and density.rowHeight across all quantized density tiers', () => {
      for (const vh of [720, 900, 1440]) {
        const density = computeLayoutDensity(vh);
        const tieredGeom = createTimelineGeometry({
          chartStart,
          totalDays: 40,
          dayWidth: 25,
          timeScale: 'day',
          fixedColsWidth: 400,
          today,
          density,
        });
        expect(tieredGeom.milestoneRect({ dayOffset: 4, labelWidth: 80, lane: 0 }).top).toBe(
          density.milestoneLaneTops[0],
        );
        expect(tieredGeom.milestoneRect({ dayOffset: 4, labelWidth: 80, lane: 1 }).top).toBe(
          density.milestoneLaneTops[1],
        );
        expect(tieredGeom.milestoneRect({ dayOffset: 4, labelWidth: 80, lane: 0, hasMultipleLanes: false }).top).toBe(
          Math.floor((density.rowHeight - MILESTONE_LABEL_HEIGHT) / 2),
        );
      }
    });

    it('computes spanRect relative to the timeline origin', () => {
      expect(geom.spanRect({ offset: 5, days: 3 })).toEqual({
        left: 125,
        width: 75,
        right: 200,
      });
    });
  });

  describe('pointer-anchored zoom', () => {
    const fixedColsWidth = 500;

    it('keeps the date under the pointer in place across a zoom', () => {
      const dayWidth = 28;
      const pointerOffsetX = 800;
      const scrollLeft = 2000;

      const offset = anchorDayOffset({ pointerOffsetX, scrollLeft, fixedColsWidth, dayWidth });
      expect(offset).toBeCloseTo(2300 / 28, 6);

      for (const nextDayWidth of [4, 7, 16, 40, 72]) {
        const nextScrollLeft = anchoredScrollLeft({
          anchorDayOffset: offset,
          pointerOffsetX,
          fixedColsWidth,
          dayWidth: nextDayWidth,
        });
        const after = anchorDayOffset({
          pointerOffsetX,
          scrollLeft: nextScrollLeft,
          fixedColsWidth,
          dayWidth: nextDayWidth,
        });
        expect(nextScrollLeft).toBeGreaterThan(0);
        expect(after).toBeCloseTo(offset, 6);
      }
    });

    it('matches geometry helper methods for anchor and restore', () => {
      const geom1 = createTimelineGeometry({
        chartStart,
        totalDays: 90,
        dayWidth: 28,
        timeScale: 'day',
        fixedColsWidth,
        today,
      });
      const offset = geom1.anchorDayOffsetAt(800, 2000);
      const anchorMs = dayOffsetToMs(geom1.chartStartMs, offset);

      const geom2 = createTimelineGeometry({
        chartStart: d('2026-09-28'),
        totalDays: 120,
        dayWidth: 10,
        timeScale: 'week',
        fixedColsWidth,
        today,
      });
      const restoredOffset = msToDayOffset(geom2.chartStartMs, anchorMs);
      const scrollLeft = geom2.anchoredScrollLeftFor(restoredOffset, 800);
      expect(geom2.anchorDayOffsetAt(800, scrollLeft)).toBeCloseTo(restoredOffset, 6);
    });

    it('clamps to 0 and maxScrollLeft cleanly', () => {
      expect(anchorDayOffset({ pointerOffsetX: 100, scrollLeft: 0, fixedColsWidth, dayWidth: 28 })).toBe(0);
      expect(anchoredScrollLeft({ anchorDayOffset: 0, pointerOffsetX: 900, fixedColsWidth, dayWidth: 28 })).toBe(0);
      expect(
        anchoredScrollLeft({
          anchorDayOffset: 100,
          pointerOffsetX: 100,
          fixedColsWidth,
          dayWidth: 28,
          maxScrollLeft: 1200,
        }),
      ).toBe(1200);
      expect(
        anchoredScrollLeft({
          anchorDayOffset: 10,
          pointerOffsetX: 100,
          fixedColsWidth,
          dayWidth: 28,
          maxScrollLeft: -50,
        }),
      ).toBe(0);
      expect(
        anchoredScrollLeft({
          anchorDayOffset: 10,
          pointerOffsetX: 100,
          fixedColsWidth,
          dayWidth: 28,
          maxScrollLeft: Number.POSITIVE_INFINITY,
        }),
      ).toBe(680);
      expect(
        anchoredScrollLeft({
          anchorDayOffset: 10,
          pointerOffsetX: 100,
          fixedColsWidth,
          dayWidth: 28,
          maxScrollLeft: Number.NEGATIVE_INFINITY,
        }),
      ).toBe(680);
      expect(
        anchoredScrollLeft({
          anchorDayOffset: 10,
          pointerOffsetX: 100,
          fixedColsWidth,
          dayWidth: 28,
          maxScrollLeft: Number.NaN,
        }),
      ).toBe(680);
    });
  });

  describe('scrollLeftForToday', () => {
    it('returns null when today is outside the charted range (after chartEnd or before chartStart)', () => {
      const afterEnd = createTimelineGeometry({
        chartStart: d('2026-01-01'),
        totalDays: 30,
        dayWidth: 28,
        timeScale: 'day',
        fixedColsWidth: 500,
        today,
      });
      expect(afterEnd.scrollLeftForToday(1280)).toBeNull();

      const beforeStart = createTimelineGeometry({
        chartStart: d('2026-12-01'),
        totalDays: 30,
        dayWidth: 28,
        timeScale: 'day',
        fixedColsWidth: 500,
        today,
      });
      expect(beforeStart.scrollLeftForToday(1280)).toBeNull();
    });

    it('returns 0 when today is already comfortably visible at scrollLeft = 0 (<= 0.85 threshold)', () => {
      // today = Nov 13, chartStart = Nov 1 (dayOffset = 12, lineLeft = 12*28 + 14 = 350px)
      // visibleTimelineWidth = 1280 - 500 = 780px; 350 <= 780 * 0.85 (663) -> 0
      const geom = createTimelineGeometry({
        chartStart: d('2026-11-01'),
        totalDays: 60,
        dayWidth: 28,
        timeScale: 'day',
        fixedColsWidth: 500,
        today,
      });
      expect(geom.scrollLeftForToday(1280, geom.contentWidth - 1280)).toBe(0);

      // Threshold boundary: visibleTimelineWidth = 100 -> 85px is <= 85 (0), 86px scrolls
      const exactBoundary = createTimelineGeometry({
        chartStart: d('2026-11-10'),
        totalDays: 30,
        dayWidth: 20,
        timeScale: 'day',
        fixedColsWidth: 500,
        today,
      });
      // dayOffset = 3 -> lineLeft = 3*20 + 10 = 70px; viewportWidth = 583 -> visible = 83px -> 0.85*83 = 70.55 >= 70 -> 0
      expect(exactBoundary.scrollLeftForToday(583)).toBe(0);
      // viewportWidth = 582 -> visible = 82px -> 0.85*82 = 69.7 < 70 -> scrolls (> 0)
      expect(exactBoundary.scrollLeftForToday(582)).toBeGreaterThan(0);
    });

    it('scrolls today ~25% into the visible timeline pane when chartStart is far in the past', () => {
      // chartStart = Sep 1 -> today (Nov 13) is 73 days in -> lineLeft = 73 * 28 + 14 = 2058px
      // visibleTimelineWidth = 1280 - 500 = 780px; leadPx = Math.round(780 * 0.25) = 195px
      const geom = createTimelineGeometry({
        chartStart: d('2026-09-01'),
        totalDays: 120,
        dayWidth: 28,
        timeScale: 'day',
        fixedColsWidth: 500,
        today,
      });
      expect(geom.scrollLeftForToday(1280, geom.contentWidth - 1280)).toBe(2058 - 195);
    });

    it('positions today inside [frozenColsWidth, viewportWidth] when optional columns are unfrozen or viewport <= fixedColsWidth', () => {
      // fixedColsWidth = 1232, frozenColsWidth = 420, viewportWidth = 1280
      // chartStart = Nov 1 -> today (Nov 13) lineLeft = 350px; day 0 is at 1232 so at scrollLeft = 0 today is at 1582 (> 1280)
      const unfrozen = createTimelineGeometry({
        chartStart: d('2026-11-01'),
        totalDays: 60,
        dayWidth: 28,
        timeScale: 'day',
        fixedColsWidth: 1232,
        today,
      });
      const scrollUnfrozen = unfrozen.scrollLeftForToday(1280, undefined, 420);
      expect(scrollUnfrozen).not.toBeNull();
      const viewportXUnfrozen = 1232 + 350 - (scrollUnfrozen ?? 0);
      expect(viewportXUnfrozen).toBe(420 + Math.round((1280 - 420) * 0.25));

      // Narrow viewport <= fixedColsWidth with all columns frozen (or frozenColsWidth omitted) -> today lands at 0.75 * viewportWidth
      const narrow = createTimelineGeometry({
        chartStart: d('2026-10-01'),
        totalDays: 90,
        dayWidth: 28,
        timeScale: 'day',
        fixedColsWidth: 800,
        today,
      });
      const scrollNarrow = narrow.scrollLeftForToday(600);
      expect(scrollNarrow).not.toBeNull();
      const lineLeftNarrow = 43 * 28 + 14;
      const viewportXNarrow = 800 + lineLeftNarrow - (scrollNarrow ?? 0);
      expect(viewportXNarrow).toBe(Math.round(600 * 0.75));
      expect(viewportXNarrow).toBeGreaterThan(0);
      expect(viewportXNarrow).toBeLessThan(600);

      // Zero/non-finite viewportWidth fallback
      expect(narrow.scrollLeftForToday(0)).toBe(lineLeftNarrow - 56);
    });

    it('clamps to maxScrollLeft (including negative and NaN maxScrollLeft)', () => {
      // chartStart = Sep 1, totalDays = 76 -> Nov 16 end, today = Nov 13 (offset 73)
      // contentWidth = 500 + 76*28 = 2628, maxScrollLeft = 2628 - 1280 = 1348 < 2058 - 195
      const geom = createTimelineGeometry({
        chartStart: d('2026-09-01'),
        totalDays: 76,
        dayWidth: 28,
        timeScale: 'day',
        fixedColsWidth: 500,
        today,
      });
      expect(geom.scrollLeftForToday(1280, geom.contentWidth - 1280)).toBe(1348);
      expect(geom.scrollLeftForToday(1280, -50)).toBe(0);
      expect(geom.scrollLeftForToday(1280, Number.NaN)).toBe(2058 - 195);
    });
  });
});
