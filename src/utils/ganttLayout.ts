/**
 * Quantized viewport-height density configuration for schedule rows, bars, and milestone tracks.
 * Using discrete tiers avoids sub-pixel jitter and prevents re-renders on 1px window resizes.
 */
export interface RowDensity {
  /** Total row height in px, including 1px bottom border (even integer for clean half-offsets). */
  readonly rowHeight: number;
  /** Pinned milestone header / project-group row height in px. */
  readonly milestoneRowHeight: number;
  /** Task bar height in px (leaves >= 12px vertical gutter: rowHeight - barHeight >= 12). */
  readonly barHeight: number;
  /** Vertical hit-pad for inline menu triggers: keeps target >= 24px without expanding rowHeight. */
  readonly cellHitPad: number;
  /** 2-lane milestone top offsets [lane0Top, lane1Top] within milestoneRowHeight. */
  readonly milestoneLaneTops: readonly [number, number];
}

/** Default SSR/fallback height of every schedule row, in px (including its 1px bottom border) */
export const ROW_HEIGHT = 36;

/** Default SSR/fallback height of the pinned milestone row, in px */
export const MILESTONE_ROW_HEIGHT = 38;

/** Default SSR/fallback height of a task bar on the timeline, in px */
export const BAR_HEIGHT = 24;

/** Horizontal indent per sub-issue nesting level in the Issue column, in px */
export const INDENT_PER_DEPTH = 18;

/**
 * Calculates horizontal padding in px for the task cell based on hierarchy depth.
 */
export function computeTaskIndent(depth: number): number {
  if (depth <= 0) return 0;
  return depth * INDENT_PER_DEPTH;
}

/** Height of the `sm` avatar (see `utils/avatar.tsx`), the tallest control in the status and assignee cells */
const CELL_CONTROL_HEIGHT = 20;

/**
 * Default vertical padding that stretches a menu-opening cell to the full row, so the whole row height
 * is clickable. Pair it with an equal negative margin so the row height doesn't change.
 * The row's 1px bottom border is outside the content box, so it is subtracted first.
 */
export const CELL_HIT_PAD = (ROW_HEIGHT - 1 - CELL_CONTROL_HEIGHT) / 2;

const COMPACT_ROW_DENSITY: RowDensity = {
  rowHeight: 32,
  milestoneRowHeight: 36,
  barHeight: 20,
  cellHitPad: (32 - 1 - CELL_CONTROL_HEIGHT) / 2,
  milestoneLaneTops: [2, 18],
};

/** Standard Option B baseline (900–1080px viewports) and SSR/test fallback. */
export const DEFAULT_ROW_DENSITY: RowDensity = {
  rowHeight: ROW_HEIGHT,
  milestoneRowHeight: MILESTONE_ROW_HEIGHT,
  barHeight: BAR_HEIGHT,
  cellHitPad: CELL_HIT_PAD,
  milestoneLaneTops: [2, 20],
};

const COMFORTABLE_ROW_DENSITY: RowDensity = {
  rowHeight: 40,
  milestoneRowHeight: 40,
  barHeight: 26,
  cellHitPad: (40 - 1 - CELL_CONTROL_HEIGHT) / 2,
  milestoneLaneTops: [3, 21],
};

/**
 * Resolve quantized `RowDensity` tier from viewport height:
 * - Compact (`<= 780px`): 32px row / 20px bar / 36px milestone row
 * - Standard (`781px–1199px`): 36px row / 24px bar / 38px milestone row
 * - Comfortable (`>= 1200px`): 40px row / 26px bar / 40px milestone row
 */
export function computeLayoutDensity(viewportHeight: number): RowDensity {
  if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) return DEFAULT_ROW_DENSITY;
  if (viewportHeight <= 780) return COMPACT_ROW_DENSITY;
  if (viewportHeight <= 1199) return DEFAULT_ROW_DENSITY;
  return COMFORTABLE_ROW_DENSITY;
}
