import type { DayOff } from '@/types';
import { countWorkdaysInclusive, daysBetween, parseIsoLocal, type WorkCalendar } from '@/utils/date';
import type { ColumnKey } from '@/utils/scheduleColumns';

export type SortDirection = 'asc' | 'desc';

export interface SortRule {
  key: ColumnKey;
  direction: SortDirection;
}

interface ParsedIdentifier {
  prefix: string;
  num: number | null;
  raw: string;
}

interface SortableItem {
  rowKey?: string;
  uuid?: string;
  kind?: 'initiative' | 'project' | 'issue' | 'milestone';
  id: string;
  title: string;
  assignee: string;
  status: string;
  statusType?: string;
  startDate: string | null;
  due: string;
  isDuePlaceholder?: boolean;
  isUnscheduled?: boolean;
  isUnscheduledExternal?: boolean;
  priorityVal: number;
  progress: number;
  totalChildren: number;
  completedChildren: number;
  blockedBy: readonly string[];
  blocks: readonly string[];
}

export interface SortContext {
  durationByRowKey: Map<string, number | null>;
  parsedIdByRowKey: Map<string, ParsedIdentifier>;
}

const STATUS_TYPE_ORDER = new Map<string, number>([
  ['triage', 0],
  ['backlog', 1],
  ['unstarted', 2],
  ['planned', 2],
  ['started', 3],
  ['active', 3],
  ['completed', 4],
  ['canceled', 5],
  ['duplicate', 6],
]);

const itemKey = (item: SortableItem) => item.rowKey ?? item.uuid ?? item.id;

function parseId(id: string): ParsedIdentifier {
  const raw = id.trim();
  if (!raw) return { prefix: '', num: null, raw: '' };
  const match = /^([^\d]*?)(\d+)$/.exec(raw);
  return match ? { prefix: match[1] ?? '', num: Number(match[2]), raw } : { prefix: raw, num: null, raw };
}

function cmpIds(a: ParsedIdentifier, b: ParsedIdentifier): number {
  if (a.prefix !== b.prefix) return a.prefix.localeCompare(b.prefix);
  if (a.num !== null && b.num !== null && a.num !== b.num) return a.num - b.num;
  if ((a.num === null) !== (b.num === null)) return a.num === null ? -1 : 1;
  return a.raw === b.raw ? 0 : a.raw.localeCompare(b.raw);
}

function itemDuration(item: SortableItem, daysOff?: readonly DayOff[]): number | null {
  if (item.isUnscheduled || item.isUnscheduledExternal || item.isDuePlaceholder || !item.startDate || !item.due) {
    return null;
  }
  const s = parseIsoLocal(item.startDate);
  const d = parseIsoLocal(item.due);
  if (Number.isNaN(s.getTime()) || Number.isNaN(d.getTime()) || d < s) return null;
  if (item.kind === undefined || item.kind === 'issue') {
    const cal: WorkCalendar | undefined =
      daysOff && daysOff.length > 0 ? { entries: daysOff, assignee: item.assignee } : undefined;
    return countWorkdaysInclusive(s, d, cal);
  }
  return daysBetween(s, d) + 1;
}

/**
 * Precompute O(V) duration and parsed identifier tuples before `.sort()` so comparators run in O(1).
 */
export function precomputeSortContext(items: readonly SortableItem[], daysOff?: readonly DayOff[]): SortContext {
  const durationByRowKey = new Map<string, number | null>();
  const parsedIdByRowKey = new Map<string, ParsedIdentifier>();
  for (const item of items) {
    const key = itemKey(item);
    parsedIdByRowKey.set(key, parseId(item.id));
    durationByRowKey.set(key, itemDuration(item, daysOff));
  }
  return { durationByRowKey, parsedIdByRowKey };
}

function cmpIdArrays(aIds: readonly string[], bIds: readonly string[]): number {
  if (aIds.length !== bIds.length) return aIds.length - bIds.length;
  const sa = aIds.length === 1 ? [parseId(aIds[0] ?? '')] : aIds.map(parseId).sort(cmpIds);
  const sb = bIds.length === 1 ? [parseId(bIds[0] ?? '')] : bIds.map(parseId).sort(cmpIds);
  for (let i = 0; i < sa.length; i++) {
    const pa = sa[i];
    const pb = sb[i];
    if (pa && pb) {
      const cmp = cmpIds(pa, pb);
      if (cmp !== 0) return cmp;
    }
  }
  return 0;
}

