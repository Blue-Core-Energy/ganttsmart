import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';
import {
  DebounceCancelled,
  LinearAuthExpired,
  type ProjectExternalLink,
  createEntityExternalLink,
  createIssueRelation,
  fetchAssignableUsers,
  fetchEntityExternalLinks,
  fetchInitiatives,
  fetchIssueByIdentifier,
  fetchIssues,
  fetchProjectDirectory,
  fetchProjectMilestonesBatch,
  fetchProjectRelations,
  fetchProjectStatuses,
  fetchProjects,
  fetchWorkflowStates,
  findActiveExternalLink,
  removeIssueRelation,
  updateInitiativeOwner,
  updateInitiativePriority,
  updateInitiativeSchedule,
  updateInitiativeStatus,
  updateInitiativeTitle,
  updateIssueAssignee,
  updateIssueDueDate,
  updateIssueMilestone,
  updateIssuePriority,
  updateIssueSchedule,
  updateIssueStartDate,
  updateIssueState,
  updateIssueTitle,
  updateMilestoneTargetDate,
  updateProjectLead,
  updateProjectPriority,
  updateProjectSchedule,
  updateProjectStatus,
  updateProjectTitle,
  writeIssueScheduleImmediate,
} from '@/api/linear';
import { toast, toastError, toastSuccess } from '@/components/toastStore';
import {
  PRIORITY_MAP,
  type ActiveScope,
  type AssignableUser,
  type DayOff,
  type Filters,
  type GanttRowItem,
  type InitiativeNode,
  type InitiativeStatus,
  type Milestone,
  type Project,
  type ProjectNode,
  type ProjectRelationNode,
  type ProjectStatus,
  type ProjectSummary,
  type ScopeKind,
  type Task,
  type WorkflowState,
} from '@/types';
import { buildEntityDeepLink, resolveActiveScope } from '@/utils/projectDeepLink';
import {
  clampDayWidth,
  defaultDayWidthForScope,
  deriveTimeScale,
  loadDayWidthForScope,
  saveDayWidthForScope,
  ZOOM_STEP,
  zoomDayWidth,
} from '@/utils/timelineZoom';
import {
  planCascadeSchedule,
  planRelationCascade,
  type CascadeEdit,
  type CascadePlanResult,
  type TaskScheduleUpdate,
} from '@/utils/cascadeSchedule';
import { filterExternalTasks, mergeTasksWithExternalOrder, pruneUnlinkedExternalTasks } from '@/utils/crossProject';
import { planDayOffSnap, saveScheduleSnap, type ScheduleSnap } from '@/utils/daysOff';
import { wouldCreateDependencyCycle } from '@/utils/dependencies';
import { isIgnoredTask } from '@/utils/issues';
import { compact } from '@/utils/compact';
import { normalizeInitiativeStatusType, normalizeProjectStatusType } from '@/utils/scheduleState';
import { isValidColumnKey, reconcileSortWithVisibleColumns, type ColumnKey } from '@/utils/scheduleColumns';
import {
  applyCustomOrder,
  filterTasks,
  hasActiveRowFilters,
  isTaskDone,
  reorderWithinHierarchy,
  type SortRule,
} from '@/utils/tasks';
import { useLatestRef } from '@/utils/useLatestRef';
import { buildWorkspaceTreeRows, collectExpandableRowKeys, type LoadedProjectTasks } from '@/utils/workspaceTree';
import { applyWorkflowStateToTask, findWorkflowStateForTask } from '@/utils/workflowStates';

const POLL_INTERVAL_MS = 30_000; // 30 seconds
const SELECTED_SCOPE_STORAGE_KEY = 'linear_selected_scope';
const SELECTED_PROJECT_STORAGE_KEY = 'linear_selected_project';
const BATCH_LOAD_CONCURRENCY = 4;
const UNFILTERED_FILTERS: Filters = {
  assignee: '',
  status: '',
  search: '',
  dateFrom: '',
  dateTo: '',
  showCompleted: true,
};

const customOrderKey = (scopeKey: string) => `linear_custom_order_${scopeKey}`;
const sortRulesKey = (scopeKey: string) => `linear_sort_${scopeKey}`;

function scopeOrderKey(scope: ActiveScope): string {
  if (scope.kind === 'project') return scope.id;
  if (scope.kind === 'initiative') return scope.id ? `init_${scope.id}` : '';
  if (scope.kind === 'none') return 'none';
  return 'workspace';
}

function scopeKeyString(scope: ActiveScope): string {
  return `${scope.kind}:${scope.id}`;
}

function isUnresolvedInitialScope(
  scope: ActiveScope,
  initiativesById: Map<string, InitiativeNode>,
  projectsById: Map<string, ProjectNode>,
): boolean {
  return scope.kind === 'project' && !scope.id && initiativesById.size === 0 && projectsById.size === 0;
}

