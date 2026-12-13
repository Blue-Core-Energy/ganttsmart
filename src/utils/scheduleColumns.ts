import type { Filters } from '@/types';
import type { SortRule } from '@/utils/tasks';

export type ColumnKey =
  | 'task'
  | 'assignee'
  | 'status'
  | 'start'
  | 'due'
  | 'duration'
  | 'priority'
  | 'progress'
  | 'blockedBy'
  | 'blocks'
  | 'id';

export interface ColumnDef {
  key: ColumnKey;
  /** Header label */
  label: string;
  /** Longer name for the column picker, where there is room */
  pickerLabel?: string;
  defaultWidth: number;
  minWidth: number;
  /** The task column identifies the row, so it can't be hidden */
  required?: boolean;
}

/** Canonical left-to-right order. Showing or hiding a column never reorders the rest. */
export const COLUMN_DEFS: ColumnDef[] = [
  { key: 'id', label: 'ID', pickerLabel: 'Issue ID', defaultWidth: 80, minWidth: 70 },
  { key: 'task', label: 'Issue', defaultWidth: 220, minWidth: 160, required: true },
  { key: 'assignee', label: 'Assignee', defaultWidth: 128, minWidth: 90 },
  { key: 'status', label: 'Status', defaultWidth: 128, minWidth: 90 },
  { key: 'start', label: 'Start', pickerLabel: 'Start date', defaultWidth: 112, minWidth: 70 },
  { key: 'due', label: 'Due', pickerLabel: 'Due date', defaultWidth: 112, minWidth: 70 },
  { key: 'duration', label: 'Duration', defaultWidth: 96, minWidth: 68 },
  { key: 'priority', label: 'Priority', defaultWidth: 96, minWidth: 80 },
  { key: 'progress', label: 'Sub-issues', pickerLabel: 'Sub-issue progress', defaultWidth: 96, minWidth: 70 },
  { key: 'blockedBy', label: 'Blocked by', defaultWidth: 140, minWidth: 100 },
  { key: 'blocks', label: 'Blocks', defaultWidth: 140, minWidth: 100 },
];

export const DEFAULT_VISIBLE_COLUMNS: ColumnKey[] = ['id', 'task', 'assignee', 'status', 'due'];

export type ColumnWidths = Record<ColumnKey, number>;

/** Upper bound for a single column, so a stale or hand-edited value can't bury the timeline */
export const MAX_COLUMN_WIDTH = 600;

export const DEFAULT_COLUMN_WIDTHS: ColumnWidths = Object.fromEntries(
  COLUMN_DEFS.map((c) => [c.key, c.defaultWidth]),
) as ColumnWidths;

// Per-person display preference. Last write wins across tabs.
const VISIBLE_KEY = 'gantt_columns';
const WIDTHS_KEY = 'gantt_column_widths';
const FREEZE_UP_TO_KEY = 'gantt_freeze_up_to';
// One-shot flag: the ID column became a default column, so saved selections from before
// that get it added once. Never re-added afterwards, so hiding it sticks.
const ID_MIGRATED_KEY = 'gantt_columns_id_added';

export type FreezeUpToSetting = ColumnKey | 'none' | null;

interface WidthMigration {
  flagKey: string;
  columns: readonly ColumnKey[];
  from: number;
  to: number;
}

/**
 * Ordered one-shot column width migrations.
 * Order is load-bearing: Start/Due must step 86 -> 104 -> 112 sequentially.
 */
const WIDTH_MIGRATIONS: readonly WidthMigration[] = [
  // Start/Due widened from 86px to 104px for multi-year dates.
  { flagKey: 'gantt_column_widths_start_due_104', columns: ['start', 'due'], from: 86, to: 104 },
  // Start/Due widened from 104px to 112px so italic ~Mmm DD, YYYY fits cleanly.
  { flagKey: 'gantt_column_widths_start_due_112', columns: ['start', 'due'], from: 104, to: 112 },
  // Duration widened from 80px to 96px so DURATION header fits without truncation.
  { flagKey: 'gantt_column_widths_duration_96', columns: ['duration'], from: 80, to: 96 },
  // ID widened from 96px to 120px to fit 12-char project/initiative slugIds.
  { flagKey: 'gantt_column_widths_id_120', columns: ['id'], from: 96, to: 120 },
  // ID narrowed back from 120px to 80px now that PROJ/INIT badges are hidden from ID cells (IT-276).
  { flagKey: 'gantt_column_widths_id_80', columns: ['id'], from: 120, to: 80 },
  // Task/Item column narrowed from 300px to 220px now that the reorder grip sits at the far left (IT-298).
  { flagKey: 'gantt_column_widths_task_220', columns: ['task'], from: 300, to: 220 },
];

