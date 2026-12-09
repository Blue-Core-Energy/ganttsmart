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
      backgroundImage: `repeating-linear-gradient(to right, transparent 0, transparent ${lineStop}px, ${LINE_COLOR} ${lineStop}px, ${LINE_COLOR} ${dayWidth}px), repeating-linear-gradient(to right, ${WEEKEND_COLOR} 0, ${WEEKEND_COLOR} ${2 * dayWidth}px, transparent ${2 * dayWidth}px, transparent ${7 * dayWidth}px)`,
      backgroundSize: `${dayWidth}px 100%, ${7 * dayWidth}px 100%`,
      backgroundPosition: `0 0, ${satOffsetPx}px 0`,
    };
  }
  if (timeScale === 'week') {
    const weekWidth = 7 * dayWidth;
    const monOffsetPx = ((1 - chartStart.getDay() + 7) % 7) * dayWidth;
    const lineStop = Math.max(0, weekWidth - 1);
    return {
      backgroundImage: `repeating-linear-gradient(to right, transparent 0, transparent ${lineStop}px, ${LINE_COLOR} ${lineStop}px, ${LINE_COLOR} ${weekWidth}px)`,
      backgroundSize: `${weekWidth}px 100%`,
      backgroundPosition: `${monOffsetPx}px 0`,
    };
  }
  return undefined;
}
