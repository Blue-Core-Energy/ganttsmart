import { describe, expect, it, vi } from 'vitest';
import {
  clampDayWidth,
  dayWidthStorageKey,
  DEFAULT_DAY_WIDTH,
  DEFAULT_INITIATIVE_DAY_WIDTH,
  defaultDayWidthForScope,
  deriveTimeScale,
  loadDayWidthForScope,
  MAX_DAY_WIDTH,
  MIN_DAY_WIDTH,
  normalizeWheelDelta,
  saveDayWidthForScope,
  wheelZoomFactor,
  ZOOM_STEP,
  zoomDayWidth,
} from './timelineZoom';

describe('clampDayWidth', () => {
  it('keeps the zoom inside the supported range', () => {
    expect(clampDayWidth(0.1)).toBe(MIN_DAY_WIDTH);
    expect(clampDayWidth(1)).toBe(1);
    expect(clampDayWidth(1000)).toBe(MAX_DAY_WIDTH);
    expect(clampDayWidth(28)).toBe(28);
  });

  it('falls back to the default for a broken value', () => {
    expect(clampDayWidth(Number.NaN)).toBe(DEFAULT_DAY_WIDTH);
    expect(clampDayWidth(Number.POSITIVE_INFINITY)).toBe(DEFAULT_DAY_WIDTH);
  });
});

describe('zoomDayWidth', () => {
  it('scales multiplicatively, so each press feels the same at any zoom', () => {
    expect(zoomDayWidth(20, ZOOM_STEP)).toBe(25);
    expect(zoomDayWidth(25, 1 / ZOOM_STEP)).toBe(20);
  });

  it('stops at the ends of the range instead of overshooting', () => {
    expect(zoomDayWidth(MAX_DAY_WIDTH, 2)).toBe(MAX_DAY_WIDTH);
    expect(zoomDayWidth(MIN_DAY_WIDTH, 0.5)).toBe(MIN_DAY_WIDTH);
  });

  it('ignores a nonsense factor', () => {
    expect(zoomDayWidth(28, 0)).toBe(28);
    expect(zoomDayWidth(28, -1)).toBe(28);
    expect(zoomDayWidth(28, Number.NaN)).toBe(28);
  });

  it('can reach both ends of the range by repeated steps', () => {
    let w = DEFAULT_DAY_WIDTH;
    for (let i = 0; i < 50; i++) w = zoomDayWidth(w, ZOOM_STEP);
    expect(w).toBe(MAX_DAY_WIDTH);
    for (let i = 0; i < 50; i++) w = zoomDayWidth(w, 1 / ZOOM_STEP);
    expect(w).toBe(MIN_DAY_WIDTH);
  });
});

describe('deriveTimeScale', () => {
  it('picks the granularity that fits the zoom level', () => {
    expect(deriveTimeScale(MAX_DAY_WIDTH)).toBe('day');
    expect(deriveTimeScale(28)).toBe('day');
    expect(deriveTimeScale(16)).toBe('day');
    expect(deriveTimeScale(15.9)).toBe('week');
    expect(deriveTimeScale(7)).toBe('week');
    expect(deriveTimeScale(6)).toBe('week');
    expect(deriveTimeScale(5.9)).toBe('month');
    expect(deriveTimeScale(2)).toBe('month');
    expect(deriveTimeScale(1.9)).toBe('quarter');
    expect(deriveTimeScale(MIN_DAY_WIDTH)).toBe('quarter');
  });

  it('matches the scales the old day/week/month buttons produced', () => {
    // The buttons multiplied a 28px base by 1, 0.25 and 0.125
    expect(deriveTimeScale(28)).toBe('day');
    expect(deriveTimeScale(28 * 0.25)).toBe('week');
    expect(deriveTimeScale(28 * 0.125)).toBe('month');
  });

  it('never leaves a gap between zoom and granularity', () => {
    for (let w = MIN_DAY_WIDTH; w <= MAX_DAY_WIDTH; w += 0.5) {
      expect(['day', 'week', 'month', 'quarter']).toContain(deriveTimeScale(w));
    }
  });
});

