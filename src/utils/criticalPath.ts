import type { DayOff, Task } from '@/types';
import {
  addDays,
  addWorkdaysInclusive,
  countWorkdaysInclusive,
  formatIsoDate,
  parseIsoLocal,
  snapToWorkday,
  subtractWorkdaysInclusive,
  type WorkCalendar,
} from '@/utils/date';
import { calendarFor } from '@/utils/daysOff';
import { isIgnoredTask } from '@/utils/issues';
import { isTaskDone } from '@/utils/tasks';

interface CriticalPathTaskMetrics {
  es: string;
  ef: string;
  ls: string;
  lf: string;
  totalFloat: number;
}

export interface CriticalPathResult {
  criticalTaskIds: ReadonlySet<string>;
  criticalEdgeKeys: ReadonlySet<string>;
  projectFinishDate: string | null;
  metricsById: ReadonlyMap<string, CriticalPathTaskMetrics>;
  cycleSkippedIds: readonly string[];
}

interface ComputeCriticalPathInput {
  tasks: readonly Task[];
  daysOff?: readonly DayOff[];
}

function isValidIso(iso: string | null | undefined): iso is string {
  return Boolean(iso) && !Number.isNaN(parseIsoLocal(iso as string).getTime());
}

function addMapEdge(map: Map<string, Set<string>>, key: string, value: string): void {
  let set = map.get(key);
  if (!set) {
    set = new Set<string>();
    map.set(key, set);
  }
  set.add(value);
}

function isEligibleTask(task: Task): boolean {
  return (
    !isTaskDone(task) &&
    !isIgnoredTask(task) &&
    !task.isUnscheduled &&
    !task.isUnscheduledExternal &&
    isValidIso(task.due)
  );
}

/**
 * Compute the zero-float critical path across active scheduled tasks in O(V + E) time
 * using calendar-aware forward (`ES`/`EF`) and backward (`LS`/`LF`) passes.
 */
