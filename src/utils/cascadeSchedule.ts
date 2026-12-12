import type { DayOff, Task } from '@/types';
import {
  addDays,
  addWorkdaysInclusive,
  countWorkdaysInclusive,
  formatIsoDate,
  parseIsoLocal,
  snapToWorkday,
} from '@/utils/date';
import { calendarFor } from '@/utils/daysOff';
import { isIgnoredTask } from '@/utils/issues';
import { isTaskDone } from '@/utils/tasks';

export interface CascadeEdit {
  taskUuid: string;
  startDate?: string | null;
  due?: string;
}

export interface TaskScheduleUpdate {
  /** Pre-cascade snapshot of the task. */
  task: Task;
  nextStartDate: string | null;
  nextDue: string;
  promoted: boolean;
}

export interface CascadePlanResult {
  updates: TaskScheduleUpdate[];
  cycleSkippedIds: string[];
  blockedByReadOnlyExternalIds: string[];
}

interface CascadeEdge {
  sourceId: string;
  targetId: string;
}

export interface PlanCascadeScheduleInput {
  tasks: readonly Task[];
  edit: CascadeEdit;
  daysOff?: readonly DayOff[];
  allowExternalEdits?: boolean;
  addedEdge?: CascadeEdge;
}

export interface PlanRelationCascadeInput {
  tasks: readonly Task[];
  addedEdges: readonly CascadeEdge[];
  daysOff?: readonly DayOff[];
  allowExternalEdits?: boolean;
}

