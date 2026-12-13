import type {
  ActiveScope,
  DayOff,
  Filters,
  GanttRowItem,
  InitiativeNode,
  ProjectNode,
  ProjectRelationNode,
  ProjectSummary,
  Task,
} from '@/types';
import { compact } from './compact';
import { filterExternalTasks, mergeTasksWithExternalOrder } from './crossProject';
import { buildInitiativeHierarchy } from './initiativeTree';
import {
  applyCustomOrder,
  buildProjectDependencyNameMaps,
  buildTaskHierarchy,
  filterTasks,
  hasActiveRowFilters,
  isTaskDone,
  matchesFilters,
  sortItemsByRules,
  type SortRule,
} from './tasks';

const ROW_SEARCH_FIELDS = ['id', 'title', 'assignee', 'status', 'projectName'] as const;
const EMPTY_STRINGS: string[] = [];

export interface LoadedProjectTasks {
  tasks: Task[];
  unscheduledTasks: Task[];
  externalTasks: Task[];
  externalUnscheduledTasks: Task[];
  externalProjects?: ProjectSummary[];
  fetchedAt: number;
}

export interface BreadcrumbSegment {
  scope: ActiveScope;
  label: string;
  slugId?: string | null;
}

export interface DescendantDateSpan {
  minStart: string | null;
  maxEnd: string | null;
}

export interface WorkspaceTreeResult {
  rows: GanttRowItem[];
  hiddenInto: Map<string, string>;
  projectHiddenInto: Map<string, string>;
  memberProjectIds: Set<string>;
  unloadedProjectIds: string[];
  /** Loaded primary tasks within the active scope (for dependency resolution & stats) */
  loadedPrimaryTasks: Task[];
  /** Loaded external tasks whose dependencies point outside memberProjectIds */
  loadedExternalTasks: Task[];
  loadedExternalUnscheduledTasks: Task[];
}

/** Walk up `parentInitiativeId` to build an ordered ancestor chain `[root, ..., target]`. */
function getInitiativeAncestorChain(
  initiativeId: string,
  initiativesById: ReadonlyMap<string, InitiativeNode>,
): InitiativeNode[] {
  const chain: InitiativeNode[] = [];
  const visited = new Set<string>();
  let currId: string | null = initiativeId;
  while (currId && !visited.has(currId)) {
    visited.add(currId);
    const node = initiativesById.get(currId);
    if (!node) break;
    chain.push(node);
    currId = node.parentInitiativeId;
  }
  return chain.reverse();
}

/** Build cascading breadcrumb segments starting at Initiative/None or the top-level Initiative. */
export function buildBreadcrumbSegments(
  activeScope: ActiveScope,
  initiativesById: ReadonlyMap<string, InitiativeNode>,
  projectsById: ReadonlyMap<string, ProjectNode>,
  preferredInitiativePath?: string[],
): BreadcrumbSegment[] {
  if (activeScope.kind === 'workspace') {
    return [{ scope: { kind: 'workspace', id: '' }, label: 'Initiative' }];
  }

  if (activeScope.kind === 'none') {
    return [{ scope: { kind: 'none', id: '' }, label: 'None' }];
  }

  if (activeScope.kind === 'initiative') {
    const chain = getInitiativeAncestorChain(activeScope.id, initiativesById);
    if (chain.length === 0) {
      return [{ scope: { kind: 'workspace', id: '' }, label: 'Initiative' }];
    }
    return chain.map((init) =>
      compact({
        scope: { kind: 'initiative' as const, id: init.id },
        label: init.name,
        slugId: init.slugId,
      }),
    );
  }

  const project = projectsById.get(activeScope.id);
  if (!project) return [{ scope: { kind: 'workspace', id: '' }, label: 'Initiative' }];

  let parentInitId: string | null = null;
  if (preferredInitiativePath && preferredInitiativePath.length > 0) {
    const lastId = preferredInitiativePath[preferredInitiativePath.length - 1];
    if (lastId && project.initiativeIds.includes(lastId) && initiativesById.has(lastId)) {
      parentInitId = lastId;
    }
  }
  if (!parentInitId) {
    parentInitId = project.initiativeIds.find((id) => initiativesById.has(id)) ?? null;
  }

  const segments: BreadcrumbSegment[] = [];
  if (parentInitId) {
    const chain = getInitiativeAncestorChain(parentInitId, initiativesById);
    for (const init of chain) {
      segments.push(
        compact({
          scope: { kind: 'initiative' as const, id: init.id },
          label: init.name,
          slugId: init.slugId,
        }),
      );
    }
  } else {
    segments.push({ scope: { kind: 'none', id: '' }, label: 'None' });
  }

  segments.push({
    scope: { kind: 'project', id: project.id },
    label: project.name,
  });

  return segments;
}