function cmpNonNull<T>(a: T | null, b: T | null, direction: SortDirection, cmpFn: (x: T, y: T) => number): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const cmp = cmpFn(a, b);
  return direction === 'desc' ? -cmp : cmp;
}

const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Compare two schedule items by a single column.
 * Empty/null/placeholder values ALWAYS sort last in both 'asc' and 'desc'.
 */
export function compareRowByColumn(
  a: SortableItem,
  b: SortableItem,
  key: ColumnKey,
  direction: SortDirection,
  context?: SortContext,
): number {
  switch (key) {
    case 'id': {
      const pa = context?.parsedIdByRowKey.get(itemKey(a)) ?? parseId(a.id);
      const pb = context?.parsedIdByRowKey.get(itemKey(b)) ?? parseId(b.id);
      return cmpNonNull(pa.raw ? pa : null, pb.raw ? pb : null, direction, cmpIds);
    }
    case 'task': {
      const ta = a.title.trim();
      const tb = b.title.trim();
      return cmpNonNull(ta || null, tb || null, direction, (x, y) => x.localeCompare(y));
    }
    case 'assignee': {
      const aa = a.assignee.trim();
      const ab = b.assignee.trim();
      return cmpNonNull(
        aa && aa !== 'Unassigned' ? aa : null,
        ab && ab !== 'Unassigned' ? ab : null,
        direction,
        (x, y) => x.localeCompare(y),
      );
    }
    case 'status': {
      const sa = a.status.trim();
      const sb = b.status.trim();
      return cmpNonNull(
        sa ? a : null,
        sb ? b : null,
        direction,
        (x, y) =>
          (STATUS_TYPE_ORDER.get((x.statusType ?? '').trim().toLowerCase()) ?? 99) -
            (STATUS_TYPE_ORDER.get((y.statusType ?? '').trim().toLowerCase()) ?? 99) ||
          x.status.localeCompare(y.status),
      );
    }
    case 'start':
      return cmpNonNull(a.startDate || null, b.startDate || null, direction, cmpStr);
    case 'due': {
      const da = a.isDuePlaceholder || a.isUnscheduled || a.isUnscheduledExternal || !a.due ? null : a.due;
      const db = b.isDuePlaceholder || b.isUnscheduled || b.isUnscheduledExternal || !b.due ? null : b.due;
      return cmpNonNull(da, db, direction, cmpStr);
    }
    case 'duration': {
      const da = context ? (context.durationByRowKey.get(itemKey(a)) ?? null) : itemDuration(a);
      const db = context ? (context.durationByRowKey.get(itemKey(b)) ?? null) : itemDuration(b);
      return cmpNonNull(da, db, direction, (x, y) => x - y);
    }
    case 'priority': {
      const pa = Number.isFinite(a.priorityVal) && a.priorityVal > 0 ? a.priorityVal : null;
      const pb = Number.isFinite(b.priorityVal) && b.priorityVal > 0 ? b.priorityVal : null;
      return cmpNonNull(pa, pb, direction, (x, y) => x - y);
    }
    case 'progress':
      return cmpNonNull(
        a.totalChildren > 0 ? a.completedChildren / a.totalChildren : null,
        b.totalChildren > 0 ? b.completedChildren / b.totalChildren : null,
        direction,
        (x, y) => x - y,
      );
    case 'blockedBy':
    case 'blocks': {
      const aa = key === 'blockedBy' ? a.blockedBy : a.blocks;
      const ba = key === 'blockedBy' ? b.blockedBy : b.blocks;
      return cmpNonNull(aa.length > 0 ? aa : null, ba.length > 0 ? ba : null, direction, cmpIdArrays);
    }
  }
}

/**
 * Sort items by an ordered list of SortRules (with O(V) context precomputation).
 */
export function sortItemsByRules<T extends SortableItem>(
  items: readonly T[],
  sortRules: readonly SortRule[],
  context?: SortContext,
  daysOff?: readonly DayOff[],
): T[] {
  if (sortRules.length === 0 || items.length <= 1) return [...items];
  const ctx = context ?? precomputeSortContext(items, daysOff);
  return [...items].sort((a, b) => {
    for (const rule of sortRules) {
      const cmp = compareRowByColumn(a, b, rule.key, rule.direction, ctx);
      if (cmp !== 0) return cmp;
    }
    return 0;
  });
}