export function computeCriticalPath({ tasks, daysOff = [] }: ComputeCriticalPathInput): CriticalPathResult {
  const eligibleById = new Map<string, Task>();
  for (const t of tasks) {
    if (!isEligibleTask(t)) continue;
    const prev = eligibleById.get(t.id);
    if (!prev || (prev.isExternal && !t.isExternal)) {
      eligibleById.set(t.id, t);
    }
  }

  if (eligibleById.size === 0) {
    return {
      criticalTaskIds: new Set<string>(),
      criticalEdgeKeys: new Set<string>(),
      projectFinishDate: null,
      metricsById: new Map<string, CriticalPathTaskMetrics>(),
      cycleSkippedIds: [],
    };
  }

  const adj = new Map<string, Set<string>>();
  const preds = new Map<string, Set<string>>();
  const link = (src: string, tgt: string) => {
    if (!src || !tgt || src === tgt) return;
    if (!eligibleById.has(src) || !eligibleById.has(tgt)) return;
    addMapEdge(adj, src, tgt);
    addMapEdge(preds, tgt, src);
  };

  for (const t of eligibleById.values()) {
    for (const blockedId of t.blocks) link(t.id, blockedId);
    for (const blockerId of t.blockedBy) link(blockerId, t.id);
  }

  const inDegree = new Map<string, number>();
  for (const id of eligibleById.keys()) {
    inDegree.set(id, preds.get(id)?.size ?? 0);
  }

  const topoOrder: string[] = [];
  for (const [id, deg] of inDegree) {
    if (deg === 0) topoOrder.push(id);
  }

  for (let head = 0; head < topoOrder.length; head++) {
    const uId = topoOrder[head];
    if (uId === undefined) continue;
    for (const vId of adj.get(uId) ?? []) {
      const nextDeg = (inDegree.get(vId) ?? 0) - 1;
      inDegree.set(vId, nextDeg);
      if (nextDeg === 0) topoOrder.push(vId);
    }
  }

  const cycleSkippedIds: string[] = [];
  for (const [id, deg] of inDegree) {
    if (deg > 0) cycleSkippedIds.push(id);
  }

  if (topoOrder.length === 0) {
    return {
      criticalTaskIds: new Set<string>(),
      criticalEdgeKeys: new Set<string>(),
      projectFinishDate: null,
      metricsById: new Map<string, CriticalPathTaskMetrics>(),
      cycleSkippedIds,
    };
  }

  const calById = new Map<string, WorkCalendar>();
  const durById = new Map<string, number>();
  const esDateById = new Map<string, Date>();
  const efDateById = new Map<string, Date>();

  let projectFinish: Date | null = null;

  // Forward pass
  for (const uId of topoOrder) {
    const task = eligibleById.get(uId);
    if (!task) continue;
    const cal = calendarFor(daysOff, task.assignee);
    calById.set(uId, cal);

    const dueDate = parseIsoLocal(task.due);
    const hasValidStart = isValidIso(task.startDate) && task.startDate <= task.due;
    const effectiveStart = hasValidStart ? parseIsoLocal(task.startDate as string) : dueDate;
    const dur = hasValidStart ? Math.max(1, countWorkdaysInclusive(effectiveStart, dueDate, cal)) : 1;
    durById.set(uId, dur);

    let maxPredEf: Date | null = null;
    for (const predId of preds.get(uId) ?? []) {
      const pEf = efDateById.get(predId);
      if (!pEf) continue;
      if (!maxPredEf || pEf > maxPredEf) maxPredEf = pEf;
    }

    const esFromPreds = maxPredEf ? snapToWorkday(addDays(maxPredEf, 1), 1, cal) : effectiveStart;
    const es = esFromPreds > effectiveStart ? esFromPreds : effectiveStart;
    const ef = addWorkdaysInclusive(es, dur, cal);

    esDateById.set(uId, es);
    efDateById.set(uId, ef);

    if (!projectFinish || ef > projectFinish) {
      projectFinish = ef;
    }
  }

  if (!projectFinish) {
    return {
      criticalTaskIds: new Set<string>(),
      criticalEdgeKeys: new Set<string>(),
      projectFinishDate: null,
      metricsById: new Map<string, CriticalPathTaskMetrics>(),
      cycleSkippedIds,
    };
  }

  const lsDateById = new Map<string, Date>();
  const lfDateById = new Map<string, Date>();
  const metricsById = new Map<string, CriticalPathTaskMetrics>();
  const criticalTaskIds = new Set<string>();

  // Backward pass
  for (let i = topoOrder.length - 1; i >= 0; i--) {
    const uId = topoOrder[i];
    if (uId === undefined) continue;
    const cal = calById.get(uId);
    const dur = durById.get(uId);
    const es = esDateById.get(uId);
    const ef = efDateById.get(uId);
    if (!cal || dur === undefined || !es || !ef) continue;

    let lf: Date | null = null;
    for (const succId of adj.get(uId) ?? []) {
      const succLs = lsDateById.get(succId);
      if (!succLs) continue;
      const candidateLf = snapToWorkday(addDays(succLs, -1), -1, cal);
      if (!lf || candidateLf < lf) lf = candidateLf;
    }

    if (!lf) {
      lf = snapToWorkday(projectFinish, -1, cal);
    }

    const ls = subtractWorkdaysInclusive(lf, dur, cal);
    lsDateById.set(uId, ls);
    lfDateById.set(uId, lf);

    const totalFloat = lf <= ef ? 0 : Math.max(0, countWorkdaysInclusive(ef, lf, cal) - 1);
    if (totalFloat <= 0) {
      criticalTaskIds.add(uId);
    }

    metricsById.set(uId, {
      es: formatIsoDate(es),
      ef: formatIsoDate(ef),
      ls: formatIsoDate(ls),
      lf: formatIsoDate(lf),
      totalFloat,
    });
  }

  // Tight critical edges (excludes redundant transitive shortcuts)
  const criticalEdgeKeys = new Set<string>();
  for (const uId of criticalTaskIds) {
    const uEf = efDateById.get(uId);
    if (!uEf) continue;
    const uNextDay = addDays(uEf, 1);
    for (const vId of adj.get(uId) ?? []) {
      if (!criticalTaskIds.has(vId)) continue;
      const vLs = lsDateById.get(vId);
      const vCal = calById.get(vId);
      if (!vLs || !vCal) continue;
      if (snapToWorkday(uNextDay, 1, vCal) >= vLs) {
        criticalEdgeKeys.add(`${uId}->${vId}`);
      }
    }
  }

  return {
    criticalTaskIds,
    criticalEdgeKeys,
    projectFinishDate: formatIsoDate(projectFinish),
    metricsById,
    cycleSkippedIds,
  };
}
