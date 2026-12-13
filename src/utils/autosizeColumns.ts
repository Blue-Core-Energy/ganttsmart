import type { DayOff, GanttRowItem } from '@/types';
import { countWorkdaysInclusive, daysBetween, formatDateCompact, parseIsoLocal } from '@/utils/date';
import { calendarFor } from '@/utils/daysOff';
import { computeTaskIndent } from '@/utils/ganttLayout';
import {
  getColumnDef,
  getColumnLabel,
  MAX_COLUMN_WIDTH,
  type ColumnKey,
  type ColumnWidths,
} from '@/utils/scheduleColumns';

export interface AutosizeColumnsOptions {
  rows: readonly GanttRowItem[];
  visibleColumns: readonly ColumnKey[];
  isProjectScope?: boolean | undefined;
  hasFilters?: boolean | undefined;
  hasExpandableRow?: boolean | undefined;
  multiYear?: boolean | undefined;
  today?: Date | undefined;
  daysOff?: readonly DayOff[] | undefined;
  depViolations?: ReadonlyMap<string, readonly string[]> | undefined;
  projectGroupNames?: readonly string[] | undefined;
  measureText?: ((text: string, font: string) => number) | undefined;
}

const SANS_FONT_FALLBACK = 'Inter, -apple-system, BlinkMacSystemFont, sans-serif';
const MONO_FONT_FALLBACK = "'JetBrains Mono', ui-monospace, monospace";

let cachedCanvasCtx: CanvasRenderingContext2D | null | undefined;

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (cachedCanvasCtx !== undefined) return cachedCanvasCtx;
  if (typeof document === 'undefined') {
    cachedCanvasCtx = null;
    return null;
  }
  try {
    const canvas = document.createElement('canvas');
    cachedCanvasCtx = canvas.getContext('2d');
  } catch {
    cachedCanvasCtx = null;
  }
  return cachedCanvasCtx;
}

function defaultMeasureText(text: string, font: string): number {
  if (!text) return 0;
  const ctx = getMeasureContext();
  if (ctx) {
    ctx.font = font;
    const measured = ctx.measureText(text).width;
    if (Number.isFinite(measured) && measured > 0) return measured;
  }
  const sizeMatch = font.match(/(\d+(?:\.\d+)?)px/);
  const px = sizeMatch ? Number(sizeMatch[1]) : 12;
  const isMono = font.includes('monospace') || font.includes('JetBrains');
  return text.length * px * (isMono ? 0.64 : 0.56);
}

/**
 * Compute the content-fitted width (in px, clamped to `[minWidth, MAX_COLUMN_WIDTH]`) for a single column
 * across all rows (including off-screen virtualized rows) and its header controls.
 */