export function getInitiativeSearchSubtitle(
  initiativeId: string,
  initiativesById: ReadonlyMap<string, InitiativeNode>,
): string {
  const chain = getInitiativeAncestorChain(initiativeId, initiativesById);
  if (chain.length <= 1) return 'Workspace';
  return chain
    .slice(0, -1)
    .map((n) => n.name)
    .join(' / ');
}

export function getProjectSearchSubtitle(
  project: ProjectNode,
  initiativesById: ReadonlyMap<string, InitiativeNode>,
): string {
  const parentId = project.initiativeIds.find((id) => initiativesById.has(id));
  if (!parentId) return 'Workspace';
  return getInitiativeAncestorChain(parentId, initiativesById)
    .map((n) => n.name)
    .join(' / ');
}

/** Collect all descendant initiative IDs beneath `rootInitiativeId` (excluding `rootInitiativeId`). */
function getDescendantInitiativeIds(
  rootInitiativeId: string,
  initiativesById: ReadonlyMap<string, InitiativeNode>,
): Set<string> {
  const childrenByParent = new Map<string, string[]>();
  for (const init of initiativesById.values()) {
    if (!init.parentInitiativeId) continue;
    let list = childrenByParent.get(init.parentInitiativeId);
    if (!list) {
      list = [];
      childrenByParent.set(init.parentInitiativeId, list);
    }
    list.push(init.id);
  }

  const result = new Set<string>();
  const stack = [...(childrenByParent.get(rootInitiativeId) ?? [])];
  while (stack.length > 0) {
    const id = stack.pop();
    if (!id || id === rootInitiativeId || result.has(id)) continue;
    result.add(id);
    for (const childId of childrenByParent.get(id) ?? []) {
      stack.push(childId);
    }
  }
  return result;
}

/** All Project UUIDs belonging to `activeScope` (direct or via descendant sub-initiatives). */
export function getMemberProjectIds(
  activeScope: ActiveScope,
  initiativesById: ReadonlyMap<string, InitiativeNode>,
  projectsById: ReadonlyMap<string, ProjectNode>,
): Set<string> {
  if (activeScope.kind === 'project') {
    return new Set(activeScope.id ? [activeScope.id] : []);
  }
  if (activeScope.kind === 'workspace') {
    return new Set(projectsById.keys());
  }
  if (activeScope.kind === 'none') {
    const standaloneIds = new Set<string>();
    for (const project of projectsById.values()) {
      if (!project.initiativeIds.some((id) => initiativesById.has(id))) {
        standaloneIds.add(project.id);
      }
    }
    return standaloneIds;
  }
  const initIds = getDescendantInitiativeIds(activeScope.id, initiativesById);
  initIds.add(activeScope.id);
  const memberIds = new Set<string>();
  for (const project of projectsById.values()) {
    if (project.initiativeIds.some((id) => initIds.has(id))) {
      memberIds.add(project.id);
    }
  }
  return memberIds;
}

/**
 * Compute `[minStart, maxEnd]` across all descendant Sub-initiatives and Projects of `initiativeId`.
 */
export function computeDescendantDateSpan(
  initiativeId: string,
  initiativesById: ReadonlyMap<string, InitiativeNode>,
  projectsById: ReadonlyMap<string, ProjectNode>,
  memo: Map<string, DescendantDateSpan> = new Map(),
  visiting: Set<string> = new Set(),
): DescendantDateSpan {
  const cached = memo.get(initiativeId);
  if (cached) return cached;
  if (visiting.has(initiativeId)) return { minStart: null, maxEnd: null };
  visiting.add(initiativeId);

  let minStart: string | null = null;
  let maxEnd: string | null = null;

  const absorb = (start: string | null | undefined, end: string | null | undefined) => {
    if (start && (minStart === null || start < minStart)) minStart = start;
    if (end && (maxEnd === null || end > maxEnd)) maxEnd = end;
  };

  for (const proj of projectsById.values()) {
    if (!proj.initiativeIds.includes(initiativeId)) continue;
    absorb(proj.startDate, proj.targetDate);
  }

  for (const child of initiativesById.values()) {
    if (child.parentInitiativeId !== initiativeId) continue;
    const childSpan = computeDescendantDateSpan(child.id, initiativesById, projectsById, memo, visiting);
    absorb(child.startDate ?? childSpan.minStart, child.targetDate ?? childSpan.maxEnd);
  }

  visiting.delete(initiativeId);
  const span = { minStart, maxEnd };
  memo.set(initiativeId, span);
  return span;
}