const defByKey = new Map(COLUMN_DEFS.map((c) => [c.key, c]));

export function isValidColumnKey(key: unknown): key is ColumnKey {
  return typeof key === 'string' && defByKey.has(key as ColumnKey);
}

export function getColumnDef(key: ColumnKey): ColumnDef {
  const def = defByKey.get(key);
  if (!def) throw new Error(`Unknown column key: ${key}`);
  return def;
}

export function getColumnLabel(key: ColumnKey, isProjectScope = true): string {
  return key === 'task' && !isProjectScope ? 'Item' : getColumnDef(key).label;
}

/** Keep a selection valid: known keys only, deduplicated in caller order, required columns always present. */
export function normalizeVisibleColumns(keys: unknown): ColumnKey[] {
  if (!Array.isArray(keys)) return [...DEFAULT_VISIBLE_COLUMNS];
  const seen = new Set<ColumnKey>();
  const ordered: ColumnKey[] = [];
  for (const k of keys) {
    if (typeof k === 'string' && defByKey.has(k as ColumnKey) && !seen.has(k as ColumnKey)) {
      seen.add(k as ColumnKey);
      ordered.push(k as ColumnKey);
    }
  }
  for (const def of COLUMN_DEFS) {
    if (def.required && !seen.has(def.key)) {
      seen.add(def.key);
      ordered.unshift(def.key);
    }
  }
  // An empty or unusable stored value falls back to the defaults rather than
  // leaving someone with just the task column
  return ordered.length > 1 ? ordered : [...DEFAULT_VISIBLE_COLUMNS];
}

function markMigrated(key: string): void {
  try {
    localStorage.setItem(key, '1');
  } catch {
    // Storage that can be read but not written must not block returning migrated values
  }
}

export function loadVisibleColumns(): ColumnKey[] {
  try {
    const migrated = localStorage.getItem(ID_MIGRATED_KEY) === '1';
    // Set before anything else, so a fresh install never counts as needing the migration
    if (!migrated) markMigrated(ID_MIGRATED_KEY);
    const raw = localStorage.getItem(VISIBLE_KEY);
    if (!raw) return [...DEFAULT_VISIBLE_COLUMNS];
    const stored = normalizeVisibleColumns(JSON.parse(raw));
    if (migrated) return stored;
    const withId = normalizeVisibleColumns(stored.includes('id') ? stored : ['id', ...stored]);
    saveVisibleColumns(withId);
    return withId;
  } catch {
    return [...DEFAULT_VISIBLE_COLUMNS];
  }
}

export function saveVisibleColumns(keys: ColumnKey[]): void {
  try {
    localStorage.setItem(VISIBLE_KEY, JSON.stringify(normalizeVisibleColumns(keys)));
  } catch {
    // Storage unavailable (private mode, quota) — the session still works
  }
  // A selection saved on purpose is already past the migration
  markMigrated(ID_MIGRATED_KEY);
}

/** Merge stored widths over the defaults, dropping unknown keys and sub-minimum values. */
export function normalizeColumnWidths(widths: unknown): ColumnWidths {
  const merged = { ...DEFAULT_COLUMN_WIDTHS };
  if (widths && typeof widths === 'object') {
    for (const [key, value] of Object.entries(widths as Record<string, unknown>)) {
      const def = defByKey.get(key as ColumnKey);
      if (!def || typeof value !== 'number' || !Number.isFinite(value)) continue;
      merged[def.key] = Math.min(Math.max(value, def.minWidth), MAX_COLUMN_WIDTH);
    }
  }
  return merged;
}

