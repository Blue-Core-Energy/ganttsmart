import { describe, expect, it } from 'vitest';
import { computeExportPixelRatio } from './export';

describe('computeExportPixelRatio', () => {
  it('returns 2 for normal chart dimensions', () => {
    expect(computeExportPixelRatio(1600, 900)).toBe(2);
  });

  it('clamps pixelRatio below 2 for wide multi-year timelines within MAX_CANVAS_DIM', () => {
    const ratio = computeExportPixelRatio(12_000, 4_000);
    expect(ratio).toBeGreaterThanOrEqual(0.5);
    expect(ratio).toBeLessThan(2);
  });

  it('throws an actionable error when dimensions exceed MAX_CANVAS_DIM', () => {
    expect(() => computeExportPixelRatio(20_000, 1_000)).toThrow(/Zoom out to Month or Quarter/);
  });
});