function loadSavedScope(): ActiveScope | null {
  try {
    const raw = localStorage.getItem(SELECTED_SCOPE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveScope>;
    if (
      parsed.kind === 'workspace' ||
      parsed.kind === 'none' ||
      parsed.kind === 'initiative' ||
      parsed.kind === 'project'
    ) {
      return { kind: parsed.kind, id: typeof parsed.id === 'string' ? parsed.id : '' };
    }
  } catch {
    // Ignore invalid storage
  }
  return null;
}

function saveSelectedScope(scope: ActiveScope): void {
  try {
    localStorage.setItem(SELECTED_SCOPE_STORAGE_KEY, JSON.stringify(scope));
    if (scope.kind === 'project' && scope.id) {
      localStorage.setItem(SELECTED_PROJECT_STORAGE_KEY, scope.id);
    }
  } catch {
    // Ignore storage errors
  }
}

/** Read the persisted custom display order for a scope (uuids). */
function loadCustomOrder(scopeKey: string): string[] {
  if (!scopeKey) return [];
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(customOrderKey(scopeKey)) || '[]');
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function normalizeSortRules(rules: unknown): SortRule[] {
  if (!Array.isArray(rules)) return [];
  const seen = new Set<ColumnKey>();
  const out: SortRule[] = [];
  for (const r of rules) {
    if (!r || typeof r !== 'object') continue;
    const { key, direction } = r as { key?: unknown; direction?: unknown };
    if (!isValidColumnKey(key) || (direction !== 'asc' && direction !== 'desc') || seen.has(key)) continue;
    seen.add(key);
    out.push({ key, direction });
  }
  return out;
}

/** Read the persisted column sort rules for a scope. */
function loadSortRules(scopeKey: string): SortRule[] {
  if (!scopeKey) return [];
  try {
    const raw = localStorage.getItem(sortRulesKey(scopeKey));
    return raw ? normalizeSortRules(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

function saveSortRules(scopeKey: string, rules: readonly SortRule[]): void {
  if (!scopeKey) return;
  try {
    if (rules.length === 0) localStorage.removeItem(sortRulesKey(scopeKey));
    else localStorage.setItem(sortRulesKey(scopeKey), JSON.stringify(rules));
  } catch {
    // Ignore storage errors
  }
}

export type RequestedScopeInput = string | { kind: ScopeKind; value: string } | null | undefined;

function buildInitialSearchString(requested?: RequestedScopeInput): string {
  if (!requested) return '';
  if (typeof requested === 'string') {
    const trimmed = requested.trim();
    return trimmed ? `?${new URLSearchParams({ project: trimmed }).toString()}` : '';
  }
  if (requested.kind === 'workspace') return '?scope=workspace';
  if (requested.kind === 'none') return '?scope=none';
  const val = requested.value.trim();
  if (!val) return '';
  return `?${new URLSearchParams({ [requested.kind === 'initiative' ? 'initiative' : 'project']: val }).toString()}`;
}

interface UndoCommand {
  id: string;
  targetKey: string;
  targetKeys?: readonly string[];
  label: string;
  revertLocal: () => void;
  revertPersist?: (() => Promise<void>) | null;
  rollbackRevert?: () => void;
}

type FieldPatch<T> = { [K in keyof T]?: T[K] | undefined };

function mergePatch<T extends object>(base: T, patch: FieldPatch<T>): T {
  const out = { ...base } as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) Reflect.deleteProperty(out, k);
    else out[k] = v;
  }
  return out as T;
}

interface NodeStore<T extends { name: string }> {
  kind: 'project' | 'initiative';
  mapRef: RefObject<Map<string, T>>;
  setMap: Dispatch<SetStateAction<Map<string, T>>>;
  pendingBasesRef: RefObject<Map<string, { snapshot: FieldPatch<T>; token: symbol }>>;
}

const EMPTY_DAYS_OFF: readonly DayOff[] = [];
const EMPTY_SCHEDULE_UPDATES: ReadonlyMap<string, TaskScheduleUpdate> = new Map();

function indexCascadeUpdates(
  updates: readonly TaskScheduleUpdate[],
): [Map<string, TaskScheduleUpdate>, Map<string, Task>] {
  const byUuid = new Map<string, TaskScheduleUpdate>();
  const restore = new Map<string, Task>();
  for (const u of updates) {
    byUuid.set(u.task.uuid, u);
    restore.set(u.task.uuid, u.task);
  }
  return [byUuid, restore];
}

function applyScheduleUpdatesToList(
  list: Task[],
  updatesByUuid: ReadonlyMap<string, TaskScheduleUpdate>,
  restoreByUuid?: ReadonlyMap<string, Task>,
): Task[] {
  let next: Task[] | null = null;
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    if (!t) continue;
    const u = updatesByUuid.get(t.uuid);
    const orig = u ? undefined : restoreByUuid?.get(t.uuid);
    if (!u && !orig) continue;
    if (!next) next = list.slice();
    next[i] = u
      ? mergePatch(t, {
          startDate: u.nextStartDate,
          due: u.nextDue,
          isDueImplicit: undefined,
          ...(u.promoted ? { isUnscheduled: undefined, isUnscheduledExternal: undefined } : {}),
        })
      : mergePatch(t, {
          startDate: orig?.startDate ?? null,
          due: orig?.due ?? '',
          isDueImplicit: orig?.isDueImplicit,
        });
  }
  return next ?? list;
}

const TASK_LIST_KEYS = ['tasks', 'unscheduledTasks', 'externalTasks', 'externalUnscheduledTasks'] as const;

function patchLoadedSchedule(
  loaded: LoadedProjectTasks,
  updatesByUuid: ReadonlyMap<string, TaskScheduleUpdate>,
  restoreByUuid?: ReadonlyMap<string, Task>,
): LoadedProjectTasks {
  if (updatesByUuid.size === 0 && (!restoreByUuid || restoreByUuid.size === 0)) return loaded;
  let next: LoadedProjectTasks | null = null;
  for (const key of TASK_LIST_KEYS) {
    const prevList = loaded[key];
    const nextList = applyScheduleUpdatesToList(prevList, updatesByUuid, restoreByUuid);
    if (nextList !== prevList) {
      if (!next) next = { ...loaded };
      next[key] = nextList;
    }
  }
  return next ?? loaded;
}

function taskSchedulePatch(task: Task): { startDate: string | null; dueDate: string | null } {
  return {
    startDate: task.startDate,
    dueDate: task.isDueImplicit ? null : task.due || null,
  };
}

async function runInBatches<T>(
  items: readonly T[],
  fn: (item: T) => Promise<void>,
  stopOnError = true,
): Promise<{ succeeded: T[]; firstError: unknown; authExpired: LinearAuthExpired | null }> {
  const succeeded: T[] = [];
  let firstError: unknown = null;
  let authExpired: LinearAuthExpired | null = null;
  for (let i = 0; i < items.length; i += BATCH_LOAD_CONCURRENCY) {
    const chunk = items.slice(i, i + BATCH_LOAD_CONCURRENCY);
    const settled = await Promise.allSettled(chunk.map((item) => fn(item)));
    for (let j = 0; j < settled.length; j++) {
      const res = settled[j];
      const item = chunk[j];
      if (!res || !item) continue;
      if (res.status === 'fulfilled') {
        succeeded.push(item);
      } else {
        if (firstError === null) firstError = res.reason;
        if (authExpired === null && res.reason instanceof LinearAuthExpired) authExpired = res.reason;
      }
    }
    if (authExpired || (stopOnError && firstError !== null)) break;
  }
  return { succeeded, firstError, authExpired };
}

async function syncCascadeBatch(
  updates: readonly TaskScheduleUpdate[],
  mode: 'apply' | 'revert',
  compensateExtra?: () => Promise<void>,
): Promise<void> {
  if (updates.length === 0) return;
  const writePatch = (u: TaskScheduleUpdate, forward: boolean) =>
    writeIssueScheduleImmediate(
      u.task.uuid,
      forward ? { startDate: u.nextStartDate, dueDate: u.nextDue } : taskSchedulePatch(u.task),
    );
  const forward = mode === 'apply';
  const { succeeded, firstError, authExpired } = await runInBatches(updates, (u) => writePatch(u, forward));
  if (firstError === null) return;
  if (authExpired) throw authExpired;

  let compAuth: LinearAuthExpired | null = null;
  if (compensateExtra) {
    try {
      await compensateExtra();
    } catch (e) {
      if (e instanceof LinearAuthExpired) compAuth = e;
    }
  }
  if (compAuth) throw compAuth;
  const comp = await runInBatches(succeeded, (u) => writePatch(u, !forward), false);
  if (comp.authExpired) throw comp.authExpired;
  throw firstError instanceof Error ? firstError : new Error('Schedule update failed');
}

interface MutateTaskFieldParams {
  taskUuid: string;
  debounceGroupKey?: string;
  apply: (task: Task) => Task;
  /** Reads the fields touched by `apply`, so they can be restored without touching other edits */
  fields: (task: Task) => FieldPatch<Task>;
  validate?: (task: Task) => string | null;
  planCascade?: (tasks: readonly Task[], baseTask: Task) => CascadePlanResult;
  persist: () => Promise<void>;
  undoPersist?: ((task: Task) => Promise<void>) | null;
  successMessage: string;
  undoLabel: string;
  failureMessage: string;
  promoteUnscheduled?: boolean;
  onRetry?: () => Promise<boolean>;
}

let undoIdCounter = 0;
function nextUndoId(): string {
  undoIdCounter = (undoIdCounter + 1) % 1_000_000;
  return `undo-${Date.now()}-${undoIdCounter}`;
}

function projectIdFromRowKey(rowKey: string): string | null {
  const match = rowKey.match(/(?:^|\/)proj:([^/]+)$/);
  return match?.[1] ?? null;
}

function initiativeIdFromRowKey(rowKey: string): string | null {
  const match = rowKey.match(/(?:^|\/)init:([^/]+)$/);
  return match?.[1] ?? null;
}

function parentRowPrefix(rowKey: string): string {
  const idx = rowKey.lastIndexOf('/');
  return idx === -1 ? '' : rowKey.slice(0, idx);
}

function directScopeProjectIds(
  scope: ActiveScope,
  projects: Iterable<ProjectNode>,
  initiativesById: ReadonlyMap<string, InitiativeNode>,
): string[] {
  if (scope.kind === 'project') return scope.id ? [scope.id] : [];
  const ids: string[] = [];
  for (const p of projects) {
    if (scope.kind === 'workspace' || scope.kind === 'none') {
      const hasKnownInit = p.initiativeIds.some((id) => initiativesById.has(id));
      if (!hasKnownInit) ids.push(p.id);
    } else if (p.initiativeIds.includes(scope.id)) {
      ids.push(p.id);
    }
  }
  return ids;
}

function spliceSiblingsIntoCustomOrder(
  currentOrder: string[],
  reorderedSiblings: string[],
  siblingSet: ReadonlySet<string>,
): string[] {
  const result: string[] = [];
  let idx = 0;
  for (const u of currentOrder) {
    if (siblingSet.has(u)) {
      const next = reorderedSiblings[idx++];
      if (next !== undefined) result.push(next);
    } else {
      result.push(u);
    }
  }
  while (idx < reorderedSiblings.length) {
    const next = reorderedSiblings[idx++];
    if (next !== undefined) result.push(next);
  }
  return result;
}

type FetchIssuesResult = Awaited<ReturnType<typeof fetchIssues>>;

export function useLinearData(
  onAuthError?: () => void,
  requestedScopeOrProjectId?: RequestedScopeInput,
  daysOffEntries: readonly DayOff[] = EMPTY_DAYS_OFF,
) {
  const requestedScopeRef = useLatestRef(requestedScopeOrProjectId);
  const daysOffEntriesRef = useLatestRef(daysOffEntries);
  const onAuthErrorRef = useLatestRef(onAuthError);
  const undoQueueRef = useRef<Promise<unknown>>(Promise.resolve());

  const [initiativesById, setInitiativesById] = useState<Map<string, InitiativeNode>>(() => new Map());
  const [projectsById, setProjectsById] = useState<Map<string, ProjectNode>>(() => new Map());
  const [projectRelations, setProjectRelations] = useState<ProjectRelationNode[]>([]);
  const [projectStatuses, setProjectStatuses] = useState<ProjectStatus[]>([]);
  const [tasksByProjectId, setTasksByProjectId] = useState<Map<string, LoadedProjectTasks>>(() => new Map());
  const [loadingProjectIds, setLoadingProjectIds] = useState<Set<string>>(() => new Set());
  const [loadingAllProjects, setLoadingAllProjects] = useState(false);

  const [activeScope, setActiveScope] = useState<ActiveScope>({ kind: 'project', id: '' });
  const [preferredInitiativePath, setPreferredInitiativePath] = useState<string[]>([]);
  const [expandedRowKeys, setExpandedRowKeys] = useState<Set<string>>(() => new Set());

  const [linearProjectUrl, setLinearProjectUrl] = useState<string | null>(null);
  const [projectExternalLinks, setProjectExternalLinks] = useState<ProjectExternalLink[]>([]);
  const [linkingToLinear, setLinkingToLinear] = useState(false);

  const [showExternal, setShowExternalState] = useState<boolean>(() => {
    try {
      return localStorage.getItem('gantt_show_external') !== '0';
    } catch {
      return true;
    }
  });
  const [allowExternalEdits, setAllowExternalEdits] = useState(false);

  const [workflowStatesByTeam, setWorkflowStatesByTeam] = useState<Record<string, WorkflowState[]>>({});
  const workflowStatesByTeamRef = useLatestRef(workflowStatesByTeam);
  const workflowStates = useMemo(() => Object.values(workflowStatesByTeam).flat(), [workflowStatesByTeam]);
  const [spinnerLoading, setSpinnerLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const loading = spinnerLoading || initialLoading;
  const [error, setError] = useState('');
  const [lastSynced, setLastSynced] = useState('');
  const [dayWidth, setDayWidthState] = useState<number>(() => loadDayWidthForScope('project'));
  const dayWidthRef = useLatestRef(dayWidth);
  const [filters, setFilters] = useState<Filters>({
    assignee: '',
    status: '',
    search: '',
    dateFrom: '',
    dateTo: '',
    showCompleted: true,
  });

  const initialLoadAttemptedRef = useRef(false);
  const directoryLoadSeqRef = useRef(0);
  const hasResolvedInitialScopeRef = useRef(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pendingMutations = useRef(0);
  const mutationEpochRef = useRef(0);
  const spinnerCountRef = useRef(0);
  const activeScopeRef = useLatestRef<ActiveScope>(activeScope);

  const pendingTaskBasesRef = useRef<
    Map<
      string,
      {
        snapshot: FieldPatch<Task>;
        promotedLocalPids: Set<string>;
        promotedExternalPids: Set<string>;
        originalTasksByPid: Map<string, Task>;
        downstreamOriginals: Map<string, Task>;
        token: symbol;
      }
    >
  >(new Map());
  const pendingProjectBasesRef = useRef<Map<string, { snapshot: FieldPatch<ProjectNode>; token: symbol }>>(new Map());
  const pendingInitiativeBasesRef = useRef<Map<string, { snapshot: FieldPatch<InitiativeNode>; token: symbol }>>(
    new Map(),
  );
  const pendingMilestoneBasesRef = useRef<Map<string, { prevTargetDate: string | null; token: symbol }>>(new Map());

  const initiativesByIdRef = useLatestRef(initiativesById);
  const projectsByIdRef = useLatestRef(projectsById);
  const tasksByProjectIdRef = useLatestRef(tasksByProjectId);
  const loadingProjectIdsRef = useLatestRef(loadingProjectIds);
  const loadingAllScopeKeyRef = useRef<string | null>(null);
  const expandAllPendingRef = useRef<string | null>(null);
  const inFlightProjectFetchesRef = useRef<
    Map<string, { promise: Promise<FetchIssuesResult>; seq: number; startEpoch: number; startedWithPending: boolean }>
  >(new Map());
  const projectLoadSeqRef = useRef<Map<string, number>>(new Map());
  const expandedRowKeysRef = useLatestRef(expandedRowKeys);
  const loadedMilestoneProjectIdsRef = useRef<Set<string>>(new Set());

  const undoStackRef = useRef<UndoCommand[]>([]);

  const initiatives = useMemo(
    () => [...initiativesById.values()].sort((a, b) => a.name.localeCompare(b.name)),
    [initiativesById],
  );
  const projectNodes = useMemo(
    () => [...projectsById.values()].sort((a, b) => a.name.localeCompare(b.name)),
    [projectsById],
  );
  const projects: Project[] = useMemo(() => projectNodes.map((p) => ({ id: p.id, name: p.name })), [projectNodes]);

  const selectedProjectId = activeScope.kind === 'project' ? activeScope.id : '';
  const activeProjectNode = selectedProjectId ? projectsById.get(selectedProjectId) : undefined;
  const activeInitiativeNode =
    activeScope.kind === 'initiative' && activeScope.id ? initiativesById.get(activeScope.id) : undefined;

  const projectName =
    activeScope.kind === 'project'
      ? activeProjectNode?.name || ''
      : activeScope.kind === 'initiative'
        ? activeInitiativeNode?.name || ''
        : activeScope.kind === 'none'
          ? 'None'
          : 'Initiative';
  const projectStartDate = activeScope.kind === 'project' ? (activeProjectNode?.startDate ?? null) : null;
  const projectTargetDate = activeScope.kind === 'project' ? (activeProjectNode?.targetDate ?? null) : null;
  const milestones = useMemo(
    () => (activeScope.kind === 'project' ? (activeProjectNode?.milestones ?? []) : []),
    [activeScope.kind, activeProjectNode],
  );

  const orderKey = scopeOrderKey(activeScope);
  const [customOrder, setCustomOrder] = useState<string[]>(() => loadCustomOrder(orderKey));
  const [sortRules, setSortRulesState] = useState<SortRule[]>(() => loadSortRules(orderKey));
  const sortRulesRef = useLatestRef(sortRules);

  const syncSortForScope = useCallback(
    (key: string) => {
      const loaded = loadSortRules(key);
      sortRulesRef.current = loaded;
      setSortRulesState(loaded);
    },
    [sortRulesRef],
  );

  useEffect(() => {
    setCustomOrder(loadCustomOrder(orderKey));
    syncSortForScope(orderKey);
  }, [orderKey, syncSortForScope]);

  const applySortRules = useCallback(
    (next: SortRule[]) => {
      sortRulesRef.current = next;
      saveSortRules(scopeOrderKey(activeScopeRef.current), next);
      setSortRulesState(next);
    },
    [activeScopeRef, sortRulesRef],
  );

  const setSortRules = useCallback(
    (rules: SortRule[]) => {
      applySortRules(normalizeSortRules(rules));
    },
    [applySortRules],
  );

  const toggleSort = useCallback(
    (key: ColumnKey, additive = false) => {
      const current = sortRulesRef.current;
      if (!additive) {
        const hasOtherColumns = current.some((r) => r.key !== key);
        const dir = current.find((r) => r.key === key)?.direction;
        if (hasOtherColumns || !dir) {
          applySortRules([{ key, direction: 'asc' }]);
        } else if (dir === 'asc') {
          applySortRules([{ key, direction: 'desc' }]);
        } else {
          applySortRules([]);
        }
        return;
      }

      const idx = current.findIndex((r) => r.key === key);
      if (idx === -1) {
        applySortRules([...current, { key, direction: 'asc' }]);
      } else if (current[idx]?.direction === 'asc') {
        applySortRules(current.map((r, i) => (i === idx ? { key: r.key, direction: 'desc' } : r)));
      } else {
        applySortRules(current.filter((_, i) => i !== idx));
      }
    },
    [applySortRules, sortRulesRef],
  );

  const clearSort = useCallback(() => {
    if (sortRulesRef.current.length > 0) applySortRules([]);
  }, [applySortRules, sortRulesRef]);

  const reconcileSortColumns = useCallback(
    (visibleColumns: readonly ColumnKey[]) => {
      const { nextSortRules, changed } = reconcileSortWithVisibleColumns(sortRulesRef.current, visibleColumns);
      if (changed) applySortRules(nextSortRules);
    },
    [applySortRules, sortRulesRef],
  );

  const setShowExternal = useCallback((show: boolean) => {
    setShowExternalState(show);
    try {
      localStorage.setItem('gantt_show_external', show ? '1' : '0');
    } catch {
      // localStorage unavailable
    }
  }, []);

  const deferredSearch = useDeferredValue(filters.search);
  const deferredFilters = useMemo<Filters>(
    () => ({
      assignee: filters.assignee,
      status: filters.status,
      search: deferredSearch,
      dateFrom: filters.dateFrom,
      dateTo: filters.dateTo,
      showCompleted: filters.showCompleted,
    }),
    [filters.assignee, filters.status, deferredSearch, filters.dateFrom, filters.dateTo, filters.showCompleted],
  );

  const durationDaysOff = useMemo(
    () => (sortRules.some((r) => r.key === 'duration') ? daysOffEntries : undefined),
    [sortRules, daysOffEntries],
  );

  // Unfiltered tree derivation is memoized independently of deferredFilters so keystrokes don't run a second pass
  const unfilteredTreeResult = useMemo(
    () =>
      buildWorkspaceTreeRows({
        activeScope,
        initiativesById,
        projectsById,
        tasksByProjectId,
        loadingProjectIds,
        expandedRowKeys,
        customOrder,
        filters: UNFILTERED_FILTERS,
        showExternal,
        sortRules,
        daysOff: durationDaysOff,
        projectRelations,
      }),
    [
      activeScope,
      initiativesById,
      projectsById,
      tasksByProjectId,
      loadingProjectIds,
      expandedRowKeys,
      customOrder,
      showExternal,
      sortRules,
      durationDaysOff,
      projectRelations,
    ],
  );

  // Build unified tree rows + compatibility task lists
  const treeResult = useMemo(() => {
    const hasAnyRowOrCompletedFilter = hasActiveRowFilters(deferredFilters) || !deferredFilters.showCompleted;
    if (!hasAnyRowOrCompletedFilter) return unfilteredTreeResult;
    return buildWorkspaceTreeRows({
      activeScope,
      initiativesById,
      projectsById,
      tasksByProjectId,
      loadingProjectIds,
      expandedRowKeys,
      customOrder,
      filters: deferredFilters,
      showExternal,
      sortRules,
      daysOff: durationDaysOff,
      projectRelations,
    });
  }, [
    unfilteredTreeResult,
    activeScope,
    initiativesById,
    projectsById,
    tasksByProjectId,
    loadingProjectIds,
    expandedRowKeys,
    customOrder,
    deferredFilters,
    showExternal,
    sortRules,
    durationDaysOff,
    projectRelations,
  ]);

  const activeLoaded = selectedProjectId ? tasksByProjectId.get(selectedProjectId) : undefined;
  const memberProjectIdsRef = useLatestRef(treeResult.memberProjectIds);
  const deferredFiltersRef = useLatestRef(deferredFilters);
  const unloadedProjectIdsRef = useLatestRef(treeResult.unloadedProjectIds);

  const expandableRowKeys = useMemo(
    () =>
      collectExpandableRowKeys({
        activeScope,
        initiativesById,
        projectsById,
        tasksByProjectId,
        filters: deferredFilters,
      }),
    [activeScope, initiativesById, projectsById, tasksByProjectId, deferredFilters],
  );
  const expandableRowCount = expandableRowKeys.size;
  const allExpanded = useMemo(() => {
    if (expandableRowCount === 0) return false;
    for (const key of expandableRowKeys) {
      if (!expandedRowKeys.has(key)) return false;
    }
    return true;
  }, [expandableRowKeys, expandableRowCount, expandedRowKeys]);

  const externalProjects = useMemo(() => {
    if (activeScope.kind === 'project') {
      return activeLoaded?.externalProjects ?? [];
    }
    const byId = new Map<string, ProjectSummary>();
    for (const pid of treeResult.memberProjectIds) {
      for (const ep of tasksByProjectId.get(pid)?.externalProjects ?? []) {
        if (!treeResult.memberProjectIds.has(ep.id) && !byId.has(ep.id)) byId.set(ep.id, ep);
      }
    }
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }, [activeScope.kind, activeLoaded, treeResult.memberProjectIds, tasksByProjectId]);

  const tasks = useMemo(
    () => (activeScope.kind === 'project' ? (activeLoaded?.tasks ?? []) : treeResult.loadedPrimaryTasks),
    [activeScope.kind, activeLoaded, treeResult.loadedPrimaryTasks],
  );

  const unscheduledTasks = useMemo(() => {
    if (activeScope.kind === 'project') return activeLoaded?.unscheduledTasks ?? [];
    const list: Task[] = [];
    for (const pid of treeResult.memberProjectIds) {
      const loaded = tasksByProjectId.get(pid);
      if (loaded) list.push(...loaded.unscheduledTasks);
    }
    return list;
  }, [activeScope.kind, activeLoaded, treeResult.memberProjectIds, tasksByProjectId]);

  const externalTasks = useMemo(
    () => (activeScope.kind === 'project' ? (activeLoaded?.externalTasks ?? []) : treeResult.loadedExternalTasks),
    [activeScope.kind, activeLoaded, treeResult.loadedExternalTasks],
  );

  const externalUnscheduledTasks = useMemo(
    () =>
      activeScope.kind === 'project'
        ? (activeLoaded?.externalUnscheduledTasks ?? [])
        : treeResult.loadedExternalUnscheduledTasks,
    [activeScope.kind, activeLoaded, treeResult.loadedExternalUnscheduledTasks],
  );

  const orderedTasks = useMemo(() => applyCustomOrder(tasks, customOrder), [tasks, customOrder]);
  const filteredTasks = useMemo(() => filterTasks(orderedTasks, deferredFilters), [orderedTasks, deferredFilters]);
  const orderedAllTasks = useMemo(
    () => mergeTasksWithExternalOrder(tasks, externalTasks, customOrder),
    [tasks, externalTasks, customOrder],
  );
  const visibleExternalTasks = useMemo(
    () => filterExternalTasks(externalTasks, filteredTasks, deferredFilters, showExternal),
    [externalTasks, filteredTasks, deferredFilters, showExternal],
  );
  const displayTasks = useMemo(() => {
    const visibleLocalIds = new Set(filteredTasks.map((t) => t.uuid));
    const visibleExtIds = new Set(visibleExternalTasks.map((t) => t.uuid));
    return orderedAllTasks.filter((t) => (t.isExternal ? visibleExtIds.has(t.uuid) : visibleLocalIds.has(t.uuid)));
  }, [orderedAllTasks, filteredTasks, visibleExternalTasks]);

  const allKnownTasks = useMemo(() => {
    const seen = new Set<string>();
    const list: Task[] = [];
    const pushAll = (items: Task[]) => {
      for (const t of items) {
        if (!seen.has(t.uuid)) {
          seen.add(t.uuid);
          list.push(t);
        }
      }
    };
    pushAll(tasks);
    pushAll(unscheduledTasks);
    pushAll(externalTasks);
    pushAll(externalUnscheduledTasks);
    for (const loaded of tasksByProjectId.values()) {
      pushAll(loaded.tasks);
      pushAll(loaded.unscheduledTasks);
    }
    return list;
  }, [tasks, unscheduledTasks, externalTasks, externalUnscheduledTasks, tasksByProjectId]);

  const assignees = useMemo(() => {
    const set = new Set<string>();
    for (const r of unfilteredTreeResult.rows) {
      if (r.assignee) set.add(r.assignee);
    }
    for (const t of tasks) {
      if (t.assignee) set.add(t.assignee);
    }
    return [...set].sort();
  }, [unfilteredTreeResult.rows, tasks]);

  const statuses = useMemo(() => {
    const set = new Set<string>();
    for (const r of unfilteredTreeResult.rows) {
      if ((filters.showCompleted || !isTaskDone(r)) && r.status) set.add(r.status);
    }
    for (const t of tasks) {
      if ((filters.showCompleted || !isTaskDone(t)) && t.status) set.add(t.status);
    }
    return [...set].sort();
  }, [unfilteredTreeResult.rows, tasks, filters.showCompleted]);

  const tasksRef = useLatestRef(tasks);
  const unscheduledTasksRef = useLatestRef(unscheduledTasks);
  const externalTasksRef = useLatestRef(externalTasks);
  const externalUnscheduledTasksRef = useLatestRef(externalUnscheduledTasks);
  const allKnownTasksRef = useLatestRef(allKnownTasks);
  const showExternalRef = useLatestRef(showExternal);

  const updateProjectTasksInCache = useCallback(
    (projectId: string, updater: (prev: LoadedProjectTasks) => LoadedProjectTasks) => {
      setTasksByProjectId((prev) => {
        const current = prev.get(projectId);
        if (!current) return prev;
        const next = new Map(prev);
        next.set(projectId, updater(current));
        return next;
      });
    },
    [],
  );

  const updateAllCachedTasks = useCallback(
    (updater: (prev: LoadedProjectTasks, projectId: string) => LoadedProjectTasks) => {
      setTasksByProjectId((prev) => {
        let changed = false;
        const next = new Map<string, LoadedProjectTasks>();
        for (const [pid, loaded] of prev.entries()) {
          const updated = updater(loaded, pid);
          if (updated !== loaded) changed = true;
          next.set(pid, updated);
        }
        return changed ? next : prev;
      });
    },
    [],
  );

  const treeRowsRef = useLatestRef(treeResult.rows);
  const customOrderRef = useLatestRef(customOrder);

  // Reorder rows (supports issue hierarchy reorder AND sibling initiative/project reorder)
  const reorderTask = useCallback(
    (draggedIdOrRowKey: string, targetIdOrRowKey: string, placeAfter: boolean) => {
      if (sortRulesRef.current.length > 0) {
        toast('Clear active sort to reorder rows manually', 'info');
        return;
      }
      if (draggedIdOrRowKey === targetIdOrRowKey) return;

      const visibleRows = treeRowsRef.current;
      const currentCustomOrder = customOrderRef.current;

      if (activeScopeRef.current.kind === 'project') {
        const allLocalForOrder =
          unscheduledTasksRef.current.length > 0
            ? [...tasksRef.current, ...unscheduledTasksRef.current]
            : tasksRef.current;
        const allExtForOrder =
          externalUnscheduledTasksRef.current.length > 0
            ? [...externalTasksRef.current, ...externalUnscheduledTasksRef.current]
            : externalTasksRef.current;
        const currentOrderedAll = mergeTasksWithExternalOrder(allLocalForOrder, allExtForOrder, currentCustomOrder);
        const currentVisibleUuids = new Set(visibleRows.filter((r) => r.kind === 'issue').map((r) => r.uuid));

        const draggedRow = visibleRows.find((r) => r.rowKey === draggedIdOrRowKey || r.uuid === draggedIdOrRowKey);
        const targetRow = visibleRows.find((r) => r.rowKey === targetIdOrRowKey || r.uuid === targetIdOrRowKey);
        const draggedUuid = draggedRow?.uuid ?? draggedIdOrRowKey;
        const targetUuid = targetRow?.uuid ?? targetIdOrRowKey;
        if (draggedUuid === targetUuid) return;

        const draggedIssue = currentOrderedAll.find((t) => t.uuid === draggedUuid);
        const targetIssue = currentOrderedAll.find((t) => t.uuid === targetUuid);
        if (!draggedIssue || !targetIssue) return;

        const order = reorderWithinHierarchy(
          currentOrderedAll,
          draggedUuid,
          targetUuid,
          placeAfter,
          currentVisibleUuids,
        );
        if (!order) {
          const projectKeyOf = (t: Task): string =>
            t.isExternal ? t.projectId || t.projectName || '__external__' : t.projectId || '__local__';
          if (projectKeyOf(draggedIssue) !== projectKeyOf(targetIssue)) {
            toast('Issues can only be reordered within their project');
          } else {
            toast('Sub-issues can only be reordered within their parent');
          }
          return;
        }
        setCustomOrder(order);
        const key = scopeOrderKey(activeScopeRef.current);
        if (key) {
          try {
            localStorage.setItem(customOrderKey(key), JSON.stringify(order));
          } catch {
            // ignore storage errors
          }
        }
        return;
      }

      // Generic sibling reorder for unified rows (projects, initiatives, or issues within same parent)
      const findRowIdx = (idOrKey: string): number => {
        const byKey = visibleRows.findIndex((r) => r.rowKey === idOrKey);
        return byKey !== -1 ? byKey : visibleRows.findIndex((r) => r.uuid === idOrKey);
      };
      const draggedIdx = findRowIdx(draggedIdOrRowKey);
      const targetIdx = findRowIdx(targetIdOrRowKey);
      if (draggedIdx === -1 || targetIdx === -1) return;

      const visualParentIdx = (idx: number): number => {
        const rowAtIdx = visibleRows[idx];
        if (!rowAtIdx) return -1;
        const d = rowAtIdx.depth;
        for (let j = idx - 1; j >= 0; j--) {
          const rj = visibleRows[j];
          if (rj && rj.depth < d) return j;
        }
        return -1;
      };

      const draggedRow = visibleRows[draggedIdx];
      const targetRow = visibleRows[targetIdx];
      if (!draggedRow || !targetRow) return;

      if (draggedRow.kind === 'issue') {
        if (targetRow.kind !== 'issue') {
          toast('Rows can only be reordered within the same level');
          return;
        }
        const draggedProjPrefix = parentRowPrefix(draggedRow.rowKey);
        const targetProjPrefix = parentRowPrefix(targetRow.rowKey);
        if (draggedRow.projectId !== targetRow.projectId || draggedProjPrefix !== targetProjPrefix) {
          toast('Issues can only be reordered within their project');
          return;
        }

        let anchorIdx = targetIdx;
        while (anchorIdx !== -1) {
          const anchorCandidate = visibleRows[anchorIdx];
          if (!anchorCandidate || anchorCandidate.depth <= draggedRow.depth) break;
          anchorIdx = visualParentIdx(anchorIdx);
        }
        const anchorRow = anchorIdx === -1 ? undefined : visibleRows[anchorIdx];
        if (
          !anchorRow ||
          anchorIdx === draggedIdx ||
          anchorRow.kind !== 'issue' ||
          anchorRow.depth !== draggedRow.depth ||
          visualParentIdx(anchorIdx) !== visualParentIdx(draggedIdx)
        ) {
          toast('Sub-issues can only be reordered within their parent');
          return;
        }

        const pid = draggedRow.projectId;
        const loaded = pid ? tasksByProjectIdRef.current.get(pid) : undefined;
        if (!loaded) return;

        const allProjTasks =
          loaded.unscheduledTasks.length > 0 ? [...loaded.tasks, ...loaded.unscheduledTasks] : loaded.tasks;
        const orderedProjTasks = applyCustomOrder(allProjTasks, currentCustomOrder);
        const visibleProjIssueUuids = new Set(
          visibleRows
            .filter((r) => r.kind === 'issue' && parentRowPrefix(r.rowKey) === draggedProjPrefix)
            .map((r) => r.uuid),
        );
        const projOrder = reorderWithinHierarchy(
          orderedProjTasks,
          draggedRow.uuid,
          anchorRow.uuid,
          placeAfter,
          visibleProjIssueUuids,
        );
        if (!projOrder) {
          toast('Sub-issues can only be reordered within their parent');
          return;
        }

        const projUuidSet = new Set(allProjTasks.map((t) => t.uuid));
        const finalOrder = spliceSiblingsIntoCustomOrder(currentCustomOrder, projOrder, projUuidSet);
        setCustomOrder(finalOrder);
        const key = scopeOrderKey(activeScopeRef.current);
        if (key) {
          try {
            localStorage.setItem(customOrderKey(key), JSON.stringify(finalOrder));
          } catch {
            // ignore storage errors
          }
        }
        return;
      }

      // Initiative or Project row reorder within the same visual parent & depth
      if (
        targetRow.kind === 'issue' ||
        targetRow.depth !== draggedRow.depth ||
        visualParentIdx(targetIdx) !== visualParentIdx(draggedIdx)
      ) {
        toast('Rows can only be reordered within the same level');
        return;
      }

      const draggedParentIdx = visualParentIdx(draggedIdx);
      const siblingUuids: string[] = [];
      for (let i = 0; i < visibleRows.length; i++) {
        const r = visibleRows[i];
        if (r && r.kind !== 'issue' && r.depth === draggedRow.depth && visualParentIdx(i) === draggedParentIdx) {
          if (!siblingUuids.includes(r.uuid)) siblingUuids.push(r.uuid);
        }
      }
      const siblingSet = new Set(siblingUuids);
      const merged = [...new Set([...currentCustomOrder.filter((u) => siblingSet.has(u)), ...siblingUuids])];
      const from = merged.indexOf(draggedRow.uuid);
      if (from !== -1) merged.splice(from, 1);
      const to = merged.indexOf(targetRow.uuid);
      if (to === -1) return;
      merged.splice(placeAfter ? to + 1 : to, 0, draggedRow.uuid);

      const finalOrder = spliceSiblingsIntoCustomOrder(currentCustomOrder, merged, siblingSet);
      setCustomOrder(finalOrder);
      const key = scopeOrderKey(activeScopeRef.current);
      if (key) {
        try {
          localStorage.setItem(customOrderKey(key), JSON.stringify(finalOrder));
        } catch {
          // ignore storage errors
        }
      }
    },
    [
      activeScopeRef,
      customOrderRef,
      sortRulesRef,
      tasksRef,
      unscheduledTasksRef,
      externalTasksRef,
      externalUnscheduledTasksRef,
      tasksByProjectIdRef,
      treeRowsRef,
    ],
  );

  const handleAuthExpired = useCallback(
    (error: unknown, silent = false): boolean => {
      if (!(error instanceof LinearAuthExpired)) return false;
      if (!silent) toastError('Linear session expired. Reconnecting...');
      onAuthErrorRef.current?.();
      return true;
    },
    [onAuthErrorRef],
  );

  const pushUndoCommand = useCallback((command: UndoCommand) => {
    undoStackRef.current.push(command);
    if (undoStackRef.current.length > 20) undoStackRef.current.shift();
  }, []);

  const executeUndo = useCallback(
    async (targetId?: string): Promise<boolean> => {
      let command: UndoCommand | undefined;
      if (targetId) {
        const idx = undoStackRef.current.findIndex((c) => c.id === targetId);
        const cmd = idx === -1 ? undefined : undoStackRef.current[idx];
        if (!cmd) return false;
        const keysOf = (c: UndoCommand) => c.targetKeys ?? [c.targetKey];
        const cmdKeys = new Set(keysOf(cmd));
        const isSuperseded = undoStackRef.current.some((c, i) => i > idx && keysOf(c).some((k) => cmdKeys.has(k)));
        undoStackRef.current.splice(idx, 1);
        if (isSuperseded) return false;
        command = cmd;
      } else {
        command = undoStackRef.current.pop();
      }
      if (!command) return false;

      const originScopeKey = scopeKeyString(activeScopeRef.current);
      mutationEpochRef.current++;
      command.revertLocal();

      const revertPersist = command.revertPersist;
      if (revertPersist) {
        pendingMutations.current++;
        const runPersist = async (): Promise<boolean> => {
          try {
            await revertPersist();
            if (scopeKeyString(activeScopeRef.current) !== originScopeKey) return false;
            if (!targetId) {
              toastSuccess(`Undone: ${command.label}`);
            }
            return true;
          } catch (e) {
            if (e instanceof DebounceCancelled) return false;
            command.rollbackRevert?.();
            if (!handleAuthExpired(e)) {
              const msg = (e as Error).message || '';
              toastError(`Failed to undo ${command.label}: ${msg}`);
            }
            return false;
          } finally {
            pendingMutations.current--;
          }
        };

        undoQueueRef.current = undoQueueRef.current.then(runPersist, runPersist);
        return await (undoQueueRef.current as Promise<boolean>);
      } else {
        if (!targetId) {
          toastSuccess(`Undone: ${command.label}`);
        }
        return true;
      }
    },
    [activeScopeRef, handleAuthExpired],
  );

  const undo = useCallback((): Promise<boolean> => executeUndo(), [executeUndo]);

  const loadDirectory = useCallback(
    async (
      options: { silent?: boolean } = {},
    ): Promise<{
      initiatives: InitiativeNode[];
      projects: ProjectNode[];
    }> => {
      const startEpoch = mutationEpochRef.current;
      const seq = ++directoryLoadSeqRef.current;

      const [initRes, projDirRes, statusRes, relRes] = await Promise.allSettled([
        fetchInitiatives(),
        fetchProjectDirectory(),
        fetchProjectStatuses(),
        fetchProjectRelations(),
      ]);

      // Check auth expiration errors
      for (const r of [initRes, projDirRes, statusRes, relRes]) {
        if (r.status === 'rejected' && handleAuthExpired(r.reason, options.silent)) {
          throw r.reason;
        }
      }

      if (directoryLoadSeqRef.current !== seq) {
        return {
          initiatives: [...initiativesByIdRef.current.values()],
          projects: [...projectsByIdRef.current.values()],
        };
      }

      if (options.silent && (pendingMutations.current > 0 || mutationEpochRef.current !== startEpoch)) {
        return {
          initiatives: [...initiativesByIdRef.current.values()],
          projects: [...projectsByIdRef.current.values()],
        };
      }

      const loadedInits = initRes.status === 'fulfilled' ? initRes.value : null;
      let loadedProjs: ProjectNode[] | null = null;

      if (projDirRes.status === 'fulfilled' && projDirRes.value.length > 0) {
        loadedProjs = projDirRes.value;
      } else if (
        (projDirRes.status === 'rejected' && (options.silent || projectsByIdRef.current.size > 0)) ||
        (options.silent && projectsByIdRef.current.size > 0)
      ) {
        // Preserve existing ProjectNode metadata on transient failures or silent refreshes
        loadedProjs = null;
      } else {
        // Fallback to lightweight fetchProjects (handles legacy mocks & restricted permissions)
        try {
          const legacy = await fetchProjects();
          loadedProjs = legacy.map((p) => ({
            id: p.id,
            name: p.name,
            description: '',
            url: '',
            startDate: null,
            startDateResolution: null,
            targetDate: null,
            targetDateResolution: null,
            status: 'Planned',
            statusId: '',
            statusType: 'unstarted',
            priorityVal: 0,
            priority: 'None',
            leadName: 'Unassigned',
            leadId: null,
            initiativeIds: [],
            milestones: [],
          }));
        } catch (e) {
          if (handleAuthExpired(e, options.silent)) {
            throw e;
          }
          if (!options.silent) {
            toastError(`Failed to load projects: ${(e as Error).message}`);
            throw e;
          }
        }
      }

      if (directoryLoadSeqRef.current !== seq) {
        return {
          initiatives: [...initiativesByIdRef.current.values()],
          projects: [...projectsByIdRef.current.values()],
        };
      }

      if (options.silent && (pendingMutations.current > 0 || mutationEpochRef.current !== startEpoch)) {
        return {
          initiatives: [...initiativesByIdRef.current.values()],
          projects: [...projectsByIdRef.current.values()],
        };
      }

      if (statusRes.status === 'fulfilled' && statusRes.value.length > 0) {
        setProjectStatuses(statusRes.value);
      }

      if (loadedInits !== null) {
        setInitiativesById(new Map(loadedInits.map((i) => [i.id, i])));
      }
      if (loadedProjs !== null) {
        setProjectsById((prev) => {
          const next = new Map<string, ProjectNode>();
          for (const p of loadedProjs) {
            const existing = prev.get(p.id);
            next.set(p.id, existing?.milestones.length ? { ...p, milestones: existing.milestones } : p);
          }
          return next;
        });
      }

      const knownProjectIds = new Set<string>(
        loadedProjs !== null ? loadedProjs.map((p) => p.id) : projectsByIdRef.current.keys(),
      );
      if (relRes.status === 'fulfilled') {
        const pruned = relRes.value.filter(
          (rel) => knownProjectIds.has(rel.projectId) && knownProjectIds.has(rel.relatedProjectId),
        );
        setProjectRelations((prev) => (pruned.length === 0 && prev.length === 0 ? prev : pruned));
      } else {
        console.warn(
          'Failed to fetch project relations — continuing without them:',
          relRes.reason instanceof Error ? relRes.reason.message : relRes.reason,
        );
        if (!options.silent) {
          setProjectRelations((prev) => (prev.length === 0 ? prev : []));
        } else if (loadedProjs !== null) {
          setProjectRelations((prev) => {
            const next = prev.filter(
              (rel) => knownProjectIds.has(rel.projectId) && knownProjectIds.has(rel.relatedProjectId),
            );
            return next.length === prev.length ? prev : next;
          });
        }
      }

      if (loadedInits !== null || loadedProjs !== null) {
        setLastSynced(new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }));
      }

      return {
        initiatives: loadedInits ?? [...initiativesByIdRef.current.values()],
        projects: loadedProjs ?? [...projectsByIdRef.current.values()],
      };
    },
    [initiativesByIdRef, projectsByIdRef, handleAuthExpired],
  );

  const loadMilestonesForProjects = useCallback(
    async (projectIds: string[], options: { force?: boolean } = {}) => {
      if (projectIds.length === 0) return;
      const uniqueIds = [...new Set(projectIds)];
      const targetIds = options.force
        ? uniqueIds
        : uniqueIds.filter((id) => !loadedMilestoneProjectIdsRef.current.has(id));
      if (targetIds.length === 0) return;
      const newlyAdded = targetIds.filter((id) => !loadedMilestoneProjectIdsRef.current.has(id));
      for (const id of newlyAdded) loadedMilestoneProjectIdsRef.current.add(id);
      const startEpoch = mutationEpochRef.current;

      try {
        const map = await fetchProjectMilestonesBatch(targetIds);
        if (pendingMutations.current > 0 || mutationEpochRef.current !== startEpoch) {
          for (const id of newlyAdded) loadedMilestoneProjectIdsRef.current.delete(id);
          return;
        }
        if (map.size === 0) return;
        setProjectsById((prev) => {
          const next = new Map(prev);
          let changed = false;
          for (const [pid, meta] of map.entries()) {
            const existing = next.get(pid);
            if (!existing) continue;
            next.set(pid, {
              ...existing,
              startDate: existing.startDate ?? meta.startDate,
              targetDate: existing.targetDate ?? meta.targetDate,
              milestones: meta.milestones,
            });
            changed = true;
          }
          return changed ? next : prev;
        });
      } catch (e) {
        // Allow retry on transient milestone fetch failure and forward auth expiry
        for (const id of newlyAdded) loadedMilestoneProjectIdsRef.current.delete(id);
        handleAuthExpired(e, true);
      }
    },
    [handleAuthExpired],
  );

  const loadProjectIssuesIntoCache = useCallback(
    async (
      projectId: string,
      options: { showSpinner?: boolean; silent?: boolean; force?: boolean; throwOnError?: boolean } = {},
    ): Promise<LoadedProjectTasks | null> => {
      if (!projectId) return null;

      const callerStartEpoch = mutationEpochRef.current;
      const originScopeKey = scopeKeyString(activeScopeRef.current);

      if (options.showSpinner) {
        spinnerCountRef.current++;
        setSpinnerLoading(true);
        setError('');
      }

      let trackedLoadingFlag = false;
      const markLoadingFlag = () => {
        if (options.silent || trackedLoadingFlag) return;
        trackedLoadingFlag = true;
        if (!loadingProjectIdsRef.current.has(projectId)) {
          const refNext = new Set(loadingProjectIdsRef.current);
          refNext.add(projectId);
          loadingProjectIdsRef.current = refNext;
        }
        setLoadingProjectIds((prev) => {
          if (prev.has(projectId)) return prev;
          const next = new Set(prev);
          next.add(projectId);
          return next;
        });
      };

      const clearLoadingFlag = () => {
        if (!trackedLoadingFlag) return;
        trackedLoadingFlag = false;
        if (loadingProjectIdsRef.current.has(projectId)) {
          const refNext = new Set(loadingProjectIdsRef.current);
          refNext.delete(projectId);
          loadingProjectIdsRef.current = refNext;
        }
        setLoadingProjectIds((prev) => {
          if (!prev.has(projectId)) return prev;
          const next = new Set(prev);
          next.delete(projectId);
          return next;
        });
      };

      let inFlight = !options.force ? inFlightProjectFetchesRef.current.get(projectId) : undefined;
      let fetchSeq: number;
      if (!inFlight) {
        fetchSeq = (projectLoadSeqRef.current.get(projectId) ?? 0) + 1;
        projectLoadSeqRef.current.set(projectId, fetchSeq);
        const startEpoch = mutationEpochRef.current;
        const startedWithPending = pendingMutations.current > 0;
        const promise = fetchIssues(projectId).finally(() => {
          const current = inFlightProjectFetchesRef.current.get(projectId);
          if (current?.seq === fetchSeq) {
            inFlightProjectFetchesRef.current.delete(projectId);
          }
        });
        inFlight = { promise, seq: fetchSeq, startEpoch, startedWithPending };
        inFlightProjectFetchesRef.current.set(projectId, inFlight);
      } else {
        fetchSeq = inFlight.seq;
      }

      markLoadingFlag();

      try {
        const result = await inFlight.promise;
        if (projectLoadSeqRef.current.get(projectId) !== fetchSeq) return null;

        const hasCachedTasks = tasksByProjectIdRef.current.has(projectId);
        const mutationOccurred =
          pendingMutations.current > 0 ||
          inFlight.startedWithPending ||
          mutationEpochRef.current !== callerStartEpoch ||
          mutationEpochRef.current !== inFlight.startEpoch;

        // If this project is already cached, never overwrite optimistic/pending edits with stale server data.
        // For uncached projects (first load), still commit tasks so an unrelated edit never leaves the view blank.
        if (hasCachedTasks && mutationOccurred) return null;

        const loadedEntry: LoadedProjectTasks = {
          tasks: result.tasks,
          unscheduledTasks: result.unscheduledTasks,
          externalTasks: result.externalTasks,
          externalUnscheduledTasks: result.externalUnscheduledTasks,
          externalProjects: Array.isArray(result.externalProjects) ? result.externalProjects : [],
          fetchedAt: Date.now(),
        };

        setTasksByProjectId((prev) => {
          const next = new Map(prev);
          next.set(projectId, loadedEntry);
          return next;
        });

        if (!mutationOccurred) {
          loadedMilestoneProjectIdsRef.current.add(projectId);
          setProjectsById((prev) => {
            const existing = prev.get(projectId);
            const next = new Map(prev);
            const nextStartDate =
              result.projectStartDate !== undefined ? result.projectStartDate : (existing?.startDate ?? null);
            const nextTargetDate =
              result.projectTargetDate !== undefined ? result.projectTargetDate : (existing?.targetDate ?? null);
            next.set(projectId, {
              id: projectId,
              name: result.projectName || existing?.name || 'Project',
              description: existing?.description || '',
              url: existing?.url || '',
              startDate: nextStartDate,
              startDateResolution: nextStartDate === null ? null : (existing?.startDateResolution ?? null),
              targetDate: nextTargetDate,
              targetDateResolution: nextTargetDate === null ? null : (existing?.targetDateResolution ?? null),
              status: existing?.status || 'Planned',
              statusId: existing?.statusId || '',
              statusType: existing?.statusType || 'unstarted',
              priorityVal: existing?.priorityVal ?? 0,
              priority: existing?.priority || 'None',
              leadName: existing?.leadName || 'Unassigned',
              leadId: existing?.leadId ?? null,
              initiativeIds: existing?.initiativeIds ?? [],
              milestones: result.milestones,
              ...(existing?.completedAt ? { completedAt: existing.completedAt } : {}),
            });
            return next;
          });
        }

        if (activeScopeRef.current.kind === 'project' && activeScopeRef.current.id === projectId) {
          setError('');
        }
        setLastSynced(new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }));

        if (!options.silent && Array.isArray(result.warnings) && result.warnings.length > 0) {
          for (const warning of result.warnings) {
            toast(warning, 'info');
          }
        }

        if (!options.silent) {
          const teamIds = [
            ...new Set([...result.tasks, ...result.unscheduledTasks].map((t) => t.teamId).filter(Boolean)),
          ].filter((tid) => options.force || !workflowStatesByTeamRef.current[tid]?.length);
          if (teamIds.length > 0) {
            const settled = await Promise.allSettled(
              teamIds.map(async (tid) => [tid, await fetchWorkflowStates(tid)] as const),
            );
            if (
              projectLoadSeqRef.current.get(projectId) === fetchSeq &&
              pendingMutations.current === 0 &&
              !inFlight.startedWithPending &&
              mutationEpochRef.current === callerStartEpoch &&
              mutationEpochRef.current === inFlight.startEpoch
            ) {
              const nextByTeam: Record<string, WorkflowState[]> = {};
              for (const item of settled) {
                if (item.status === 'fulfilled') {
                  const [tid, states] = item.value;
                  nextByTeam[tid] = states;
                }
              }
              if (Object.keys(nextByTeam).length > 0) {
                setWorkflowStatesByTeam((prev) => ({ ...prev, ...nextByTeam }));
              }
            }
          }
        }

        return loadedEntry;
      } catch (e) {
        if (options.throwOnError) throw e;
        if (options.silent) {
          handleAuthExpired(e, true);
          return null;
        }
        const msg = (e as Error).message || '';
        if (
          activeScopeRef.current.kind === 'project' &&
          activeScopeRef.current.id === projectId &&
          scopeKeyString(activeScopeRef.current) === originScopeKey &&
          !tasksByProjectIdRef.current.has(projectId)
        ) {
          setError(msg);
        }
        if (handleAuthExpired(e)) {
          return null;
        }
        toastError(`Failed to load issues: ${msg}`, () => void loadProjectIssuesIntoCache(projectId, options));
        return null;
      } finally {
        clearLoadingFlag();
        if (options.showSpinner) {
          spinnerCountRef.current = Math.max(0, spinnerCountRef.current - 1);
          if (spinnerCountRef.current === 0) setSpinnerLoading(false);
        }
      }
    },
    [activeScopeRef, tasksByProjectIdRef, loadingProjectIdsRef, workflowStatesByTeamRef, handleAuthExpired],
  );

  const loadScopeLinks = useCallback(
    async (scope: ActiveScope) => {
      if (scope.kind === 'workspace' || scope.kind === 'none' || !scope.id) {
        setLinearProjectUrl(null);
        setProjectExternalLinks([]);
        return;
      }
      const targetScopeKey = scopeKeyString(scope);
      try {
        const meta = await fetchEntityExternalLinks({ kind: scope.kind, id: scope.id });
        if (scopeKeyString(activeScopeRef.current) !== targetScopeKey) return;
        setLinearProjectUrl(meta.url);
        setProjectExternalLinks(meta.externalLinks);
      } catch (e) {
        if (scopeKeyString(activeScopeRef.current) !== targetScopeKey) return;
        console.warn('Failed to fetch Linear external links:', (e as Error).message);
        setLinearProjectUrl(null);
        setProjectExternalLinks([]);
      }
    },
    [activeScopeRef],
  );

  const silentRefresh = useCallback(
    async (scope: ActiveScope) => {
      if (pendingMutations.current > 0) return;

      if (scope.kind === 'project') {
        if (!scope.id) return;
        await loadProjectIssuesIntoCache(scope.id, { silent: true });
        return;
      }

      try {
        const { initiatives: refreshedInits, projects: refreshedProjects } = await loadDirectory({ silent: true });
        if (pendingMutations.current > 0) return;
        // Refresh already-expanded project rows
        const expandedProjectIds = new Set<string>();
        for (const key of expandedRowKeysRef.current) {
          const pid = projectIdFromRowKey(key);
          if (pid) expandedProjectIds.add(pid);
        }
        // Refresh milestones for unexpanded direct projects (and unexpanded projects under expanded initiatives)
        const refreshedInitMap = new Map(refreshedInits.map((i) => [i.id, i]));
        const milestoneCandidateIds = new Set(directScopeProjectIds(scope, refreshedProjects, refreshedInitMap));
        for (const key of expandedRowKeysRef.current) {
          const initId = initiativeIdFromRowKey(key);
          if (initId) {
            for (const p of refreshedProjects) {
              if (p.initiativeIds.includes(initId)) milestoneCandidateIds.add(p.id);
            }
          }
        }
        const unexpandedDirectIds = [...milestoneCandidateIds].filter((pid) => !expandedProjectIds.has(pid));
        if (unexpandedDirectIds.length > 0) {
          await loadMilestonesForProjects(unexpandedDirectIds, { force: true });
        }
        for (const pid of expandedProjectIds) {
          if (pendingMutations.current > 0) return;
          await loadProjectIssuesIntoCache(pid, { silent: true });
        }
      } catch {
        // Handled inside loadDirectory / loadProjectIssuesIntoCache
      }
    },
    [loadDirectory, loadProjectIssuesIntoCache, loadMilestonesForProjects, expandedRowKeysRef],
  );

  const selectScope = useCallback(
    (scope: ActiveScope, initiativePath?: string[]) => {
      const normalized: ActiveScope =
        scope.kind === 'workspace' || scope.kind === 'none'
          ? { kind: scope.kind, id: '' }
          : { kind: scope.kind, id: scope.id };

      hasResolvedInitialScopeRef.current = true;
      activeScopeRef.current = normalized;
      setActiveScope(normalized);
      setPreferredInitiativePath(initiativePath ?? []);
      setExpandedRowKeys(new Set());
      setLinearProjectUrl(null);
      setProjectExternalLinks([]);
      setAllowExternalEdits(false);
      setError('');
      const nextDayWidth = loadDayWidthForScope(normalized.kind);
      dayWidthRef.current = nextDayWidth;
      setDayWidthState(nextDayWidth);
      syncSortForScope(scopeOrderKey(normalized));
      loadingAllScopeKeyRef.current = null;
      expandAllPendingRef.current = null;
      setLoadingAllProjects(false);
      saveSelectedScope(normalized);
      setFilters({
        assignee: '',
        status: '',
        search: '',
        dateFrom: '',
        dateTo: '',
        showCompleted: true,
      });
      undoStackRef.current = [];

      void loadScopeLinks(normalized);

      if (normalized.kind === 'project' && normalized.id) {
        const cached = tasksByProjectIdRef.current.get(normalized.id);
        if (!cached) {
          void loadProjectIssuesIntoCache(normalized.id, { showSpinner: true });
        } else {
          void loadProjectIssuesIntoCache(normalized.id, { showSpinner: false });
        }
      } else {
        // Load milestones for direct project children in this scope
        const directProjectIds = directScopeProjectIds(
          normalized,
          projectsByIdRef.current.values(),
          initiativesByIdRef.current,
        );
        void loadMilestonesForProjects(directProjectIds);
      }
    },
    [
      loadScopeLinks,
      loadProjectIssuesIntoCache,
      loadMilestonesForProjects,
      activeScopeRef,
      dayWidthRef,
      syncSortForScope,
      initiativesByIdRef,
      projectsByIdRef,
      tasksByProjectIdRef,
    ],
  );

  const selectProject = useCallback(
    (id: string) => {
      selectScope({ kind: 'project', id });
    },
    [selectScope],
  );

  const toggleExpanded = useCallback(
    (rowKey: string) => {
      const currentlyExpanded = expandedRowKeysRef.current.has(rowKey);
      if (currentlyExpanded) {
        expandAllPendingRef.current = null;
      }
      setExpandedRowKeys((prev) => {
        const next = new Set(prev);
        if (!next.delete(rowKey)) next.add(rowKey);
        return next;
      });

      if (!currentlyExpanded) {
        const pid = projectIdFromRowKey(rowKey);
        if (pid && !tasksByProjectIdRef.current.has(pid) && !loadingProjectIdsRef.current.has(pid)) {
          void loadProjectIssuesIntoCache(pid, { showSpinner: false });
        }
        const initId = initiativeIdFromRowKey(rowKey);
        if (initId) {
          const directProjIds = [...projectsByIdRef.current.values()]
            .filter((p) => p.initiativeIds.includes(initId))
            .map((p) => p.id);
          void loadMilestonesForProjects(directProjIds);
        }
      }
    },
    [
      loadProjectIssuesIntoCache,
      loadMilestonesForProjects,
      expandedRowKeysRef,
      loadingProjectIdsRef,
      projectsByIdRef,
      tasksByProjectIdRef,
    ],
  );

  const loadAllScopeProjects = useCallback(async () => {
    const ids = treeResult.unloadedProjectIds.filter((pid) => !tasksByProjectIdRef.current.has(pid));
    const originScopeKey = scopeKeyString(activeScopeRef.current);
    if (ids.length === 0 || loadingAllScopeKeyRef.current === originScopeKey) return;
    loadingAllScopeKeyRef.current = originScopeKey;
    setLoadingAllProjects(true);
    try {
      for (let i = 0; i < ids.length; i += BATCH_LOAD_CONCURRENCY) {
        if (scopeKeyString(activeScopeRef.current) !== originScopeKey) break;
        const chunk = ids.slice(i, i + BATCH_LOAD_CONCURRENCY).filter((pid) => !tasksByProjectIdRef.current.has(pid));
        if (chunk.length === 0) continue;
        const settled = await Promise.allSettled(
          chunk.map((pid) => loadProjectIssuesIntoCache(pid, { showSpinner: false, throwOnError: true })),
        );
        if (scopeKeyString(activeScopeRef.current) !== originScopeKey) break;
        const rejected = settled.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
        if (rejected.length > 0) {
          const authErr = rejected.find((r) => r.reason instanceof LinearAuthExpired);
          if (authErr) {
            handleAuthExpired(authErr.reason);
          } else {
            const firstMsg = (rejected[0]?.reason as Error | undefined)?.message || 'Unknown error';
            toastError(`Failed to load project issues: ${firstMsg}`);
          }
          break;
        }
      }
    } finally {
      if (loadingAllScopeKeyRef.current === originScopeKey) {
        loadingAllScopeKeyRef.current = null;
        setLoadingAllProjects(false);
      }
    }
  }, [
    treeResult.unloadedProjectIds,
    loadProjectIssuesIntoCache,
    activeScopeRef,
    tasksByProjectIdRef,
    handleAuthExpired,
  ]);

  const collapseAll = useCallback(() => {
    expandAllPendingRef.current = null;
    setExpandedRowKeys(new Set());
  }, []);

  const expandAll = useCallback(() => {
    const scope = activeScopeRef.current;
    const originScopeKey = scopeKeyString(scope);
    const freshKeys = collectExpandableRowKeys({
      activeScope: scope,
      initiativesById: initiativesByIdRef.current,
      projectsById: projectsByIdRef.current,
      tasksByProjectId: tasksByProjectIdRef.current,
      filters: deferredFiltersRef.current,
    });
    setExpandedRowKeys(freshKeys);

    if (scope.kind !== 'project') {
      const remainingUnloaded = unloadedProjectIdsRef.current.filter((pid) => !tasksByProjectIdRef.current.has(pid));
      if (remainingUnloaded.length > 0 || loadingAllScopeKeyRef.current === originScopeKey) {
        expandAllPendingRef.current = originScopeKey;
        if (remainingUnloaded.length > 0) {
          void loadAllScopeProjects();
        }
        return;
      }
    }
    expandAllPendingRef.current = null;
  }, [
    activeScopeRef,
    initiativesByIdRef,
    projectsByIdRef,
    tasksByProjectIdRef,
    deferredFiltersRef,
    unloadedProjectIdsRef,
    loadAllScopeProjects,
  ]);

  useLayoutEffect(() => {
    const originScopeKey = scopeKeyString(activeScope);
    if (expandAllPendingRef.current !== originScopeKey) {
      if (expandAllPendingRef.current !== null) {
        expandAllPendingRef.current = null;
      }
      return;
    }
    setExpandedRowKeys((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const key of expandableRowKeys) {
        if (!next.has(key)) {
          next.add(key);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    if (!loadingAllProjects) {
      expandAllPendingRef.current = null;
    }
  }, [activeScope, expandableRowKeys, loadingAllProjects]);

  const applyInitialScopeFromDirectory = useCallback(
    async (loadedInits: InitiativeNode[], loadedProjs: ProjectNode[], showSpinner: boolean): Promise<void> => {
      if (hasResolvedInitialScopeRef.current) return;
      if (!loadedInits.length && !loadedProjs.length) return;
      const searchStr = buildInitialSearchString(requestedScopeRef.current);
      const savedScope = loadSavedScope();
      let savedProjectId: string | null = null;
      try {
        savedProjectId = localStorage.getItem(SELECTED_PROJECT_STORAGE_KEY);
      } catch {
        // ignore
      }

      const resolved = resolveActiveScope(loadedInits, loadedProjs, searchStr, savedScope, savedProjectId);
      hasResolvedInitialScopeRef.current = true;
      activeScopeRef.current = resolved;
      setActiveScope(resolved);
      const initialDayWidth = loadDayWidthForScope(resolved.kind);
      dayWidthRef.current = initialDayWidth;
      setDayWidthState(initialDayWidth);
      syncSortForScope(scopeOrderKey(resolved));
      saveSelectedScope(resolved);

      void loadScopeLinks(resolved);
      if (resolved.kind === 'project' && resolved.id) {
        await loadProjectIssuesIntoCache(resolved.id, { showSpinner });
      } else {
        const loadedInitMap = new Map(loadedInits.map((i) => [i.id, i]));
        const directProjectIds = directScopeProjectIds(resolved, loadedProjs, loadedInitMap);
        await loadMilestonesForProjects(directProjectIds);
      }
    },
    [
      loadScopeLinks,
      loadProjectIssuesIntoCache,
      loadMilestonesForProjects,
      activeScopeRef,
      dayWidthRef,
      syncSortForScope,
      requestedScopeRef,
    ],
  );

  const refresh = useCallback(() => {
    const scope = activeScopeRef.current;
    const isUnresolvedInitial = isUnresolvedInitialScope(scope, initiativesByIdRef.current, projectsByIdRef.current);
    void loadScopeLinks(scope);
    if (scope.kind === 'project' && scope.id) {
      void loadProjectIssuesIntoCache(scope.id, { showSpinner: true, force: true });
      return;
    }
    spinnerCountRef.current++;
    setSpinnerLoading(true);
    setError('');
    loadedMilestoneProjectIdsRef.current.clear();
    void loadDirectory()
      .then(async ({ initiatives: refreshedInits, projects: refreshedProjects }) => {
        if (isUnresolvedInitial) {
          await applyInitialScopeFromDirectory(refreshedInits, refreshedProjects, false);
          return;
        }
        const refreshedInitMap = new Map(refreshedInits.map((i) => [i.id, i]));
        const directProjectIds = directScopeProjectIds(scope, refreshedProjects, refreshedInitMap);
        void loadMilestonesForProjects(directProjectIds);
        const expandedProjectIds = new Set<string>();
        for (const key of expandedRowKeysRef.current) {
          const pid = projectIdFromRowKey(key);
          if (pid) expandedProjectIds.add(pid);
        }
        await Promise.allSettled(
          [...expandedProjectIds].map((pid) => loadProjectIssuesIntoCache(pid, { showSpinner: false, force: true })),
        );
      })
      .catch((e: unknown) => {
        setError((e as Error).message || 'Failed to refresh');
      })
      .finally(() => {
        spinnerCountRef.current = Math.max(0, spinnerCountRef.current - 1);
        if (spinnerCountRef.current === 0) setSpinnerLoading(false);
      });
  }, [
    loadScopeLinks,
    loadProjectIssuesIntoCache,
    loadDirectory,
    loadMilestonesForProjects,
    applyInitialScopeFromDirectory,
    activeScopeRef,
    expandedRowKeysRef,
    initiativesByIdRef,
    projectsByIdRef,
  ]);

  /** Zoom is a single continuous px-per-day value; persisted per scope kind */
  const setDayWidth = useCallback(
    (next: number | ((current: number) => number)) => {
      const kind = activeScopeRef.current.kind;
      const value = clampDayWidth(
        typeof next === 'function' ? next(dayWidthRef.current) : next,
        defaultDayWidthForScope(kind),
      );
      dayWidthRef.current = value;
      saveDayWidthForScope(kind, value);
      setDayWidthState(value);
    },
    [activeScopeRef, dayWidthRef],
  );

  const zoomIn = useCallback(() => {
    setDayWidth((w) => zoomDayWidth(w, ZOOM_STEP));
  }, [setDayWidth]);
  const zoomOut = useCallback(() => {
    setDayWidth((w) => zoomDayWidth(w, 1 / ZOOM_STEP));
  }, [setDayWidth]);

  const timeScale = useMemo(() => deriveTimeScale(dayWidth), [dayWidth]);

  const pushUndoableToast = useCallback(
    ({
      id,
      targetKey,
      targetKeys,
      label,
      revertLocal,
      revertPersist,
      rollbackRevert,
      successMessage,
    }: Omit<UndoCommand, 'id'> & { id?: string; successMessage: string }) => {
      const undoId = id ?? nextUndoId();
      pushUndoCommand(
        compact({
          id: undoId,
          targetKey,
          targetKeys,
          label,
          revertLocal,
          revertPersist,
          rollbackRevert,
        }),
      );
      toast(successMessage, 'success', {
        label: 'Undo',
        onClick: () => {
          void executeUndo(undoId);
        },
      });
    },
    [pushUndoCommand, executeUndo],
  );

  const runOptimisticMutation = useCallback(
    async ({
      applyLocal,
      revertLocal,
      rollbackRevert,
      persist,
      clearBase,
      targetKey,
      targetKeys,
      undoLabel,
      revertPersist,
      successMessage,
      failureMessage,
      onRetry,
    }: {
      applyLocal: () => void;
      revertLocal: () => void;
      rollbackRevert?: () => void;
      persist: () => Promise<void>;
      clearBase?: () => void;
      targetKey: string;
      targetKeys?: readonly string[];
      undoLabel: string;
      revertPersist: (() => Promise<void>) | null;
      successMessage: string;
      failureMessage: string;
      onRetry?: () => Promise<unknown>;
    }): Promise<boolean> => {
      mutationEpochRef.current++;
      applyLocal();

      const originScopeKey = scopeKeyString(activeScopeRef.current);
      pendingMutations.current++;
      try {
        await persist();
        clearBase?.();
        if (scopeKeyString(activeScopeRef.current) !== originScopeKey) return false;
        pushUndoableToast({
          targetKey,
          ...(targetKeys ? { targetKeys } : {}),
          label: undoLabel,
          revertLocal,
          revertPersist,
          rollbackRevert: rollbackRevert ?? applyLocal,
          successMessage,
        });
        return true;
      } catch (e) {
        if (e instanceof DebounceCancelled) return false;
        clearBase?.();
        revertLocal();
        if (!handleAuthExpired(e)) {
          const msg = (e as Error).message || '';
          toastError(
            `${failureMessage}: ${msg}`,
            onRetry
              ? () => {
                  void onRetry();
                }
              : undefined,
          );
        }
        return false;
      } finally {
        pendingMutations.current--;
      }
    },
    [activeScopeRef, pushUndoableToast, handleAuthExpired],
  );

  // Shared optimistic field-level mutation pipeline for Issues
  const mutateTaskField = useCallback(
    async ({
      taskUuid,
      debounceGroupKey,
      apply,
      fields,
      validate,
      planCascade,
      persist,
      undoPersist,
      successMessage,
      undoLabel,
      failureMessage,
      promoteUnscheduled,
      onRetry,
    }: MutateTaskFieldParams): Promise<boolean> => {
      interface FoundTaskMatch {
        task: Task;
        location: 'tasks' | 'unscheduled' | 'external' | 'externalUnscheduled';
        projectId: string;
      }

      const findInCache = (
        pid: string,
        loaded: LoadedProjectTasks | undefined,
        includeExternal: boolean,
      ): FoundTaskMatch | null => {
        if (!loaded) return null;
        const tLocal = loaded.tasks.find((t) => t.uuid === taskUuid);
        if (tLocal) return { task: tLocal, location: 'tasks', projectId: pid };
        const tUnsched = loaded.unscheduledTasks.find((t) => t.uuid === taskUuid);
        if (tUnsched) return { task: tUnsched, location: 'unscheduled', projectId: pid };
        if (includeExternal) {
          const tExt = loaded.externalTasks.find((t) => t.uuid === taskUuid);
          if (tExt) return { task: tExt, location: 'external', projectId: pid };
          const tExtUnsched = loaded.externalUnscheduledTasks.find((t) => t.uuid === taskUuid);
          if (tExtUnsched) return { task: tExtUnsched, location: 'externalUnscheduled', projectId: pid };
        }
        return null;
      };

      let match: FoundTaskMatch | null = null;
      // 1. In project scope, check the active project's cache first (local, then external)
      if (activeScopeRef.current.kind === 'project' && activeScopeRef.current.id) {
        match = findInCache(
          activeScopeRef.current.id,
          tasksByProjectIdRef.current.get(activeScopeRef.current.id),
          true,
        );
      }

      // 2. Otherwise (or if not in active project), prefer local task caches over external caches across all loaded projects
      if (!match) {
        for (const [pid, loaded] of tasksByProjectIdRef.current.entries()) {
          match = findInCache(pid, loaded, false);
          if (match) break;
        }
      }
      if (!match) {
        for (const [pid, loaded] of tasksByProjectIdRef.current.entries()) {
          match = findInCache(pid, loaded, true);
          if (match) break;
        }
      }

      if (!match) return false;
      const foundTask = match.task;
      const foundLocation = match.location;

      const isExternal = foundLocation === 'external' || foundLocation === 'externalUnscheduled';
      if (isExternal && !allowExternalEdits) {
        toast('Unlock "Edit external" to modify cross-project issues', 'info');
        return false;
      }

      if (validate) {
        const valError = validate(foundTask);
        if (valError) {
          toastError(valError);
          return false;
        }
      }

      const currentSnapshot = fields(foundTask);
      const existingBase = debounceGroupKey ? pendingTaskBasesRef.current.get(debounceGroupKey) : undefined;
      const snapshot: FieldPatch<Task> = existingBase
        ? { ...currentSnapshot, ...existingBase.snapshot }
        : currentSnapshot;
      const baseTask: Task = existingBase ? mergePatch(foundTask, snapshot) : foundTask;
      const appliedTask = apply(foundTask);
      const appliedFields = fields(appliedTask);

      // Build cascade baseline restoring any prior uncommitted debounce-group edits
      const downstreamOriginals = new Map<string, Task>(existingBase?.downstreamOriginals);
      let cascadeInputTasks: readonly Task[] = allKnownTasksRef.current;
      if (existingBase) {
        cascadeInputTasks = cascadeInputTasks.map((t) => {
          if (t.uuid === taskUuid) return mergePatch(t, snapshot);
          const origDownstream = existingBase.downstreamOriginals.get(t.uuid);
          if (!origDownstream) return t;
          return mergePatch(t, {
            startDate: origDownstream.startDate,
            due: origDownstream.due,
            isDueImplicit: origDownstream.isDueImplicit,
          });
        });
      }
      const cascadePlan = planCascade ? planCascade(cascadeInputTasks, baseTask) : null;
      const downstreamUpdates = cascadePlan ? cascadePlan.updates.filter((u) => u.task.uuid !== taskUuid) : [];
      const activeDownstreamOriginals = new Map<string, Task>();
      for (const u of downstreamUpdates) {
        activeDownstreamOriginals.set(u.task.uuid, downstreamOriginals.get(u.task.uuid) ?? u.task);
      }
      const downstreamUpdateByUuid = new Map(downstreamUpdates.map((u) => [u.task.uuid, u]));
      const staleDownstreamByUuid = new Map<string, Task>();
      for (const [uuid, orig] of downstreamOriginals.entries()) {
        if (!downstreamUpdateByUuid.has(uuid)) {
          staleDownstreamByUuid.set(uuid, orig);
        }
      }

      // Record per-cache unscheduled status before applying so rollback restores each cache accurately
      const promotedLocalPids = new Set<string>(existingBase?.promotedLocalPids);
      const promotedExternalPids = new Set<string>(existingBase?.promotedExternalPids);
      const originalTasksByPid = new Map<string, Task>(existingBase?.originalTasksByPid);
      if (promoteUnscheduled) {
        for (const [pid, loaded] of tasksByProjectIdRef.current.entries()) {
          const uLocal = loaded.unscheduledTasks.find((t) => t.uuid === taskUuid);
          if (uLocal) {
            promotedLocalPids.add(pid);
            if (!originalTasksByPid.has(pid)) originalTasksByPid.set(pid, uLocal);
          }
          const uExt = loaded.externalUnscheduledTasks.find((t) => t.uuid === taskUuid);
          if (uExt) {
            promotedExternalPids.add(pid);
            if (!originalTasksByPid.has(`${pid}:ext`)) originalTasksByPid.set(`${pid}:ext`, uExt);
          }
        }
      }

      const opToken = Symbol();
      if (debounceGroupKey) {
        pendingTaskBasesRef.current.set(debounceGroupKey, {
          snapshot,
          promotedLocalPids,
          promotedExternalPids,
          originalTasksByPid,
          downstreamOriginals: activeDownstreamOriginals,
          token: opToken,
        });
      }

      const applyPair = (sched: Task[], unsched: Task[], ext: boolean): [Task[], Task[]] => {
        let nextSched = sched.map((t) => (t.uuid === taskUuid ? mergePatch(t, appliedFields) : t));
        const origU = promoteUnscheduled ? unsched.find((t) => t.uuid === taskUuid) : undefined;
        if (origU) {
          const promoted = mergePatch(
            apply(origU),
            ext ? { isUnscheduledExternal: undefined } : { isUnscheduled: undefined },
          );
          if (!nextSched.some((t) => t.uuid === taskUuid)) nextSched = [...nextSched, promoted];
          return [nextSched, unsched.filter((t) => t.uuid !== taskUuid)];
        }
        return [nextSched, unsched.map((t) => (t.uuid === taskUuid ? mergePatch(t, appliedFields) : t))];
      };

      const revertPair = (
        sched: Task[],
        unsched: Task[],
        wasPromoted: boolean,
        orig: Task,
        ext: boolean,
      ): [Task[], Task[]] => {
        if (wasPromoted && sched.some((t) => t.uuid === taskUuid)) {
          const restored = ext
            ? { ...mergePatch(orig, snapshot), isUnscheduledExternal: true }
            : mergePatch(orig, snapshot);
          return [
            sched.filter((t) => t.uuid !== taskUuid),
            unsched.some((t) => t.uuid === taskUuid)
              ? unsched.map((t) => (t.uuid === taskUuid ? mergePatch(t, snapshot) : t))
              : [...unsched, restored],
          ];
        }
        return [
          sched.map((t) => (t.uuid === taskUuid ? mergePatch(t, snapshot) : t)),
          unsched.map((t) => (t.uuid === taskUuid ? mergePatch(t, snapshot) : t)),
        ];
      };

      const hasRootInLoaded = (loaded: LoadedProjectTasks) =>
        TASK_LIST_KEYS.some((k) => loaded[k].some((t) => t.uuid === taskUuid));

      const applyCollection = (restoreStale: boolean) => {
        const staleMap = restoreStale ? staleDownstreamByUuid : undefined;
        updateAllCachedTasks((loaded) => {
          if (!hasRootInLoaded(loaded)) {
            return patchLoadedSchedule(loaded, downstreamUpdateByUuid, staleMap);
          }
          const [tasks, unscheduledTasks] = applyPair(loaded.tasks, loaded.unscheduledTasks, false);
          const [externalTasks, externalUnscheduledTasks] = applyPair(
            loaded.externalTasks,
            loaded.externalUnscheduledTasks,
            true,
          );
          return patchLoadedSchedule(
            { ...loaded, tasks, unscheduledTasks, externalTasks, externalUnscheduledTasks },
            downstreamUpdateByUuid,
            staleMap,
          );
        });
      };

      const revertCollection = () => {
        updateAllCachedTasks((loaded, pid) => {
          if (!hasRootInLoaded(loaded)) {
            return patchLoadedSchedule(loaded, EMPTY_SCHEDULE_UPDATES, activeDownstreamOriginals);
          }
          const [tasks, unscheduledTasks] = revertPair(
            loaded.tasks,
            loaded.unscheduledTasks,
            promotedLocalPids.has(pid),
            originalTasksByPid.get(pid) ?? foundTask,
            false,
          );
          const [externalTasks, externalUnscheduledTasks] = revertPair(
            loaded.externalTasks,
            loaded.externalUnscheduledTasks,
            promotedExternalPids.has(pid),
            originalTasksByPid.get(`${pid}:ext`) ?? foundTask,
            true,
          );
          return patchLoadedSchedule(
            { ...loaded, tasks, unscheduledTasks, externalTasks, externalUnscheduledTasks },
            EMPTY_SCHEDULE_UPDATES,
            activeDownstreamOriginals,
          );
        });
      };

      const hasCascade = downstreamUpdates.length > 0;
      const persistAll = hasCascade
        ? async () => {
            await persist();
            await syncCascadeBatch(downstreamUpdates, 'apply', () =>
              writeIssueScheduleImmediate(taskUuid, taskSchedulePatch(baseTask)),
            );
          }
        : persist;
      const effectiveUndoPersist =
        undoPersist || hasCascade
          ? async () => {
              await undoPersist?.(baseTask);
              await syncCascadeBatch(
                downstreamUpdates,
                'revert',
                undoPersist ? () => writeIssueScheduleImmediate(taskUuid, taskSchedulePatch(appliedTask)) : undefined,
              );
            }
          : null;

      return runOptimisticMutation({
        applyLocal: () => {
          applyCollection(true);
        },
        revertLocal: revertCollection,
        rollbackRevert: () => {
          applyCollection(false);
        },
        persist: persistAll,
        ...(debounceGroupKey
          ? {
              clearBase: () => {
                if (pendingTaskBasesRef.current.get(debounceGroupKey)?.token === opToken) {
                  pendingTaskBasesRef.current.delete(debounceGroupKey);
                }
              },
            }
          : {}),
        targetKey: `task:${taskUuid}`,
        ...(hasCascade
          ? { targetKeys: [`task:${taskUuid}`, ...downstreamUpdates.map((u) => `task:${u.task.uuid}`)] }
          : {}),
        undoLabel: `${foundTask.id} ${undoLabel}`,
        revertPersist: effectiveUndoPersist,
        successMessage: hasCascade ? `Updated ${foundTask.id} (+${downstreamUpdates.length} cascaded)` : successMessage,
        failureMessage,
        ...(onRetry ? { onRetry } : {}),
      });
    },
    [
      allowExternalEdits,
      activeScopeRef,
      allKnownTasksRef,
      tasksByProjectIdRef,
      updateAllCachedTasks,
      runOptimisticMutation,
    ],
  );

  const projectStore = useMemo<NodeStore<ProjectNode>>(
    () => ({
      kind: 'project',
      mapRef: projectsByIdRef,
      setMap: setProjectsById,
      pendingBasesRef: pendingProjectBasesRef,
    }),
    [projectsByIdRef],
  );
  const initiativeStore = useMemo<NodeStore<InitiativeNode>>(
    () => ({
      kind: 'initiative',
      mapRef: initiativesByIdRef,
      setMap: setInitiativesById,
      pendingBasesRef: pendingInitiativeBasesRef,
    }),
    [initiativesByIdRef],
  );

  // Unified optimistic mutation pipeline for ProjectNode and InitiativeNode
  const mutateNodeField = useCallback(
    async <T extends { name: string }>({
      store,
      entityId,
      debounceGroupKey,
      apply,
      fields,
      validate,
      persist,
      undoPersist,
      successMessage,
      undoLabel,
      failureMessage,
      onRetry,
    }: {
      store: NodeStore<T>;
      entityId: string;
      debounceGroupKey?: string;
      apply: (node: T) => T;
      fields: (node: T) => FieldPatch<T>;
      validate?: (node: T) => string | null;
      persist: () => Promise<void>;
      undoPersist?: ((node: T, snapshot: FieldPatch<T>) => Promise<void>) | null;
      successMessage: string;
      undoLabel: string;
      failureMessage: string;
      onRetry?: () => Promise<boolean>;
    }): Promise<boolean> => {
      const node = store.mapRef.current.get(entityId);
      if (!node) return false;
      if (validate) {
        const valError = validate(node);
        if (valError) {
          toastError(valError);
          return false;
        }
      }

      const currentSnapshot = fields(node);
      const existingBase = debounceGroupKey ? store.pendingBasesRef.current.get(debounceGroupKey) : undefined;
      const snapshot: FieldPatch<T> = existingBase ? { ...currentSnapshot, ...existingBase.snapshot } : currentSnapshot;
      const baseNode: T = existingBase ? mergePatch(node, snapshot) : node;
      const applied = fields(apply(node));

      const opToken = Symbol();
      if (debounceGroupKey) {
        store.pendingBasesRef.current.set(debounceGroupKey, { snapshot, token: opToken });
      }

      const updateLocal = (patch: FieldPatch<T>) => {
        store.setMap((prev) => {
          const cur = prev.get(entityId);
          if (!cur) return prev;
          const next = new Map(prev);
          next.set(entityId, mergePatch(cur, patch));
          return next;
        });
      };
      const applyLocal = () => {
        updateLocal(applied);
      };
      const revertLocal = () => {
        updateLocal(snapshot);
      };

      return runOptimisticMutation({
        applyLocal,
        revertLocal,
        persist,
        ...(debounceGroupKey
          ? {
              clearBase: () => {
                if (store.pendingBasesRef.current.get(debounceGroupKey)?.token === opToken) {
                  store.pendingBasesRef.current.delete(debounceGroupKey);
                }
              },
            }
          : {}),
        targetKey: `${store.kind}:${entityId}`,
        undoLabel: `${node.name} ${undoLabel}`,
        revertPersist: undoPersist ? () => undoPersist(baseNode, snapshot) : null,
        successMessage,
        failureMessage,
        ...(onRetry ? { onRetry } : {}),
      });
    },
    [runOptimisticMutation],
  );

  const cascadeEdit = useCallback(
    (baseTasks: readonly Task[], edit: CascadeEdit) =>
      planCascadeSchedule({
        tasks: baseTasks,
        edit,
        daysOff: daysOffEntriesRef.current,
        allowExternalEdits,
      }),
    [daysOffEntriesRef, allowExternalEdits],
  );

  // Issue schedule mutations (kept backwards-compatible)
  const reschedule = useCallback(
    async (taskUuid: string, newDueDate: string): Promise<boolean> =>
      mutateTaskField({
        taskUuid,
        debounceGroupKey: `task-due:${taskUuid}`,
        promoteUnscheduled: true,
        validate: (t) => (t.startDate && newDueDate < t.startDate ? 'Due date cannot be before start date' : null),
        apply: (t) => mergePatch(t, { due: newDueDate, isDueImplicit: undefined }),
        fields: (t) => ({ due: t.due, isDueImplicit: t.isDueImplicit }),
        planCascade: (baseTasks) => cascadeEdit(baseTasks, { taskUuid, due: newDueDate }),
        persist: () => updateIssueDueDate(taskUuid, newDueDate),
        undoPersist: (task) => {
          const prevDue = task.due && !task.isDueImplicit ? task.due : null;
          return updateIssueDueDate(taskUuid, prevDue);
        },
        successMessage: 'Due date updated',
        undoLabel: 'due date',
        failureMessage: 'Failed to update due date',
        onRetry: () => reschedule(taskUuid, newDueDate),
      }),
    [mutateTaskField, cascadeEdit],
  );

  const rescheduleStart = useCallback(
    async (taskUuid: string, newStartDate: string | null): Promise<boolean> =>
      mutateTaskField({
        taskUuid,
        debounceGroupKey: `task-start:${taskUuid}`,
        promoteUnscheduled: false,
        validate: (t) =>
          !t.isUnscheduled && !t.isUnscheduledExternal && newStartDate && t.due && newStartDate > t.due
            ? 'Start date cannot be after due date'
            : null,
        apply: (t) => ({ ...t, startDate: newStartDate }),
        fields: (t) => ({ startDate: t.startDate }),
        planCascade: (baseTasks) => cascadeEdit(baseTasks, { taskUuid, startDate: newStartDate }),
        persist: () => updateIssueStartDate(taskUuid, newStartDate),
        undoPersist: (task) => updateIssueStartDate(taskUuid, task.startDate),
        successMessage: newStartDate ? 'Start date updated' : 'Start date cleared',
        undoLabel: 'start date',
        failureMessage: 'Failed to update start date',
        onRetry: () => rescheduleStart(taskUuid, newStartDate),
      }),
    [mutateTaskField, cascadeEdit],
  );

  const rescheduleRange = useCallback(
    async (taskUuid: string, newDueDate: string, newStartDate: string | null): Promise<boolean> =>
      mutateTaskField({
        taskUuid,
        debounceGroupKey: `task-schedule:${taskUuid}`,
        promoteUnscheduled: true,
        validate: () => (newStartDate && newStartDate > newDueDate ? 'Start date cannot be after due date' : null),
        apply: (t) => mergePatch(t, { due: newDueDate, startDate: newStartDate, isDueImplicit: undefined }),
        fields: (t) => ({ due: t.due, startDate: t.startDate, isDueImplicit: t.isDueImplicit }),
        planCascade: (baseTasks) => cascadeEdit(baseTasks, { taskUuid, due: newDueDate, startDate: newStartDate }),
        persist: () => updateIssueSchedule(taskUuid, { dueDate: newDueDate, startDate: newStartDate }),
        undoPersist: (task) => {
          const prevDue = task.isDueImplicit ? null : task.due || null;
          return updateIssueSchedule(taskUuid, { dueDate: prevDue, startDate: task.startDate });
        },
        successMessage: 'Schedule updated',
        undoLabel: 'schedule',
        failureMessage: 'Failed to update schedule',
        onRetry: () => rescheduleRange(taskUuid, newDueDate, newStartDate),
      }),
    [mutateTaskField, cascadeEdit],
  );

  // Unified schedule mutations for Issue / Project / Initiative rows
  const rescheduleNode = useCallback(
    async (row: Pick<GanttRowItem, 'kind' | 'uuid'>, newDueDate: string): Promise<boolean> => {
      if (row.kind === 'issue') return reschedule(row.uuid, newDueDate);
      const validateTarget = (n: { startDate: string | null }) =>
        n.startDate && newDueDate < n.startDate ? 'Target date cannot be before start date' : null;
      const common = {
        debounceGroupKey: `${row.kind}:${row.uuid}`,
        validate: validateTarget,
        successMessage: 'Target date updated',
        undoLabel: 'target date',
        failureMessage: `Failed to update ${row.kind} target date`,
        onRetry: () => rescheduleNode(row, newDueDate),
      };
      if (row.kind === 'project') {
        return mutateNodeField({
          store: projectStore,
          entityId: row.uuid,
          ...common,
          apply: (p) => ({ ...p, targetDate: newDueDate, targetDateResolution: null }),
          fields: (p) => ({ targetDate: p.targetDate, targetDateResolution: p.targetDateResolution }),
          persist: () => updateProjectSchedule(row.uuid, { targetDate: newDueDate, targetDateResolution: null }),
          undoPersist: (p, snap) =>
            updateProjectSchedule(row.uuid, {
              ...('startDate' in snap ? { startDate: p.startDate, startDateResolution: p.startDateResolution } : {}),
              targetDate: p.targetDate,
              targetDateResolution: p.targetDateResolution,
            }),
        });
      }
      return mutateNodeField({
        store: initiativeStore,
        entityId: row.uuid,
        ...common,
        apply: (i) => ({ ...i, targetDate: newDueDate, targetDateResolution: null }),
        fields: (i) => ({ targetDate: i.targetDate, targetDateResolution: i.targetDateResolution }),
        persist: () => updateInitiativeSchedule(row.uuid, { targetDate: newDueDate, targetDateResolution: null }),
        undoPersist: (i, snap) =>
          updateInitiativeSchedule(row.uuid, {
            ...('startDate' in snap ? { startDate: i.startDate } : {}),
            targetDate: i.targetDate,
            targetDateResolution: i.targetDateResolution,
          }),
      });
    },
    [reschedule, mutateNodeField, projectStore, initiativeStore],
  );

  const rescheduleNodeStart = useCallback(
    async (row: Pick<GanttRowItem, 'kind' | 'uuid'>, newStartDate: string | null): Promise<boolean> => {
      if (row.kind === 'issue') return rescheduleStart(row.uuid, newStartDate);
      const validateStart = (n: { targetDate: string | null }) =>
        newStartDate && n.targetDate && newStartDate > n.targetDate ? 'Start date cannot be after target date' : null;
      const common = {
        debounceGroupKey: `${row.kind}:${row.uuid}`,
        validate: validateStart,
        successMessage: newStartDate ? 'Start date updated' : 'Start date cleared',
        undoLabel: 'start date',
        failureMessage: `Failed to update ${row.kind} start date`,
        onRetry: () => rescheduleNodeStart(row, newStartDate),
      };
      if (row.kind === 'project') {
        return mutateNodeField({
          store: projectStore,
          entityId: row.uuid,
          ...common,
          apply: (p) => ({ ...p, startDate: newStartDate, startDateResolution: null }),
          fields: (p) => ({ startDate: p.startDate, startDateResolution: p.startDateResolution }),
          persist: () => updateProjectSchedule(row.uuid, { startDate: newStartDate, startDateResolution: null }),
          undoPersist: (p, snap) =>
            updateProjectSchedule(row.uuid, {
              startDate: p.startDate,
              startDateResolution: p.startDateResolution,
              ...('targetDate' in snap
                ? { targetDate: p.targetDate, targetDateResolution: p.targetDateResolution }
                : {}),
            }),
        });
      }
      return mutateNodeField({
        store: initiativeStore,
        entityId: row.uuid,
        ...common,
        apply: (i) => ({ ...i, startDate: newStartDate }),
        fields: (i) => ({ startDate: i.startDate }),
        persist: () => updateInitiativeSchedule(row.uuid, { startDate: newStartDate }),
        undoPersist: (i, snap) =>
          updateInitiativeSchedule(row.uuid, {
            startDate: i.startDate,
            ...('targetDate' in snap ? { targetDate: i.targetDate, targetDateResolution: i.targetDateResolution } : {}),
          }),
      });
    },
    [rescheduleStart, mutateNodeField, projectStore, initiativeStore],
  );

  const rescheduleNodeRange = useCallback(
    async (
      row: Pick<GanttRowItem, 'kind' | 'uuid'>,
      newDueDate: string,
      newStartDate: string | null,
    ): Promise<boolean> => {
      if (row.kind === 'issue') return rescheduleRange(row.uuid, newDueDate, newStartDate);
      const common = {
        debounceGroupKey: `${row.kind}:${row.uuid}`,
        validate: () => (newStartDate && newStartDate > newDueDate ? 'Start date cannot be after target date' : null),
        successMessage: `${row.kind === 'project' ? 'Project' : 'Initiative'} schedule updated`,
        undoLabel: 'schedule',
        failureMessage: `Failed to update ${row.kind} schedule`,
        onRetry: () => rescheduleNodeRange(row, newDueDate, newStartDate),
      };
      if (row.kind === 'project') {
        return mutateNodeField({
          store: projectStore,
          entityId: row.uuid,
          ...common,
          apply: (p) => ({
            ...p,
            startDate: newStartDate,
            startDateResolution: null,
            targetDate: newDueDate,
            targetDateResolution: null,
          }),
          fields: (p) => ({
            startDate: p.startDate,
            startDateResolution: p.startDateResolution,
            targetDate: p.targetDate,
            targetDateResolution: p.targetDateResolution,
          }),
          persist: () =>
            updateProjectSchedule(row.uuid, {
              startDate: newStartDate,
              startDateResolution: null,
              targetDate: newDueDate,
              targetDateResolution: null,
            }),
          undoPersist: (p) =>
            updateProjectSchedule(row.uuid, {
              startDate: p.startDate,
              startDateResolution: p.startDateResolution,
              targetDate: p.targetDate,
              targetDateResolution: p.targetDateResolution,
            }),
        });
      }
      return mutateNodeField({
        store: initiativeStore,
        entityId: row.uuid,
        ...common,
        apply: (i) => ({
          ...i,
          startDate: newStartDate,
          targetDate: newDueDate,
          targetDateResolution: null,
        }),
        fields: (i) => ({
          startDate: i.startDate,
          targetDate: i.targetDate,
          targetDateResolution: i.targetDateResolution,
        }),
        persist: () =>
          updateInitiativeSchedule(row.uuid, {
            startDate: newStartDate,
            targetDate: newDueDate,
            targetDateResolution: null,
          }),
        undoPersist: (i) =>
          updateInitiativeSchedule(row.uuid, {
            startDate: i.startDate,
            targetDate: i.targetDate,
            targetDateResolution: i.targetDateResolution,
          }),
      });
    },
    [rescheduleRange, mutateNodeField, projectStore, initiativeStore],
  );

  // Days Off snapping: snaps Issues only (never multi-month Projects or Initiatives)
  const snapTasksToDaysOff = useCallback(
    async (entries: DayOff[], added: DayOff): Promise<ScheduleSnap[]> => {
      const currentTasks = tasksRef.current;
      const plan = planDayOffSnap(currentTasks, entries, added);
      if (plan.length === 0) return [];

      const planByUuid = new Map(plan.map((p) => [p.task.uuid, p]));
      const applySnap = (t: Task, p: ScheduleSnap): Task =>
        mergePatch(t, {
          ...(p.startDate ? { startDate: p.startDate } : {}),
          ...(p.due ? { due: p.due, isDueImplicit: undefined } : {}),
        });

      mutationEpochRef.current++;
      updateAllCachedTasks((loaded) => {
        const hasMatch =
          loaded.tasks.some((t) => planByUuid.has(t.uuid)) || loaded.externalTasks.some((t) => planByUuid.has(t.uuid));
        if (!hasMatch) return loaded;
        return {
          ...loaded,
          tasks: loaded.tasks.map((t) => {
            const snap = planByUuid.get(t.uuid);
            return snap ? applySnap(t, snap) : t;
          }),
          externalTasks: loaded.externalTasks.map((t) => {
            const snap = planByUuid.get(t.uuid);
            return snap ? applySnap(t, snap) : t;
          }),
        };
      });

      const originScopeKey = scopeKeyString(activeScopeRef.current);
      pendingMutations.current++;
      try {
        const results = await Promise.all(
          plan.map((p) =>
            saveScheduleSnap(
              p,
              (due) => updateIssueDueDate(p.task.uuid, due),
              (start) => updateIssueStartDate(p.task.uuid, start),
            ),
          ),
        );
        const saved = results.filter((r) => r.applied.due || r.applied.startDate).map((r) => r.applied);
        const failed = results.filter((r) => r.failed);

        if (failed.length > 0) {
          const failedByUuid = new Map(failed.map((r) => [r.applied.task.uuid, r.applied]));
          const revertFailed = (list: Task[]) =>
            list.map((t) => {
              const applied = failedByUuid.get(t.uuid);
              const snap = planByUuid.get(t.uuid);
              if (!applied || !snap) return t;
              const original = applied.task;
              return mergePatch(t, {
                ...(snap.startDate && !applied.startDate ? { startDate: original.startDate } : {}),
                ...(snap.due && !applied.due ? { due: original.due, isDueImplicit: original.isDueImplicit } : {}),
              });
            });
          updateAllCachedTasks((loaded) => ({
            ...loaded,
            tasks: revertFailed(loaded.tasks),
            externalTasks: revertFailed(loaded.externalTasks),
          }));
          toastError(
            `Could not fully move ${failed.length} ${failed.length === 1 ? 'task' : 'tasks'} off ${added.label}`,
          );
        }
        if (scopeKeyString(activeScopeRef.current) !== originScopeKey) return [];
        if (saved.length === 0) return [];

        const savedByUuid = new Map(saved.map((p) => [p.task.uuid, p]));
        const revertSaved = (list: Task[]) =>
          list.map((t) => {
            const p = savedByUuid.get(t.uuid);
            if (!p) return t;
            const original = p.task;
            return mergePatch(t, {
              ...(p.startDate ? { startDate: original.startDate } : {}),
              ...(p.due ? { due: original.due, isDueImplicit: original.isDueImplicit } : {}),
            });
          });
        const applySaved = (list: Task[]) =>
          list.map((t) => {
            const p = savedByUuid.get(t.uuid);
            if (!p) return t;
            return mergePatch(t, {
              ...(p.startDate ? { startDate: p.startDate } : {}),
              ...(p.due ? { due: p.due, isDueImplicit: undefined } : {}),
            });
          });
        pushUndoableToast({
          targetKey: `snap:${added.label}`,
          label: `${saved.length} ${saved.length === 1 ? 'task' : 'tasks'} moved off ${added.label}`,
          revertLocal: () => {
            updateAllCachedTasks((loaded) => ({
              ...loaded,
              tasks: revertSaved(loaded.tasks),
              externalTasks: revertSaved(loaded.externalTasks),
            }));
          },
          revertPersist: async () => {
            for (const p of saved) {
              if (p.due && p.startDate) {
                await updateIssueSchedule(p.task.uuid, {
                  dueDate: p.task.due,
                  startDate: p.task.startDate,
                });
              } else if (p.startDate) {
                await updateIssueStartDate(p.task.uuid, p.task.startDate);
              } else if (p.due) {
                await updateIssueDueDate(p.task.uuid, p.task.due);
              }
            }
          },
          rollbackRevert: () => {
            updateAllCachedTasks((loaded) => ({
              ...loaded,
              tasks: applySaved(loaded.tasks),
              externalTasks: applySaved(loaded.externalTasks),
            }));
          },
          successMessage: `${added.label} added: moved ${saved.length} ${saved.length === 1 ? 'task' : 'tasks'} to the next workday`,
        });
        return saved;
      } finally {
        pendingMutations.current--;
      }
    },
    [tasksRef, activeScopeRef, updateAllCachedTasks, pushUndoableToast],
  );

  // Optimistic milestone move (works across primary and external projects)
  const updateMilestoneDate = useCallback(
    async (milestoneId: string, newTargetDate: string): Promise<boolean> => {
      let ownerProjectId: string | null = null;
      let milestone: Milestone | undefined;
      for (const proj of projectsByIdRef.current.values()) {
        const m = proj.milestones.find((item) => item.id === milestoneId);
        if (m) {
          ownerProjectId = proj.id;
          milestone = m;
          break;
        }
      }
      if (!ownerProjectId || !milestone) {
        for (const loaded of tasksByProjectIdRef.current.values()) {
          for (const ep of loaded.externalProjects ?? []) {
            const m = ep.milestones.find((item) => item.id === milestoneId);
            if (m) {
              ownerProjectId = ep.id;
              milestone = m;
              break;
            }
          }
          if (ownerProjectId && milestone) break;
        }
      }
      if (!ownerProjectId || !milestone) return false;

      const scope = activeScopeRef.current;
      const isExternalMilestone =
        scope.kind === 'project' ? ownerProjectId !== scope.id : !memberProjectIdsRef.current.has(ownerProjectId);
      if (isExternalMilestone && !allowExternalEdits) {
        toast('Unlock "Edit external" to modify cross-project milestones', 'info');
        return false;
      }

      const resolvedOwnerProjectId = ownerProjectId;
      const existingBase = pendingMilestoneBasesRef.current.get(milestoneId);
      const prevTargetDate = existingBase ? existingBase.prevTargetDate : milestone.targetDate;
      const opToken = Symbol();
      pendingMilestoneBasesRef.current.set(milestoneId, { prevTargetDate, token: opToken });
      const setLocalMilestone = (targetDate: string | null) => {
        setProjectsById((prev) => {
          const cur = prev.get(resolvedOwnerProjectId);
          if (!cur || !cur.milestones.some((m) => m.id === milestoneId)) return prev;
          const next = new Map(prev);
          next.set(resolvedOwnerProjectId, {
            ...cur,
            milestones: cur.milestones.map((m) => (m.id === milestoneId ? { ...m, targetDate } : m)),
          });
          return next;
        });
        updateAllCachedTasks((loaded) => {
          const extProjs = loaded.externalProjects;
          if (!extProjs || !extProjs.some((ep) => ep.milestones.some((m) => m.id === milestoneId))) {
            return loaded;
          }
          return {
            ...loaded,
            externalProjects: extProjs.map((ep) =>
              ep.milestones.some((m) => m.id === milestoneId)
                ? {
                    ...ep,
                    milestones: ep.milestones.map((m) => (m.id === milestoneId ? { ...m, targetDate } : m)),
                  }
                : ep,
            ),
          };
        });
      };

      return runOptimisticMutation({
        applyLocal: () => {
          setLocalMilestone(newTargetDate);
        },
        revertLocal: () => {
          setLocalMilestone(prevTargetDate);
        },
        persist: () => updateMilestoneTargetDate(milestoneId, newTargetDate),
        clearBase: () => {
          if (pendingMilestoneBasesRef.current.get(milestoneId)?.token === opToken) {
            pendingMilestoneBasesRef.current.delete(milestoneId);
          }
        },
        targetKey: `milestone:${milestoneId}`,
        undoLabel: `${milestone.name} moved`,
        revertPersist: () => updateMilestoneTargetDate(milestoneId, prevTargetDate),
        successMessage: `${milestone.name} moved`,
        failureMessage: 'Failed to move milestone',
        onRetry: () => updateMilestoneDate(milestoneId, newTargetDate),
      });
    },
    [
      allowExternalEdits,
      projectsByIdRef,
      tasksByProjectIdRef,
      activeScopeRef,
      memberProjectIdsRef,
      updateAllCachedTasks,
      runOptimisticMutation,
    ],
  );

  const editTaskField = useCallback(
    (params: {
      taskUuid: string;
      apply: (task: Task) => Task;
      fields: (task: Task) => FieldPatch<Task>;
      persist: () => Promise<void>;
      undoPersist: (() => Promise<void>) | null;
      successMessage: string;
      undoLabel: string;
      failureMessage: string;
    }): Promise<boolean> =>
      mutateTaskField({
        ...params,
        onRetry: () => editTaskField(params),
      }),
    [mutateTaskField],
  );

  const loadTeamWorkflowStates = useCallback(
    async (teamId: string): Promise<WorkflowState[]> => {
      const cached = teamId ? workflowStatesByTeam[teamId] : undefined;
      if (cached && cached.length > 0) return cached;
      if (!teamId) return workflowStates;
      const fetched = await fetchWorkflowStates(teamId);
      setWorkflowStatesByTeam((prev) => ({ ...prev, [teamId]: fetched }));
      return fetched;
    },
    [workflowStatesByTeam, workflowStates],
  );

  const loadAssignableUsers = useCallback(
    (teamId: string): Promise<AssignableUser[]> => fetchAssignableUsers(teamId),
    [],
  );

  const loadProjectStatusList = useCallback(async (): Promise<ProjectStatus[]> => {
    if (projectStatuses.length > 0) return projectStatuses;
    const fetched = await fetchProjectStatuses();
    setProjectStatuses(fetched);
    return fetched;
  }, [projectStatuses]);

  const setTaskStatus = useCallback(
    async (taskUuid: string, nextState: WorkflowState): Promise<boolean> => {
      const task = allKnownTasksRef.current.find((t) => t.uuid === taskUuid);
      if (!task) return false;
      if (task.status === nextState.name && task.statusType === nextState.type) return false;
      const teamStates = (task.teamId && workflowStatesByTeam[task.teamId]) || workflowStates;
      const prevState = findWorkflowStateForTask(task, teamStates);
      const completedAtIso = new Date().toISOString();
      return editTaskField({
        taskUuid,
        apply: (t) => applyWorkflowStateToTask(t, nextState, completedAtIso),
        fields: (t) => ({ status: t.status, statusType: t.statusType, completedAt: t.completedAt }),
        persist: () => updateIssueState(taskUuid, nextState.id),
        undoPersist: prevState ? () => updateIssueState(taskUuid, prevState.id) : null,
        successMessage: `Status → ${nextState.name}`,
        undoLabel: 'status',
        failureMessage: 'Failed to update status',
      });
    },
    [allKnownTasksRef, workflowStatesByTeam, workflowStates, editTaskField],
  );

  const setTaskAssignee = useCallback(
    async (taskUuid: string, user: AssignableUser | null): Promise<boolean> => {
      const task = allKnownTasksRef.current.find((t) => t.uuid === taskUuid);
      if (!task) return false;
      const nextId = user?.id ?? null;
      if ((task.assigneeId ?? null) === nextId && (nextId !== null || task.assignee === 'Unassigned')) return false;
      const prevId = task.assigneeId ?? null;
      return editTaskField({
        taskUuid,
        apply: (t) => ({ ...t, assignee: user?.name ?? 'Unassigned', assigneeId: nextId }),
        fields: (t) => ({ assignee: t.assignee, assigneeId: t.assigneeId }),
        persist: () => updateIssueAssignee(taskUuid, nextId),
        undoPersist: () => updateIssueAssignee(taskUuid, prevId),
        successMessage: user ? `Assigned to ${user.name}` : 'Unassigned',
        undoLabel: 'assignee',
        failureMessage: 'Failed to update assignee',
      });
    },
    [allKnownTasksRef, editTaskField],
  );

  const renameTask = useCallback(
    async (taskUuid: string, title: string): Promise<boolean> => {
      const task = allKnownTasksRef.current.find((t) => t.uuid === taskUuid);
      const nextTitle = title.trim();
      if (!task || !nextTitle || nextTitle === task.title) return false;
      const prevTitle = task.title;
      return editTaskField({
        taskUuid,
        apply: (t) => ({ ...t, title: nextTitle }),
        fields: (t) => ({ title: t.title }),
        persist: () => updateIssueTitle(taskUuid, nextTitle),
        undoPersist: () => updateIssueTitle(taskUuid, prevTitle),
        successMessage: `Renamed ${task.id}`,
        undoLabel: 'title',
        failureMessage: 'Failed to rename issue',
      });
    },
    [allKnownTasksRef, editTaskField],
  );

  const setTaskPriority = useCallback(
    async (taskUuid: string, priorityVal: number): Promise<boolean> => {
      const task = allKnownTasksRef.current.find((t) => t.uuid === taskUuid);
      if (!task || task.priorityVal === priorityVal) return false;
      const nextLabel = PRIORITY_MAP[priorityVal] || 'None';
      const prevVal = task.priorityVal;
      return editTaskField({
        taskUuid,
        apply: (t) => ({ ...t, priorityVal, priority: nextLabel }),
        fields: (t) => ({ priorityVal: t.priorityVal, priority: t.priority }),
        persist: () => updateIssuePriority(taskUuid, priorityVal),
        undoPersist: () => updateIssuePriority(taskUuid, prevVal),
        successMessage: `Priority → ${nextLabel}`,
        undoLabel: 'priority',
        failureMessage: 'Failed to update priority',
      });
    },
    [allKnownTasksRef, editTaskField],
  );

  const setTaskMilestone = useCallback(
    async (taskUuid: string, milestoneId: string | null): Promise<boolean> => {
      const task = allKnownTasksRef.current.find((t) => t.uuid === taskUuid);
      if (!task) return false;
      const nextId = milestoneId ?? null;
      const prevId = task.milestoneId ?? null;
      if (prevId === nextId) return false;

      let targetMilestoneName: string | null = null;
      if (nextId !== null) {
        const ownerProj = task.projectId ? projectsByIdRef.current.get(task.projectId) : undefined;
        let foundMs = ownerProj?.milestones.find((m) => m.id === nextId);
        if (!foundMs && task.projectId) {
          for (const loaded of tasksByProjectIdRef.current.values()) {
            const ep = loaded.externalProjects?.find((p) => p.id === task.projectId);
            foundMs = ep?.milestones.find((m) => m.id === nextId);
            if (foundMs) break;
          }
        }
        if (!foundMs) {
          toastError('Milestone does not belong to this issue’s project');
          return false;
        }
        targetMilestoneName = foundMs.name;
      }

      return editTaskField({
        taskUuid,
        apply: (t) => ({ ...t, milestoneId: nextId }),
        fields: (t) => ({ milestoneId: t.milestoneId }),
        persist: () => updateIssueMilestone(taskUuid, nextId),
        undoPersist: () => updateIssueMilestone(taskUuid, prevId),
        successMessage: targetMilestoneName ? `Milestone → ${targetMilestoneName}` : 'Removed from milestone',
        undoLabel: 'milestone',
        failureMessage: 'Failed to update issue milestone',
      });
    },
    [allKnownTasksRef, projectsByIdRef, tasksByProjectIdRef, editTaskField],
  );

  const setNodePriority = useCallback(
    async <T extends { name: string; priorityVal: number; priority: string }>(
      store: NodeStore<T>,
      entityId: string,
      priorityVal: number,
      updatePriority: (id: string, val: number) => Promise<void>,
    ): Promise<boolean> => {
      const node = store.mapRef.current.get(entityId);
      if (!node || node.priorityVal === priorityVal) return false;
      const nextLabel = PRIORITY_MAP[priorityVal] || 'None';
      return mutateNodeField({
        store,
        entityId,
        apply: (n) => ({ ...n, priorityVal, priority: nextLabel }),
        fields: (n) => ({ priorityVal: n.priorityVal, priority: n.priority }) as FieldPatch<T>,
        persist: () => updatePriority(entityId, priorityVal),
        undoPersist: () => updatePriority(entityId, node.priorityVal),
        successMessage: `Priority → ${nextLabel}`,
        undoLabel: 'priority',
        failureMessage: `Failed to update ${store.kind} priority`,
        onRetry: () => setNodePriority(store, entityId, priorityVal, updatePriority),
      });
    },
    [mutateNodeField],
  );

  const renameNode = useCallback(
    async <T extends { name: string }>(
      store: NodeStore<T>,
      entityId: string,
      name: string,
      updateTitle: (id: string, title: string) => Promise<void>,
    ): Promise<boolean> => {
      const node = store.mapRef.current.get(entityId);
      const nextName = name.trim();
      if (!node || !nextName || nextName === node.name) return false;
      return mutateNodeField({
        store,
        entityId,
        apply: (n) => ({ ...n, name: nextName }),
        fields: (n) => ({ name: n.name }) as FieldPatch<T>,
        persist: () => updateTitle(entityId, nextName),
        undoPersist: () => updateTitle(entityId, node.name),
        successMessage: `Renamed ${node.name}`,
        undoLabel: 'title',
        failureMessage: `Failed to rename ${store.kind}`,
        onRetry: () => renameNode(store, entityId, nextName, updateTitle),
      });
    },
    [mutateNodeField],
  );

  const setNodeAssignee = useCallback(
    async <T extends { name: string }>(
      store: NodeStore<T>,
      entityId: string,
      user: AssignableUser | null,
      role: 'lead' | 'owner',
      getPerson: (node: T) => { name: string; id: string | null },
      applyPerson: (node: T, name: string, id: string | null) => T,
      fieldsPerson: (node: T) => FieldPatch<T>,
      updatePerson: (id: string, userId: string | null) => Promise<void>,
    ): Promise<boolean> => {
      const node = store.mapRef.current.get(entityId);
      if (!node) return false;
      const cur = getPerson(node);
      const nextId = user?.id ?? null;
      if ((cur.id ?? null) === nextId && (nextId !== null || cur.name === 'Unassigned')) return false;
      const roleLabel = role === 'lead' ? 'Lead' : 'Owner';
      return mutateNodeField({
        store,
        entityId,
        apply: (n) => applyPerson(n, user?.name ?? 'Unassigned', nextId),
        fields: fieldsPerson,
        persist: () => updatePerson(entityId, nextId),
        undoPersist: () => updatePerson(entityId, cur.id),
        successMessage: user ? `${roleLabel} → ${user.name}` : `Unassigned ${role}`,
        undoLabel: role,
        failureMessage: `Failed to update ${store.kind} ${role}`,
        onRetry: () => setNodeAssignee(store, entityId, user, role, getPerson, applyPerson, fieldsPerson, updatePerson),
      });
    },
    [mutateNodeField],
  );

  const setProjectStatus = useCallback(
    async (projectId: string, nextStatus: ProjectStatus): Promise<boolean> => {
      const proj = projectsByIdRef.current.get(projectId);
      if (!proj || proj.statusId === nextStatus.id) return false;
      const nextType = normalizeProjectStatusType(nextStatus.type);
      const completedAt = nextType === 'completed' ? proj.completedAt || new Date().toISOString() : undefined;
      return mutateNodeField({
        store: projectStore,
        entityId: projectId,
        apply: (p) =>
          mergePatch(p, { status: nextStatus.name, statusId: nextStatus.id, statusType: nextType, completedAt }),
        fields: (p) => ({
          status: p.status,
          statusId: p.statusId,
          statusType: p.statusType,
          completedAt: p.completedAt,
        }),
        persist: () => updateProjectStatus(projectId, nextStatus.id),
        undoPersist: proj.statusId ? () => updateProjectStatus(projectId, proj.statusId) : null,
        successMessage: `Status → ${nextStatus.name}`,
        undoLabel: 'status',
        failureMessage: 'Failed to update project status',
        onRetry: () => setProjectStatus(projectId, nextStatus),
      });
    },
    [projectsByIdRef, projectStore, mutateNodeField],
  );

  const setProjectLead = useCallback(
    (projectId: string, user: AssignableUser | null): Promise<boolean> =>
      setNodeAssignee(
        projectStore,
        projectId,
        user,
        'lead',
        (p) => ({ name: p.leadName, id: p.leadId }),
        (p, leadName, leadId) => ({ ...p, leadName, leadId }),
        (p) => ({ leadName: p.leadName, leadId: p.leadId }),
        updateProjectLead,
      ),
    [projectStore, setNodeAssignee],
  );

  const renameProject = useCallback(
    (projectId: string, name: string): Promise<boolean> =>
      renameNode(projectStore, projectId, name, updateProjectTitle),
    [projectStore, renameNode],
  );

  const setProjectPriority = useCallback(
    (projectId: string, priorityVal: number): Promise<boolean> =>
      setNodePriority(projectStore, projectId, priorityVal, updateProjectPriority),
    [projectStore, setNodePriority],
  );

  const setInitiativeStatus = useCallback(
    async (initiativeId: string, nextStatus: InitiativeStatus): Promise<boolean> => {
      const init = initiativesByIdRef.current.get(initiativeId);
      if (!init || init.status === nextStatus) return false;
      const nextType = normalizeInitiativeStatusType(nextStatus);
      const completedAt = nextType === 'completed' ? init.completedAt || new Date().toISOString() : undefined;
      return mutateNodeField({
        store: initiativeStore,
        entityId: initiativeId,
        apply: (i) => mergePatch(i, { status: nextStatus, statusType: nextType, completedAt }),
        fields: (i) => ({ status: i.status, statusType: i.statusType, completedAt: i.completedAt }),
        persist: () => updateInitiativeStatus(initiativeId, nextStatus),
        undoPersist: () => updateInitiativeStatus(initiativeId, init.status),
        successMessage: `Status → ${nextStatus}`,
        undoLabel: 'status',
        failureMessage: 'Failed to update initiative status',
        onRetry: () => setInitiativeStatus(initiativeId, nextStatus),
      });
    },
    [initiativesByIdRef, initiativeStore, mutateNodeField],
  );

  const setInitiativeOwner = useCallback(
    (initiativeId: string, user: AssignableUser | null): Promise<boolean> =>
      setNodeAssignee(
        initiativeStore,
        initiativeId,
        user,
        'owner',
        (i) => ({ name: i.ownerName, id: i.ownerId }),
        (i, ownerName, ownerId) => ({ ...i, ownerName, ownerId }),
        (i) => ({ ownerName: i.ownerName, ownerId: i.ownerId }),
        updateInitiativeOwner,
      ),
    [initiativeStore, setNodeAssignee],
  );

  const renameInitiative = useCallback(
    (initiativeId: string, name: string): Promise<boolean> =>
      renameNode(initiativeStore, initiativeId, name, updateInitiativeTitle),
    [initiativeStore, renameNode],
  );

  const setInitiativePriority = useCallback(
    (initiativeId: string, priorityVal: number): Promise<boolean> =>
      setNodePriority(initiativeStore, initiativeId, priorityVal, updateInitiativePriority),
    [initiativeStore, setNodePriority],
  );

  // Create / remove / batch-create issue relations
  const makeRelationEdgeOps = useCallback(
    (sourceTask: Task, targetTask: Task) => {
      const sourceTaskId = sourceTask.id;
      const targetTaskId = targetTask.id;
      const sourceWasExternal = Boolean(sourceTask.isExternal);
      const targetWasExternal = Boolean(targetTask.isExternal);

      const applyAdd = (prev: Task[]) =>
        prev.map((t) => {
          if (t.id === sourceTaskId) return { ...t, blocks: [...new Set([...t.blocks, targetTaskId])] };
          if (t.id === targetTaskId) return { ...t, blockedBy: [...new Set([...t.blockedBy, sourceTaskId])] };
          return t;
        });

      const applyRemove = (prev: Task[]) =>
        prev.map((t) => {
          if (t.id === sourceTaskId) return { ...t, blocks: t.blocks.filter((id) => id !== targetTaskId) };
          if (t.id === targetTaskId) return { ...t, blockedBy: t.blockedBy.filter((id) => id !== sourceTaskId) };
          return t;
        });

      const applyAddLocal = (updatesByUuid: ReadonlyMap<string, TaskScheduleUpdate> = EMPTY_SCHEDULE_UPDATES) => {
        updateAllCachedTasks((loaded) => {
          const hasLocalSource =
            loaded.tasks.some((t) => t.id === sourceTaskId) ||
            loaded.unscheduledTasks.some((t) => t.id === sourceTaskId);
          const hasLocalTarget =
            loaded.tasks.some((t) => t.id === targetTaskId) ||
            loaded.unscheduledTasks.some((t) => t.id === targetTaskId);

          let nextExt = applyAdd(loaded.externalTasks);
          const extUuids = new Set(nextExt.map((t) => t.uuid));
          const toAddExt: Task[] = [];
          if (
            sourceWasExternal &&
            hasLocalTarget &&
            !hasLocalSource &&
            !sourceTask.isUnscheduledExternal &&
            !extUuids.has(sourceTask.uuid)
          ) {
            toAddExt.push(sourceTask);
          }
          if (
            targetWasExternal &&
            hasLocalSource &&
            !hasLocalTarget &&
            !targetTask.isUnscheduledExternal &&
            !extUuids.has(targetTask.uuid)
          ) {
            toAddExt.push(targetTask);
          }
          if (toAddExt.length > 0) nextExt = applyAdd([...nextExt, ...toAddExt]);

          let nextExtUnsched = applyAdd(loaded.externalUnscheduledTasks);
          const extUnschedUuids = new Set(nextExtUnsched.map((t) => t.uuid));
          const toAddExtU: Task[] = [];
          if (
            sourceWasExternal &&
            hasLocalTarget &&
            !hasLocalSource &&
            sourceTask.isUnscheduledExternal &&
            !extUnschedUuids.has(sourceTask.uuid)
          ) {
            toAddExtU.push(sourceTask);
          }
          if (
            targetWasExternal &&
            hasLocalSource &&
            !hasLocalTarget &&
            targetTask.isUnscheduledExternal &&
            !extUnschedUuids.has(targetTask.uuid)
          ) {
            toAddExtU.push(targetTask);
          }
          if (toAddExtU.length > 0) nextExtUnsched = applyAdd([...nextExtUnsched, ...toAddExtU]);

          return patchLoadedSchedule(
            {
              ...loaded,
              tasks: applyAdd(loaded.tasks),
              unscheduledTasks: applyAdd(loaded.unscheduledTasks),
              externalTasks: nextExt,
              externalUnscheduledTasks: nextExtUnsched,
            },
            updatesByUuid,
          );
        });
      };

      const applyRemoveLocal = (restoreByUuid?: ReadonlyMap<string, Task>) => {
        updateAllCachedTasks((loaded) => {
          const next = { ...loaded };
          for (const k of TASK_LIST_KEYS) next[k] = applyRemove(loaded[k]);
          const patched = patchLoadedSchedule(next, EMPTY_SCHEDULE_UPDATES, restoreByUuid);
          const updatedLocals = [...patched.tasks, ...patched.unscheduledTasks];
          return {
            ...patched,
            externalTasks: pruneUnlinkedExternalTasks(patched.externalTasks, updatedLocals),
            externalUnscheduledTasks: pruneUnlinkedExternalTasks(patched.externalUnscheduledTasks, updatedLocals),
          };
        });
      };

      return { applyAdd, applyAddLocal, applyRemoveLocal };
    },
    [updateAllCachedTasks],
  );

  const createRelation = useCallback(
    async (sourceTaskId: string, targetTaskId: string) => {
      const knownTasks = allKnownTasksRef.current;
      const sourceTask = knownTasks.find((t) => t.id === sourceTaskId);
      const targetTask = knownTasks.find((t) => t.id === targetTaskId);
      if (!sourceTask || !targetTask) return;

      if (sourceTask.blocks.includes(targetTaskId)) {
        toast(`${sourceTaskId} already blocks ${targetTaskId}`, 'info');
        return;
      }

      if (wouldCreateDependencyCycle(knownTasks, sourceTaskId, targetTaskId)) {
        toastError(`Cannot create circular dependency: ${sourceTaskId} blocking ${targetTaskId} would create a cycle`);
        return;
      }

      const { applyAdd, applyAddLocal, applyRemoveLocal } = makeRelationEdgeOps(sourceTask, targetTask);
      const cascadePlan = planRelationCascade({
        tasks: knownTasks,
        addedEdges: [{ sourceId: sourceTaskId, targetId: targetTaskId }],
        daysOff: daysOffEntriesRef.current,
        allowExternalEdits,
      });
      const [cascadeUpdateByUuid, cascadeRestoreByUuid] = indexCascadeUpdates(cascadePlan.updates);
      const hiddenSuffix =
        !showExternalRef.current && (sourceTask.isExternal || targetTask.isExternal)
          ? ' (cross-project rows hidden)'
          : '';

      await runOptimisticMutation({
        applyLocal: () => {
          updateAllCachedTasks((loaded) => {
            const next = { ...loaded };
            for (const k of TASK_LIST_KEYS) next[k] = applyAdd(loaded[k]);
            return patchLoadedSchedule(next, cascadeUpdateByUuid);
          });
        },
        revertLocal: () => {
          applyRemoveLocal(cascadeRestoreByUuid);
        },
        rollbackRevert: () => {
          applyAddLocal(cascadeUpdateByUuid);
        },
        persist: async () => {
          await createIssueRelation(sourceTask.uuid, targetTask.uuid);
          await syncCascadeBatch(cascadePlan.updates, 'apply', () =>
            removeIssueRelation(sourceTask.uuid, targetTask.uuid),
          );
        },
        targetKey: `relation:${sourceTaskId}:${targetTaskId}`,
        ...(cascadePlan.updates.length > 0
          ? {
              targetKeys: [
                `relation:${sourceTaskId}:${targetTaskId}`,
                ...cascadePlan.updates.map((u) => `task:${u.task.uuid}`),
              ],
            }
          : {}),
        undoLabel: `${sourceTaskId} blocks ${targetTaskId}`,
        revertPersist: async () => {
          await removeIssueRelation(sourceTask.uuid, targetTask.uuid);
          await syncCascadeBatch(cascadePlan.updates, 'revert', () =>
            createIssueRelation(sourceTask.uuid, targetTask.uuid),
          );
        },
        successMessage: `${sourceTaskId} now blocks ${targetTaskId}${hiddenSuffix}`,
        failureMessage: 'Failed to create relation',
      });
    },
    [
      allKnownTasksRef,
      showExternalRef,
      daysOffEntriesRef,
      allowExternalEdits,
      makeRelationEdgeOps,
      updateAllCachedTasks,
      runOptimisticMutation,
    ],
  );

  const removeRelation = useCallback(
    async (sourceTaskId: string, targetTaskId: string) => {
      const knownTasks = allKnownTasksRef.current;
      const sourceTask = knownTasks.find((t) => t.id === sourceTaskId);
      const targetTask = knownTasks.find((t) => t.id === targetTaskId);
      if (!sourceTask || !targetTask) return;

      const { applyAddLocal, applyRemoveLocal } = makeRelationEdgeOps(sourceTask, targetTask);

      await runOptimisticMutation({
        applyLocal: applyRemoveLocal,
        revertLocal: applyAddLocal,
        persist: () => removeIssueRelation(sourceTask.uuid, targetTask.uuid),
        targetKey: `relation:${sourceTaskId}:${targetTaskId}`,
        undoLabel: `${sourceTaskId} no longer blocks ${targetTaskId}`,
        revertPersist: () => createIssueRelation(sourceTask.uuid, targetTask.uuid),
        successMessage: `Removed: ${sourceTaskId} → ${targetTaskId}`,
        failureMessage: 'Failed to remove relation',
      });
    },
    [allKnownTasksRef, makeRelationEdgeOps, runOptimisticMutation],
  );

  const createRelationsByIdentifiers = useCallback(
    async (
      anchorTaskId: string,
      direction: 'blockedBy' | 'blocks',
      identifiers: string[],
    ): Promise<{ added: string[]; failed: Array<{ id: string; reason: string }> }> => {
      const seen = new Set<string>();
      const normalizedIds: string[] = [];
      for (const raw of identifiers) {
        const id = raw.trim().toUpperCase();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        normalizedIds.push(id);
        if (normalizedIds.length >= 20) break;
      }
      if (normalizedIds.length === 0) return { added: [], failed: [] };

      const knownTasks = allKnownTasksRef.current;
      const anchorTask = knownTasks.find((t) => t.id === anchorTaskId);
      if (!anchorTask) {
        return {
          added: [],
          failed: normalizedIds.map((id) => ({ id, reason: `Task ${anchorTaskId} not found` })),
        };
      }

      const targetProjectIdForCache =
        anchorTask.projectId || (activeScopeRef.current.kind === 'project' ? activeScopeRef.current.id : '');

      interface RelationPair {
        sourceTask: Task;
        targetTask: Task;
        counterpartyId: string;
        addedTask: Task | null;
      }

      const workingTasks: Task[] = knownTasks.map((t) => ({
        ...t,
        blocks: [...t.blocks],
        blockedBy: [...t.blockedBy],
      }));

      const addEdgeToWorking = (sourceId: string, targetId: string) => {
        const src = workingTasks.find((t) => t.id === sourceId);
        const tgt = workingTasks.find((t) => t.id === targetId);
        if (src && !src.blocks.includes(targetId)) src.blocks.push(targetId);
        if (tgt && !tgt.blockedBy.includes(sourceId)) tgt.blockedBy.push(sourceId);
      };

      const patchPairEdges = (list: Task[], pairs: RelationPair[], mode: 'add' | 'remove'): Task[] => {
        if (pairs.length === 0) return list;
        const blocksBySrc = new Map<string, Set<string>>();
        const blockedByTgt = new Map<string, Set<string>>();
        const pushSet = (m: Map<string, Set<string>>, k: string, v: string) => {
          let s = m.get(k);
          if (!s) {
            s = new Set();
            m.set(k, s);
          }
          s.add(v);
        };
        for (const p of pairs) {
          pushSet(blocksBySrc, p.sourceTask.id, p.targetTask.id);
          pushSet(blockedByTgt, p.targetTask.id, p.sourceTask.id);
        }
        return list.map((t) => {
          const bSet = blocksBySrc.get(t.id);
          const bbSet = blockedByTgt.get(t.id);
          if (!bSet && !bbSet) return t;
          return {
            ...t,
            blocks: bSet
              ? mode === 'add'
                ? [...new Set([...t.blocks, ...bSet])]
                : t.blocks.filter((id) => !bSet.has(id))
              : t.blocks,
            blockedBy: bbSet
              ? mode === 'add'
                ? [...new Set([...t.blockedBy, ...bbSet])]
                : t.blockedBy.filter((id) => !bbSet.has(id))
              : t.blockedBy,
          };
        });
      };

      const patchEdgesLoaded = (
        loaded: LoadedProjectTasks,
        pairs: RelationPair[],
        mode: 'add' | 'remove',
        updatesByUuid: ReadonlyMap<string, TaskScheduleUpdate>,
        restoreByUuid?: ReadonlyMap<string, Task>,
      ): LoadedProjectTasks => {
        const next = { ...loaded };
        for (const k of TASK_LIST_KEYS) next[k] = patchPairEdges(loaded[k], pairs, mode);
        const patched = patchLoadedSchedule(next, updatesByUuid, restoreByUuid);
        if (mode === 'add') return patched;
        const updatedLocals = [...patched.tasks, ...patched.unscheduledTasks];
        return {
          ...patched,
          externalTasks: pruneUnlinkedExternalTasks(patched.externalTasks, updatedLocals),
          externalUnscheduledTasks: pruneUnlinkedExternalTasks(patched.externalUnscheduledTasks, updatedLocals),
        };
      };

      const failed: Array<{ id: string; reason: string }> = [];
      const validPairs: RelationPair[] = [];
      const toFetch: string[] = [];

      const tryValidateCandidate = (candidate: Task, isNewlyFetched: boolean): boolean => {
        if (isIgnoredTask(candidate)) {
          failed.push({ id: candidate.id, reason: `Issue ${candidate.id} is canceled or duplicate` });
          return false;
        }
        if (candidate.id === anchorTask.id || candidate.uuid === anchorTask.uuid) {
          failed.push({ id: candidate.id, reason: 'Cannot link an issue to itself' });
          return false;
        }

        const anchorInWorking = workingTasks.find((t) => t.id === anchorTask.id) ?? anchorTask;
        const existingInWorking = workingTasks.find((t) => t.id === candidate.id || t.uuid === candidate.uuid);
        const resolvedCandidate = existingInWorking ?? candidate;

        const sourceTask = direction === 'blockedBy' ? resolvedCandidate : anchorInWorking;
        const targetTask = direction === 'blockedBy' ? anchorInWorking : resolvedCandidate;

        const alreadyLinked =
          direction === 'blockedBy'
            ? anchorInWorking.blockedBy.includes(resolvedCandidate.id) ||
              resolvedCandidate.blocks.includes(anchorInWorking.id)
            : anchorInWorking.blocks.includes(resolvedCandidate.id) ||
              resolvedCandidate.blockedBy.includes(anchorInWorking.id);

        if (alreadyLinked) {
          failed.push({
            id: resolvedCandidate.id,
            reason:
              direction === 'blockedBy'
                ? `${resolvedCandidate.id} already blocks ${anchorTask.id}`
                : `${anchorTask.id} already blocks ${resolvedCandidate.id}`,
          });
          return false;
        }

        if (wouldCreateDependencyCycle(workingTasks, sourceTask.id, targetTask.id)) {
          failed.push({ id: resolvedCandidate.id, reason: 'Would create a circular dependency' });
          return false;
        }

        if (!existingInWorking) {
          workingTasks.push({
            ...candidate,
            blocks: [...candidate.blocks],
            blockedBy: [...candidate.blockedBy],
          });
        }
        addEdgeToWorking(sourceTask.id, targetTask.id);
        validPairs.push({
          sourceTask: direction === 'blockedBy' ? candidate : anchorTask,
          targetTask: direction === 'blockedBy' ? anchorTask : candidate,
          counterpartyId: candidate.id,
          addedTask: isNewlyFetched && !existingInWorking ? candidate : null,
        });
        return true;
      };

      for (const id of normalizedIds) {
        if (id === anchorTask.id.toUpperCase()) {
          failed.push({ id, reason: 'Cannot link an issue to itself' });
          continue;
        }
        const existing = workingTasks.find((t) => t.id.toUpperCase() === id);
        if (existing) {
          tryValidateCandidate(existing, false);
        } else {
          toFetch.push(id);
        }
      }

      const originScopeKey = scopeKeyString(activeScopeRef.current);
      const addedLocalTasks: Task[] = [];
      const addedExtScheduledTasks: Task[] = [];
      const addedExtUnscheduledTasks: Task[] = [];
      const addedProjectSummariesMap = new Map<string, ProjectSummary>();

      if (toFetch.length > 0) {
        const fetchResults = await Promise.allSettled(
          toFetch.map((id) => fetchIssueByIdentifier(id, targetProjectIdForCache || null)),
        );

        if (scopeKeyString(activeScopeRef.current) !== originScopeKey) {
          return { added: [], failed };
        }

        let authExpiredDuringLookup: unknown = null;
        for (const [idx, res] of fetchResults.entries()) {
          const requestedId = toFetch[idx];
          if (requestedId === undefined) continue;
          if (res.status === 'rejected') {
            const msg = res.reason instanceof Error ? res.reason.message : String(res.reason || 'Failed to load issue');
            if (res.reason instanceof LinearAuthExpired) {
              authExpiredDuringLookup = res.reason;
            }
            failed.push({ id: requestedId, reason: msg });
            continue;
          }

          const { task, projectSummary } = res.value;
          const accepted = tryValidateCandidate(task, true);
          if (!accepted) continue;

          const latestPair = validPairs[validPairs.length - 1];
          if (latestPair?.addedTask) {
            if (!task.isExternal) {
              addedLocalTasks.push(task);
            } else if (!task.isUnscheduledExternal) {
              addedExtScheduledTasks.push(task);
            } else {
              addedExtUnscheduledTasks.push(task);
            }
            if (projectSummary && !addedProjectSummariesMap.has(projectSummary.id)) {
              addedProjectSummariesMap.set(projectSummary.id, projectSummary);
            }
          }
        }

        if (authExpiredDuringLookup) {
          handleAuthExpired(authExpiredDuringLookup);
        }
      }

      if (validPairs.length === 0) {
        return { added: [], failed };
      }

      const addedProjectSummaries = [...addedProjectSummariesMap.values()];
      const preCascadeTasks = [
        ...knownTasks,
        ...addedLocalTasks,
        ...addedExtScheduledTasks,
        ...addedExtUnscheduledTasks,
      ];
      const initialCascadePlan = planRelationCascade({
        tasks: preCascadeTasks,
        addedEdges: validPairs.map((p) => ({ sourceId: p.sourceTask.id, targetId: p.targetTask.id })),
        daysOff: daysOffEntriesRef.current,
        allowExternalEdits,
      });
      const [initialCascadeByUuid, initialRestoreByUuid] = indexCascadeUpdates(initialCascadePlan.updates);

      mutationEpochRef.current++;
      updateAllCachedTasks((loaded) => patchEdgesLoaded(loaded, validPairs, 'add', initialCascadeByUuid));

      if (targetProjectIdForCache) {
        updateProjectTasksInCache(targetProjectIdForCache, (loaded) => {
          const existingLocal = new Set(loaded.tasks.map((t) => t.uuid));
          const existingExt = new Set(loaded.externalTasks.map((t) => t.uuid));
          const existingExtU = new Set(loaded.externalUnscheduledTasks.map((t) => t.uuid));
          const extraLocal = addedLocalTasks.filter((t) => !existingLocal.has(t.uuid));
          const extraExt = addedExtScheduledTasks.filter((t) => !existingExt.has(t.uuid));
          const extraExtU = addedExtUnscheduledTasks.filter((t) => !existingExtU.has(t.uuid));
          const prevExtProjs = loaded.externalProjects ?? [];
          const prevExtProjIds = new Set(prevExtProjs.map((p) => p.id));
          const extraExtProjs = addedProjectSummaries.filter((p) => !prevExtProjIds.has(p.id));
          const nextExtProjs =
            extraExtProjs.length > 0
              ? [...prevExtProjs, ...extraExtProjs].sort(
                  (a, b) =>
                    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id),
                )
              : loaded.externalProjects;
          return patchEdgesLoaded(
            {
              ...loaded,
              tasks: extraLocal.length > 0 ? [...loaded.tasks, ...extraLocal] : loaded.tasks,
              externalTasks: extraExt.length > 0 ? [...loaded.externalTasks, ...extraExt] : loaded.externalTasks,
              externalUnscheduledTasks:
                extraExtU.length > 0
                  ? [...loaded.externalUnscheduledTasks, ...extraExtU]
                  : loaded.externalUnscheduledTasks,
              ...(nextExtProjs !== loaded.externalProjects ? { externalProjects: nextExtProjs } : {}),
            },
            validPairs,
            'add',
            initialCascadeByUuid,
          );
        });
      }

      pendingMutations.current++;
      try {
        const persistResults = await Promise.allSettled(
          validPairs.map((p) => createIssueRelation(p.sourceTask.uuid, p.targetTask.uuid)),
        );

        const succeededPairs: RelationPair[] = [];
        const failedPairs: RelationPair[] = [];
        let authExpiredDuringPersist: unknown = null;

        for (const [idx, res] of persistResults.entries()) {
          const pair = validPairs[idx];
          if (!pair) continue;
          if (res.status === 'fulfilled') {
            succeededPairs.push(pair);
          } else {
            failedPairs.push(pair);
            const msg =
              res.reason instanceof Error ? res.reason.message : String(res.reason || 'Failed to create relation');
            if (res.reason instanceof LinearAuthExpired) {
              authExpiredDuringPersist = res.reason;
            }
            failed.push({ id: pair.counterpartyId, reason: msg });
          }
        }

        if (authExpiredDuringPersist) {
          handleAuthExpired(authExpiredDuringPersist);
        }

        const finalUpdates = authExpiredDuringPersist
          ? []
          : failedPairs.length === 0
            ? initialCascadePlan.updates
            : succeededPairs.length > 0
              ? planRelationCascade({
                  tasks: preCascadeTasks,
                  addedEdges: succeededPairs.map((p) => ({ sourceId: p.sourceTask.id, targetId: p.targetTask.id })),
                  daysOff: daysOffEntriesRef.current,
                  allowExternalEdits,
                }).updates
              : [];
        const [finalCascadeByUuid, finalRestoreByUuid] = indexCascadeUpdates(finalUpdates);

        if (failedPairs.length > 0 || authExpiredDuringPersist) {
          const staleCascadeRestoreByUuid = new Map<string, Task>();
          for (const [uuid, orig] of initialRestoreByUuid.entries()) {
            if (!finalCascadeByUuid.has(uuid)) {
              staleCascadeRestoreByUuid.set(uuid, orig);
            }
          }
          updateAllCachedTasks((loaded) =>
            patchEdgesLoaded(loaded, failedPairs, 'remove', finalCascadeByUuid, staleCascadeRestoreByUuid),
          );
        }

        if (authExpiredDuringPersist) {
          return { added: succeededPairs.map((p) => p.counterpartyId), failed };
        }

        if (succeededPairs.length > 0 && finalUpdates.length > 0) {
          try {
            await syncCascadeBatch(finalUpdates, 'apply', async () => {
              const relComp = await runInBatches(
                succeededPairs,
                (p) => removeIssueRelation(p.sourceTask.uuid, p.targetTask.uuid),
                false,
              );
              if (relComp.authExpired) throw relComp.authExpired;
            });
          } catch (e) {
            updateAllCachedTasks((loaded) =>
              patchEdgesLoaded(loaded, succeededPairs, 'remove', EMPTY_SCHEDULE_UPDATES, finalRestoreByUuid),
            );
            const msg =
              e instanceof Error ? e.message : typeof e === 'string' && e ? e : 'Failed to persist schedule updates';
            if (!handleAuthExpired(e)) {
              toastError(`Failed to update cascaded schedules: ${msg}`);
            }
            for (const p of succeededPairs) {
              failed.push({ id: p.counterpartyId, reason: msg });
            }
            return { added: [], failed };
          }
        }

        if (scopeKeyString(activeScopeRef.current) !== originScopeKey) {
          return { added: [], failed };
        }

        const firstSucceeded = succeededPairs[0];
        if (firstSucceeded) {
          const undoId = nextUndoId();
          const targetKey =
            succeededPairs.length === 1
              ? `relation:${firstSucceeded.sourceTask.id}:${firstSucceeded.targetTask.id}`
              : `relations-batch:${undoId}`;
          const label =
            succeededPairs.length === 1
              ? `${firstSucceeded.sourceTask.id} blocks ${firstSucceeded.targetTask.id}`
              : `${succeededPairs.length} dependencies on ${anchorTask.id}`;

          const revertLocal = () => {
            updateAllCachedTasks((loaded) =>
              patchEdgesLoaded(loaded, succeededPairs, 'remove', EMPTY_SCHEDULE_UPDATES, finalRestoreByUuid),
            );
          };

          const revertPersist = async () => {
            const relRem = await runInBatches(succeededPairs, (p) =>
              removeIssueRelation(p.sourceTask.uuid, p.targetTask.uuid),
            );
            if (relRem.firstError !== null) {
              if (relRem.authExpired) throw relRem.authExpired;
              const relReapply = await runInBatches(
                relRem.succeeded,
                (p) => createIssueRelation(p.sourceTask.uuid, p.targetTask.uuid),
                false,
              );
              if (relReapply.authExpired) throw relReapply.authExpired;
              throw relRem.firstError instanceof Error ? relRem.firstError : new Error('Failed to remove relation');
            }
            await syncCascadeBatch(finalUpdates, 'revert', async () => {
              const relReapply = await runInBatches(
                succeededPairs,
                (p) => createIssueRelation(p.sourceTask.uuid, p.targetTask.uuid),
                false,
              );
              if (relReapply.authExpired) throw relReapply.authExpired;
            });
          };

          const rollbackRevert = () => {
            updateAllCachedTasks((loaded) => patchEdgesLoaded(loaded, succeededPairs, 'add', finalCascadeByUuid));
            if (targetProjectIdForCache) {
              updateProjectTasksInCache(targetProjectIdForCache, (loaded) => {
                const existingLocal = new Set(loaded.tasks.map((t) => t.uuid));
                const existingExt = new Set(loaded.externalTasks.map((t) => t.uuid));
                const existingExtU = new Set(loaded.externalUnscheduledTasks.map((t) => t.uuid));
                const toRestoreLocal = succeededPairs
                  .map((p) => p.addedTask)
                  .filter((t): t is Task => Boolean(t && !t.isExternal && !existingLocal.has(t.uuid)));
                const toRestoreExt = succeededPairs
                  .flatMap((p) => [p.sourceTask, p.targetTask])
                  .filter((t) => t.isExternal && !t.isUnscheduledExternal && !existingExt.has(t.uuid));
                const toRestoreExtU = succeededPairs
                  .flatMap((p) => [p.sourceTask, p.targetTask])
                  .filter((t) => t.isExternal && t.isUnscheduledExternal && !existingExtU.has(t.uuid));
                const dedup = (arr: Task[]) => arr.filter((t, i, a) => a.findIndex((x) => x.uuid === t.uuid) === i);
                const addL = dedup(toRestoreLocal);
                const addE = dedup(toRestoreExt);
                const addEU = dedup(toRestoreExtU);
                return patchEdgesLoaded(
                  {
                    ...loaded,
                    tasks: addL.length > 0 ? [...loaded.tasks, ...addL] : loaded.tasks,
                    externalTasks: addE.length > 0 ? [...loaded.externalTasks, ...addE] : loaded.externalTasks,
                    externalUnscheduledTasks:
                      addEU.length > 0
                        ? [...loaded.externalUnscheduledTasks, ...addEU]
                        : loaded.externalUnscheduledTasks,
                  },
                  succeededPairs,
                  'add',
                  finalCascadeByUuid,
                );
              });
            }
          };

          const involvesExternal = succeededPairs.some((p) => p.sourceTask.isExternal || p.targetTask.isExternal);
          const hiddenSuffix = !showExternalRef.current && involvesExternal ? ' (cross-project rows hidden)' : '';
          const toastMsg =
            succeededPairs.length === 1
              ? `${firstSucceeded.sourceTask.id} now blocks ${firstSucceeded.targetTask.id}${hiddenSuffix}`
              : `Added ${succeededPairs.length} dependencies to ${anchorTask.id}${hiddenSuffix}`;

          pushUndoableToast({
            id: undoId,
            targetKey,
            targetKeys: [
              targetKey,
              ...succeededPairs.map((p) => `relation:${p.sourceTask.id}:${p.targetTask.id}`),
              ...finalUpdates.map((u) => `task:${u.task.uuid}`),
            ],
            label,
            revertLocal,
            revertPersist,
            rollbackRevert,
            successMessage: toastMsg,
          });
        }

        return { added: succeededPairs.map((p) => p.counterpartyId), failed };
      } finally {
        pendingMutations.current--;
      }
    },
    [
      allKnownTasksRef,
      activeScopeRef,
      showExternalRef,
      daysOffEntriesRef,
      allowExternalEdits,
      handleAuthExpired,
      updateAllCachedTasks,
      updateProjectTasksInCache,
      pushUndoableToast,
    ],
  );

  // Initial load on mount
  useEffect(() => {
    if (initialLoadAttemptedRef.current) return;
    initialLoadAttemptedRef.current = true;
    void (async () => {
      try {
        const { initiatives: loadedInits, projects: loadedProjs } = await loadDirectory();
        await applyInitialScopeFromDirectory(loadedInits, loadedProjs, true);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setInitialLoading(false);
      }
    })();
  }, [loadDirectory, applyInitialScopeFromDirectory]);

  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';

  const isLinkedInLinear = useMemo(() => {
    if ((activeScope.kind !== 'initiative' && activeScope.kind !== 'project') || !activeScope.id || !currentOrigin) {
      return false;
    }
    const targetUrl = buildEntityDeepLink(currentOrigin, { kind: activeScope.kind, id: activeScope.id });
    return Boolean(findActiveExternalLink(projectExternalLinks, targetUrl));
  }, [activeScope, currentOrigin, projectExternalLinks]);

  const addProjectLinkToLinear = useCallback(async () => {
    const scope = activeScopeRef.current;
    if ((scope.kind !== 'initiative' && scope.kind !== 'project') || !scope.id || !currentOrigin) return;
    const targetScopeKey = scopeKeyString(scope);
    setLinkingToLinear(true);
    try {
      const result = await createEntityExternalLink({ kind: scope.kind, id: scope.id }, currentOrigin);
      if (scopeKeyString(activeScopeRef.current) !== targetScopeKey) return;
      setProjectExternalLinks((prev) =>
        findActiveExternalLink(prev, result.link.url) ? prev : [...prev, result.link],
      );
      if (result.projectUrl) setLinearProjectUrl(result.projectUrl);
      if (result.created) {
        toastSuccess(`Added "Open in GanttSmart" link to Linear ${scope.kind}`);
      } else {
        toast(`${scope.kind === 'initiative' ? 'Initiative' : 'Project'} is already linked in Linear`, 'info');
      }
    } catch (e) {
      if (handleAuthExpired(e)) return;
      toastError(`Failed to add link to Linear: ${(e as Error).message}`);
    } finally {
      setLinkingToLinear(false);
    }
  }, [currentOrigin, activeScopeRef, handleAuthExpired]);

  // Polling: auto-refresh every 30s (only when tab is visible)
  useEffect(() => {
    if (activeScope.kind !== 'workspace' && activeScope.kind !== 'none' && !activeScope.id) return;

    const startPolling = () => {
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = setInterval(() => {
        if (document.visibilityState === 'visible') {
          void silentRefresh(activeScopeRef.current);
        }
      }, POLL_INTERVAL_MS);
    };

    startPolling();

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void silentRefresh(activeScopeRef.current);
        startPolling();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [activeScope.kind, activeScope.id, activeScopeRef, silentRefresh]);

  // Ctrl+Z / Cmd+Z undo handler
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 'z' || e.key === 'Z')) {
        const target = e.target as HTMLElement | null;
        const inTargetDialog =
          target !== null && typeof (target as { closest?: unknown }).closest === 'function'
            ? target.closest('[role="dialog"]')
            : null;
        const inDocDialog =
          typeof (document as { querySelector?: unknown }).querySelector === 'function'
            ? document.querySelector('[role="dialog"]')
            : null;
        if (inTargetDialog || inDocDialog) return;
        const tag = target?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
        e.preventDefault();
        void undo();
      }
    };
    document.addEventListener('keydown', handler);
    return () => {
      document.removeEventListener('keydown', handler);
    };
  }, [undo]);

  return {
    // Workspace directory & tree state
    initiatives,
    initiativesById,
    projectNodes,
    projectsById,
    projectRelations,
    projectStatuses,
    activeScope,
    preferredInitiativePath,
    selectScope,
    expandedRowKeys,
    toggleExpanded,
    expandAll,
    collapseAll,
    expandableRowCount,
    allExpanded,
    rows: treeResult.rows,
    hiddenInto: treeResult.hiddenInto,
    projectHiddenInto: treeResult.projectHiddenInto,
    memberProjectIds: treeResult.memberProjectIds,
    unloadedProjectIds: treeResult.unloadedProjectIds,
    loadedPrimaryTasks: treeResult.loadedPrimaryTasks,
    loadingAllProjects,
    loadAllScopeProjects,
    // Legacy & shared fields
    projects,
    selectedProjectId,
    projectName,
    projectStartDate,
    projectTargetDate,
    externalProjects,
    linearProjectUrl,
    isLinkedInLinear,
    linkingToLinear,
    addProjectLinkToLinear,
    tasks,
    unscheduledTasks,
    externalTasks,
    externalUnscheduledTasks,
    filteredTasks,
    displayTasks,
    allKnownTasks,
    showExternal,
    setShowExternal,
    allowExternalEdits,
    setAllowExternalEdits,
    milestones,
    workflowStates,
    assignees,
    statuses,
    loading,
    error,
    lastSynced,
    dayWidth,
    setDayWidth,
    timeScale,
    filters,
    deferredFilters,
    setFilters,
    selectProject,
    refresh,
    zoomIn,
    zoomOut,
    // Issue mutations
    reschedule,
    rescheduleStart,
    rescheduleRange,
    snapTasksToDaysOff,
    updateMilestoneDate,
    loadTeamWorkflowStates,
    loadAssignableUsers,
    loadProjectStatusList,
    setTaskStatus,
    setTaskAssignee,
    setTaskPriority,
    setTaskMilestone,
    renameTask,
    // Unified & Project/Initiative mutations
    rescheduleNode,
    rescheduleNodeStart,
    rescheduleNodeRange,
    setProjectStatus,
    setProjectLead,
    setProjectPriority,
    renameProject,
    setInitiativeStatus,
    setInitiativeOwner,
    setInitiativePriority,
    renameInitiative,
    createRelation,
    createRelationsByIdentifiers,
    removeRelation,
    reorderTask,
    sortRules,
    setSortRules,
    toggleSort,
    clearSort,
    reconcileSortColumns,
    undo,
  };
}