export function loadColumnWidths(): ColumnWidths {
  try {
    const raw = localStorage.getItem(WIDTHS_KEY);
    if (!raw) return { ...DEFAULT_COLUMN_WIDTHS };
    const widths = normalizeColumnWidths(JSON.parse(raw));
    let dirty = false;
    for (const migration of WIDTH_MIGRATIONS) {
      if (localStorage.getItem(migration.flagKey) !== '1') {
        for (const col of migration.columns) {
          if (widths[col] === migration.from) {
            widths[col] = migration.to;
            dirty = true;
          }
        }
        markMigrated(migration.flagKey);
      }
    }
    if (dirty) saveColumnWidths(widths);
    return widths;
  } catch {
    return { ...DEFAULT_COLUMN_WIDTHS };
  }
}

export function saveColumnWidths(widths: ColumnWidths): void {
  try {
    localStorage.setItem(WIDTHS_KEY, JSON.stringify(normalizeColumnWidths(widths)));
  } catch {
    // Storage unavailable — widths just won't persist
  }
  // Widths saved deliberately on a fresh install are already past all width migrations
  for (const migration of WIDTH_MIGRATIONS) {
    markMigrated(migration.flagKey);
  }
}

export function loadFreezeUpTo(): FreezeUpToSetting {
  try {
    const raw = localStorage.getItem(FREEZE_UP_TO_KEY);
    if (!raw) return null;
    if (raw === 'none') return 'none';
    if (defByKey.has(raw as ColumnKey)) return raw as ColumnKey;
    return null;
  } catch {
    return null;
  }
}

export function saveFreezeUpTo(value: FreezeUpToSetting): void {
  try {
    if (value === null) {
      localStorage.removeItem(FREEZE_UP_TO_KEY);
    } else if (value === 'none' || defByKey.has(value)) {
      localStorage.setItem(FREEZE_UP_TO_KEY, value);
    } else {
      localStorage.removeItem(FREEZE_UP_TO_KEY);
    }
  } catch {
    // Storage unavailable — preference just won't persist
  }
}

/** Total width of the pinned columns to the left of the timeline */
export function totalColumnWidth(visible: ColumnKey[], widths: ColumnWidths): number {
  return visible.reduce((sum, key) => sum + widths[key], 0);
}

/**
 * Reconciles active filters when schedule columns are hidden or shown.
 * When a column is hidden:
 * - 'assignee' hidden -> clears filters.assignee
 * - 'status' hidden -> clears filters.status (showCompleted remains editable via FilterBar)
 * - BOTH 'start' and 'due' hidden -> clears filters.dateFrom and filters.dateTo
 */
export function reconcileFiltersWithVisibleColumns(
  filters: Filters,
  visibleColumns: ColumnKey[],
): { nextFilters: Filters; changed: boolean } {
  let changed = false;
  const next = { ...filters };

  if (!visibleColumns.includes('assignee') && next.assignee) {
    next.assignee = '';
    changed = true;
  }
  if (!visibleColumns.includes('status')) {
    if (next.status) {
      next.status = '';
      changed = true;
    }
  }
  if (!visibleColumns.includes('start') && !visibleColumns.includes('due')) {
    if (next.dateFrom || next.dateTo) {
      next.dateFrom = '';
      next.dateTo = '';
      changed = true;
    }
  }

  return { nextFilters: next, changed };
}

/**
 * Prunes any sort rules whose column is no longer in `visibleColumns`.
 */
export function reconcileSortWithVisibleColumns(
  sortRules: readonly SortRule[],
  visibleColumns: readonly ColumnKey[],
): { nextSortRules: SortRule[]; changed: boolean } {
  if (sortRules.length === 0) return { nextSortRules: [], changed: false };
  const visibleSet = new Set(visibleColumns);
  const nextSortRules = sortRules.filter((r) => visibleSet.has(r.key));
  return {
    nextSortRules,
    changed: nextSortRules.length !== sortRules.length,
  };
}

/**
 * Maximum fraction of viewport/container width that frozen columns may consume before
 * falling back to freezing only up to the primary task column.
 */
export const MAX_FROZEN_WIDTH_RATIO = 0.65;

export interface StickyColumnOffsets {
  /** Sticky left offset in pixels, or undefined if the column is not sticky */
  offsets: Partial<Record<ColumnKey, number>>;
  /** The rightmost column that is frozen, or null when all columns are unfrozen */
  lastFrozenKey: ColumnKey | null;
  /** Whether the freeze is limited to the primary task column (plus any columns before it) */
  onlyTaskFrozen: boolean;
}

