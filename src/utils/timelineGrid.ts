import type { CSSProperties } from 'react';
import type { TimeScale } from '@/types';

const LINE_COLOR = 'color-mix(in srgb, var(--color-border-primary) 30%, transparent)';
const WEEKEND_COLOR = 'color-mix(in srgb, var(--color-bg-hover) 30%, transparent)';

/** CSS repeating-linear-gradient background for day/week timeline cells (avoids per-day DOM nodes). */
export function timelineGridBackgroundStyle(
  chartStart: Date,
  dayWidth: number,
  timeScale: TimeScale,
): CSSProperties | undefined {
  if (timeScale === 'day') {
    const satOffsetPx = ((6 - chartStart.getDay() + 7) % 7) * dayWidth;
    const lineStop = Math.max(0, dayWidth - 1);
    return {
      backgroundImage: `repeating-linear-gradient(to right, transparent 0, transparent ${String(lineStop)}px, ${LINE_COLOR} ${String(lineStop)}px, ${LINE_COLOR} ${String(dayWidth)}px), repeating-linear-gradient(to right, ${WEEKEND_COLOR} 0, ${WEEKEND_COLOR} ${String(2 * dayWidth)}px, transparent ${String(2 * dayWidth)}px, transparent ${String(7 * dayWidth)}px)`,
      backgroundSize: `${String(dayWidth)}px 100%, ${String(7 * dayWidth)}px 100%`,
      backgroundPosition: `0 0, ${String(satOffsetPx)}px 0`,
    };
  }
  if (timeScale === 'week') {
    const weekWidth = 7 * dayWidth;
    const monOffsetPx = ((1 - chartStart.getDay() + 7) % 7) * dayWidth;
    const lineStop = Math.max(0, weekWidth - 1);
    return {
      backgroundImage: `repeating-linear-gradient(to right, transparent 0, transparent ${String(lineStop)}px, ${LINE_COLOR} ${String(lineStop)}px, ${LINE_COLOR} ${String(weekWidth)}px)`,
      backgroundSize: `${String(weekWidth)}px 100%`,
      backgroundPosition: `${String(monOffsetPx)}px 0`,
    };
  }
  return undefined;
}