export function taskToRow(
  task: Task,
  rowKey: string,
  depth: number,
  childCount: number,
  isExpanded: boolean,
  isUnscheduled = false,
  isAutoExpanded = false,
): GanttRowItem {
  return compact({
    rowKey,
    kind: 'issue' as const,
    id: task.id,
    uuid: task.uuid,
    title: task.title,
    description: task.description,
    startDate: task.startDate,
    due: isUnscheduled ? '' : task.due,
    isDueImplicit: isUnscheduled ? undefined : task.isDueImplicit,
    isUnscheduled: isUnscheduled ? true : undefined,
    milestoneId: task.milestoneId ?? null,
    status: task.status,
    statusType: task.statusType,
    priorityVal: task.priorityVal,
    priority: task.priority,
    assignee: task.assignee,
    assigneeId: task.assigneeId ?? null,
    url: task.url,
    depth,
    childCount,
    isExpandable: childCount > 0,
    isExpanded,
    isAutoExpanded,
    teamId: task.teamId,
    projectId: task.projectId ?? null,
    projectName: task.projectName ?? null,
    blocks: task.blocks,
    blockedBy: task.blockedBy,
    progress: task.progress,
    totalChildren: task.totalChildren,
    completedChildren: task.completedChildren,
    completedAt: task.completedAt,
    isExternal: task.isExternal,
    isUnscheduledExternal: task.isUnscheduledExternal,
  });
}

function projectToRow(
  project: ProjectNode,
  rowKey: string,
  depth: number,
  isExpanded: boolean,
  isLoadingChildren: boolean,
  loaded?: LoadedProjectTasks,
  blocks: string[] = EMPTY_STRINGS,
  blockedBy: string[] = EMPTY_STRINGS,
): GanttRowItem {
  const allIssues = loaded ? [...loaded.tasks, ...loaded.unscheduledTasks] : [];
  const totalChildren = allIssues.length;
  const completedChildren = allIssues.filter((t) => isTaskDone(t)).length;
  const progress = totalChildren > 0 ? Math.round((completedChildren / totalChildren) * 100) : 0;

  let startDate = project.startDate;
  let due = project.targetDate ?? '';
  let isDueImplicit = false;
  let isDuePlaceholder = false;
  if (!due && startDate) {
    due = startDate;
    isDueImplicit = true;
    isDuePlaceholder = true;
  }
  if (startDate && due && startDate > due) {
    startDate = due;
  }

  return {
    rowKey,
    kind: 'project',
    id: project.slugId ? project.slugId.toUpperCase() : 'PROJ',
    uuid: project.id,
    title: project.name,
    description: project.description,
    startDate,
    due,
    ...(isDueImplicit ? { isDueImplicit: true } : {}),
    ...(isDuePlaceholder ? { isDuePlaceholder: true } : {}),
    ...(!due ? { isUnscheduled: true } : {}),
    status: project.status,
    statusType: project.statusType,
    statusId: project.statusId,
    priorityVal: project.priorityVal,
    priority: project.priority,
    assignee: project.leadName,
    assigneeId: project.leadId,
    url: project.url,
    depth,
    childCount: totalChildren,
    isExpandable: true,
    isExpanded,
    isAutoExpanded: false,
    isLoadingChildren,
    teamId: '',
    projectId: project.id,
    projectName: project.name,
    milestones: project.milestones,
    blocks,
    blockedBy,
    progress,
    totalChildren,
    completedChildren,
    ...(project.completedAt !== undefined ? { completedAt: project.completedAt } : {}),
  };
}

function initiativeToRow(
  init: InitiativeNode,
  rowKey: string,
  depth: number,
  directChildCount: number,
  completedChildren: number,
  isExpanded: boolean,
  span: DescendantDateSpan,
): GanttRowItem {
  let startDate = init.startDate ?? span.minStart;
  let due = init.targetDate ?? span.maxEnd ?? '';
  const isStartImplicit = !init.startDate && Boolean(startDate);
  let isDueImplicit = !init.targetDate && Boolean(due);
  let isDuePlaceholder = false;

  if (!due && startDate) {
    due = startDate;
    isDueImplicit = true;
    isDuePlaceholder = true;
  }
  if (startDate && due && startDate > due) {
    startDate = due;
  }

  const progress = directChildCount > 0 ? Math.round((completedChildren / directChildCount) * 100) : 0;

  return {
    rowKey,
    kind: 'initiative',
    id: init.slugId ? init.slugId.toUpperCase() : 'INIT',
    uuid: init.id,
    title: init.name,
    description: init.description,
    startDate,
    due,
    ...(isStartImplicit ? { isStartImplicit: true } : {}),
    ...(isDueImplicit ? { isDueImplicit: true } : {}),
    ...(isDuePlaceholder ? { isDuePlaceholder: true } : {}),
    ...(!due ? { isUnscheduled: true } : {}),
    status: init.status,
    statusType: init.statusType,
    health: init.health,
    priorityVal: init.priorityVal,
    priority: init.priority,
    assignee: init.ownerName,
    assigneeId: init.ownerId,
    url: init.url,
    depth,
    childCount: directChildCount,
    isExpandable: directChildCount > 0,
    isExpanded,
    isAutoExpanded: false,
    teamId: '',
    projectId: null,
    projectName: null,
    blocks: [],
    blockedBy: [],
    progress,
    totalChildren: directChildCount,
    completedChildren,
    ...(init.completedAt !== undefined ? { completedAt: init.completedAt } : {}),
  };
}