/** Cumulative width of visible columns from index 0 through `targetColumn` inclusive. */
export function getFrozenWidthUpTo(
  targetColumn: ColumnKey,
  visibleColumns: ColumnKey[],
  colWidths: ColumnWidths,
): number {
  const idx = visibleColumns.indexOf(targetColumn);
  if (idx < 0) return 0;
  let width = 0;
  for (let i = 0; i <= idx; i++) {
    const key = visibleColumns[i];
    if (key) width += colWidths[key];
  }
  return width;
}

/** True when freezing up to `targetColumn` would exceed MAX_FROZEN_WIDTH_RATIO of the viewport. */
export function exceedsMaxFrozenWidth(
  targetColumn: ColumnKey,
  visibleColumns: ColumnKey[],
  colWidths: ColumnWidths,
  viewportWidth?: number,
): boolean {
  if (!viewportWidth || viewportWidth <= 0) return false;
  return getFrozenWidthUpTo(targetColumn, visibleColumns, colWidths) > viewportWidth * MAX_FROZEN_WIDTH_RATIO;
}

/**
 * Computes sticky `left` offsets for schedule columns.
 * When `freezeUpTo === 'none'`, no columns are frozen.
 * When `freezeUpTo` is a ColumnKey, freezes columns from index 0 up to that column
 * (walking backward through COLUMN_DEFS if it was hidden), clamped downward so
 * cumulative frozen width never exceeds MAX_FROZEN_WIDTH_RATIO of `viewportWidth`.
 * When `freezeUpTo` is null/undefined (auto):
 * - When the columns don't crowd the timeline, all visible columns are pinned with cumulative left offsets.
 * - Otherwise only the columns up to and including 'task' are pinned (with 'id' if it fits), so the timeline stays reachable.
 */
export function computeStickyColumnOffsets(
  visibleColumns: ColumnKey[],
  colWidths: ColumnWidths,
  options?: { viewportWidth?: number; freezeUpTo?: FreezeUpToSetting },
): StickyColumnOffsets {
  const freezeUpTo = options?.freezeUpTo ?? null;
  if (freezeUpTo === 'none') {
    return { offsets: {}, lastFrozenKey: null, onlyTaskFrozen: false };
  }

  const frozenLimit = options?.viewportWidth ? options.viewportWidth * MAX_FROZEN_WIDTH_RATIO : Infinity;
  const offsets: Partial<Record<ColumnKey, number>> = {};

  if (freezeUpTo === null && totalColumnWidth(visibleColumns, colWidths) > frozenLimit) {
    const taskIndex = visibleColumns.indexOf('task');
    if (taskIndex >= 0) {
      const leading = visibleColumns.slice(0, taskIndex + 1);
      if (taskIndex === 0 || totalColumnWidth(leading, colWidths) > frozenLimit) {
        offsets.task = 0;
      } else {
        let left = 0;
        for (const key of leading) {
          offsets[key] = left;
          left += colWidths[key];
        }
      }
    }
    return { offsets, lastFrozenKey: 'task', onlyTaskFrozen: true };
  }

  let targetIdx = visibleColumns.length - 1;
  if (freezeUpTo !== null) {
    targetIdx = visibleColumns.indexOf(freezeUpTo);
    if (targetIdx === -1) {
      for (let i = COLUMN_DEFS.findIndex((c) => c.key === freezeUpTo) - 1; i >= 0; i--) {
        const candidate = COLUMN_DEFS[i]?.key;
        const vIdx = candidate ? visibleColumns.indexOf(candidate) : -1;
        if (vIdx !== -1) {
          targetIdx = vIdx;
          break;
        }
      }
    }
    if (targetIdx < 0) {
      return { offsets: {}, lastFrozenKey: null, onlyTaskFrozen: false };
    }
  }

  let currentLeft = 0;
  let lastFrozenKey: ColumnKey | null = freezeUpTo === null ? (visibleColumns[0] ?? 'task') : null;
  for (let i = 0; i <= targetIdx; i++) {
    const key = visibleColumns[i];
    if (!key) continue;
    const width = colWidths[key];
    if (freezeUpTo !== null && currentLeft + width > frozenLimit) break;
    offsets[key] = currentLeft;
    lastFrozenKey = key;
    currentLeft += width;
  }

  return { offsets, lastFrozenKey, onlyTaskFrozen: false };
}
