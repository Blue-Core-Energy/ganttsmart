import type { Milestone, Task } from '@/types';
import { createContextSubscriptions, createPanelHost, registerPanelPreOpenHook } from './panelHostStore';

export interface OpenMilestonePanelOptions {
  isExternal?: boolean;
}

export interface MilestonePanelEntry {
  milestone: Milestone;
  isExternal: boolean;
}

export type MilestoneDateHandler = (milestoneId: string, targetDate: string) => Promise<boolean | undefined>;

let globalCancelDetailTimer: (() => void) | null = null;

export function registerMilestoneDetailTimerCancel(cancel: (() => void) | null): void {
  globalCancelDetailTimer = cancel;
}

export function cancelPendingMilestoneToDetailTimer(): void {
  globalCancelDetailTimer?.();
}

registerPanelPreOpenHook(cancelPendingMilestoneToDetailTimer);

const contextSubs = createContextSubscriptions();
const host = createPanelHost<
  [milestone: Milestone, issues: Task[], options?: OpenMilestonePanelOptions] | [milestone: Milestone, issues: Task[]]
>({
  onBeforeClose: cancelPendingMilestoneToDetailTimer,
});

let globalUpdateDate: MilestoneDateHandler | null = null;
let globalMilestoneMap: Map<string, MilestonePanelEntry> = new Map();
let globalTasksByMilestone: Map<string, Task[]> = new Map();
let globalTaskMapLoaded = false;
let globalAllowExternalEdits = false;

export const subscribeMilestonePanelContext = contextSubs.subscribe;
export const mountMilestonePanelHost = host.mountHost;
export const resetMilestonePanelHost = host.resetHost;
export const setMilestonePanelHostErrorHandler = host.setHostErrorHandler;
export const registerMilestonePanelHandlers = host.registerHandlers;

export function openMilestonePanel(
  milestone: Milestone,
  issues: Task[] = [],
  options?: OpenMilestonePanelOptions,
): void {
  if (options !== undefined) {
    host.open(milestone, issues, options);
  } else {
    host.open(milestone, issues);
  }
}

export const closeMilestonePanel = host.close;

export function setMilestonePanelMilestoneMap(entries: MilestonePanelEntry[]): void {
  const map = new Map<string, MilestonePanelEntry>();
  for (const entry of entries) {
    map.set(entry.milestone.id, entry);
  }
  globalMilestoneMap = map;
  contextSubs.notify();
}

export function getMilestonePanelEntry(milestoneId: string): MilestonePanelEntry | undefined {
  return globalMilestoneMap.get(milestoneId);
}

export function setMilestonePanelTasks(tasks: Task[] | null): void {
  if (tasks === null) {
    globalTaskMapLoaded = false;
    globalTasksByMilestone = new Map();
    contextSubs.notify();
    return;
  }
  const map = new Map<string, Task[]>();
  const seen = new Set<string>();
  for (const t of tasks) {
    if (!t.milestoneId || seen.has(t.uuid)) continue;
    seen.add(t.uuid);
    let list = map.get(t.milestoneId);
    if (!list) {
      list = [];
      map.set(t.milestoneId, list);
    }
    list.push(t);
  }
  globalTaskMapLoaded = true;
  globalTasksByMilestone = map;
  contextSubs.notify();
}

export function getMilestonePanelIssues(milestoneId: string): Task[] | null {
  if (!globalTaskMapLoaded) return null;
  return globalTasksByMilestone.get(milestoneId) ?? [];
}

export function setMilestonePanelExternalEditState(allow: boolean): void {
  globalAllowExternalEdits = allow;
  contextSubs.notify();
}

export function getMilestonePanelExternalEditState(): { allowExternalEdits: boolean } {
  return { allowExternalEdits: globalAllowExternalEdits };
}

/** Register the handler used by the panel's date picker. Pass null for read-only views. */
export function setMilestoneDateHandler(handler: MilestoneDateHandler | null): void {
  globalUpdateDate = handler;
  contextSubs.notify();
}

export function getMilestoneDateHandler(): MilestoneDateHandler | null {
  return globalUpdateDate;
}