describe('wheelZoomFactor', () => {
  it('zooms in scrolling up and out scrolling down', () => {
    expect(wheelZoomFactor(-50)).toBeGreaterThan(1);
    expect(wheelZoomFactor(50)).toBeLessThan(1);
    expect(wheelZoomFactor(0)).toBe(1);
  });

  it('clamps a coarse mouse wheel to one step at most', () => {
    expect(wheelZoomFactor(-1000)).toBe(2);
    expect(wheelZoomFactor(1000)).toBe(0.5);
  });

  it('normalizes line and page deltas so every device zooms comparably', () => {
    // 3 lines ≈ 48px, 1 page ≈ 400px
    expect(wheelZoomFactor(3, 1)).toBeCloseTo(wheelZoomFactor(48, 0), 6);
    expect(wheelZoomFactor(1, 2)).toBeCloseTo(wheelZoomFactor(400, 0), 6);
  });
});

describe('normalizeWheelDelta', () => {
  it('converts pixel, line, and page deltaMode values cleanly', () => {
    expect(normalizeWheelDelta(0, 0)).toBe(0);
    expect(normalizeWheelDelta(120, 0)).toBe(120);
    expect(normalizeWheelDelta(3, 1)).toBe(48);
    expect(normalizeWheelDelta(-1, 2)).toBe(-400);
    expect(normalizeWheelDelta(Number.NaN, 0)).toBe(0);
  });
});

describe('scope-specific dayWidth persistence', () => {
  it('uses separate storage keys and defaults for project vs initiative/workspace scopes', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });

    try {
      expect(defaultDayWidthForScope('project')).toBe(DEFAULT_DAY_WIDTH);
      expect(defaultDayWidthForScope('initiative')).toBe(DEFAULT_INITIATIVE_DAY_WIDTH);
      expect(defaultDayWidthForScope('workspace')).toBe(DEFAULT_INITIATIVE_DAY_WIDTH);
      expect(dayWidthStorageKey('project')).toBe('gantt_day_width');
      expect(dayWidthStorageKey('initiative')).toBe('gantt_day_width_initiative');

      expect(loadDayWidthForScope('project')).toBe(DEFAULT_DAY_WIDTH);
      expect(loadDayWidthForScope('initiative')).toBe(DEFAULT_INITIATIVE_DAY_WIDTH);

      saveDayWidthForScope('project', 40);
      saveDayWidthForScope('initiative', 5);
      expect(loadDayWidthForScope('project')).toBe(40);
      expect(loadDayWidthForScope('initiative')).toBe(5);
      expect(loadDayWidthForScope('workspace')).toBe(5);

      // Invalid, out-of-range, and non-finite values clamp or fall back cleanly
      store.set('gantt_day_width', 'not-a-number');
      expect(loadDayWidthForScope('project')).toBe(DEFAULT_DAY_WIDTH);
      store.set('gantt_day_width', '-5');
      expect(loadDayWidthForScope('project')).toBe(DEFAULT_DAY_WIDTH);
      store.set('gantt_day_width', '0.1');
      expect(loadDayWidthForScope('project')).toBe(MIN_DAY_WIDTH);
      store.set('gantt_day_width', '9999');
      expect(loadDayWidthForScope('project')).toBe(MAX_DAY_WIDTH);

      // Throwing localStorage does not crash
      vi.stubGlobal('localStorage', {
        getItem: () => {
          throw new Error('SecurityError');
        },
        setItem: () => {
          throw new Error('QuotaExceededError');
        },
      });
      expect(loadDayWidthForScope('project')).toBe(DEFAULT_DAY_WIDTH);
      expect(() => {
        saveDayWidthForScope('project', 30);
      }).not.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
