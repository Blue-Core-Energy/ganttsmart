import { describe, expect, it } from 'vitest';
import {
  BAR_HEIGHT,
  CELL_HIT_PAD,
  computeLayoutDensity,
  computeTaskIndent,
  DEFAULT_ROW_DENSITY,
  INDENT_PER_DEPTH,
  MILESTONE_ROW_HEIGHT,
  ROW_HEIGHT,
} from './ganttLayout';

describe('ganttLayout - computeTaskIndent', () => {
  it('returns 0 for zero or negative depth', () => {
    expect(computeTaskIndent(0)).toBe(0);
    expect(computeTaskIndent(-1)).toBe(0);
  });

  it('scales linearly by INDENT_PER_DEPTH (18px)', () => {
    expect(INDENT_PER_DEPTH).toBe(18);
    expect(computeTaskIndent(1)).toBe(18);
    expect(computeTaskIndent(2)).toBe(36);
    expect(computeTaskIndent(3)).toBe(54);
    expect(computeTaskIndent(5)).toBe(90);
    expect(computeTaskIndent(7)).toBe(126);
    expect(computeTaskIndent(10)).toBe(180);
  });
});

describe('ganttLayout - computeLayoutDensity', () => {
  it('exports Option B Standard baseline constants as SSR/default fallbacks', () => {
    expect(ROW_HEIGHT).toBe(36);
    expect(BAR_HEIGHT).toBe(24);
    expect(MILESTONE_ROW_HEIGHT).toBe(38);
    expect(CELL_HIT_PAD).toBe(7.5);
    expect(DEFAULT_ROW_DENSITY).toEqual({
      rowHeight: 36,
      milestoneRowHeight: 38,
      barHeight: 24,
      cellHitPad: 7.5,
      milestoneLaneTops: [2, 20],
    });
  });

  it('returns Compact density for viewportHeight <= 780', () => {
    const compact = {
      rowHeight: 32,
      milestoneRowHeight: 36,
      barHeight: 20,
      cellHitPad: 5.5,
      milestoneLaneTops: [2, 18] as const,
    };
    expect(computeLayoutDensity(600)).toEqual(compact);
    expect(computeLayoutDensity(768)).toEqual(compact);
    expect(computeLayoutDensity(780)).toEqual(compact);
    expect(computeLayoutDensity(600)).toBe(computeLayoutDensity(780));
  });

  it('returns Standard Option B density for 781 <= viewportHeight <= 1199', () => {
    expect(computeLayoutDensity(781)).toEqual(DEFAULT_ROW_DENSITY);
    expect(computeLayoutDensity(900)).toEqual(DEFAULT_ROW_DENSITY);
    expect(computeLayoutDensity(1080)).toEqual(DEFAULT_ROW_DENSITY);
    expect(computeLayoutDensity(1199)).toEqual(DEFAULT_ROW_DENSITY);
    expect(computeLayoutDensity(781)).toBe(computeLayoutDensity(1199));
  });

  it('returns Comfortable density for viewportHeight >= 1200', () => {
    const comfortable = {
      rowHeight: 40,
      milestoneRowHeight: 40,
      barHeight: 26,
      cellHitPad: 9.5,
      milestoneLaneTops: [3, 21] as const,
    };
    expect(computeLayoutDensity(1200)).toEqual(comfortable);
    expect(computeLayoutDensity(1440)).toEqual(comfortable);
    expect(computeLayoutDensity(2160)).toEqual(comfortable);
    expect(computeLayoutDensity(1200)).toBe(computeLayoutDensity(2160));
  });

  it('falls back to Standard density for invalid or non-positive viewport heights', () => {
    expect(computeLayoutDensity(0)).toBe(DEFAULT_ROW_DENSITY);
    expect(computeLayoutDensity(-100)).toBe(DEFAULT_ROW_DENSITY);
    expect(computeLayoutDensity(Number.NaN)).toBe(DEFAULT_ROW_DENSITY);
    expect(computeLayoutDensity(Number.POSITIVE_INFINITY)).toBe(DEFAULT_ROW_DENSITY);
  });

  it('preserves >= 24px hit targets, >= 12px row/bar gutter, and non-overlapping milestone lanes across all tiers', () => {
    for (const h of [720, 900, 1440]) {
      const d = computeLayoutDensity(h);
      expect(20 + 2 * d.cellHitPad).toBeGreaterThanOrEqual(24);
      expect(d.rowHeight - d.barHeight).toBeGreaterThanOrEqual(12);
      expect(d.milestoneLaneTops[1]).toBeGreaterThanOrEqual(d.milestoneLaneTops[0] + 16);
      expect(d.milestoneLaneTops[1] + 16).toBeLessThanOrEqual(d.milestoneRowHeight);
    }
  });
});
