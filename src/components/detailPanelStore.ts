import type { ActiveScope, DayOff, DetailPanelItem, InitiativeNode, ProjectNode, Task } from '@/types';
import { createContextSubscriptions, createPanelHost } from './panelHostStore';

export type { DetailPanelItem };

const contextSubs = createContextSubscriptions();
const host = createPanelHost<[item: DetailPanelItem]>();

let globalRemoveRelation: ((sourceId: string, targetId: string) => Promise<void>) | null = null;
let globalTaskMap: Map<string, Task> = new Map();
let globalProjectMap: Map<string, ProjectNode> = new Map();
let globalInitiativeMap: Map<string, InitiativeNode> = new Map();
let globalSelectScope: ((scope: ActiveScope) => void) | null = null;
let globalDaysOff: DayOff[] = [];
let globalAllowExternalEdits = false;
let globalToggleExternalEdits: ((allow: boolean) => void) | null = null;

export const subscribeDetailPanelContext = contextSubs.subscribe;
export const mountDetailPanelHost = host.mountHost;
export const resetDetailPanelHost = host.resetHost;
export const setDetailPanelHostErrorHandler = host.setHostErrorHandler;
export const registerDetailPanelHandlers = host.registerHandlers;

export function setDetailPanelTaskMap(tasks: Task[]): void {
  const map = new Map<string, Task>();
  for (const t of tasks) {
    map.set(t.id, t);
  }
  globalTaskMap = map;
  contextSubs.notify();
}

export function getDetailPanelTask(id: string): Task | undefined {
  return globalTaskMap.get(id);
}

export function setDetailPanelProjectMap(projects: ProjectNode[]): void {
  const map = new Map<string, ProjectNode>();
  for (const p of projects) {
    map.set(p.id, p);
  }
  globalProjectMap = map;
  contextSubs.notify();
}

export function getDetailPanelProject(id: string): ProjectNode | undefined {
  return globalProjectMap.get(id);
}

export function setDetailPanelInitiativeMap(initiatives: InitiativeNode[]): void {
  const map = new Map<string, InitiativeNode>();
  for (const i of initiatives) {
    map.set(i.id, i);
  }
  globalInitiativeMap = map;
  contextSubs.notify();
}

export function getDetailPanelInitiative(id: string): InitiativeNode | undefined {
  return globalInitiativeMap.get(id);
}

export function getDetailPanelAllTasks(): Task[] {
  return [...globalTaskMap.values()];
}

export function getDetailPanelAllProjects(): ProjectNode[] {
  return [...globalProjectMap.values()];
}

export function getDetailPanelAllInitiatives(): InitiativeNode[] {
  return [...globalInitiativeMap.values()];
}

export function setDetailPanelScopeSelectHandler(handler: ((scope: ActiveScope) => void) | null): void {
  globalSelectScope = handler;
  contextSubs.notify();
}

export function getDetailPanelScopeSelectHandler(): ((scope: ActiveScope) => void) | null {
  return globalSelectScope;
}

export function setDetailPanelExternalEditState(allow: boolean, toggle: ((allow: boolean) => void) | null): void {
  globalAllowExternalEdits = allow;
  globalToggleExternalEdits = toggle;
  contextSubs.notify();
}

export function getDetailPanelExternalEditState(): {
  allowExternalEdits: boolean;
  onToggleExternalEdits: ((allow: boolean) => void) | null;
} {
  return {
    allowExternalEdits: globalAllowExternalEdits,
    onToggleExternalEdits: globalToggleExternalEdits,
  };
}

export function setDetailPanelDaysOff(entries: DayOff[]): void {
  globalDaysOff = entries;
  contextSubs.notify();
}

export function getDetailPanelDaysOff(): DayOff[] {
  return globalDaysOff;
}

export function openDetailPanel(target: Task | DetailPanelItem): void {
  const item: DetailPanelItem = 'kind' in target && 'data' in target ? target : { kind: 'issue', data: target };
  host.open(item);
}

export const closeDetailPanel = host.close;

export function setRemoveRelationHandler(
  handler: ((sourceId: string, targetId: string) => Promise<void>) | null,
): void {
  globalRemoveRelation = handler;
}

export function getRemoveRelationHandler(): ((sourceId: string, targetId: string) => Promise<void>) | null {
  return globalRemoveRelation;
}