function groupProjectsByInitiative(
  projectsById: ReadonlyMap<string, ProjectNode>,
  initiativesById: ReadonlyMap<string, InitiativeNode>,
): { childProjectsByInit: Map<string, ProjectNode[]>; standaloneProjects: ProjectNode[] } {
  const childProjectsByInit = new Map<string, ProjectNode[]>();
  const standaloneProjects: ProjectNode[] = [];
  for (const proj of projectsById.values()) {
    const linkedInits = proj.initiativeIds.filter((id) => initiativesById.has(id));
    if (linkedInits.length === 0) {
      standaloneProjects.push(proj);
    } else {
      for (const initId of linkedInits) {
        let list = childProjectsByInit.get(initId);
        if (!list) {
          list = [];
          childProjectsByInit.set(initId, list);
        }
        list.push(proj);
      }
    }
  }
  return { childProjectsByInit, standaloneProjects };
}

/**
 * Collect all expandable `rowKey`s in the active scope (`'__milestones__'` + parent issues in Project scope;
 * initiatives + projects + loaded parent issues in Workspace/Initiative/None scope), matching `buildWorkspaceTreeRows`
 * filter and visibility rules.
 */
export function collectExpandableRowKeys({
  activeScope,
  initiativesById,
  projectsById,
  tasksByProjectId,
  filters,
  hasMilestones,
}: {
  activeScope: ActiveScope;
  initiativesById: ReadonlyMap<string, InitiativeNode>;
  projectsById: ReadonlyMap<string, ProjectNode>;
  tasksByProjectId: ReadonlyMap<string, LoadedProjectTasks>;
  filters: Filters;
  hasMilestones?: boolean;
}): Set<string> {
  const keys = new Set<string>();
  const filtersActive = hasActiveRowFilters(filters);

  if (activeScope.kind === 'project') {
    if (!activeScope.id) return keys;
    const proj = projectsById.get(activeScope.id);
    if (hasMilestones ?? (proj?.milestones.length ?? 0) > 0) {
      keys.add('__milestones__');
    }
    const loaded = tasksByProjectId.get(activeScope.id);
    if (!loaded) return keys;
    const combinedLocal =
      loaded.unscheduledTasks.length > 0 ? [...loaded.tasks, ...loaded.unscheduledTasks] : loaded.tasks;
    const hierarchy = buildTaskHierarchy(filterTasks(combinedLocal, filters));
    for (const t of hierarchy.tasks) {
      if ((hierarchy.childIdsById.get(t.id)?.length ?? 0) > 0) {
        keys.add(t.id);
      }
    }
    return keys;
  }

  const { roots: topLevelInits, childrenByParent: childInitsByParent } = buildInitiativeHierarchy(initiativesById);
  const { childProjectsByInit, standaloneProjects } = groupProjectsByInitiative(projectsById, initiativesById);
  const spanMemo = filtersActive ? new Map<string, DescendantDateSpan>() : null;

  const collectProject = (proj: ProjectNode, parentRowKey: string): boolean => {
    const rowKey = parentRowKey ? `${parentRowKey}/proj:${proj.id}` : `proj:${proj.id}`;
    const loaded = tasksByProjectId.get(proj.id);
    const parentIssueKeys: string[] = [];
    let hasMatchingIssues = false;

    if (loaded) {
      const combinedLocal =
        loaded.unscheduledTasks.length > 0 ? [...loaded.tasks, ...loaded.unscheduledTasks] : loaded.tasks;
      const filteredIssues = filterTasks(combinedLocal, filters);
      hasMatchingIssues = filteredIssues.length > 0;
      const hierarchy = buildTaskHierarchy(filteredIssues);
      for (const t of hierarchy.tasks) {
        if ((hierarchy.childIdsById.get(t.id)?.length ?? 0) > 0) {
          parentIssueKeys.push(`${rowKey}/${t.id}`);
        }
      }
    }

    if (filtersActive) {
      const baseRow = projectToRow(proj, rowKey, 0, false, false, loaded);
      if (!matchesFilters(baseRow, filters, { searchFields: ROW_SEARCH_FIELDS }) && !hasMatchingIssues) {
        return false;
      }
    }

    keys.add(rowKey);
    for (const k of parentIssueKeys) keys.add(k);
    return true;
  };

  const collectInitiative = (init: InitiativeNode, parentRowKey: string, visited: Set<string>): boolean => {
    if (visited.has(init.id)) return false;
    const nextVisited = new Set(visited);
    nextVisited.add(init.id);

    const rowKey = parentRowKey ? `${parentRowKey}/init:${init.id}` : `init:${init.id}`;
    const childInits = childInitsByParent.get(init.id) ?? [];
    const childProjs = childProjectsByInit.get(init.id) ?? [];
    const directChildCount = childInits.length + childProjs.length;

    let anyChildMatched = false;
    for (const sub of childInits) {
      if (collectInitiative(sub, rowKey, nextVisited)) anyChildMatched = true;
    }
    for (const proj of childProjs) {
      if (collectProject(proj, rowKey)) anyChildMatched = true;
    }

    if (filtersActive && spanMemo) {
      const span = computeDescendantDateSpan(init.id, initiativesById, projectsById, spanMemo);
      const baseRow = initiativeToRow(init, rowKey, 0, directChildCount, 0, false, span);
      if (!matchesFilters(baseRow, filters, { searchFields: ROW_SEARCH_FIELDS }) && !anyChildMatched) {
        return false;
      }
    }

    if (directChildCount > 0) {
      keys.add(rowKey);
    }
    return true;
  };

  const visitedRoots = new Set<string>(activeScope.kind === 'initiative' ? [activeScope.id] : []);
  if (activeScope.kind === 'workspace') {
    for (const init of topLevelInits) collectInitiative(init, '', visitedRoots);
    for (const proj of standaloneProjects) collectProject(proj, '');
  } else if (activeScope.kind === 'none') {
    for (const proj of standaloneProjects) collectProject(proj, '');
  } else {
    for (const init of childInitsByParent.get(activeScope.id) ?? []) collectInitiative(init, '', visitedRoots);
    for (const proj of childProjectsByInit.get(activeScope.id) ?? []) collectProject(proj, '');
  }

  return keys;
}