export function computeAutosizeColumnWidth(col: ColumnKey, options: AutosizeColumnsOptions): number {
  const {
    rows,
    visibleColumns,
    isProjectScope = true,
    hasFilters = false,
    hasExpandableRow = false,
    multiYear = false,
    today = new Date(),
    daysOff,
    depViolations,
    projectGroupNames,
    measureText = defaultMeasureText,
  } = options;

  const def = getColumnDef(col);
  const sans =
    typeof document !== 'undefined'
      ? getComputedStyle(document.body).fontFamily || SANS_FONT_FALLBACK
      : SANS_FONT_FALLBACK;
  const mono = MONO_FONT_FALLBACK;

  const headerLabel = getColumnLabel(col, isProjectScope).toUpperCase();
  const isFirstCol = visibleColumns[0] === col;
  const hasFilterBtn = hasFilters && (col === 'assignee' || col === 'status' || col === 'start' || col === 'due');
  const headerIconsWidth = 18 + (isFirstCol ? 24 : 0) + (col === 'task' ? 24 : 0) + (hasFilterBtn ? 22 : 0);
  let maxWidth = 28 + measureText(headerLabel, `700 11px ${sans}`) + headerLabel.length * 0.8 + headerIconsWidth;

  const todayYear = today.getFullYear();
  const formatCompact = (iso: string) => {
    const d = parseIsoLocal(iso);
    return formatDateCompact(iso, multiYear || (!Number.isNaN(d.getTime()) && d.getFullYear() !== todayYear));
  };
  const showStatusDotInTask = !visibleColumns.includes('status');
  const firstColPad = isFirstCol ? 6 : 0;

  if (col === 'task' && projectGroupNames) {
    for (const name of projectGroupNames) {
      const w = 28 + 26 + measureText(name, `600 12px ${sans}`) + 32;
      if (w > maxWidth) maxWidth = w;
    }
  }

  for (const row of rows) {
    let cellWidth = 0;
    switch (col) {
      case 'id': {
        if (row.kind === 'issue' && row.id) {
          cellWidth = 28 + measureText(row.id, `400 11px ${mono}`) + 4;
        }
        break;
      }
      case 'task': {
        const indent = computeTaskIndent(row.depth);
        const gutterW = hasExpandableRow ? 22 : 0;
        const violationLookupKey = row.kind === 'issue' ? row.id : row.kind === 'project' ? row.projectId : null;
        const hasViolation = Boolean(violationLookupKey && (depViolations?.get(violationLookupKey)?.length ?? 0) > 0);
        const statusDotW = showStatusDotInTask ? 22 : 0;
        const renameBtnW = row.isUnscheduledExternal ? 0 : 26;
        cellWidth =
          28 +
          indent +
          gutterW +
          (hasViolation ? 16 : 0) +
          measureText(row.title, `500 13px ${sans}`) +
          renameBtnW +
          statusDotW +
          6;
        break;
      }
      case 'assignee': {
        if (row.assignee) {
          cellWidth = 24 + firstColPad + 28 + measureText(row.assignee, `400 11.5px ${sans}`) + 4;
        }
        break;
      }
      case 'status': {
        const healthDotW = row.kind === 'initiative' && row.health ? 16 : 0;
        cellWidth = 24 + firstColPad + 24 + measureText(row.status, `400 11.5px ${sans}`) + healthDotW + 4;
        break;
      }
      case 'start': {
        if (row.startDate) {
          const text = `${row.isStartImplicit ? '~' : ''}${formatCompact(row.startDate)}`;
          cellWidth = 24 + firstColPad + measureText(text, `400 11.5px ${mono}`) + 6;
        }
        break;
      }
      case 'due': {
        const hasRealDue =
          Boolean(row.due) && !row.isUnscheduled && !row.isDuePlaceholder && !row.isUnscheduledExternal;
        if (hasRealDue) {
          const text = `${row.isDueImplicit ? '~' : ''}${formatCompact(row.due)}`;
          cellWidth = 24 + firstColPad + measureText(text, `400 11.5px ${mono}`) + 6;
        }
        break;
      }
      case 'duration': {
        const hasRealDue =
          Boolean(row.due) && !row.isUnscheduled && !row.isDuePlaceholder && !row.isUnscheduledExternal;
        if (row.startDate && hasRealDue) {
          const startDate = parseIsoLocal(row.startDate);
          const dueDate = parseIsoLocal(row.due);
          const isIssue = row.kind === 'issue';
          const cal = isIssue && daysOff && daysOff.length > 0 ? calendarFor(daysOff, row.assignee) : undefined;
          const workdays = isIssue
            ? countWorkdaysInclusive(startDate, dueDate, cal)
            : daysBetween(startDate, dueDate) + 1;
          cellWidth = 24 + firstColPad + measureText(`${workdays}d`, `400 11.5px ${mono}`) + 4;
        }
        break;
      }
      case 'priority': {
        if (row.priority) {
          cellWidth = 24 + firstColPad + 35 + measureText(row.priority, `500 11px ${sans}`) + 4;
        }
        break;
      }
      case 'progress': {
        if (row.totalChildren > 0) {
          const label = `${row.completedChildren}/${row.totalChildren}`;
          cellWidth = 24 + firstColPad + 44 + measureText(label, `400 11px ${mono}`) + 4;
        }
        break;
      }
      case 'blockedBy':
      case 'blocks': {
        const ids =
          row.kind === 'issue' || row.kind === 'project' ? (col === 'blockedBy' ? row.blockedBy : row.blocks) : [];
        if (ids.length > 0) {
          const font = row.kind === 'project' ? `400 11.5px ${sans}` : `400 11.5px ${mono}`;
          cellWidth = 24 + firstColPad + measureText(ids.join(', '), font) + 6;
        }
        break;
      }
    }
    if (cellWidth > maxWidth) maxWidth = cellWidth;
  }

  return Math.min(Math.max(Math.ceil(maxWidth), def.minWidth), MAX_COLUMN_WIDTH);
}

/** Fit every column in `targets` to its content. */
export function computeAutosizeAllColumns(
  currentWidths: ColumnWidths,
  targets: readonly ColumnKey[],
  options: AutosizeColumnsOptions,
): ColumnWidths {
  const next = { ...currentWidths };
  for (const col of targets) {
    next[col] = computeAutosizeColumnWidth(col, options);
  }
  return next;
}