interface WorkingDates {
  startDate: string | null;
  due: string;
  isUnscheduled?: boolean;
  isUnscheduledExternal?: boolean;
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

function runCascadePropagation(options: {
  tasks: readonly Task[];
  edit?: CascadeEdit;
  addedEdges?: readonly CascadeEdge[];
  daysOff: readonly DayOff[];
  allowExternalEdits: boolean;
}): CascadePlanResult {
  const { tasks, edit, addedEdges = [], daysOff, allowExternalEdits } = options;

  const taskById = new Map<string, Task>();
  let seedTask: Task | undefined;
  for (const t of tasks) {
    const prevId = taskById.get(t.id);
    if (!prevId || (prevId.isExternal && !t.isExternal)) taskById.set(t.id, t);
    if (edit && t.uuid === edit.taskUuid && (!seedTask || (seedTask.isExternal && !t.isExternal))) {
      seedTask = t;
    }
  }

  let seedChanged = false;
  let seedNextStart: string | null = null;
  let seedNextDue = '';
  let seedPromoted = false;

  const emptyResult = (): CascadePlanResult => ({ updates: [], cycleSkippedIds: [], blockedByReadOnlyExternalIds: [] });

  if (edit) {
    if (!seedTask) return emptyResult();
    if (seedTask.isExternal && !allowExternalEdits) {
      return { updates: [], cycleSkippedIds: [], blockedByReadOnlyExternalIds: [seedTask.id] };
    }
    seedNextStart = edit.startDate !== undefined ? edit.startDate : seedTask.startDate;
    seedNextDue = edit.due !== undefined ? edit.due : seedTask.due;
    seedPromoted = Boolean(
      (seedTask.isUnscheduled || seedTask.isUnscheduledExternal) && edit.due !== undefined && edit.due !== '',
    );
    seedChanged =
      seedNextStart !== seedTask.startDate ||
      seedNextDue !== seedTask.due ||
      (edit.due !== undefined && Boolean(seedTask.isDueImplicit));
    if (!seedChanged && addedEdges.length === 0) return emptyResult();
  } else if (addedEdges.length === 0) {
    return emptyResult();
  }

  const adj = new Map<string, Set<string>>();
  const preds = new Map<string, Set<string>>();
  const link = (src: string, tgt: string) => {
    if (!src || !tgt || src === tgt) return;
    addMapEdge(adj, src, tgt);
    addMapEdge(preds, tgt, src);
  };
  for (const t of taskById.values()) {
    for (const id of t.blocks) link(t.id, id);
    for (const id of t.blockedBy) link(id, t.id);
  }
  for (const e of addedEdges) link(e.sourceId, e.targetId);

  const reachableIds = new Set<string>();
  const bfsQueue: string[] = [];
  const pushReachable = (id: string) => {
    if (id && !reachableIds.has(id) && taskById.has(id)) {
      reachableIds.add(id);
      bfsQueue.push(id);
    }
  };
  if (seedTask && seedChanged) pushReachable(seedTask.id);
  for (const e of addedEdges) pushReachable(e.targetId);

  for (let head = 0; head < bfsQueue.length; head++) {
    const curId = bfsQueue[head];
    if (curId === undefined) continue;
    for (const nextId of adj.get(curId) ?? []) pushReachable(nextId);
  }

  const inDegree = new Map<string, number>();
  for (const id of reachableIds) inDegree.set(id, 0);
  for (const id of reachableIds) {
    for (const nextId of adj.get(id) ?? []) {
      if (reachableIds.has(nextId)) inDegree.set(nextId, (inDegree.get(nextId) ?? 0) + 1);
    }
  }

  const overriddenDates = new Map<string, WorkingDates>();
  const datesOf = (t: Task): WorkingDates => overriddenDates.get(t.id) ?? t;
  const isActiveScheduled = (t: Task, d: WorkingDates) =>
    !isTaskDone(t) && !isIgnoredTask(t) && !d.isUnscheduled && !d.isUnscheduledExternal && isValidIso(d.due);

  const updates: TaskScheduleUpdate[] = [];
  const movedEarlierIds = new Set<string>();
  const blockedExternalSet = new Set<string>();

  if (seedTask && seedChanged) {
    overriddenDates.set(seedTask.id, {
      startDate: seedNextStart,
      due: seedNextDue,
      isUnscheduled: seedPromoted ? false : Boolean(seedTask.isUnscheduled),
      isUnscheduledExternal: seedPromoted ? false : Boolean(seedTask.isUnscheduledExternal),
    });
    if (isValidIso(seedTask.due) && isValidIso(seedNextDue) && seedNextDue < seedTask.due) {
      movedEarlierIds.add(seedTask.id);
    }
    updates.push({
      task: seedTask,
      nextStartDate: seedNextStart,
      nextDue: seedNextDue,
      promoted: seedPromoted,
    });
  }

  const topoQueue: string[] = [];
  for (const [id, deg] of inDegree) {
    if (deg === 0) topoQueue.push(id);
  }

  for (let head = 0; head < topoQueue.length; head++) {
    const uId = topoQueue[head];
    if (uId === undefined) continue;
    const u = taskById.get(uId);

    if (u && !(seedTask && seedChanged && uId === seedTask.id)) {
      const uDates = datesOf(u);
      if (isActiveScheduled(u, uDates)) {
        let maxPredDue = '';
        let anyPredMovedEarlier = false;
        for (const predId of preds.get(uId) ?? []) {
          const p = taskById.get(predId);
          if (!p) continue;
          const pDates = datesOf(p);
          if (!isActiveScheduled(p, pDates)) continue;
          if (!maxPredDue || pDates.due > maxPredDue) maxPredDue = pDates.due;
          if (movedEarlierIds.has(predId)) anyPredMovedEarlier = true;
        }

        if (maxPredDue) {
          const cal = calendarFor(daysOff, u.assignee);
          const earliestDate = snapToWorkday(addDays(parseIsoLocal(maxPredDue), 1), 1, cal);
          const earliestStart = formatIsoDate(earliestDate);
          const oldStart = uDates.startDate;
          const oldDue = uDates.due;
          const hasStart = isValidIso(oldStart);
          const effectiveStart = hasStart ? oldStart : oldDue;
          if (effectiveStart < earliestStart || (anyPredMovedEarlier && effectiveStart > earliestStart)) {
            if (u.isExternal && !allowExternalEdits) {
              blockedExternalSet.add(u.id);
            } else {
              const workdays = hasStart
                ? Math.max(1, countWorkdaysInclusive(parseIsoLocal(oldStart), parseIsoLocal(oldDue), cal))
                : 1;
              const newDue = formatIsoDate(addWorkdaysInclusive(earliestDate, workdays, cal));
              if (earliestStart !== oldStart || newDue !== oldDue) {
                overriddenDates.set(uId, { startDate: earliestStart, due: newDue });
                if (newDue < oldDue) movedEarlierIds.add(uId);
                updates.push({ task: u, nextStartDate: earliestStart, nextDue: newDue, promoted: false });
              }
            }
          }
        }
      }
    }

    for (const nextId of adj.get(uId) ?? []) {
      if (!reachableIds.has(nextId)) continue;
      const deg = (inDegree.get(nextId) ?? 0) - 1;
      inDegree.set(nextId, deg);
      if (deg === 0) topoQueue.push(nextId);
    }
  }

  const cycleSkippedIds: string[] = [];
  for (const [id, deg] of inDegree) {
    if (deg > 0 && !(seedTask && seedChanged && id === seedTask.id)) cycleSkippedIds.push(id);
  }

  return { updates, cycleSkippedIds, blockedByReadOnlyExternalIds: [...blockedExternalSet] };
}

export function planCascadeSchedule(input: PlanCascadeScheduleInput): CascadePlanResult {
  return runCascadePropagation({
    tasks: input.tasks,
    edit: input.edit,
    addedEdges: input.addedEdge ? [input.addedEdge] : [],
    daysOff: input.daysOff ?? [],
    allowExternalEdits: Boolean(input.allowExternalEdits),
  });
}

export function planRelationCascade(input: PlanRelationCascadeInput): CascadePlanResult {
  return runCascadePropagation({
    tasks: input.tasks,
    addedEdges: input.addedEdges,
    daysOff: input.daysOff ?? [],
    allowExternalEdits: Boolean(input.allowExternalEdits),
  });
}