/**
 * Build the flat visible `GanttRowItem[]` tree and unscheduled drawer list for any `ActiveScope`.
 * Implements the `selected level - 1` default collapse rule and multi-level `hiddenInto` arrow roll-ups.
 */
export function buildWorkspaceTreeRows({
  activeScope,
  initiativesById,
  projectsById,
  tasksByProjectId,
  loadingProjectIds,
  expandedRowKeys,
  customOrder,
  filters,
  showExternal = true,
  sortRules,
  daysOff,
  projectRelations,
}: {
  activeScope: ActiveScope;
  initiativesById: ReadonlyMap<string, InitiativeNode>;
  projectsById: ReadonlyMap<string, ProjectNode>;
  tasksByProjectId: ReadonlyMap<string, LoadedProjectTasks>;
  loadingProjectIds?: ReadonlySet<string>;
  expandedRowKeys: ReadonlySet<string>;
  customOrder: string[];
  filters: Filters;
  showExternal?: boolean;
  sortRules?: readonly SortRule[] | undefined;
  daysOff?: readonly DayOff[] | undefined;
  projectRelations?: readonly ProjectRelationNode[] | undefined;
}): WorkspaceTreeResult {
  const hasSort = Boolean(sortRules && sortRules.length > 0);
  const hiddenInto = new Map<string, string>();
  const projectHiddenInto = new Map<string, string>();
  const memberProjectIds = getMemberProjectIds(activeScope, initiativesById, projectsById);
  const unloadedProjectIds: string[] = [];
  const loadedPrimaryTasks: Task[] = [];
  const loadedExternalTasks: Task[] = [];
  const loadedExternalUnscheduledTasks: Task[] = [];

  for (const projectId of memberProjectIds) {
    const loaded = tasksByProjectId.get(projectId);
    if (!loaded) {
      unloadedProjectIds.push(projectId);
    } else {
      loadedPrimaryTasks.push(...loaded.tasks);
    }
  }

  // Deduplicate external tasks that aren't already in memberProjectIds
  const seenExternalUuids = new Set<string>();
  for (const projectId of memberProjectIds) {
    const loaded = tasksByProjectId.get(projectId);
    if (!loaded) continue;
    for (const ext of loaded.externalTasks) {
      if (ext.projectId && memberProjectIds.has(ext.projectId)) continue;
      if (seenExternalUuids.has(ext.uuid)) continue;
      seenExternalUuids.add(ext.uuid);
      loadedExternalTasks.push(ext);
    }
    for (const ext of loaded.externalUnscheduledTasks) {
      if (ext.projectId && memberProjectIds.has(ext.projectId)) continue;
      if (seenExternalUuids.has(ext.uuid)) continue;
      seenExternalUuids.add(ext.uuid);
      loadedExternalUnscheduledTasks.push(ext);
    }
  }

  const filtersActive = hasActiveRowFilters(filters);

  // ---- Single Project Scope ----
  if (activeScope.kind === 'project') {
    const loaded = tasksByProjectId.get(activeScope.id);
    if (!loaded) {
      return {
        rows: [],
        hiddenInto,
        projectHiddenInto,
        memberProjectIds,
        unloadedProjectIds,
        loadedPrimaryTasks,
        loadedExternalTasks,
        loadedExternalUnscheduledTasks,
      };
    }

    const combinedLocal =
      loaded.unscheduledTasks.length > 0 ? [...loaded.tasks, ...loaded.unscheduledTasks] : loaded.tasks;
    const ordered = applyCustomOrder(combinedLocal, customOrder);
    const filtered = filterTasks(ordered, filters);
    const prepared = hasSort && sortRules ? sortItemsByRules(filtered, sortRules, undefined, daysOff) : filtered;
    const hierarchy = buildTaskHierarchy(prepared);

    const rows: GanttRowItem[] = [];
    const collapsedParents = new Set<string>();
    for (const t of hierarchy.tasks) {
      const childCount = (hierarchy.childIdsById.get(t.id) ?? []).length;
      if (childCount > 0 && !filtersActive && !expandedRowKeys.has(t.id)) {
        collapsedParents.add(t.id);
      }
    }

    for (const t of hierarchy.tasks) {
      const parentId = hierarchy.parentById.get(t.id);
      if (parentId) {
        const standIn = hiddenInto.get(parentId) ?? (collapsedParents.has(parentId) ? parentId : undefined);
        if (standIn) {
          hiddenInto.set(t.id, standIn);
          continue;
        }
      }
      const depth = hierarchy.depthById.get(t.id) ?? 0;
      const childCount = (hierarchy.childIdsById.get(t.id) ?? []).length;
      const isExpanded = childCount > 0 && !collapsedParents.has(t.id);
      rows.push(
        taskToRow(t, t.id, depth, childCount, isExpanded, Boolean(t.isUnscheduled), filtersActive && childCount > 0),
      );
    }

    const combinedExternal =
      loaded.externalUnscheduledTasks.length > 0
        ? [...loaded.externalTasks, ...loaded.externalUnscheduledTasks]
        : loaded.externalTasks;
    const visibleExt = filterExternalTasks(combinedExternal, filtered, filters, showExternal);
    const orderedExt =
      hasSort && sortRules
        ? sortItemsByRules(visibleExt, sortRules, undefined, daysOff)
        : mergeTasksWithExternalOrder([], visibleExt, customOrder);
    for (const ext of orderedExt) {
      rows.push(taskToRow(ext, ext.id, 0, 0, false, Boolean(ext.isUnscheduledExternal || ext.isUnscheduled)));
    }

    return {
      rows,
      hiddenInto,
      projectHiddenInto,
      memberProjectIds,
      unloadedProjectIds,
      loadedPrimaryTasks,
      loadedExternalTasks,
      loadedExternalUnscheduledTasks,
    };
  }

  // ---- Initiative / Workspace Scope ----
  const spanMemo = new Map<string, DescendantDateSpan>();
  const { roots: topLevelInits, childrenByParent: childInitsByParent } = buildInitiativeHierarchy(initiativesById);
  const { childProjectsByInit, standaloneProjects } = groupProjectsByInitiative(projectsById, initiativesById);
  standaloneProjects.sort((a, b) => a.name.localeCompare(b.name));
  for (const list of childProjectsByInit.values()) {
    list.sort((a, b) => a.name.localeCompare(b.name));
  }

  const mapDescendantsToAnchor = (initiativeId: string, anchorBarId: string, visited: Set<string> = new Set()) => {
    if (visited.has(initiativeId)) return;
    visited.add(initiativeId);
    for (const proj of childProjectsByInit.get(initiativeId) ?? []) {
      const projBarKey = `proj:${proj.id}`;
      if (!projectHiddenInto.has(projBarKey)) projectHiddenInto.set(projBarKey, anchorBarId);
      const loaded = tasksByProjectId.get(proj.id);
      if (loaded) {
        for (const t of loaded.tasks) {
          if (!hiddenInto.has(t.id)) hiddenInto.set(t.id, anchorBarId);
        }
      }
    }
    for (const sub of childInitsByParent.get(initiativeId) ?? []) {
      mapDescendantsToAnchor(sub.id, anchorBarId, visited);
    }
  };

  const rows: GanttRowItem[] = [];

  const { blocksById: projectBlocksById, blockedByById: projectBlockedByById } =
    projectRelations && projectRelations.length > 0
      ? buildProjectDependencyNameMaps(projectRelations, projectsById)
      : { blocksById: new Map<string, string[]>(), blockedByById: new Map<string, string[]>() };

  const emitProjectSubtree = (
    proj: ProjectNode,
    parentRowKey: string,
    depth: number,
  ): { matched: boolean; emittedRows: GanttRowItem[] } => {
    const rowKey = parentRowKey ? `${parentRowKey}/proj:${proj.id}` : `proj:${proj.id}`;
    const loaded = tasksByProjectId.get(proj.id);
    const isLoadingChildren = loadingProjectIds?.has(proj.id) ?? false;
    const baseRow = projectToRow(
      proj,
      rowKey,
      depth,
      false,
      isLoadingChildren,
      loaded,
      projectBlocksById.get(proj.id),
      projectBlockedByById.get(proj.id),
    );

    // Filter loaded issues (scheduled + unscheduled inline) if loaded
    const issueRows: GanttRowItem[] = [];
    const issueHiddenInto: Array<[string, string]> = [];
    if (loaded) {
      const combinedLocal =
        loaded.unscheduledTasks.length > 0 ? [...loaded.tasks, ...loaded.unscheduledTasks] : loaded.tasks;
      const ordered = applyCustomOrder(combinedLocal, customOrder);
      const filteredIssues = filterTasks(ordered, filters);
      const preparedIssues =
        hasSort && sortRules ? sortItemsByRules(filteredIssues, sortRules, undefined, daysOff) : filteredIssues;
      const hierarchy = buildTaskHierarchy(preparedIssues);
      const collapsedIssues = new Set<string>();
      for (const t of hierarchy.tasks) {
        const childCount = (hierarchy.childIdsById.get(t.id) ?? []).length;
        const issueKey = `${rowKey}/${t.id}`;
        if (childCount > 0 && !filtersActive && !expandedRowKeys.has(issueKey)) {
          collapsedIssues.add(t.id);
        }
      }
      const localHidden = new Map<string, string>();
      for (const t of hierarchy.tasks) {
        const pId = hierarchy.parentById.get(t.id);
        if (pId) {
          const standIn = localHidden.get(pId) ?? (collapsedIssues.has(pId) ? `${rowKey}/${pId}` : undefined);
          if (standIn) {
            localHidden.set(t.id, standIn);
            issueHiddenInto.push([t.id, standIn]);
            continue;
          }
        }
        const iDepth = depth + 1 + (hierarchy.depthById.get(t.id) ?? 0);
        const childCount = (hierarchy.childIdsById.get(t.id) ?? []).length;
        const issueKey = `${rowKey}/${t.id}`;
        const isIssueExpanded = childCount > 0 && !collapsedIssues.has(t.id);
        issueRows.push(
          taskToRow(
            t,
            issueKey,
            iDepth,
            childCount,
            isIssueExpanded,
            Boolean(t.isUnscheduled),
            filtersActive && childCount > 0,
          ),
        );
      }
    }

    const projectMatches = matchesFilters(baseRow, filters, { searchFields: ROW_SEARCH_FIELDS });
    const hasMatchingIssues = issueRows.length > 0;
    if (filtersActive && !projectMatches && !hasMatchingIssues) {
      return { matched: false, emittedRows: [] };
    }

    const effectiveExpanded = filtersActive
      ? hasMatchingIssues || expandedRowKeys.has(rowKey)
      : expandedRowKeys.has(rowKey);
    const isAutoExpanded = filtersActive && hasMatchingIssues;
    const row: GanttRowItem = { ...baseRow, isExpanded: effectiveExpanded, isAutoExpanded };

    const emittedRows: GanttRowItem[] = [row];
    if (effectiveExpanded) {
      for (const [taskId, standIn] of issueHiddenInto) {
        if (!hiddenInto.has(taskId)) hiddenInto.set(taskId, standIn);
      }
      emittedRows.push(...issueRows);
    } else if (loaded && !row.isUnscheduled) {
      for (const t of loaded.tasks) {
        if (!hiddenInto.has(t.id)) hiddenInto.set(t.id, rowKey);
      }
    }

    return { matched: true, emittedRows };
  };

  type TreeChildEntry =
    | { kind: 'initiative'; uuid: string; init: InitiativeNode }
    | { kind: 'project'; uuid: string; proj: ProjectNode };

  const emitOrderedSubtrees = (
    entries: TreeChildEntry[],
    emitOne: (entry: TreeChildEntry) => { matched: boolean; emittedRows: GanttRowItem[] },
  ): GanttRowItem[] => {
    const customOrdered = applyCustomOrder(entries, customOrder);
    if (!hasSort || !sortRules || customOrdered.length <= 1) {
      const out: GanttRowItem[] = [];
      for (const entry of customOrdered) {
        const res = emitOne(entry);
        if (res.matched) out.push(...res.emittedRows);
      }
      return out;
    }
    const groups: Array<{ head: GanttRowItem; emittedRows: GanttRowItem[] }> = [];
    const heads: GanttRowItem[] = [];
    const byHeadKey = new Map<string, GanttRowItem[]>();
    for (const entry of customOrdered) {
      const res = emitOne(entry);
      const head = res.emittedRows[0];
      if (!res.matched || !head) continue;
      groups.push({ head, emittedRows: res.emittedRows });
      heads.push(head);
      byHeadKey.set(head.rowKey, res.emittedRows);
    }
    if (groups.length <= 1) return groups[0]?.emittedRows ?? [];
    const out: GanttRowItem[] = [];
    for (const sortedHead of sortItemsByRules(heads, sortRules, undefined, daysOff)) {
      const subtree = byHeadKey.get(sortedHead.rowKey);
      if (subtree) out.push(...subtree);
    }
    return out;
  };

  const emitInitiativeSubtree = (
    init: InitiativeNode,
    parentRowKey: string,
    depth: number,
    visited: Set<string>,
  ): { matched: boolean; emittedRows: GanttRowItem[] } => {
    if (visited.has(init.id)) {
      return { matched: false, emittedRows: [] };
    }
    const nextVisited = new Set(visited);
    nextVisited.add(init.id);

    const rowKey = parentRowKey ? `${parentRowKey}/init:${init.id}` : `init:${init.id}`;
    const childInits = childInitsByParent.get(init.id) ?? [];
    const childProjs = childProjectsByInit.get(init.id) ?? [];
    const directChildCount = childInits.length + childProjs.length;
    const completedChildren =
      childInits.filter((c) => c.statusType === 'completed').length +
      childProjs.filter((p) => p.statusType === 'completed').length;
    const span = computeDescendantDateSpan(init.id, initiativesById, projectsById, spanMemo);
    const baseRow = initiativeToRow(init, rowKey, depth, directChildCount, completedChildren, false, span);

    const selfMatches = matchesFilters(baseRow, filters, { searchFields: ROW_SEARCH_FIELDS });
    const userExpanded = expandedRowKeys.has(rowKey);
    const shouldInspectChildren = directChildCount > 0 && (userExpanded || filtersActive);

    if (!shouldInspectChildren) {
      if (filtersActive && !selfMatches) {
        return { matched: false, emittedRows: [] };
      }
      if (!baseRow.isUnscheduled) {
        mapDescendantsToAnchor(init.id, rowKey);
      }
      return { matched: true, emittedRows: [baseRow] };
    }

    const mixedChildren: TreeChildEntry[] = [
      ...childInits.map((c) => ({ kind: 'initiative' as const, uuid: c.id, init: c })),
      ...childProjs.map((p) => ({ kind: 'project' as const, uuid: p.id, proj: p })),
    ];
    const childRows = emitOrderedSubtrees(mixedChildren, (child) =>
      child.kind === 'initiative'
        ? emitInitiativeSubtree(child.init, rowKey, depth + 1, nextVisited)
        : emitProjectSubtree(child.proj, rowKey, depth + 1),
    );
    const anyChildMatched = childRows.length > 0;

    if (filtersActive && !selfMatches && !anyChildMatched) {
      return { matched: false, emittedRows: [] };
    }

    const shouldDescend = filtersActive ? anyChildMatched || userExpanded : userExpanded;
    const effectiveExpanded = filtersActive ? childRows.length > 0 || userExpanded : userExpanded;
    const isAutoExpanded = filtersActive && childRows.length > 0;
    const finalRow: GanttRowItem = { ...baseRow, isExpanded: effectiveExpanded, isAutoExpanded };

    if (!shouldDescend) {
      if (!finalRow.isUnscheduled) {
        mapDescendantsToAnchor(init.id, rowKey);
      }
      return { matched: true, emittedRows: [finalRow] };
    }

    if (!effectiveExpanded && !finalRow.isUnscheduled) {
      mapDescendantsToAnchor(init.id, rowKey);
    }

    return {
      matched: true,
      emittedRows: [finalRow, ...childRows],
    };
  };

  const rootChildren: TreeChildEntry[] =
    activeScope.kind === 'workspace'
      ? [
          ...topLevelInits.map((c) => ({ kind: 'initiative' as const, uuid: c.id, init: c })),
          ...standaloneProjects.map((p) => ({ kind: 'project' as const, uuid: p.id, proj: p })),
        ]
      : activeScope.kind === 'none'
        ? standaloneProjects.map((p) => ({ kind: 'project' as const, uuid: p.id, proj: p }))
        : [
            ...(childInitsByParent.get(activeScope.id) ?? []).map((c) => ({
              kind: 'initiative' as const,
              uuid: c.id,
              init: c,
            })),
            ...(childProjectsByInit.get(activeScope.id) ?? []).map((p) => ({
              kind: 'project' as const,
              uuid: p.id,
              proj: p,
            })),
          ];

  const visitedRoots = new Set<string>(activeScope.kind === 'initiative' ? [activeScope.id] : []);
  rows.push(
    ...emitOrderedSubtrees(rootChildren, (entry) =>
      entry.kind === 'initiative'
        ? emitInitiativeSubtree(entry.init, '', 0, visitedRoots)
        : emitProjectSubtree(entry.proj, '', 0),
    ),
  );

  // In multi-parent hierarchies (e.g. a shared project under a collapsed initiative and an expanded one),
  // any issue or project that is actually visible in `rows` must never be rerouted to a collapsed sibling anchor.
  const visibleTaskIds = new Set<string>();
  const visibleProjectKeys = new Set<string>();
  for (const r of rows) {
    if (r.kind === 'issue') visibleTaskIds.add(r.id);
    else if (r.kind === 'project' && r.projectId) visibleProjectKeys.add(`proj:${r.projectId}`);
  }
  for (const id of visibleTaskIds) {
    hiddenInto.delete(id);
  }
  for (const pk of visibleProjectKeys) {
    projectHiddenInto.delete(pk);
  }

  return {
    rows,
    hiddenInto,
    projectHiddenInto,
    memberProjectIds,
    unloadedProjectIds,
    loadedPrimaryTasks,
    loadedExternalTasks,
    loadedExternalUnscheduledTasks,
  };
}
