import { lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Calendar,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  CircleAlert,
  Funnel,
  Search,
  X,
} from 'lucide-react';
import type {
  ActiveScope,
  DayOff,
  Filters,
  GanttRowItem,
  Milestone,
  ProjectNode,
  ProjectRelationNode,
  ProjectSummary,
  RowInlineEditHandlers,
  Task,
  TimeScale,
} from '@/types';
import {
  buildTimeCells,
  daysBetween,
  formatDateCompact,
  formatIsoDate,
  formatMonthShortLabel,
  formatMonthYearLabel,
  isWeekend,
  parseIsoLocal,
  startOfQuarter,
  startOfWeek,
} from '@/utils/date';
import {
  resolveDependencyEdges,
  resolveMilestoneDependencyEdges,
  resolveProjectDependencyEdges,
  stripMilestoneAnchorSuffix,
  type DependencyEdgeKind,
} from '@/utils/dependencyArrows';
import { computeLayoutDensity, DEFAULT_ROW_DENSITY, type RowDensity } from '@/utils/ganttLayout';
import { buildNonWorkSpans } from '@/utils/daysOff';
import { buildChartLayout, type ChartRowSlot, type PositionedMilestone } from '@/utils/chartLayout';
import { isIgnoredTask } from '@/utils/issues';
import { buildCollapsedProjectHiddenInto, buildProjectGroups, projectBarId } from '@/utils/projectGroups';
import {
  createTimelineGeometry,
  dayOffsetToMs,
  isMilestoneLabelFlipped,
  msToDayOffset,
  type TimelineGeometry,
} from '@/utils/timelineGeometry';
import { compact } from '@/utils/compact';
import { useLatestRef } from '@/utils/useLatestRef';
import { useConnectDrag } from '@/hooks/useConnectDrag';
import { useDragGesture } from '@/hooks/useDragGesture';
import { normalizeWheelDelta, wheelZoomFactor, zoomDayWidth } from '@/utils/timelineZoom';
import {
  computeStickyColumnOffsets,
  exceedsMaxFrozenWidth,
  getColumnDef,
  getColumnLabel,
  loadColumnWidths,
  loadFreezeUpTo,
  loadVisibleColumns,
  MAX_COLUMN_WIDTH,
  MAX_FROZEN_WIDTH_RATIO,
  normalizeVisibleColumns,
  reconcileFiltersWithVisibleColumns,
  saveColumnWidths,
  saveFreezeUpTo,
  saveVisibleColumns,
  totalColumnWidth,
  type ColumnKey,
  type ColumnWidths,
  type FreezeUpToSetting,
} from '@/utils/scheduleColumns';
import {
  buildProjectDependencyNameMaps,
  computeDepViolations,
  computeProjectDepViolations,
  computeViolatedProjectRelationIds,
  filterTasks,
  type ProjectViolationSchedule,
  type SortRule,
} from '@/utils/tasks';
import { filterExternalTasks } from '@/utils/crossProject';
import {
  classifyMilestones,
  estimateMilestoneWidth,
  type ClassifiedMilestone,
  type ClassifyMilestonesResult,
} from '@/utils/milestones';
import AnchoredPopover from './AnchoredPopover';
import { ColumnPickerTrigger } from './ColumnPicker';
import DependencyArrows, { type ActiveBarDrag } from './DependencyArrows';

const ColumnContextMenu = lazy(() => import('./ColumnContextMenu'));
const ColumnFilterPopover = lazy(() => import('./ColumnFilterPopover'));
const ColumnPickerPopover = lazy(() => import('./ColumnPickerPopover'));
import GanttRow from './GanttRow';
import InfoTooltip from './InfoTooltip';
import MilestoneSubRow from './MilestoneSubRow';
import { openMilestonePanel } from './milestonePanelStore';
import NonWorkSpanOverlays from './NonWorkSpanOverlays';

interface Props {
  tasks: Task[];
  unscheduledTasks?: Task[];
  milestones: Milestone[];
  loading: boolean;
  error: string;
  onRetry?: () => void;
  dayWidth: number;
  timeScale?: TimeScale;
  /** Omit to render the timeline at a fixed zoom — e.g. tests */
  onDayWidthChange?: (next: (current: number) => number) => void;
  onReschedule?: (taskUuid: string, newDueDate: string) => Promise<unknown>;
  allKnownTasks?: Task[];
  onCreateRelation: (sourceTaskId: string, targetTaskId: string) => Promise<void>;
  onCreateRelationsByIdentifiers: (
    anchorTaskId: string,
    direction: 'blockedBy' | 'blocks',
    identifiers: string[],
  ) => Promise<{ added: string[]; failed: Array<{ id: string; reason: string }> }>;
  onRemoveRelation: (sourceTaskId: string, targetTaskId: string) => Promise<void>;
  onReorder: (draggedUuid: string, targetUuid: string, placeAfter: boolean) => void;
  onUpdateMilestoneDate: (milestoneId: string, newTargetDate: string) => Promise<boolean | undefined>;
  dateFrom?: string;
  dateTo?: string;
  externalTasksForViolations?: Task[];
  allowExternalEdits?: boolean;
  /** Primary project id and name, used when grouping multi-project views */
  projectId?: string;
  projectName?: string;
  /** Active project's start date, used for project summary bars */
  projectStartDate?: string | null;
  /** External project metadata (startDate, targetDate, milestones) for grouped views */
  externalProjects?: ProjectSummary[];
  /** Visible unscheduled external tasks */
  externalUnscheduledTasks?: Task[];
  /** Show every row even under a collapsed parent — set while search or filters are narrowing the list */
  ignoreCollapsed?: boolean;
  /** Shared days off: shaded on the timeline and skipped by workday math. Omit for none. */
  daysOff?: DayOff[];
  /** Active task/schedule filters (live state for controlled search input and filter popovers) */
  filters?: Filters;
  /** Deferred filters matching `rows` during search keystrokes */
  deferredFilters?: Filters;
  /** Callback fired when filters change via column headers or clear actions */
  onFiltersChange?: (filters: Filters) => void;
  /** Available assignees for assignee column filter */
  assignees?: string[];
  /** Available workflow statuses for status column filter */
  statuses?: string[];
  /** Optional map of workflow status display name -> statusType for filter icon rendering */
  statusTypeByStatus?: Map<string, string> | Record<string, string>;
  /** Controlled visible column keys */
  selectedColumns?: ColumnKey[];
  /** Callback fired when visible column selection changes */
  onVisibleColumnsChange?: (columns: ColumnKey[]) => void;
  /** Active sort rules (empty = custom/default order) */
  sortRules?: readonly SortRule[];
  /** Callback fired when a column header sort trigger is clicked */
  onToggleSort?: (key: ColumnKey, additive?: boolean) => void;
  /** Unfiltered scheduled tasks used for milestone classification (falls back to `tasks`) */
  milestoneTasks?: Task[];
  /** Active project's target date, used as fallback for milestones whose assigned issues are all unscheduled */
  projectTargetDate?: string | null;
  /** Optional precomputed milestone classification */
  classifiedMilestones?: ClassifyMilestonesResult;
  /** Unified tree props for Initiative/Workspace/Project views */
  activeScope?: ActiveScope;
  rows?: GanttRowItem[];
  expandedRowKeys?: ReadonlySet<string>;
  hiddenInto?: ReadonlyMap<string, string>;
  projectRelations?: ProjectRelationNode[];
  projectsById?: ReadonlyMap<string, ProjectNode>;
  projectHiddenInto?: ReadonlyMap<string, string>;
  onToggleExpand?: (rowKey: string) => void;
  expandableRowCount?: number;
  allExpanded?: boolean;
  onExpandAll?: () => void;
  onCollapseAll?: () => void;
  onSetTaskMilestone?: (taskUuid: string, milestoneId: string | null) => Promise<boolean>;
  onRescheduleRow: (row: GanttRowItem, newDueDate: string) => Promise<unknown>;
  onRescheduleStartRow: (row: GanttRowItem, newStartDate: string | null) => Promise<unknown>;
  onRescheduleRangeRow: (row: GanttRowItem, newDueDate: string, newStartDate: string | null) => Promise<unknown>;
  /** Inline editing handlers for status, assignee, priority, and title */
  rowInlineEdit: RowInlineEditHandlers;
  onOpenRowDetail?: (row: GanttRowItem) => void;
  unloadedProjectCount?: number;
  loadingAllProjects?: boolean;
  onLoadAllProjects?: () => unknown;
  /** Opens the header scope/project picker from empty-state actions */
  onSwitchScope?: () => void;
  /** Whether Critical Path highlighting mode is active */
  showCriticalPath?: boolean;
  /** Zero-float critical issue IDs when Critical Path mode is active */
  criticalTaskIds?: ReadonlySet<string> | undefined;
  /** Tight critical dependency edges (`sourceId->targetId`) when Critical Path mode is active */
  criticalEdgeKeys?: ReadonlySet<string> | undefined;
}

// Resize handle component
function ResizeHandle({
  col,
  columnLabel,
  width,
  minWidth,
  maxWidth,
  onResizeStart,
  onResize,
  onResizeEnd,
  onResizeCancel,
  onStepResize,
  onAutosize,
}: {
  col: ColumnKey;
  columnLabel: string;
  width: number;
  minWidth: number;
  maxWidth: number;
  onResizeStart: () => void;
  onResize: (col: ColumnKey, delta: number) => void;
  onResizeEnd: () => void;
  onResizeCancel: () => void;
  onStepResize: (delta: number) => void;
  onAutosize: () => void;
}) {
  const startResizeGesture = useDragGesture();
  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      onResizeStart();

      startResizeGesture({
        cursor: 'col-resize',
        onMove: (ev) => {
          onResize(col, ev.clientX - startX);
        },
        onCancel: onResizeCancel,
        onEnd: () => {
          onResizeEnd();
        },
      });
    },
    [col, onResizeStart, onResize, onResizeEnd, onResizeCancel, startResizeGesture],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        const step = e.shiftKey ? 32 : 12;
        onStepResize(e.key === 'ArrowRight' ? step : -step);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        onAutosize();
      }
    },
    [onStepResize, onAutosize],
  );

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      onAutosize();
    },
    [onAutosize],
  );

  return (
    // WAI-ARIA Window Splitter: focusable role="separator" with aria-valuenow
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      data-column-resize={col}
      role="separator"
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={`Resize ${columnLabel} column`}
      aria-keyshortcuts="ArrowLeft ArrowRight Enter"
      aria-valuenow={width}
      aria-valuemin={minWidth}
      aria-valuemax={maxWidth}
      className="absolute right-0 top-0 bottom-0 w-[5px] cursor-col-resize z-10 group hover:bg-accent/30 focus-visible:bg-accent/40 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent transition-colors"
      onMouseDown={handleMouseDown}
      onDoubleClick={handleDoubleClick}
      onKeyDown={handleKeyDown}
    >
      <div className="absolute right-0 top-0 bottom-0 w-px bg-border-primary group-hover:bg-accent group-focus-visible:bg-accent transition-colors" />
    </div>
  );
}

const EMPTY_TASKS: Task[] = [];
const EMPTY_ASSIGNED_ISSUES: Task[] = [];
const EMPTY_VIOLATIONS = new Map<string, string[]>();
const EMPTY_PROJECTS_BY_ID = new Map<string, ProjectViolationSchedule>();
const ROW_VIRTUALIZATION_THRESHOLD = 60;
const ROW_VIRTUALIZATION_OVERSCAN = 15;
const DEFAULT_VIRTUAL_VIEWPORT_HEIGHT = 900;

export default function GanttChart({
  tasks,
  unscheduledTasks = EMPTY_TASKS,
  milestones,
  loading,
  error,
  onRetry,
  dayWidth,
  timeScale = 'day',
  onDayWidthChange,
  allKnownTasks,
  onCreateRelation,
  onCreateRelationsByIdentifiers,
  onRemoveRelation,
  onReorder,
  onUpdateMilestoneDate,
  dateFrom,
  dateTo,
  externalTasksForViolations,
  allowExternalEdits = false,
  projectId,
  projectName,
  projectStartDate,
  externalProjects,
  externalUnscheduledTasks = EMPTY_TASKS,
  ignoreCollapsed = false,
  daysOff,
  filters,
  deferredFilters,
  onFiltersChange,
  assignees,
  statuses,
  statusTypeByStatus: propStatusTypeByStatus,
  selectedColumns: propSelectedColumns,
  onVisibleColumnsChange,
  sortRules,
  onToggleSort,
  milestoneTasks,
  projectTargetDate,
  classifiedMilestones: classifiedMilestonesProp,
  activeScope,
  rows: propRows,
  expandedRowKeys: propExpandedRowKeys,
  hiddenInto: propHiddenInto,
  projectRelations,
  projectsById,
  projectHiddenInto,
  onToggleExpand,
  expandableRowCount,
  allExpanded,
  onExpandAll,
  onCollapseAll,
  onSetTaskMilestone,
  onRescheduleRow,
  onRescheduleStartRow,
  onRescheduleRangeRow,
  rowInlineEdit,
  onOpenRowDetail,
  unloadedProjectCount = 0,
  loadingAllProjects = false,
  onLoadAllProjects,
  onSwitchScope,
  showCriticalPath = false,
  criticalTaskIds,
  criticalEdgeKeys,
}: Props) {
  const [internalMilestonesExpanded, setInternalMilestonesExpanded] = useState(false);
  const milestonesExpanded = propExpandedRowKeys
    ? propExpandedRowKeys.has('__milestones__')
    : internalMilestonesExpanded;
  const handleToggleMilestones = useCallback(() => {
    if (propExpandedRowKeys && onToggleExpand) {
      onToggleExpand('__milestones__');
    } else {
      setInternalMilestonesExpanded((v) => !v);
      onToggleExpand?.('__milestones__');
    }
  }, [propExpandedRowKeys, onToggleExpand]);

  const [internalSelectedColumns, setInternalSelectedColumns] = useState<ColumnKey[]>(loadVisibleColumns);
  const selectedColumns = propSelectedColumns ?? internalSelectedColumns;
  const [openFilterKey, setOpenFilterKey] = useState<ColumnKey | null>(null);
  const filterTriggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const activeFilterAnchorRef = useRef<HTMLButtonElement | null>(null);
  activeFilterAnchorRef.current = openFilterKey ? (filterTriggerRefs.current[openFilterKey] ?? null) : null;

  const handleCloseFilterPopover = useCallback(
    (restoreFocus?: boolean) => {
      const trigger = openFilterKey ? filterTriggerRefs.current[openFilterKey] : null;
      setOpenFilterKey(null);
      if (restoreFocus && trigger && trigger.isConnected) {
        trigger.focus();
        requestAnimationFrame(() => {
          if (trigger.isConnected && document.activeElement !== trigger) {
            trigger.focus();
          }
        });
      }
    },
    [openFilterKey],
  );

  const [savedColWidths, setSavedColWidths] = useState<ColumnWidths>(loadColumnWidths);
  const [freezeUpTo, setFreezeUpTo] = useState<FreezeUpToSetting>(loadFreezeUpTo);
  const updateFreezeUpTo = useCallback((next: FreezeUpToSetting) => {
    setFreezeUpTo(next);
    saveFreezeUpTo(next);
  }, []);
  const [contextMenuCol, setContextMenuCol] = useState<ColumnKey | null>(null);
  const thRefs = useRef<Record<string, HTMLTableCellElement | null>>({});
  const contextMenuAnchorRef = useRef<HTMLTableCellElement | null>(null);
  contextMenuAnchorRef.current = contextMenuCol ? (thRefs.current[contextMenuCol] ?? null) : null;
  const handleCloseContextMenu = useCallback((restoreFocus?: boolean) => {
    const th = contextMenuAnchorRef.current;
    setContextMenuCol(null);
    if (restoreFocus && th && th.isConnected) {
      th.focus();
    }
  }, []);
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerTriggerRef = useRef<HTMLButtonElement | null>(null);
  const pickerMenuId = useId();
  const [selectedArrow, setSelectedArrow] = useState<{
    sourceId: string;
    targetId: string;
    kind?: DependencyEdgeKind;
  } | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchToggleRef = useRef<HTMLButtonElement>(null);
  const [searchExpanded, setSearchExpanded] = useState(false);
  const isSearchOpen = searchExpanded || Boolean(filters?.search);
  const prevFilterSearchRef = useRef(filters?.search ?? '');

  useEffect(() => {
    const cur = filters?.search ?? '';
    const prev = prevFilterSearchRef.current;
    prevFilterSearchRef.current = cur;
    if (prev && !cur && document.activeElement !== searchInputRef.current) {
      setSearchExpanded(false);
    }
  }, [filters?.search]);

  const handleSelectArrow = useCallback((sourceId: string, targetId: string, kind?: DependencyEdgeKind) => {
    setSelectedArrow((prev) => {
      if (prev && prev.sourceId === sourceId && prev.targetId === targetId && prev.kind === kind) {
        return null;
      }
      return compact({ sourceId, targetId, kind });
    });
  }, []);

  const [viewportWidth, setViewportWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1200));
  const [density, setDensity] = useState<RowDensity>(() =>
    typeof window !== 'undefined' ? computeLayoutDensity(window.innerHeight) : DEFAULT_ROW_DENSITY,
  );
  const isPrintingRef = useRef(false);
  const isExportingRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const updateViewport = () => {
      setViewportWidth(window.innerWidth);
      if (!isPrintingRef.current && !isExportingRef.current) {
        const nextDensity = computeLayoutDensity(window.innerHeight);
        setDensity((prev) => (prev === nextDensity ? prev : nextDensity));
      }
    };
    window.addEventListener('resize', updateViewport);
    return () => {
      window.removeEventListener('resize', updateViewport);
    };
  }, []);

  const isProjectScope = !activeScope || activeScope.kind === 'project';
  const visibleColumns = selectedColumns;
  const colWidths = savedColWidths;
  const [colScaleDisabled, setColScaleDisabled] = useState(false);

  const effectiveColWidths = useMemo(() => {
    // Only auto-compact when visible columns exceed 65% of viewportWidth (default 5 columns = 668px);
    // at 1280px+ desktop widths, adding optional columns should unpin horizontally rather than shrinking columns.
    if (colScaleDisabled || viewportWidth <= 0 || viewportWidth > 1215) return colWidths;
    const rawTotal = totalColumnWidth(visibleColumns, colWidths);
    const targetMax = Math.floor(viewportWidth * MAX_FROZEN_WIDTH_RATIO);
    if (rawTotal <= targetMax) return colWidths;

    const minWidthFor = (key: ColumnKey) => {
      const baseMin = getColumnDef(key).minWidth;
      // Preserve room for ticket IDs (e.g., ENG-1234) at compact viewports
      if (key === 'id') return Math.min(colWidths[key], 80);
      // Keep compact display dates ("Dec 13, 2026", "~Jan 23, 2027") unclipped at 1024px
      if (key === 'due' || key === 'start') return Math.min(colWidths[key], 108);
      return baseMin;
    };

    let minWidthsSum = 0;
    let totalSlack = 0;
    for (const key of visibleColumns) {
      const floor = minWidthFor(key);
      minWidthsSum += Math.min(colWidths[key], floor);
      totalSlack += Math.max(0, colWidths[key] - floor);
    }
    // If even scaled down to floors the columns still exceed the sticky budget, fall back to normal widths
    // (computeStickyColumnOffsets will keep ID+Task frozen and column resizing remains unconstrained)
    if (minWidthsSum > targetMax || totalSlack <= 0) return colWidths;

    const excess = rawTotal - targetMax;
    const keepSlackRatio = Math.max(0, (totalSlack - excess) / totalSlack);
    const scaled: ColumnWidths = { ...colWidths };
    for (const key of visibleColumns) {
      const floor = minWidthFor(key);
      const slack = Math.max(0, colWidths[key] - floor);
      scaled[key] = Math.max(floor, Math.floor(floor + slack * keepSlackRatio));
    }
    return scaled;
  }, [colScaleDisabled, viewportWidth, visibleColumns, colWidths]);

  const stickyColumnInfo = useMemo(
    () =>
      computeStickyColumnOffsets(visibleColumns, effectiveColWidths, {
        viewportWidth,
        freezeUpTo,
      }),
    [visibleColumns, effectiveColWidths, viewportWidth, freezeUpTo],
  );

  const ganttRef = useRef<HTMLDivElement>(null);
  /** Date and pointer position to restore after a zoom, set by the wheel handler */
  const zoomAnchorRef = useRef<{ anchorMs: number; pointerOffsetX: number } | null>(null);
  /** Live geometry for the imperative wheel/drag listeners, which must not be re-bound per render */
  const geometryRef = useRef<TimelineGeometry | null>(null);
  const onDayWidthChangeRef = useLatestRef(onDayWidthChange);
  const panCleanupRef = useRef<(() => void) | null>(null);
  const wheelCleanupRef = useRef<(() => void) | null>(null);
  const effectiveColWidthsRef = useRef<ColumnWidths>(effectiveColWidths);
  effectiveColWidthsRef.current = effectiveColWidths;
  const colScaleDisabledRef = useRef(colScaleDisabled);
  colScaleDisabledRef.current = colScaleDisabled;
  const preDragWidthsRef = useRef<ColumnWidths>(savedColWidths);
  const preDragScaleDisabledRef = useRef(false);
  const didResizeMoveRef = useRef(false);
  const baseWidthsRef = useRef<ColumnWidths>(savedColWidths);
  /** Mirrors savedColWidths for the resize handlers, which persist on mouseup */
  const liveWidthsRef = useRef<ColumnWidths>(savedColWidths);
  liveWidthsRef.current = savedColWidths;

  // Right-clicking the timeline header toggles the picker, so a second right-click closes it
  const togglePickerFromContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setContextMenuCol(null);
    setPickerOpen((open) => !open);
  }, []);

  const handleHeaderContextMenu = useCallback((colKey: ColumnKey, e: React.MouseEvent) => {
    e.preventDefault();
    setOpenFilterKey(null);
    setPickerOpen(false);
    setContextMenuCol((prev) => (prev === colKey ? null : colKey));
  }, []);

  const changeVisibleColumns = useCallback(
    (next: ColumnKey[]) => {
      // Normalize up front to drop invalid/duplicate keys and keep required columns while preserving custom order
      const normalized = normalizeVisibleColumns(next);
      setInternalSelectedColumns(normalized);
      onVisibleColumnsChange?.(normalized);
      saveVisibleColumns(normalized);

      if (filters && onFiltersChange) {
        const { nextFilters, changed } = reconcileFiltersWithVisibleColumns(filters, normalized);
        if (changed) {
          onFiltersChange(nextFilters);
        }
      }
    },
    [filters, onFiltersChange, onVisibleColumnsChange],
  );

  // Clear stranded active filters if columns arrive hidden
  useEffect(() => {
    if (!filters || !onFiltersChange) return;
    const { nextFilters, changed } = reconcileFiltersWithVisibleColumns(filters, selectedColumns);
    if (changed) {
      onFiltersChange(nextFilters);
    }
  }, [selectedColumns, filters, onFiltersChange]);

  const [hasContentForFilterCheck, setHasContentForFilterCheck] = useState(true);
  // Close open filter/context popovers if tasks empty out or column is hidden
  useEffect(() => {
    if (openFilterKey && (!hasContentForFilterCheck || !visibleColumns.includes(openFilterKey))) {
      setOpenFilterKey(null);
    }
    if (contextMenuCol && (!hasContentForFilterCheck || !visibleColumns.includes(contextMenuCol))) {
      setContextMenuCol(null);
    }
  }, [openFilterKey, contextMenuCol, hasContentForFilterCheck, visibleColumns]);

  // Milestone drag — live pixel offset for the diamond, committed on mouseup
  const [milestoneDrag, setMilestoneDrag] = useState<{ id: string; delta: number } | null>(null);
  const milestoneDragRef = useRef<{ id: string; startX: number; didDrag: boolean } | null>(null);
  const startMilestoneGesture = useDragGesture();

  // Header height drives where the pinned milestone row sits under the sticky header
  // (the header is sticky and its height varies with the time scale).
  const [headerHeight, setHeaderHeight] = useState(64);
  const headerObserverRef = useRef<ResizeObserver | null>(null);
  const headerRafCleanupRef = useRef<(() => void) | null>(null);
  const headerKeyCleanupRef = useRef<(() => void) | null>(null);
  const [activeBarDrag, setActiveBarDrag] = useState<ActiveBarDrag | null>(null);
  const handleBarDrag = useCallback((drag: ActiveBarDrag | null) => {
    setActiveBarDrag(drag);
  }, []);

  const innerRef = useRef<HTMLDivElement>(null);
  const knownTasksListRef = useRef<Task[]>(tasks);

  // Measure the header so the pinned milestone row sits directly below it. A callback ref
  // (not an effect) because the table mounts after the loading/error early returns.
  const theadRef = useCallback((el: HTMLTableSectionElement | null) => {
    headerRafCleanupRef.current?.();
    headerRafCleanupRef.current = null;
    headerKeyCleanupRef.current?.();
    headerKeyCleanupRef.current = null;
    headerObserverRef.current?.disconnect();
    headerObserverRef.current = null;
    if (!el) return;
    setHeaderHeight(el.getBoundingClientRect().height);
    const onHeaderKeyDown = (e: KeyboardEvent) => {
      const isContextShortcut =
        e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey);
      if (!isContextShortcut) return;
      const target = e.target instanceof Element ? e.target : null;
      const th = target?.closest<HTMLTableCellElement>('th[data-column-key]');
      if (!th || !el.contains(th)) return;
      const colKey = th.dataset['columnKey'] as ColumnKey | undefined;
      if (!colKey) return;
      e.preventDefault();
      e.stopPropagation();
      setOpenFilterKey(null);
      setPickerOpen(false);
      setContextMenuCol(colKey);
    };
    el.addEventListener('keydown', onHeaderKeyDown);
    headerKeyCleanupRef.current = () => {
      el.removeEventListener('keydown', onHeaderKeyDown);
    };
    if (typeof ResizeObserver === 'undefined') return;
    let rafId: number | null = null;
    let scheduled = false;
    const ro = new ResizeObserver(() => {
      if (scheduled) return;
      scheduled = true;
      rafId = requestAnimationFrame(() => {
        scheduled = false;
        rafId = null;
        setHeaderHeight(el.getBoundingClientRect().height);
      });
    });
    ro.observe(el);
    headerObserverRef.current = ro;
    headerRafCleanupRef.current = () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      scheduled = false;
    };
  }, []);

  // Disconnect the header observer on unmount
  useEffect(
    () => () => {
      headerRafCleanupRef.current?.();
      headerKeyCleanupRef.current?.();
      headerObserverRef.current?.disconnect();
    },
    [],
  );

  /**
   * Scroll container ref that also binds Ctrl/Cmd + wheel zoom. The listener has to
   * be non-passive to stop the browser zooming the whole page, which React's own
   * wheel handling can't do, and it reads geometry from a ref so it is bound once.
   */
  const scrollContainerRef = useCallback(
    (el: HTMLDivElement | null) => {
      wheelCleanupRef.current?.();
      wheelCleanupRef.current = null;
      ganttRef.current = el;
      if (!el) return;

      const onWheel = (e: WheelEvent) => {
        // Ctrl is also what a trackpad pinch reports; Cmd covers macOS
        if (e.ctrlKey || e.metaKey) {
          const change = onDayWidthChangeRef.current;
          if (!change) return;
          e.preventDefault();

          const geom = geometryRef.current;
          if (!geom) return;
          const nextDayWidth = zoomDayWidth(geom.dayWidth, wheelZoomFactor(e.deltaY, e.deltaMode));
          if (nextDayWidth === geom.dayWidth) return;

          const pointerOffsetX = e.clientX - el.getBoundingClientRect().left;
          // Only anchor when the pointer is over the timeline itself — zooming while
          // hovering the left schedule columns shouldn't jump scrollLeft to pin day 0
          if (el.scrollLeft + pointerOffsetX > geom.fixedColsWidth) {
            const offsetDays = geom.anchorDayOffsetAt(pointerOffsetX, el.scrollLeft);
            // Anchor on the date rather than the offset: changing granularity can move the
            // chart start, and the date under the pointer should still be the date under it
            zoomAnchorRef.current = { anchorMs: dayOffsetToMs(geom.chartStartMs, offsetDays), pointerOffsetX };
          }
          change(() => nextDayWidth);
          return;
        }

        // Horizontal wheel panning (IT-297):
        // - Over the timeline header (`data-timeline-header`), vertical wheel always pans horizontally.
        // - With Shift held anywhere in the chart, vertical wheel pans horizontally.
        // - Over the timeline body (right of schedule columns), vertical wheel pans horizontally when
        //   the table does not overflow vertically; when it does, vertical row scrolling stays natural.
        if (el.scrollWidth <= el.clientWidth) return;
        if (e.deltaY === 0 || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;

        const target = e.target instanceof Element ? e.target : null;
        const overHeader = Boolean(target?.closest('[data-timeline-header]'));
        if (!e.shiftKey && !overHeader && target?.closest('[data-column-key]')) return;
        let shouldPanHorizontally = e.shiftKey || overHeader;

        if (!shouldPanHorizontally && el.scrollHeight <= el.clientHeight + 1) {
          const timelineTh = el.querySelector<HTMLElement>('[data-timeline-header]');
          const timelineLeftEdge = timelineTh
            ? timelineTh.getBoundingClientRect().left
            : el.getBoundingClientRect().left + (geometryRef.current?.fixedColsWidth ?? 0) - el.scrollLeft;
          const frozenEdge = el.querySelector<HTMLElement>('th[data-frozen-edge="true"]');
          const frozenRight = frozenEdge ? frozenEdge.getBoundingClientRect().right : -Infinity;
          const visualTimelineLeft = Math.max(timelineLeftEdge, frozenRight);
          const overTimelineCell = Boolean(
            target?.closest('[data-timeline-background], [data-task-bar], [data-milestone-diamond]'),
          );
          shouldPanHorizontally = overTimelineCell || e.clientX >= visualTimelineLeft;
        }

        if (!shouldPanHorizontally) return;
        const deltaPx = normalizeWheelDelta(e.deltaY, e.deltaMode);
        if (deltaPx === 0) return;
        e.preventDefault();
        el.scrollLeft += deltaPx;
      };

      el.addEventListener('wheel', onWheel, { passive: false });
      wheelCleanupRef.current = () => {
        el.removeEventListener('wheel', onWheel);
      };
    },
    [onDayWidthChangeRef],
  );

  useEffect(() => () => wheelCleanupRef.current?.(), []);

  /**
   * Drag the empty timeline background to pan. Bars, handles, milestones and
   * connector dots sit above the background and are matched out, so this never
   * swallows a reschedule, a resize or a dependency drag.
   */
  const handleBackgroundPan = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (!target?.closest('[data-timeline-background]')) return;

    const el = ganttRef.current;
    if (!el) return;
    e.preventDefault();

    const startX = e.clientX;
    const startScrollLeft = el.scrollLeft;
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = 'grabbing';
    document.body.style.userSelect = 'none';

    const onMove = (ev: MouseEvent) => {
      const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
      el.scrollLeft = Math.min(maxScroll, Math.max(0, startScrollLeft - (ev.clientX - startX)));
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
      panCleanupRef.current = null;
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    panCleanupRef.current = onUp;
  }, []);

  // Don't leave a grabbing cursor behind if the chart unmounts mid-drag
  useEffect(() => () => panCleanupRef.current?.(), []);

  // Column resize handlers — store base on drag start, apply delta, persist on mouseup, revert on Escape
  const handleResizeStart = useCallback(() => {
    didResizeMoveRef.current = false;
    preDragWidthsRef.current = { ...liveWidthsRef.current };
    preDragScaleDisabledRef.current = colScaleDisabledRef.current;
    const visible = { ...effectiveColWidthsRef.current };
    baseWidthsRef.current = visible;
    liveWidthsRef.current = visible;
  }, []);

  const handleResizeColumn = useCallback((col: ColumnKey, delta: number) => {
    if (delta === 0 && !didResizeMoveRef.current) return;
    didResizeMoveRef.current = true;
    // Update the ref now rather than inside a state updater: React may defer the updater past
    // the mouseup, and the persisted widths would then miss the last move.
    if (!colScaleDisabledRef.current) {
      colScaleDisabledRef.current = true;
      setColScaleDisabled(true);
    }
    const next = {
      ...liveWidthsRef.current,
      [col]: Math.min(Math.max(baseWidthsRef.current[col] + delta, getColumnDef(col).minWidth), MAX_COLUMN_WIDTH),
    };
    liveWidthsRef.current = next;
    setSavedColWidths(next);
  }, []);

  const handleResizeEnd = useCallback(() => {
    if (!didResizeMoveRef.current) {
      liveWidthsRef.current = { ...preDragWidthsRef.current };
      return;
    }
    saveColumnWidths(liveWidthsRef.current);
  }, []);

  const handleResizeCancel = useCallback(() => {
    const restored = { ...preDragWidthsRef.current };
    liveWidthsRef.current = restored;
    setSavedColWidths(restored);
    colScaleDisabledRef.current = preDragScaleDisabledRef.current;
    setColScaleDisabled(preDragScaleDisabledRef.current);
  }, []);

  const makeKeyboardResizeHandler = useCallback(
    (col: ColumnKey) => (delta: number) => {
      const minW = getColumnDef(col).minWidth;
      const base = effectiveColWidthsRef.current;
      const currentW = base[col];
      const clamped = Math.min(Math.max(currentW + delta, minW), MAX_COLUMN_WIDTH);
      if (clamped === currentW) return;
      if (!colScaleDisabledRef.current) {
        colScaleDisabledRef.current = true;
        setColScaleDisabled(true);
      }
      const next = { ...base, [col]: clamped };
      liveWidthsRef.current = next;
      setSavedColWidths(next);
      saveColumnWidths(next);
    },
    [],
  );

  // All computation must happen before early returns to respect Rules of Hooks
  const todayKey = new Date().toDateString();
  const today = useMemo(() => {
    const d = new Date(todayKey);
    d.setHours(0, 0, 0, 0);
    return d;
  }, [todayKey]); // recompute on a new calendar day

  // Detect dependency violations: blocked active task starts before active blocker is due
  // Includes external tasks even when ghost rows are toggled off so local tasks still warn.
  const issueDepViolations = useMemo(() => {
    if (!externalTasksForViolations || externalTasksForViolations.length === 0) {
      return computeDepViolations(tasks, today);
    }
    const seen = new Set(tasks.map((t) => t.id));
    const combined = [...tasks];
    for (const ext of externalTasksForViolations) {
      if (!seen.has(ext.id)) {
        seen.add(ext.id);
        combined.push(ext);
      }
    }
    return computeDepViolations(combined, today);
  }, [tasks, externalTasksForViolations, today]);

  const [collapsedProjects, setCollapsedProjects] = useState<Set<string>>(() => new Set());
  const toggleProjectCollapsed = useCallback((projId: string) => {
    setCollapsedProjects((prev) => {
      const next = new Set(prev);
      if (!next.delete(projId)) next.add(projId);
      return next;
    });
  }, []);

  const allUnscheduledTasks = useMemo(
    () => (externalUnscheduledTasks.length > 0 ? [...unscheduledTasks, ...externalUnscheduledTasks] : unscheduledTasks),
    [unscheduledTasks, externalUnscheduledTasks],
  );

  const classified = useMemo(
    () =>
      classifiedMilestonesProp ??
      classifyMilestones(
        compact({
          milestones,
          tasks: milestoneTasks ?? tasks,
          unscheduledTasks,
          projectTargetDate,
          today,
        }),
      ),
    [classifiedMilestonesProp, milestones, milestoneTasks, tasks, unscheduledTasks, projectTargetDate, today],
  );
  const scheduledMilestones = classified.scheduled;
  const unscheduledMilestones = classified.unscheduled;

  const primaryProjectId = projectId || tasks.find((t) => !t.isExternal && t.projectId)?.projectId || '__primary__';
  const primaryProjectName = projectName || tasks.find((t) => !t.isExternal && t.projectName)?.projectName || 'Project';

  const rowFilters = deferredFilters ?? filters;
  const filteredUnscheduledTasks = useMemo(() => {
    if (!rowFilters) return allUnscheduledTasks;
    const filteredLocalUnscheduled = filterTasks(unscheduledTasks, rowFilters);
    if (externalUnscheduledTasks.length === 0) return filteredLocalUnscheduled;
    const visibleLocal = [
      ...filterTasks(
        tasks.filter((t) => !t.isExternal),
        rowFilters,
      ),
      ...filteredLocalUnscheduled,
    ];
    const filteredExternalUnscheduled = filterExternalTasks(externalUnscheduledTasks, visibleLocal, rowFilters, true);
    return filteredExternalUnscheduled.length > 0
      ? [...filteredLocalUnscheduled, ...filteredExternalUnscheduled]
      : filteredLocalUnscheduled;
  }, [allUnscheduledTasks, unscheduledTasks, externalUnscheduledTasks, tasks, rowFilters]);

  const projectGroups = useMemo(
    () =>
      buildProjectGroups(
        compact({
          primaryProject: compact({
            id: primaryProjectId,
            name: primaryProjectName,
            startDate: projectStartDate,
            targetDate: projectTargetDate,
          }),
          tasks,
          unscheduledTasks: filteredUnscheduledTasks,
          scheduledMilestones,
          unscheduledMilestones,
          externalProjects,
          today,
        }),
      ),
    [
      primaryProjectId,
      primaryProjectName,
      projectStartDate,
      projectTargetDate,
      tasks,
      filteredUnscheduledTasks,
      scheduledMilestones,
      unscheduledMilestones,
      externalProjects,
      today,
    ],
  );
  const isGroupedByProject = projectGroups.length >= 2;

  const searchPlaceholder = isProjectScope ? 'Search tasks…' : 'Search items…';
  const rawUnifiedRows = useMemo(() => propRows ?? [], [propRows]);
  const effectiveProjectsById = useMemo<ReadonlyMap<string, ProjectViolationSchedule>>(() => {
    if (isProjectScope || !projectRelations || projectRelations.length === 0) {
      return projectsById ?? EMPTY_PROJECTS_BY_ID;
    }
    let map: Map<string, ProjectViolationSchedule> | null = null;
    for (const r of rawUnifiedRows) {
      if (r.kind !== 'project') continue;
      const pid = r.projectId ?? r.uuid;
      if (!pid || projectsById?.has(pid)) continue;
      if (!map) map = new Map<string, ProjectViolationSchedule>(projectsById ?? undefined);
      if (!map.has(pid)) {
        map.set(pid, {
          id: pid,
          name: r.title,
          startDate: r.startDate,
          targetDate: r.isDuePlaceholder || r.isUnscheduled || !r.due ? null : r.due,
          statusType: r.statusType,
          completedAt: r.completedAt,
          ...(r.milestones ? { milestones: r.milestones } : {}),
        });
      }
    }
    return map ?? projectsById ?? EMPTY_PROJECTS_BY_ID;
  }, [isProjectScope, projectRelations, projectsById, rawUnifiedRows]);

  const unifiedRows = useMemo(() => {
    if (isProjectScope || !projectRelations || projectRelations.length === 0 || effectiveProjectsById.size === 0) {
      return rawUnifiedRows;
    }
    const { blocksById, blockedByById } = buildProjectDependencyNameMaps(projectRelations, effectiveProjectsById);
    if (blocksById.size === 0 && blockedByById.size === 0) return rawUnifiedRows;
    let next: GanttRowItem[] | null = null;
    for (let i = 0; i < rawUnifiedRows.length; i++) {
      const r = rawUnifiedRows[i];
      if (!r || r.kind !== 'project' || r.blocks.length > 0 || r.blockedBy.length > 0) continue;
      const pid = r.projectId ?? r.uuid;
      const blocks = pid ? blocksById.get(pid) : undefined;
      const blockedBy = pid ? blockedByById.get(pid) : undefined;
      if (!blocks && !blockedBy) continue;
      if (!next) next = rawUnifiedRows.slice();
      next[i] = {
        ...r,
        ...(blocks ? { blocks } : {}),
        ...(blockedBy ? { blockedBy } : {}),
      };
    }
    return next ?? rawUnifiedRows;
  }, [isProjectScope, projectRelations, effectiveProjectsById, rawUnifiedRows]);

  const projectDepViolations = useMemo(() => {
    if (isProjectScope || !projectRelations || projectRelations.length === 0 || effectiveProjectsById.size === 0) {
      return EMPTY_VIOLATIONS;
    }
    return computeProjectDepViolations(projectRelations, effectiveProjectsById, today);
  }, [isProjectScope, projectRelations, effectiveProjectsById, today]);

  const projectDepViolationNames = useMemo(() => {
    if (projectDepViolations.size === 0) return EMPTY_VIOLATIONS;
    const named = new Map<string, string[]>();
    for (const [targetId, sourceIds] of projectDepViolations.entries()) {
      named.set(
        targetId,
        sourceIds.map((srcId) => effectiveProjectsById.get(srcId)?.name ?? srcId),
      );
    }
    return named;
  }, [projectDepViolations, effectiveProjectsById]);

  const depViolations = useMemo(() => {
    if (projectDepViolations.size === 0) return issueDepViolations;
    const merged = new Map(issueDepViolations);
    for (const [targetId, sourceIds] of projectDepViolations.entries()) {
      merged.set(targetId, sourceIds);
    }
    return merged;
  }, [issueDepViolations, projectDepViolations]);

  const hasAnyExpandableRow = useMemo(() => unifiedRows.some((r) => r.isExpandable), [unifiedRows]);

  const allOrderedMilestones = useMemo(
    () => [...scheduledMilestones, ...unscheduledMilestones],
    [scheduledMilestones, unscheduledMilestones],
  );
  const milestoneById = useMemo(() => new Map(allOrderedMilestones.map((m) => [m.id, m])), [allOrderedMilestones]);
  const projectIssuesForMilestones = useMemo(() => {
    const list: Task[] = [];
    const seen = new Set<string>();
    for (const t of [...(milestoneTasks ?? tasks), ...unscheduledTasks]) {
      if (t.isExternal || isIgnoredTask(t) || seen.has(t.uuid)) continue;
      seen.add(t.uuid);
      list.push(t);
    }
    return list;
  }, [milestoneTasks, tasks, unscheduledTasks]);

  const hiddenInto = useMemo(() => {
    const base = propHiddenInto ?? new Map<string, string>();
    if (!isGroupedByProject || collapsedProjects.size === 0) return base;
    const collapsedGroupHidden = buildCollapsedProjectHiddenInto(projectGroups, collapsedProjects);
    if (collapsedGroupHidden.size === 0) return base;
    const merged = new Map(base);
    for (const [taskId, barId] of collapsedGroupHidden) {
      merged.set(taskId, barId);
    }
    return merged;
  }, [propHiddenInto, isGroupedByProject, collapsedProjects, projectGroups]);
  const issueDependencyEdges = useMemo(() => resolveDependencyEdges(tasks, hiddenInto), [tasks, hiddenInto]);
  const milestoneEdges = useMemo(
    () =>
      isProjectScope && !isGroupedByProject && milestonesExpanded ? resolveMilestoneDependencyEdges(unifiedRows) : [],
    [isProjectScope, isGroupedByProject, milestonesExpanded, unifiedRows],
  );

  const hasScheduledContent =
    unifiedRows.length > 0 ||
    (isProjectScope && milestones.length > 0) ||
    (!isProjectScope && (tasks.some((t) => t.isExternal) || filteredUnscheduledTasks.some((t) => t.isExternal)));

  useEffect(() => {
    setHasContentForFilterCheck(hasScheduledContent);
  }, [hasScheduledContent]);

  const fixedColsWidth = totalColumnWidth(visibleColumns, effectiveColWidths);

  const { chartStart, totalDays } = useMemo(() => {
    if (!hasScheduledContent) return { chartStart: today, totalDays: 0 };

    const targetViewportWidth =
      viewportWidth > 0 ? viewportWidth : typeof window !== 'undefined' ? window.innerWidth : 1200;
    const minDaysToFill = Math.ceil(Math.max(targetViewportWidth - fixedColsWidth, 0) / dayWidth);

    // If user set explicit date range, use it (supporting open-ended from-only or to-only ranges)
    let chartStart: Date;
    let chartEnd: Date;

    if (dateFrom && dateTo) {
      chartStart = parseIsoLocal(dateFrom);
      chartEnd = parseIsoLocal(dateTo);
      if (chartEnd < chartStart) chartEnd = new Date(chartStart);
    } else {
      let minTs = Infinity;
      let maxTs = -Infinity;
      const considerIso = (iso?: string | null) => {
        if (!iso) return;
        const ts = parseIsoLocal(iso).getTime();
        if (ts < minTs) minTs = ts;
        if (ts > maxTs) maxTs = ts;
      };
      for (const t of tasks) {
        considerIso(t.due);
        considerIso(t.startDate);
      }
      for (const r of unifiedRows) {
        considerIso(r.due);
        considerIso(r.startDate);
        if (r.milestones) {
          for (const m of r.milestones) {
            considerIso(m.effectiveTargetDate ?? m.targetDate);
          }
        }
      }
      for (const m of scheduledMilestones) {
        considerIso(m.effectiveTargetDate);
      }
      if (isGroupedByProject) {
        for (const group of projectGroups) {
          considerIso(group.summaryStart);
          considerIso(group.summaryEnd);
          for (const m of group.scheduledMilestones) {
            considerIso(m.effectiveTargetDate);
          }
        }
      }

      if (!Number.isFinite(minTs) || !Number.isFinite(maxTs)) {
        const leadDays = Math.max(7, Math.floor(minDaysToFill / 3));
        if (dateFrom) {
          chartStart = parseIsoLocal(dateFrom);
        } else {
          chartStart = new Date(today);
          chartStart.setDate(chartStart.getDate() - leadDays);
        }
        if (dateTo) {
          chartEnd = parseIsoLocal(dateTo);
        } else {
          chartEnd = new Date(today);
          chartEnd.setDate(chartEnd.getDate() + Math.max(14, minDaysToFill - leadDays));
        }
      } else {
        const todayTs = today.getTime();
        const minDate = new Date(Math.min(minTs, todayTs));
        const maxDate = new Date(Math.max(maxTs, todayTs));
        if (dateFrom) {
          chartStart = parseIsoLocal(dateFrom);
        } else {
          chartStart = new Date(minDate);
          chartStart.setDate(chartStart.getDate() - 2);
        }
        if (dateTo) {
          chartEnd = parseIsoLocal(dateTo);
        } else {
          chartEnd = new Date(maxDate);
          chartEnd.setDate(chartEnd.getDate() + 3);
        }
      }
      if (chartEnd < chartStart) chartEnd = new Date(chartStart);
    }

    // Snap the range to whole week/month/quarter columns so the timeline never starts or ends mid-cell
    if (timeScale === 'week') {
      chartStart = startOfWeek(chartStart);
    } else if (timeScale === 'month') {
      chartStart = new Date(chartStart);
      chartStart.setDate(1);
    } else if (timeScale === 'quarter') {
      chartStart = startOfQuarter(chartStart);
    }

    const dataDays = daysBetween(chartStart, chartEnd);
    let totalDays = Math.max(dataDays, minDaysToFill);

    if (timeScale === 'week') {
      totalDays = Math.ceil(totalDays / 7) * 7;
    } else if (timeScale === 'month') {
      const end = new Date(chartStart);
      end.setDate(end.getDate() + totalDays);
      if (end.getDate() !== 1) {
        end.setDate(1);
        end.setMonth(end.getMonth() + 1);
      }
      totalDays = daysBetween(chartStart, end);
    } else if (timeScale === 'quarter') {
      const end = new Date(chartStart);
      end.setDate(end.getDate() + totalDays);
      const qStart = startOfQuarter(end);
      if (qStart.getTime() < end.getTime()) {
        qStart.setMonth(qStart.getMonth() + 3);
      }
      totalDays = daysBetween(chartStart, qStart);
    }

    return { chartStart, totalDays };
  }, [
    hasScheduledContent,
    tasks,
    unifiedRows,
    scheduledMilestones,
    isGroupedByProject,
    projectGroups,
    today,
    fixedColsWidth,
    dayWidth,
    dateFrom,
    dateTo,
    timeScale,
    viewportWidth,
  ]);

  const geometry = useMemo(
    () =>
      createTimelineGeometry({
        chartStart,
        totalDays,
        dayWidth,
        timeScale,
        fixedColsWidth,
        today,
        density,
      }),
    [chartStart, totalDays, dayWidth, timeScale, fixedColsWidth, today, density],
  );
  geometryRef.current = geometry;

  const isMultiYear = useMemo(() => {
    if (totalDays <= 0) return false;
    const end = new Date(chartStart);
    end.setDate(end.getDate() + totalDays - 1);
    return chartStart.getFullYear() !== end.getFullYear();
  }, [chartStart, totalDays]);

  const autosizeColumns = useCallback(
    (targets: readonly ColumnKey[]) => {
      if (targets.length === 0) return;
      void import('@/utils/autosizeColumns')
        .then(({ computeAutosizeAllColumns }) => {
          const base = colScaleDisabledRef.current ? liveWidthsRef.current : effectiveColWidthsRef.current;
          if (!colScaleDisabledRef.current) {
            colScaleDisabledRef.current = true;
            setColScaleDisabled(true);
          }
          const next = computeAutosizeAllColumns(base, targets, {
            rows: unifiedRows,
            visibleColumns,
            isProjectScope,
            hasFilters: Boolean(filters && onFiltersChange),
            hasExpandableRow: hasAnyExpandableRow,
            multiYear: isMultiYear || chartStart.getFullYear() !== today.getFullYear(),
            today,
            daysOff,
            depViolations,
            projectGroupNames: isGroupedByProject ? projectGroups.map((g) => g.name) : undefined,
          });
          liveWidthsRef.current = next;
          setSavedColWidths(next);
          saveColumnWidths(next);
        })
        .catch(() => {
          // Ignore chunk load failures (e.g., offline or stale deployment)
        });
    },
    [
      unifiedRows,
      visibleColumns,
      isProjectScope,
      filters,
      onFiltersChange,
      hasAnyExpandableRow,
      isMultiYear,
      chartStart,
      today,
      daysOff,
      depViolations,
      isGroupedByProject,
      projectGroups,
    ],
  );

  // Calendar header (memoized): a top row of coarse groups (months, or years at month/quarter
  // scale) and a bottom row of cells matching the current time scale.
  const { topCells, bottomCells } = useMemo(() => {
    const cells = buildTimeCells(chartStart, totalDays, timeScale);

    const topCells: { label: string; days: number }[] = [];
    for (const c of cells) {
      const label =
        timeScale === 'month' || timeScale === 'quarter'
          ? String(c.start.getFullYear())
          : formatMonthYearLabel(c.start);
      const last = topCells[topCells.length - 1];
      if (last && last.label === label) last.days += c.days;
      else topCells.push({ label, days: c.days });
    }

    // Company-wide days off get a header tint and the entry name as a tooltip (day scale only)
    const companyEntries = timeScale === 'day' ? (daysOff ?? []).filter((e) => !e.assigneeName) : [];

    const bottomCells = cells.map((c) => {
      const end = new Date(c.start);
      end.setDate(end.getDate() + c.days - 1);
      const iso = formatIsoDate(c.start);
      const names = companyEntries.filter((e) => iso >= e.startDate && iso <= e.endDate).map((e) => e.label);
      return {
        days: c.days,
        dayOff: names.length > 0 ? names.join(', ') : undefined,
        isWeekend: timeScale === 'day' && isWeekend(c.start),
        isCurrent: today >= c.start && today <= end,
        label:
          timeScale === 'day'
            ? String(c.start.getDate())
            : timeScale === 'week'
              ? formatDateCompact(iso, false)
              : timeScale === 'quarter'
                ? `Q${Math.floor(c.start.getMonth() / 3) + 1}`
                : formatMonthShortLabel(c.start),
        sub: timeScale === 'day' ? ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'][c.start.getDay()] : undefined,
      };
    });

    return { topCells, bottomCells };
  }, [chartStart, totalDays, today, timeScale, daysOff]);

  const todayMarker = geometry.todayRect();

  // Issues per milestone — powers the drawer's progress bar and issue list
  const issuesByMilestone = useMemo(() => {
    const map = new Map<string, Task[]>();
    const seen = new Set<string>();
    for (const t of [...(milestoneTasks ?? tasks), ...allUnscheduledTasks]) {
      if (!t.milestoneId || seen.has(t.uuid)) continue;
      seen.add(t.uuid);
      let list = map.get(t.milestoneId);
      if (!list) {
        list = [];
        map.set(t.milestoneId, list);
      }
      list.push(t);
    }
    return map;
  }, [milestoneTasks, tasks, allUnscheduledTasks]);

  const primaryAssignedIssuesByMilestone = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const [msId, list] of issuesByMilestone) {
      map.set(
        msId,
        list.filter((t) => !t.isExternal && !isIgnoredTask(t)),
      );
    }
    return map;
  }, [issuesByMilestone]);

  const statusTypeByStatus = useMemo(() => {
    if (propStatusTypeByStatus) return propStatusTypeByStatus;
    const map = new Map<string, string>();
    for (const t of [...tasks, ...allUnscheduledTasks]) {
      if (t.status && t.statusType) {
        map.set(t.status, t.statusType);
      }
    }
    return map;
  }, [propStatusTypeByStatus, tasks, allUnscheduledTasks]);

  const knownTasksList = useMemo(() => {
    if (!allKnownTasks || allKnownTasks.length === 0) return tasks;
    const seen = new Set(allKnownTasks.map((t) => t.id));
    const extra = tasks.filter((t) => !seen.has(t.id));
    return extra.length > 0 ? [...allKnownTasks, ...extra] : allKnownTasks;
  }, [allKnownTasks, tasks]);
  knownTasksListRef.current = knownTasksList;
  const getKnownTasksList = useCallback(() => knownTasksListRef.current, []);

  const primaryTasksByProject = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const t of knownTasksList) {
      if (t.isExternal || !t.projectId) continue;
      let list = map.get(t.projectId);
      if (!list) {
        list = [];
        map.set(t.projectId, list);
      }
      list.push(t);
    }
    return map;
  }, [knownTasksList]);

  const taskByIdMap = useMemo(() => {
    const map = new Map<string, Task>();
    for (const t of knownTasksList) map.set(t.id, t);
    return map;
  }, [knownTasksList]);
  const taskByIdMapRef = useLatestRef(taskByIdMap);
  const getTaskByIdMap = useCallback(() => taskByIdMapRef.current, [taskByIdMapRef]);

  const issuesByMilestoneRef = useLatestRef(issuesByMilestone);

  // Drag a milestone horizontally to reschedule it; a click without movement opens the drawer.
  const handleMilestoneMouseDown = useCallback(
    (
      e: React.MouseEvent,
      milestone: ClassifiedMilestone & { dayOffset: number },
      allowDrag = true,
      isExternal = false,
    ) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      const issues = issuesByMilestoneRef.current.get(milestone.id) || [];

      // Non-editable external milestone: click still opens the drawer, no dragging.
      if (!allowDrag) {
        openMilestonePanel(milestone, issues, { isExternal });
        return;
      }

      milestoneDragRef.current = { id: milestone.id, startX: e.clientX, didDrag: false };
      setMilestoneDrag({ id: milestone.id, delta: 0 });

      let rafId: number | null = null;
      let lastFlush = 0;

      startMilestoneGesture({
        cursor: 'col-resize',
        onCleanup: () => {
          if (rafId !== null) {
            cancelAnimationFrame(rafId);
            rafId = null;
          }
        },
        onMove: (ev) => {
          const ref = milestoneDragRef.current;
          if (!ref) return;
          const delta = ev.clientX - ref.startX;
          if (Math.abs(delta) > 3) ref.didDrag = true;
          const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
          if (lastFlush === 0 || now - lastFlush >= 16) {
            lastFlush = now;
            if (rafId !== null) {
              cancelAnimationFrame(rafId);
              rafId = null;
            }
            setMilestoneDrag({ id: ref.id, delta });
          } else if (rafId === null) {
            const pendingDelta = delta;
            rafId = requestAnimationFrame(() => {
              rafId = null;
              lastFlush = typeof performance !== 'undefined' ? performance.now() : Date.now();
              const active = milestoneDragRef.current;
              if (active) setMilestoneDrag({ id: active.id, delta: pendingDelta });
            });
          }
        },
        onCancel: () => {
          milestoneDragRef.current = null;
          setMilestoneDrag(null);
        },
        onEnd: (ev) => {
          const ref = milestoneDragRef.current;
          milestoneDragRef.current = null;
          setMilestoneDrag(null);
          if (!ref) return;

          // No movement → treat as a click and open the drawer
          if (!ref.didDrag) {
            openMilestonePanel(milestone, issues, { isExternal });
            return;
          }

          const days =
            geometryRef.current?.dayDeltaForPixels(ev.clientX - ref.startX) ??
            Math.round((ev.clientX - ref.startX) / dayWidth);
          const anchorDate = milestone.effectiveTargetDate;
          if (days === 0 || !anchorDate) return;

          const nd = parseIsoLocal(anchorDate);
          nd.setDate(nd.getDate() + days);
          const iso = `${nd.getFullYear()}-${String(nd.getMonth() + 1).padStart(2, '0')}-${String(nd.getDate()).padStart(2, '0')}`;
          void onUpdateMilestoneDate(milestone.id, iso);
        },
      });
    },
    [dayWidth, onUpdateMilestoneDate, startMilestoneGesture, issuesByMilestoneRef],
  );

  const handleMilestoneClick = useCallback(
    (milestone: ClassifiedMilestone, isExternal = false) => {
      openMilestonePanel(milestone, issuesByMilestoneRef.current.get(milestone.id) || [], { isExternal });
    },
    [issuesByMilestoneRef],
  );

  const handleMilestoneKeyReschedule = useCallback(
    (milestone: ClassifiedMilestone, deltaDays: number) => {
      if (deltaDays === 0) return;
      const anchorDate = milestone.effectiveTargetDate;
      if (!anchorDate) return;
      const nd = parseIsoLocal(anchorDate);
      nd.setDate(nd.getDate() + deltaDays);
      void onUpdateMilestoneDate(milestone.id, formatIsoDate(nd));
    },
    [onUpdateMilestoneDate],
  );

  const companyNonWorkSpans = useMemo(
    () => (daysOff && daysOff.length > 0 ? buildNonWorkSpans(daysOff, '', chartStart, totalDays) : []),
    [daysOff, chartStart, totalDays],
  );

  /** Date label shown while dragging, reflecting the snapped day offset. */
  const draggedDateLabel = useCallback(
    (m: ClassifiedMilestone & { dayOffset: number }) => {
      const anchorDate = m.effectiveTargetDate;
      if (milestoneDrag?.id !== m.id || !anchorDate) return null;
      const days = geometry.dayDeltaForPixels(milestoneDrag.delta);
      if (days === 0) return null;
      const d = parseIsoLocal(anchorDate);
      d.setDate(d.getDate() + days);
      return formatDateCompact(formatIsoDate(d), isMultiYear || d.getFullYear() !== today.getFullYear());
    },
    [milestoneDrag, geometry, isMultiYear, today],
  );

  // Single-pass chart layout: row slots (in render order), bar rects, obstacle rects, and contentHeight
  const chartLayout = useMemo(
    () =>
      buildChartLayout({
        rows: unifiedRows,
        projectGroups,
        scheduledMilestones,
        unscheduledMilestones,
        milestonesExpanded,
        collapsed: collapsedProjects,
        scope: activeScope,
        geometry,
        today,
        headerHeight,
        knownTasks: knownTasksList,
        hasScheduledContent,
        density,
      }),
    [
      unifiedRows,
      projectGroups,
      scheduledMilestones,
      unscheduledMilestones,
      milestonesExpanded,
      collapsedProjects,
      activeScope,
      geometry,
      today,
      headerHeight,
      knownTasksList,
      hasScheduledContent,
      density,
    ],
  );

  const nonIssueRowLabels = useMemo(() => {
    if (isProjectScope || !projectRelations || projectRelations.length === 0) return undefined;
    const map = new Map<string, string>();
    for (const r of unifiedRows) {
      if (r.kind !== 'issue') map.set(r.rowKey, r.title);
    }
    return map;
  }, [isProjectScope, projectRelations, unifiedRows]);

  const violatedProjectRelationIds = useMemo(() => {
    if (isProjectScope || !projectRelations || projectRelations.length === 0 || effectiveProjectsById.size === 0) {
      return undefined;
    }
    return computeViolatedProjectRelationIds(projectRelations, effectiveProjectsById);
  }, [isProjectScope, projectRelations, effectiveProjectsById]);

  const projectDependencyEdges = useMemo(() => {
    if (isProjectScope || !projectRelations || projectRelations.length === 0) return [];
    return resolveProjectDependencyEdges(
      compact({
        projectRelations,
        bars: chartLayout.bars,
        milestoneAnchors: chartLayout.milestoneAnchors,
        projectHiddenInto,
        rowLabels: nonIssueRowLabels,
        projectsById: effectiveProjectsById,
        violatedRelationIds: violatedProjectRelationIds,
      }),
    );
  }, [
    isProjectScope,
    projectRelations,
    chartLayout.bars,
    chartLayout.milestoneAnchors,
    projectHiddenInto,
    nonIssueRowLabels,
    effectiveProjectsById,
    violatedProjectRelationIds,
  ]);

  const dependencyEdges = useMemo(() => {
    if (milestoneEdges.length === 0 && projectDependencyEdges.length === 0) return issueDependencyEdges;
    return [...issueDependencyEdges, ...milestoneEdges, ...projectDependencyEdges];
  }, [issueDependencyEdges, milestoneEdges, projectDependencyEdges]);

  // A selection only stays active while its dependency is still drawn (including rolled-up edges on
  // collapsed parents). Otherwise nothing stays dimmed or highlighted for a missing arrow.
  const activeSelectedArrow = useMemo(() => {
    if (!selectedArrow) return null;
    return dependencyEdges.some(
      (e) =>
        e.kind !== 'milestone' &&
        e.sourceId === selectedArrow.sourceId &&
        e.targetId === selectedArrow.targetId &&
        (selectedArrow.kind === undefined || (e.kind ?? 'issue') === selectedArrow.kind),
    )
      ? selectedArrow
      : null;
  }, [selectedArrow, dependencyEdges]);

  useEffect(() => {
    if (selectedArrow && !activeSelectedArrow) setSelectedArrow(null);
  }, [selectedArrow, activeSelectedArrow]);

  useEffect(() => {
    if (!activeSelectedArrow) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-arrow-hit-target]')) return;
      setSelectedArrow(null);
    };
    document.addEventListener('click', onDocClick);
    return () => {
      document.removeEventListener('click', onDocClick);
    };
  }, [activeSelectedArrow]);

  const handleRemoveArrow = useCallback(
    (sourceId: string, targetId: string) => {
      const edge = dependencyEdges.find(
        (e) => e.sourceId === sourceId && e.targetId === targetId && (e.kind ?? 'issue') === 'issue',
      );
      if (!edge || edge.readOnly) return;
      setSelectedArrow(null);
      for (const m of edge.members) {
        void onRemoveRelation(m.sourceId, m.targetId);
      }
    },
    [dependencyEdges, onRemoveRelation],
  );

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        setSelectedArrow(null);
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !e.defaultPrevented && activeSelectedArrow) {
        const target = e.target instanceof Element ? e.target : null;
        if (target?.closest('input, textarea, select, [contenteditable="true"], [data-inline-edit]')) return;
        if (target instanceof HTMLElement && target.isContentEditable) return;
        if (activeSelectedArrow.kind === 'project' || activeSelectedArrow.kind === 'milestone') return;
        e.preventDefault();
        handleRemoveArrow(activeSelectedArrow.sourceId, activeSelectedArrow.targetId);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [activeSelectedArrow, handleRemoveArrow]);

  const highlightedTaskIds = useMemo(() => {
    if (!activeSelectedArrow) return undefined;
    return new Set([
      stripMilestoneAnchorSuffix(activeSelectedArrow.sourceId),
      stripMilestoneAnchorSuffix(activeSelectedArrow.targetId),
    ]);
  }, [activeSelectedArrow]);

  const lastFrozenOffset =
    stickyColumnInfo.lastFrozenKey !== null ? stickyColumnInfo.offsets[stickyColumnInfo.lastFrozenKey] : undefined;
  const frozenColsWidth =
    lastFrozenOffset !== undefined && stickyColumnInfo.lastFrozenKey !== null
      ? lastFrozenOffset + effectiveColWidths[stickyColumnInfo.lastFrozenKey]
      : 0;
  const stickyHeaderHeight =
    headerHeight + (chartLayout.rowSlots[0]?.kind === 'milestone-header' ? density.milestoneRowHeight : 0);

  const {
    isConnecting,
    target: connectTarget,
    previewPath: connectPreviewPath,
    handleConnectStart,
  } = useConnectDrag({
    layout: chartLayout,
    tasks: knownTasksList,
    onCreate: onCreateRelation,
    containerRef: innerRef,
    scrollContainerRef: ganttRef,
    frozenColsWidth,
    stickyHeaderHeight,
    rowHeight: density.rowHeight,
  });

  const scopeKey = activeScope
    ? activeScope.kind === 'workspace'
      ? 'workspace'
      : `${activeScope.kind}:${activeScope.id}`
    : `project:${projectId ?? ''}`;
  const scrolledScopeKeyRef = useRef<string | null>(null);

  const liveSearch = filters?.search;
  const deferredSearch = deferredFilters?.search;

  // Open each scope to today's date on initial mount/load without overriding manual scroll within the same scope
  useLayoutEffect(() => {
    if (loading || error || !hasScheduledContent) {
      scrolledScopeKeyRef.current = null;
      return;
    }
    if (scrolledScopeKeyRef.current === scopeKey) return;
    if (liveSearch !== undefined && deferredSearch !== undefined && liveSearch !== deferredSearch) return;
    const el = ganttRef.current;
    if (!el) return;
    scrolledScopeKeyRef.current = scopeKey;

    const effectiveViewportWidth = el.clientWidth > 0 ? el.clientWidth : viewportWidth;
    const maxScrollLeft = Math.max(0, Math.max(geometry.contentWidth, effectiveViewportWidth) - effectiveViewportWidth);
    const targetScrollLeft = geometry.scrollLeftForToday(effectiveViewportWidth, maxScrollLeft, frozenColsWidth);
    if (targetScrollLeft !== null) {
      el.scrollLeft = targetScrollLeft;
    }
  }, [
    loading,
    error,
    hasScheduledContent,
    scopeKey,
    geometry,
    viewportWidth,
    frozenColsWidth,
    liveSearch,
    deferredSearch,
  ]);

  // Put the anchored date back under the pointer once the new zoom has been laid out
  useLayoutEffect(() => {
    const anchor = zoomAnchorRef.current;
    if (!anchor) return;
    zoomAnchorRef.current = null;
    const el = ganttRef.current;
    if (!el) return;
    const maxScrollLeft = Math.max(0, Math.max(geometry.contentWidth, el.clientWidth) - el.clientWidth);
    el.scrollLeft = geometry.anchoredScrollLeftFor(
      msToDayOffset(geometry.chartStartMs, anchor.anchorMs),
      anchor.pointerOffsetX,
      maxScrollLeft,
    );
  }, [geometry]);

  const [isPrinting, setIsPrinting] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const tbodyRef = useRef<HTMLTableSectionElement>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncDensityAfterCapture = () => {
      if (!isPrintingRef.current && !isExportingRef.current) {
        const nextDensity = computeLayoutDensity(window.innerHeight);
        setDensity((prev) => (prev === nextDensity ? prev : nextDensity));
      }
    };
    const onBeforePrint = () => {
      isPrintingRef.current = true;
      flushSync(() => {
        setIsPrinting(true);
      });
    };
    const onAfterPrint = () => {
      isPrintingRef.current = false;
      setIsPrinting(false);
      syncDensityAfterCapture();
    };
    const onExportStart = () => {
      isExportingRef.current = true;
      flushSync(() => {
        setIsExporting(true);
      });
    };
    const onExportEnd = () => {
      isExportingRef.current = false;
      setIsExporting(false);
      syncDensityAfterCapture();
    };
    const printMq = typeof window.matchMedia === 'function' ? window.matchMedia('print') : null;
    const onPrintMediaChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        isPrintingRef.current = true;
        flushSync(() => {
          setIsPrinting(true);
        });
      } else {
        isPrintingRef.current = false;
        setIsPrinting(false);
        syncDensityAfterCapture();
      }
    };
    window.addEventListener('beforeprint', onBeforePrint);
    window.addEventListener('afterprint', onAfterPrint);
    window.addEventListener('gantt:export-start', onExportStart);
    window.addEventListener('gantt:export-end', onExportEnd);
    printMq?.addEventListener('change', onPrintMediaChange);
    return () => {
      window.removeEventListener('beforeprint', onBeforePrint);
      window.removeEventListener('afterprint', onAfterPrint);
      window.removeEventListener('gantt:export-start', onExportStart);
      window.removeEventListener('gantt:export-end', onExportEnd);
      printMq?.removeEventListener('change', onPrintMediaChange);
    };
  }, []);

  const hasMilestoneHeader = chartLayout.rowSlots[0]?.kind === 'milestone-header';
  const expandedMilestoneCount = hasMilestoneHeader && milestonesExpanded ? allOrderedMilestones.length : 0;
  const leadingSlots = (hasMilestoneHeader ? 1 : 0) + expandedMilestoneCount;

  const shouldVirtualizeRows =
    isProjectScope &&
    !isGroupedByProject &&
    unifiedRows.length > ROW_VIRTUALIZATION_THRESHOLD &&
    !isPrinting &&
    !isExporting;
  const trackVirtualScroll = shouldVirtualizeRows && !loading && !error;
  const [virtualViewport, setVirtualViewport] = useState({ scrollTop: 0, clientHeight: 0, rowsTop: 0 });
  const rowsTopRef = useRef(0);

  useEffect(() => {
    if (!trackVirtualScroll) return;
    const el = ganttRef.current;
    if (!el) return;
    const scrollQuantum = density.rowHeight * 4;

    const measureRowsTop = () => {
      const nextRowsTop =
        headerHeight +
        (hasMilestoneHeader ? density.milestoneRowHeight : 0) +
        expandedMilestoneCount * density.rowHeight;
      rowsTopRef.current = nextRowsTop;
      const nextClientHeight = el.clientHeight;
      setVirtualViewport((prev) =>
        prev.clientHeight === nextClientHeight && prev.rowsTop === nextRowsTop
          ? prev
          : { scrollTop: prev.scrollTop, clientHeight: nextClientHeight, rowsTop: nextRowsTop },
      );
    };

    const onScroll = () => {
      const rawScrollTop = el.scrollTop;
      const quantizedScrollTop = Math.floor(rawScrollTop / scrollQuantum) * scrollQuantum;
      setVirtualViewport((prev) =>
        prev.scrollTop === quantizedScrollTop ? prev : { ...prev, scrollTop: quantizedScrollTop },
      );
    };

    measureRowsTop();
    onScroll();
    el.addEventListener('scroll', onScroll, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measureRowsTop) : null;
    ro?.observe(el);
    if (innerRef.current) ro?.observe(innerRef.current);

    return () => {
      el.removeEventListener('scroll', onScroll);
      ro?.disconnect();
    };
  }, [
    trackVirtualScroll,
    headerHeight,
    hasMilestoneHeader,
    expandedMilestoneCount,
    density.rowHeight,
    density.milestoneRowHeight,
  ]);

  const { startIdx, endIdx, topPadPx, bottomPadPx } = useMemo(() => {
    if (!shouldVirtualizeRows) {
      return { startIdx: 0, endIdx: unifiedRows.length, topPadPx: 0, bottomPadPx: 0 };
    }
    const effectiveHeight =
      virtualViewport.clientHeight > 0 ? virtualViewport.clientHeight : DEFAULT_VIRTUAL_VIEWPORT_HEIGHT;
    const fallbackRowsTop =
      headerHeight + (hasMilestoneHeader ? density.milestoneRowHeight : 0) + expandedMilestoneCount * density.rowHeight;
    const rowsTop = virtualViewport.rowsTop > 0 ? virtualViewport.rowsTop : fallbackRowsTop;
    const visibleTop = Math.max(0, virtualViewport.scrollTop - rowsTop);
    const visibleBottom = Math.max(0, virtualViewport.scrollTop + effectiveHeight - rowsTop);
    const rawStart = Math.floor(visibleTop / density.rowHeight);
    const rawEnd = Math.ceil(visibleBottom / density.rowHeight);
    const start = Math.min(unifiedRows.length, Math.max(0, rawStart - ROW_VIRTUALIZATION_OVERSCAN));
    const end = Math.min(unifiedRows.length, Math.max(start, rawEnd + ROW_VIRTUALIZATION_OVERSCAN));
    return {
      startIdx: start,
      endIdx: end,
      topPadPx: start * density.rowHeight,
      bottomPadPx: (unifiedRows.length - end) * density.rowHeight,
    };
  }, [
    shouldVirtualizeRows,
    unifiedRows.length,
    virtualViewport,
    headerHeight,
    hasMilestoneHeader,
    expandedMilestoneCount,
    density.rowHeight,
    density.milestoneRowHeight,
  ]);

  useLayoutEffect(() => {
    const tbody = tbodyRef.current;
    if (!tbody) return;
    const rows = tbody.querySelectorAll<HTMLTableRowElement>('tr[data-row-key]:not([data-row-kind="milestone"])');
    rows.forEach((tr, idx) => {
      if (shouldVirtualizeRows) {
        tr.setAttribute('aria-rowindex', String(startIdx + idx + 2 + leadingSlots));
      } else {
        tr.removeAttribute('aria-rowindex');
      }
    });
  }, [shouldVirtualizeRows, startIdx, endIdx, unifiedRows, leadingSlots]);

  // Early returns — after all hooks
  if (loading) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="h-full w-full bg-bg-primary overflow-hidden flex items-center justify-center"
      >
        <div className="text-center px-6">
          <div
            aria-hidden="true"
            className="w-8 h-8 mx-auto border-2 border-border-secondary border-t-accent rounded-full animate-spin gantt-loading-spinner"
          />
          <div className="text-sm font-medium text-text-primary mt-3">Fetching schedule from Linear…</div>
          <p className="text-xs text-text-muted mt-1">Syncing projects, milestones, and dependencies</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div role="alert" className="h-full w-full bg-bg-primary overflow-hidden flex items-center justify-center">
        <div className="text-center py-20 px-6">
          <div className="w-12 h-12 mx-auto mb-4 rounded-full bg-urgent/10 flex items-center justify-center">
            <CircleAlert size={24} strokeWidth={1.5} className="text-urgent" aria-hidden="true" />
          </div>
          <h2 className="text-base font-semibold text-text-primary mb-2">Something went wrong</h2>
          <p className="text-sm text-text-secondary mb-1 max-w-md mx-auto">{error}</p>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="mt-3 px-3.5 py-1.5 rounded-md bg-accent text-white text-xs font-medium hover:bg-accent-light transition-colors cursor-pointer"
            >
              Retry
            </button>
          )}
          <p className="text-xs text-text-muted mt-2">
            Press <kbd className="px-1.5 py-0.5 bg-bg-hover rounded border border-border-secondary text-[10px]">R</kbd>{' '}
            to retry
          </p>
        </div>
      </div>
    );
  }

  if (!hasScheduledContent) {
    return (
      <div className="h-full w-full bg-bg-primary overflow-auto flex items-center justify-center">
        <div className="text-center py-16 px-6">
          <div className="w-12 h-12 mx-auto mb-4 rounded-full bg-accent/10 flex items-center justify-center">
            <Calendar size={24} strokeWidth={1.5} className="text-accent" aria-hidden="true" />
          </div>
          <h2 className="text-base font-semibold text-text-primary mb-2">
            {isProjectScope ? 'No tasks to display' : 'No items to display'}
          </h2>
          <p className="text-sm text-text-secondary max-w-sm mx-auto mb-4">
            {isProjectScope
              ? "This could mean your current filters don't match any tasks, or the selected project has no issues yet."
              : "This could mean your current filters don't match any loaded items, or this scope has no scheduled items yet."}
          </p>
          <div className="flex items-center justify-center gap-3 flex-wrap text-xs text-text-muted">
            {unloadedProjectCount > 0 && onLoadAllProjects && (
              <button
                type="button"
                onClick={onLoadAllProjects}
                disabled={loadingAllProjects}
                className="px-2.5 py-1 bg-accent text-white rounded-md hover:bg-accent-light cursor-pointer transition-colors disabled:opacity-50"
              >
                {loadingAllProjects
                  ? 'Loading projects…'
                  : `Load all ${unloadedProjectCount} projects to search issues`}
              </button>
            )}
            <span>Try:</span>
            {onFiltersChange ? (
              <button
                type="button"
                onClick={() => {
                  onFiltersChange({
                    search: '',
                    assignee: '',
                    status: '',
                    dateFrom: '',
                    dateTo: '',
                    showCompleted: true,
                  });
                }}
                className="px-2 py-1 bg-bg-hover hover:bg-bg-hover/80 text-text-primary rounded-md border border-border-primary cursor-pointer transition-colors"
              >
                Clear filters
              </button>
            ) : (
              <span className="px-2 py-1 bg-bg-hover rounded-md border border-border-primary">Clear filters</span>
            )}
            {onSwitchScope ? (
              <button
                type="button"
                onClick={onSwitchScope}
                className="px-2 py-1 bg-bg-hover hover:bg-bg-hover/80 text-text-primary rounded-md border border-border-primary cursor-pointer transition-colors"
              >
                {isProjectScope ? 'Switch project' : 'Switch folder'}
              </button>
            ) : (
              <span>{isProjectScope ? 'or switch project above' : 'or switch folder above'}</span>
            )}
          </div>
        </div>
      </div>
    );
  }

  const renderMilestoneDiamonds = (
    items: readonly PositionedMilestone[],
    lanes: ReadonlyMap<string, 0 | 1>,
    canDrag: boolean,
    isExternal = false,
  ) =>
    items.map((m) => {
      const dragging = milestoneDrag?.id === m.id;
      const dateLabel = draggedDateLabel(m);
      const dragDelta = dragging ? milestoneDrag.delta : 0;
      const lane = lanes.get(m.id) ?? 0;
      const labelText = dateLabel ?? m.name;
      const width = estimateMilestoneWidth(labelText);
      const msRect = geometry.milestoneRect({ dayOffset: m.dayOffset, labelWidth: width, lane });
      const x = msRect.x + dragDelta;
      const flipLeft = dragDelta !== 0 ? isMilestoneLabelFlipped(x, geometry.timelineWidth, width) : msRect.flipped;
      const dateDisplay = m.isTargetImplicit
        ? `~${m.effectiveTargetDate} (estimated from ${m.derivedIssueCount} ${m.derivedIssueCount === 1 ? 'issue' : 'issues'})`
        : m.effectiveTargetDate;
      const tooltip = canDrag
        ? `${m.name} — ${dateDisplay} · drag to reschedule, click for details`
        : `${m.name} — ${dateDisplay}`;
      const ariaLabel = canDrag
        ? `${m.name}, milestone target date ${dateDisplay}. Use Left/Right arrow keys or drag to reschedule, Enter for details.`
        : `${m.name}, milestone target date ${dateDisplay}`;

      return (
        <div
          key={m.id}
          className="absolute select-none pointer-events-auto"
          style={{
            left: x,
            top: msRect.top,
            height: msRect.height,
            zIndex: dragging ? 10 : 3,
          }}
        >
          {/* Diamond interactive handle */}
          <div
            data-milestone-diamond={m.id}
            data-milestone-implicit={m.isTargetImplicit ? 'true' : undefined}
            role="button"
            tabIndex={0}
            className={`absolute left-0 top-1/2 -translate-x-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-accent rounded ${
              canDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
            }`}
            onMouseDown={(e) => {
              handleMilestoneMouseDown(e, m, canDrag, isExternal);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openMilestonePanel(m, issuesByMilestone.get(m.id) || [], { isExternal });
              } else if (canDrag && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                e.preventDefault();
                e.stopPropagation();
                handleMilestoneKeyReschedule(m, e.key === 'ArrowRight' ? 1 : -1);
              }
            }}
            title={tooltip}
            aria-label={ariaLabel}
          >
            <span
              className={`w-2.5 h-2.5 rotate-45 rounded-[2px] transition-transform ${
                dragging
                  ? 'bg-accent border-2 border-accent scale-125 shadow-md'
                  : m.isTargetImplicit
                    ? 'bg-milestone/40 border border-dashed border-milestone opacity-80 hover:scale-125'
                    : 'bg-milestone border border-milestone-border shadow-sm hover:scale-125'
              }`}
            />
          </div>

          {/* Milestone name beside the diamond */}
          <span
            role="presentation"
            className={`absolute top-1/2 -translate-y-1/2 whitespace-nowrap text-[11px] max-w-[150px] truncate ${
              flipLeft ? 'right-[11px] text-right' : 'left-[11px] text-left'
            } ${canDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'} ${
              dragging
                ? 'font-bold text-accent dark:text-accent'
                : m.isTargetImplicit
                  ? 'font-normal italic text-text-secondary hover:text-accent transition-colors'
                  : 'font-medium text-text-primary hover:text-accent transition-colors'
            }`}
            onMouseDown={(e) => {
              handleMilestoneMouseDown(e, m, canDrag, isExternal);
            }}
            title={tooltip}
          >
            {labelText}
          </span>
        </div>
      );
    });

  const isSorted = Boolean(sortRules && sortRules.length > 0);

  const renderUnifiedRow = (row: GanttRowItem) => {
    const barKey = row.kind === 'issue' ? row.id : row.rowKey;
    const rowMilestoneDrag =
      milestoneDrag && row.milestones?.some((m) => m.id === milestoneDrag.id) ? milestoneDrag : null;
    const hasDeps = (row.kind === 'issue' || row.kind === 'project') && row.blocks.length + row.blockedBy.length > 0;
    const isCritical = Boolean(showCriticalPath && row.kind === 'issue' && criticalTaskIds?.has(row.id));
    const isDimmedByCriticalPath = showCriticalPath && !isCritical;
    return (
      <GanttRow
        key={row.rowKey}
        row={row}
        getAllKnownTasks={getKnownTasksList}
        projectTasks={
          row.kind === 'project' && row.projectId
            ? (primaryTasksByProject.get(row.projectId) ?? EMPTY_TASKS)
            : undefined
        }
        taskByIdMap={hasDeps && row.kind === 'issue' ? taskByIdMap : undefined}
        getTaskByIdMap={getTaskByIdMap}
        depth={row.depth}
        childCount={row.childCount}
        showTreeGutter={hasAnyExpandableRow}
        collapsed={!row.isExpanded}
        toggleLocked={ignoreCollapsed && (row.isAutoExpanded ?? row.kind === 'issue')}
        onToggleCollapse={onToggleExpand}
        today={today}
        geometry={geometry}
        visibleColumns={visibleColumns}
        colWidths={effectiveColWidths}
        stickyOffsets={stickyColumnInfo.offsets}
        lastFrozenColumn={stickyColumnInfo.lastFrozenKey}
        onRescheduleRow={onRescheduleRow}
        onRescheduleStartRow={onRescheduleStartRow}
        onRescheduleRangeRow={onRescheduleRangeRow}
        rowInlineEdit={rowInlineEdit}
        onOpenDetail={onOpenRowDetail}
        showInlineMilestones={!isProjectScope}
        onMilestoneMouseDown={handleMilestoneMouseDown}
        onMilestoneClick={handleMilestoneClick}
        onMilestoneKeyReschedule={handleMilestoneKeyReschedule}
        activeMilestoneDrag={rowMilestoneDrag}
        onConnectStart={handleConnectStart}
        onCreateRelationsByIdentifiers={onCreateRelationsByIdentifiers}
        onRemoveRelation={onRemoveRelation}
        isConnecting={isConnecting}
        depViolation={
          row.kind === 'issue'
            ? depViolations.get(row.id)
            : row.kind === 'project' && row.projectId
              ? projectDepViolationNames.get(row.projectId)
              : undefined
        }
        onReorder={onReorder}
        isSorted={isSorted}
        isExternalReadOnly={Boolean(row.isExternal && !allowExternalEdits)}
        isHighlighted={Boolean(highlightedTaskIds?.has(barKey) || highlightedTaskIds?.has(row.rowKey))}
        isCritical={isCritical}
        isDimmedByCriticalPath={isDimmedByCriticalPath}
        connectHighlight={connectTarget?.id === barKey ? (connectTarget.isCycle ? 'cycle' : 'valid') : undefined}
        daysOff={daysOff}
        multiYear={isMultiYear}
        onBarDrag={handleBarDrag}
        rowHeight={density.rowHeight}
        barHeight={density.barHeight}
        cellHitPad={density.cellHitPad}
      />
    );
  };

  const renderProjectGroup = (slot: Extract<ChartRowSlot, { kind: 'project-group' }>) => {
    const {
      group,
      isCollapsed: isGroupCollapsed,
      milestones: groupMilestonesInRange,
      lanes: groupLanes,
      summaryRect,
      height,
    } = slot;
    const summaryStart = group.summaryStart;
    const summaryEnd = group.summaryEnd;

    const groupIssueCount = group.tasks.length + group.unscheduledTasks.length;

    return (
      <tr
        key={slot.rowKey}
        data-project-group={group.id}
        data-project-collapsed={isGroupCollapsed ? 'true' : undefined}
        role="row"
        tabIndex={0}
        aria-label={`${group.name}, ${groupIssueCount} ${groupIssueCount === 1 ? 'issue' : 'issues'}`}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            (e.currentTarget.nextElementSibling as HTMLElement | null)?.focus();
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            (e.currentTarget.previousElementSibling as HTMLElement | null)?.focus();
          } else if (e.key === 'Enter' || e.key === ' ') {
            if ((e.target as HTMLElement).closest('button')) return;
            e.preventDefault();
            toggleProjectCollapsed(group.id);
          }
        }}
        className="bg-bg-header/70 hover:bg-bg-hover/40 transition-colors"
      >
        {visibleColumns.map((key, i) => {
          const stickyLeft = stickyColumnInfo.offsets[key];
          const isSticky = stickyLeft !== undefined;
          const isLastFrozen = key === stickyColumnInfo.lastFrozenKey;
          const isFirstCol = i === 0;
          return (
            <td
              key={key}
              data-column-key={key}
              data-frozen={isSticky ? 'true' : undefined}
              data-frozen-edge={isLastFrozen ? 'true' : undefined}
              className={`border-b border-r border-border-primary align-middle overflow-hidden bg-bg-header gantt-sticky-cell px-3 ${isSticky ? 'sticky z-[5]' : 'relative z-[4]'} ${
                isFirstCol ? 'border-l-2 border-l-transparent' : ''
              } ${isLastFrozen ? 'border-r-border-secondary shadow-[2px_0_4px_-1px_rgba(0,0,0,0.2)]' : ''}`}
              style={{
                width: effectiveColWidths[key],
                minWidth: Math.min(getColumnDef(key).minWidth, effectiveColWidths[key]),
                maxWidth: effectiveColWidths[key],
                left: isSticky ? stickyLeft : undefined,
                height,
              }}
            >
              {key === 'task' && (
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    data-project-group-toggle={group.id}
                    aria-expanded={!isGroupCollapsed}
                    aria-label={`${isGroupCollapsed ? 'Expand' : 'Collapse'} ${group.name} (${groupIssueCount} ${groupIssueCount === 1 ? 'issue' : 'issues'})`}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleProjectCollapsed(group.id);
                    }}
                    onMouseDown={(e) => {
                      e.stopPropagation();
                    }}
                    className="inline-flex items-center justify-center w-6 h-6 -ml-1 rounded text-text-muted hover:text-text-primary hover:bg-bg-hover cursor-pointer shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <ChevronRight
                      size={12}
                      strokeWidth={1.5}
                      className="transition-transform duration-150"
                      style={{ transform: isGroupCollapsed ? 'rotate(0deg)' : 'rotate(90deg)' }}
                      aria-hidden="true"
                    />
                  </button>
                  <span className="text-[12px] font-semibold text-text-primary truncate">{group.name}</span>
                  <span
                    data-project-group-count={group.id}
                    className="text-[10.5px] font-mono tabular-nums text-text-muted bg-bg-hover rounded-[4px] px-1.5 py-0.5 shrink-0"
                  >
                    {groupIssueCount}
                  </span>
                </div>
              )}
            </td>
          );
        })}
        <td className="p-0 relative border-b border-border-primary align-middle bg-bg-header/40" style={{ height }}>
          <div className="relative h-full" style={{ width: geometry.timelineWidth }}>
            <div
              data-timeline-background
              className="absolute inset-0 cursor-grab"
              style={geometry.gridBackgroundStyle()}
            />
            <NonWorkSpanOverlays spans={companyNonWorkSpans} daysOff={daysOff} geometry={geometry} pointerEventsNone />
            {todayMarker?.showCell && (
              <div
                data-today-cell="true"
                className="absolute top-0 bottom-0 bg-accent/[0.08] pointer-events-none"
                style={{ left: todayMarker.left, width: todayMarker.width }}
              />
            )}
            {todayMarker?.showLine && (
              <div
                data-today-line
                className="absolute top-0 bottom-0 w-px bg-accent/50 pointer-events-none z-[1]"
                style={{ left: todayMarker.lineLeft }}
              />
            )}
            {summaryStart && summaryEnd && summaryRect && (
              <div
                role="presentation"
                data-task-bar={projectBarId(group.id)}
                data-project-summary-bar={group.id}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleProjectCollapsed(group.id);
                }}
                onMouseDown={(e) => {
                  e.stopPropagation();
                }}
                title={`${group.name}: ${summaryStart} → ${summaryEnd}`}
                className="absolute top-1/2 -translate-y-1/2 rounded-[4px] bg-bg-hover/90 border border-border-secondary/80 z-[2] cursor-pointer hover:border-accent/60 transition-colors"
                style={{ left: summaryRect.left, width: summaryRect.width, height: summaryRect.height }}
              />
            )}
            {renderMilestoneDiamonds(
              groupMilestonesInRange,
              groupLanes,
              group.isPrimary || allowExternalEdits,
              !group.isPrimary,
            )}
          </div>
        </td>
      </tr>
    );
  };

  const renderMilestoneSubRow = (row: GanttRowItem, ariaRowIndex?: number) => {
    const msId = row.milestoneId ?? row.uuid;
    const milestone = milestoneById.get(msId);
    if (!milestone) return null;
    const assignedIssues = primaryAssignedIssuesByMilestone.get(msId) ?? EMPTY_ASSIGNED_ISSUES;
    return (
      <MilestoneSubRow
        key={row.rowKey}
        milestone={milestone}
        assignedIssues={assignedIssues}
        projectIssues={projectIssuesForMilestones}
        today={today}
        geometry={geometry}
        visibleColumns={visibleColumns}
        colWidths={effectiveColWidths}
        stickyOffsets={stickyColumnInfo.offsets}
        lastFrozenColumn={stickyColumnInfo.lastFrozenKey}
        multiYear={isMultiYear}
        daysOff={daysOff}
        companyNonWorkSpans={companyNonWorkSpans}
        activeMilestoneDrag={milestoneDrag?.id === msId ? milestoneDrag : null}
        rowHeight={density.rowHeight}
        cellHitPad={density.cellHitPad}
        ariaRowIndex={ariaRowIndex}
        onUpdateMilestoneDate={onUpdateMilestoneDate}
        onSetTaskMilestone={onSetTaskMilestone}
        onMilestoneMouseDown={handleMilestoneMouseDown}
        onMilestoneClick={handleMilestoneClick}
        onMilestoneKeyReschedule={handleMilestoneKeyReschedule}
      />
    );
  };

  const renderMilestoneHeaderRow = (slot: Extract<ChartRowSlot, { kind: 'milestone-header' }>) => {
    const countText =
      slot.scheduledCount < slot.milestoneCount
        ? `${slot.scheduledCount}/${slot.milestoneCount}`
        : String(slot.milestoneCount);
    return (
      <tr key={slot.rowKey} data-milestone-row role="row" aria-rowindex={shouldVirtualizeRows ? 2 : undefined}>
        {visibleColumns.map((key, i) => {
          const stickyLeft = stickyColumnInfo.offsets[key];
          const isSticky = stickyLeft !== undefined;
          const isLastFrozen = key === stickyColumnInfo.lastFrozenKey;
          const isFirstCol = i === 0;

          return (
            <td
              key={key}
              data-column-key={key}
              data-frozen={isSticky ? 'true' : undefined}
              data-frozen-edge={isLastFrozen ? 'true' : undefined}
              className={`border-b-2 border-r border-border-primary align-middle overflow-hidden bg-bg-primary gantt-sticky-cell sticky px-3 ${isSticky ? 'z-[8]' : 'z-[7]'} ${isFirstCol ? 'border-l-2 border-l-transparent' : ''} ${
                isLastFrozen ? 'border-r-border-secondary shadow-[2px_0_4px_-1px_rgba(0,0,0,0.2)]' : ''
              }`}
              style={{
                width: effectiveColWidths[key],
                minWidth: Math.min(getColumnDef(key).minWidth, effectiveColWidths[key]),
                maxWidth: effectiveColWidths[key],
                left: isSticky ? stickyLeft : undefined,
                top: headerHeight,
                height: slot.height,
              }}
            >
              {key === 'task' && (
                <div className="flex items-center gap-1.5 min-w-0">
                  <button
                    type="button"
                    data-collapse-toggle="__milestones__"
                    aria-expanded={slot.isExpanded}
                    aria-label={slot.isExpanded ? 'Collapse milestones' : 'Expand milestones'}
                    title={slot.isExpanded ? 'Collapse milestones' : 'Expand milestones'}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleToggleMilestones();
                    }}
                    onMouseDown={(e) => {
                      e.stopPropagation();
                    }}
                    className="inline-flex items-center justify-center w-6 h-6 -ml-1 rounded text-text-muted hover:text-text-primary hover:bg-bg-hover cursor-pointer shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <ChevronRight
                      size={12}
                      strokeWidth={1.5}
                      className="transition-transform duration-150"
                      style={{ transform: slot.isExpanded ? 'rotate(90deg)' : 'rotate(0deg)' }}
                      aria-hidden="true"
                    />
                  </button>
                  <span className="text-[11px] font-bold uppercase tracking-[0.07em] text-text-secondary truncate">
                    Milestones
                  </span>
                  <span
                    data-testid="milestones-count"
                    className="text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded-[4px] bg-bg-hover text-text-muted shrink-0"
                  >
                    {countText}
                  </span>
                </div>
              )}
            </td>
          );
        })}
        <td
          className="p-0 border-b-2 border-border-primary align-middle bg-bg-primary sticky z-[7]"
          style={{
            top: headerHeight,
            height: slot.height,
          }}
        >
          <div className="relative h-full" style={{ width: geometry.timelineWidth }}>
            <div
              data-timeline-background
              className="absolute inset-0 cursor-grab"
              style={geometry.gridBackgroundStyle()}
            />
            <NonWorkSpanOverlays spans={companyNonWorkSpans} daysOff={daysOff} geometry={geometry} pointerEventsNone />
            {todayMarker?.showCell && (
              <div
                data-today-cell="true"
                className="absolute top-0 bottom-0 bg-accent/[0.08] pointer-events-none"
                style={{ left: todayMarker.left, width: todayMarker.width }}
              />
            )}
            {todayMarker?.showLine && (
              <div
                data-today-line
                className="absolute top-0 bottom-0 w-px bg-accent/50 pointer-events-none z-[1]"
                style={{ left: todayMarker.lineLeft }}
              />
            )}
            {!slot.isExpanded && renderMilestoneDiamonds(slot.milestones, slot.lanes, true)}
          </div>
        </td>
      </tr>
    );
  };

  const effectiveExpandableCount =
    expandableRowCount ??
    unifiedRows.filter((r) => r.isExpandable).length + (hasMilestoneHeader && allOrderedMilestones.length > 0 ? 1 : 0);
  const effectiveAllExpanded =
    allExpanded ??
    (effectiveExpandableCount > 0 &&
      unifiedRows.every((r) => !r.isExpandable || r.isExpanded) &&
      (!hasMilestoneHeader || allOrderedMilestones.length === 0 || milestonesExpanded));
  const expandAllDisabled = loadingAllProjects || ignoreCollapsed || effectiveExpandableCount === 0;
  const expandAllTitle = loadingAllProjects
    ? 'Loading project issues…'
    : ignoreCollapsed
      ? 'Active filters keep matching rows expanded'
      : effectiveExpandableCount === 0
        ? 'No expandable rows'
        : effectiveAllExpanded
          ? 'Collapse all rows'
          : !isProjectScope && unloadedProjectCount > 0
            ? 'Expand all rows (loads unloaded projects)'
            : 'Expand all rows';

  const thBase =
    'h-[52px] text-[11px] font-bold uppercase tracking-[0.07em] text-text-muted text-left border-b-2 border-border-primary bg-bg-header relative select-none border-r border-border-primary';

  return (
    <div
      ref={scrollContainerRef}
      role="presentation"
      onMouseDown={handleBackgroundPan}
      id="gantt-export-target"
      className="h-full w-full bg-bg-primary overflow-auto print:overflow-visible print:border-0"
    >
      <div ref={innerRef} data-testid="gantt-chart-body" className="relative" style={{ minWidth: '100%' }}>
        <table
          className="border-separate border-spacing-0"
          style={{ width: geometry.contentWidth }}
          aria-rowcount={shouldVirtualizeRows ? unifiedRows.length + 1 + leadingSlots : undefined}
        >
          <thead ref={theadRef}>
            <tr aria-rowindex={shouldVirtualizeRows ? 1 : undefined}>
              {visibleColumns.map((key, i) => {
                const stickyLeft = stickyColumnInfo.offsets[key];
                const isSticky = stickyLeft !== undefined;
                const isLastFrozen = key === stickyColumnInfo.lastFrozenKey;
                const isFilterable =
                  (key === 'assignee' || key === 'status' || key === 'start' || key === 'due') &&
                  Boolean(filters && onFiltersChange);
                const isFilterActive = isFilterable
                  ? key === 'assignee'
                    ? Boolean(rowFilters?.assignee)
                    : key === 'status'
                      ? Boolean(rowFilters?.status || !rowFilters?.showCompleted)
                      : Boolean(rowFilters?.dateFrom || rowFilters?.dateTo)
                  : false;
                const isFilterOpen = openFilterKey === key;

                const headerTooltip =
                  key === 'duration'
                    ? "Counts workdays (excluding weekends and the assignee's Days Off). Editing duration shifts the due date."
                    : key === 'blockedBy' || key === 'blocks'
                      ? "Linear dependency links. Click any cell or drag from a bar's edge dot to add or remove dependencies."
                      : key === 'start' || key === 'due'
                        ? 'Click a date cell to edit, or filter by date range. Dashed ~ dates fall back to the parent project or child dates.'
                        : null;

                const sortIndex = sortRules ? sortRules.findIndex((r) => r.key === key) : -1;
                const sortRule = sortIndex >= 0 ? sortRules?.[sortIndex] : undefined;
                const isMultiSort = (sortRules?.length ?? 0) > 1;
                const colLabel = getColumnLabel(key, isProjectScope);
                const canShowUnsortedHint = effectiveColWidths[key] >= 90;
                const dirWord = sortRule?.direction === 'asc' ? 'ascending' : 'descending';
                const sortAriaLabel = sortRule
                  ? `Sort by ${colLabel}, ${isMultiSort ? `${dirWord} (priority ${sortIndex + 1})` : dirWord}; Shift+click to multi-sort`
                  : `Sort by ${colLabel}${(sortRules?.length ?? 0) > 0 ? '; Shift+click to add' : ''}`;

                const sortTriggerClass = `${
                  key === 'task' ? 'shrink-0' : 'flex-1 min-w-0'
                } flex items-center gap-1 h-7 -ml-1 px-1 rounded text-left uppercase tracking-[0.07em] font-bold text-[11px] cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  sortRule ? 'text-accent-text' : 'hover:text-text-primary'
                }`;

                const renderSortButton = (
                  tipProps?: Partial<{
                    ref: (el: HTMLElement | null) => void;
                    'aria-describedby': string;
                    onMouseEnter: () => void;
                    onMouseLeave: () => void;
                    onFocus: () => void;
                    onBlur: () => void;
                    onMouseDown: () => void;
                  }>,
                ) => (
                  <button
                    {...tipProps}
                    type="button"
                    data-sort-trigger={key}
                    data-sort-dir={sortRule?.direction}
                    aria-label={sortAriaLabel}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleSort?.(key, e.shiftKey);
                    }}
                    onKeyDown={(e) => {
                      if (e.shiftKey && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        e.stopPropagation();
                        onToggleSort?.(key, true);
                      }
                    }}
                    className={sortTriggerClass}
                  >
                    <span className={key === 'task' ? 'shrink-0' : 'truncate'}>{colLabel}</span>
                    {sortRule ? (
                      <span className="inline-flex items-center gap-0.5 shrink-0">
                        {sortRule.direction === 'asc' ? (
                          <ArrowUp
                            size={11}
                            strokeWidth={1.5}
                            className="shrink-0 text-accent-text"
                            aria-hidden="true"
                          />
                        ) : (
                          <ArrowDown
                            size={11}
                            strokeWidth={1.5}
                            className="shrink-0 text-accent-text"
                            aria-hidden="true"
                          />
                        )}
                        {isMultiSort && (
                          <span
                            data-sort-priority={sortIndex + 1}
                            aria-hidden="true"
                            className="text-[11px] font-mono font-bold tabular-nums leading-none text-accent-text bg-accent/15 rounded px-1"
                          >
                            {sortIndex + 1}
                          </span>
                        )}
                      </span>
                    ) : canShowUnsortedHint ? (
                      <ArrowUpDown
                        size={11}
                        strokeWidth={1.5}
                        data-export-hide
                        className="shrink-0 text-text-muted/70 opacity-0 group-hover/th:opacity-100 group-focus-within/th:opacity-100 transition-opacity print:hidden"
                        aria-hidden="true"
                      />
                    ) : null}
                  </button>
                );

                return (
                  <th
                    key={key}
                    data-column-key={key}
                    ref={(el) => {
                      thRefs.current[key] = el;
                    }}
                    tabIndex={-1}
                    data-frozen={isSticky ? 'true' : undefined}
                    data-frozen-edge={isLastFrozen ? 'true' : undefined}
                    data-filter-active={isFilterActive ? 'true' : undefined}
                    aria-sort={sortRule ? (sortRule.direction === 'asc' ? 'ascending' : 'descending') : 'none'}
                    className={`${thBase} group/th overflow-hidden px-3 ${
                      isSticky ? 'sticky top-0 z-[10]' : 'sticky top-0 z-[9]'
                    } ${isLastFrozen ? 'border-r-border-secondary shadow-[2px_0_4px_-1px_rgba(0,0,0,0.2)]' : ''}`}
                    style={{
                      width: effectiveColWidths[key],
                      minWidth: Math.min(getColumnDef(key).minWidth, effectiveColWidths[key]),
                      maxWidth: effectiveColWidths[key],
                      left: isSticky ? stickyLeft : undefined,
                    }}
                    onContextMenu={(e) => {
                      handleHeaderContextMenu(key, e);
                    }}
                  >
                    <div className="flex items-center gap-1 min-w-0 w-full">
                      {headerTooltip ? (
                        <InfoTooltip content={headerTooltip} align="start">
                          {(tipProps) => renderSortButton(tipProps)}
                        </InfoTooltip>
                      ) : (
                        renderSortButton()
                      )}
                      {/* Keyboard-reachable way to the same picker */}
                      {i === 0 && (
                        <ColumnPickerTrigger
                          triggerRef={pickerTriggerRef}
                          menuId={pickerMenuId}
                          open={pickerOpen}
                          onOpenChange={(next) => {
                            if (next) setContextMenuCol(null);
                            setPickerOpen(next);
                          }}
                        />
                      )}
                      {key === 'task' && (
                        <button
                          type="button"
                          data-testid="expand-collapse-all"
                          data-export-hide
                          aria-label={effectiveAllExpanded ? 'Collapse all rows' : 'Expand all rows'}
                          aria-busy={loadingAllProjects}
                          title={expandAllTitle}
                          disabled={expandAllDisabled}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (effectiveAllExpanded) onCollapseAll?.();
                            else onExpandAll?.();
                          }}
                          className={`inline-flex items-center justify-center w-6 h-6 -m-0.5 rounded transition-colors shrink-0 print:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                            expandAllDisabled
                              ? 'opacity-40 disabled:cursor-default text-text-muted'
                              : effectiveAllExpanded
                                ? 'text-accent-text hover:bg-bg-hover cursor-pointer'
                                : 'text-text-muted/70 hover:text-text-primary hover:bg-bg-hover cursor-pointer'
                          }`}
                        >
                          {loadingAllProjects ? (
                            <span
                              className="inline-block w-3 h-3 border-[1.5px] border-border-secondary border-t-accent rounded-full animate-spin"
                              aria-hidden="true"
                            />
                          ) : effectiveAllExpanded ? (
                            <ChevronsDownUp size={13} strokeWidth={1.5} aria-hidden="true" />
                          ) : (
                            <ChevronsUpDown size={13} strokeWidth={1.5} aria-hidden="true" />
                          )}
                        </button>
                      )}
                      {key === 'task' &&
                        filters &&
                        onFiltersChange &&
                        (isSearchOpen ? (
                          <div
                            data-export-hide
                            title=""
                            className="relative flex items-center flex-1 min-w-0 max-w-[200px] ml-auto print:hidden normal-case tracking-normal font-normal select-text"
                          >
                            <Search
                              size={12}
                              strokeWidth={1.5}
                              className="absolute left-2 text-text-muted pointer-events-none shrink-0"
                              aria-hidden="true"
                            />
                            <input
                              ref={searchInputRef}
                              type="search"
                              data-search-input="true"
                              aria-label={searchPlaceholder}
                              placeholder={searchPlaceholder}
                              autoComplete="off"
                              spellCheck={false}
                              value={filters.search}
                              onFocus={() => {
                                setContextMenuCol(null);
                                setSearchExpanded(true);
                              }}
                              onBlur={() => {
                                if (!filters.search) setSearchExpanded(false);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  if (filters.search) onFiltersChange({ ...filters, search: '' });
                                  setSearchExpanded(false);
                                  requestAnimationFrame(() => {
                                    searchToggleRef.current?.focus();
                                  });
                                }
                              }}
                              onChange={(e) => {
                                onFiltersChange({ ...filters, search: e.target.value });
                              }}
                              className={`h-7 w-full min-w-0 pl-6 ${
                                filters.search ? 'pr-7' : 'pr-2'
                              } bg-bg-card border border-border-primary rounded-md text-text-primary text-xs font-normal normal-case tracking-normal outline-none transition-colors hover:border-border-secondary focus:border-accent placeholder:text-text-muted [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden`}
                            />
                            {filters.search && (
                              <button
                                type="button"
                                aria-label="Clear search"
                                title="Clear search"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSearchExpanded(true);
                                  onFiltersChange({ ...filters, search: '' });
                                  searchInputRef.current?.focus();
                                }}
                                className="absolute right-1 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center rounded text-text-muted hover:text-text-primary hover:bg-bg-hover cursor-pointer"
                              >
                                <X size={10} strokeWidth={1.5} aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        ) : (
                          <button
                            ref={searchToggleRef}
                            type="button"
                            data-testid="search-toggle"
                            data-export-hide
                            aria-label={searchPlaceholder}
                            aria-expanded={false}
                            title={searchPlaceholder}
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenFilterKey(null);
                              setContextMenuCol(null);
                              setSearchExpanded(true);
                              requestAnimationFrame(() => {
                                searchInputRef.current?.focus();
                              });
                            }}
                            className="ml-auto inline-flex items-center justify-center w-6 h-6 -m-0.5 rounded transition-colors shrink-0 print:hidden text-text-muted/70 hover:text-text-primary hover:bg-bg-hover cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                          >
                            <Search size={12} strokeWidth={1.5} aria-hidden="true" />
                          </button>
                        ))}
                      {isFilterable && (
                        <button
                          ref={(el) => {
                            filterTriggerRefs.current[key] = el;
                          }}
                          type="button"
                          data-testid={`column-filter-${key}`}
                          data-export-hide
                          aria-label={`Filter by ${key === 'start' || key === 'due' ? 'date range' : getColumnDef(key).label.toLowerCase()}`}
                          aria-expanded={isFilterOpen}
                          aria-haspopup="dialog"
                          title={
                            isFilterActive
                              ? `${getColumnDef(key).label} filter active — click to edit`
                              : `Filter by ${getColumnDef(key).label.toLowerCase()}`
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            setContextMenuCol(null);
                            setOpenFilterKey((prev) => (prev === key ? null : key));
                          }}
                          className={`inline-flex items-center justify-center w-6 h-6 -m-0.5 rounded transition-colors cursor-pointer shrink-0 print:hidden focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent ${
                            isFilterActive
                              ? 'text-accent bg-accent/15 hover:bg-accent/25 opacity-100'
                              : isFilterOpen
                                ? 'text-accent bg-bg-hover opacity-100'
                                : 'text-text-muted/70 hover:text-text-primary hover:bg-bg-hover opacity-40 group-hover/th:opacity-100 hover:opacity-100 focus-visible:opacity-100'
                          }`}
                        >
                          <Funnel size={10} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                    <ResizeHandle
                      col={key}
                      columnLabel={key === 'task' && !isProjectScope ? 'Item' : getColumnDef(key).label}
                      width={effectiveColWidths[key]}
                      minWidth={getColumnDef(key).minWidth}
                      maxWidth={MAX_COLUMN_WIDTH}
                      onResizeStart={handleResizeStart}
                      onResize={handleResizeColumn}
                      onResizeEnd={handleResizeEnd}
                      onResizeCancel={handleResizeCancel}
                      onStepResize={makeKeyboardResizeHandler(key)}
                      onAutosize={() => {
                        autosizeColumns([key]);
                      }}
                    />
                  </th>
                );
              })}
              <th
                data-timeline-header="true"
                className="p-0 border-b-2 border-border-primary bg-bg-header sticky top-0 z-[9]"
                onContextMenu={togglePickerFromContextMenu}
              >
                <div data-timeline-background className="flex border-b border-border-primary cursor-grab">
                  {topCells.map((m, i) => (
                    <div
                      key={i}
                      className="text-[11px] font-semibold uppercase tracking-wider text-text-secondary py-2.5 text-center border-r border-border-primary overflow-hidden whitespace-nowrap"
                      style={{ width: geometry.xForDay(m.days) }}
                    >
                      {m.label}
                    </div>
                  ))}
                </div>
                {/* The date ruler doubles as a drag surface for panning */}
                <InfoTooltip
                  content="Scroll over the timeline header (or Shift + scroll) or drag to pan; hold Ctrl/⌘ + scroll or press + / - to zoom."
                  align="start"
                >
                  {(tipProps) => (
                    <div data-timeline-background {...tipProps} className="flex relative cursor-grab">
                      {bottomCells.map((d, i) => (
                        <div
                          key={i}
                          data-header-current={d.isCurrent ? 'true' : undefined}
                          className={`text-[11px] text-center py-1.5 shrink-0 border-r border-border-primary/60 overflow-hidden whitespace-nowrap ${
                            d.isCurrent
                              ? 'text-accent-text font-bold bg-accent/[0.08]'
                              : d.isWeekend
                                ? 'bg-bg-hover/40 text-text-muted'
                                : 'text-text-muted'
                          } ${d.dayOff ? 'nonwork-company' : ''}`}
                          data-header-day-off={d.dayOff}
                          title={d.dayOff}
                          style={{
                            width: geometry.xForDay(d.days),
                          }}
                        >
                          <div className="leading-none">{d.label}</div>
                          {d.sub !== undefined && (
                            <div
                              className={`text-[9.5px] leading-none mt-0.5 ${d.isCurrent ? 'text-accent-text' : 'text-text-muted'}`}
                            >
                              {d.sub}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </InfoTooltip>
              </th>
            </tr>
          </thead>
          <tbody ref={tbodyRef}>
            {shouldVirtualizeRows ? (
              <>
                {chartLayout.rowSlots[0]?.kind === 'milestone-header' &&
                  renderMilestoneHeaderRow(chartLayout.rowSlots[0])}
                {chartLayout.rowSlots
                  .slice(1, leadingSlots)
                  .map((slot, idx) =>
                    slot.kind === 'row' && slot.row.kind === 'milestone'
                      ? renderMilestoneSubRow(slot.row, 3 + idx)
                      : null,
                  )}
                {topPadPx > 0 && (
                  <tr aria-hidden="true" data-virtual-spacer="top">
                    <td
                      colSpan={visibleColumns.length + 1}
                      style={{ height: topPadPx, padding: 0, border: 0, lineHeight: 0, fontSize: 0 }}
                    />
                  </tr>
                )}
                {chartLayout.rowSlots
                  .slice(leadingSlots + startIdx, leadingSlots + endIdx)
                  .map((slot) => (slot.kind === 'row' ? renderUnifiedRow(slot.row) : null))}
                {bottomPadPx > 0 && (
                  <tr aria-hidden="true" data-virtual-spacer="bottom">
                    <td
                      colSpan={visibleColumns.length + 1}
                      style={{ height: bottomPadPx, padding: 0, border: 0, lineHeight: 0, fontSize: 0 }}
                    />
                  </tr>
                )}
              </>
            ) : (
              chartLayout.rowSlots.map((slot) => {
                if (slot.kind === 'milestone-header') {
                  return renderMilestoneHeaderRow(slot);
                }
                if (slot.kind === 'project-group') {
                  return renderProjectGroup(slot);
                }
                if (slot.row.kind === 'milestone') {
                  return renderMilestoneSubRow(slot.row);
                }
                return renderUnifiedRow(slot.row);
              })
            )}
          </tbody>
        </table>

        {/* Single shared variable-width gridline backdrop at month & quarter scales */}
        {(timeScale === 'month' || timeScale === 'quarter') && (
          <div
            aria-hidden="true"
            data-shared-grid-backdrop
            className="pointer-events-none absolute bottom-0 flex z-[1]"
            style={{ left: geometry.fixedColsWidth, top: headerHeight, width: geometry.timelineWidth }}
          >
            {bottomCells.map((d, i) => (
              <div
                key={i}
                className="shrink-0 h-full border-r border-border-primary/30"
                style={{ width: geometry.xForDay(d.days) }}
              />
            ))}
          </div>
        )}

        <DependencyArrows
          edges={dependencyEdges}
          containerRef={innerRef}
          depViolations={depViolations}
          bars={chartLayout.bars}
          milestoneAnchors={chartLayout.milestoneAnchors}
          obstacles={chartLayout.obstacles}
          timelineLeft={geometry.fixedColsWidth}
          contentWidth={geometry.contentWidth}
          contentHeight={chartLayout.contentHeight}
          fixedColsWidth={geometry.fixedColsWidth}
          activeBarDrag={activeBarDrag}
          selectedArrow={activeSelectedArrow}
          onSelectArrow={handleSelectArrow}
          onRemoveArrow={handleRemoveArrow}
          isConnecting={isConnecting}
          rowHeight={density.rowHeight}
          barHeight={density.barHeight}
          criticalEdgeKeys={showCriticalPath ? criticalEdgeKeys : undefined}
          showCriticalPath={showCriticalPath}
        />

        {/* Model-driven connection line preview overlay (sits above bars at z-[4] while aiming) */}
        {isConnecting && connectPreviewPath && (
          <svg
            aria-hidden="true"
            data-connect-preview
            width={geometry.contentWidth}
            height={chartLayout.contentHeight}
            className="absolute top-0 left-0 pointer-events-none z-[4]"
            style={{ overflow: 'visible' }}
          >
            <path
              d={connectPreviewPath.stemPath}
              data-connect-cycle={connectPreviewPath.isCycle ? 'true' : undefined}
              fill="none"
              style={{ stroke: connectPreviewPath.isCycle ? 'var(--color-urgent)' : 'var(--color-accent)' }}
              strokeWidth="2"
              strokeDasharray="8 4"
              opacity="0.85"
            />
            <path
              d={connectPreviewPath.headPath}
              style={{ fill: connectPreviewPath.isCycle ? 'var(--color-urgent)' : 'var(--color-accent)' }}
              opacity="0.9"
            />
          </svg>
        )}
      </div>

      {pickerOpen && (
        <Suspense fallback={null}>
          <ColumnPickerPopover
            anchorRef={pickerTriggerRef}
            menuId={pickerMenuId}
            open={pickerOpen}
            onOpenChange={(next) => {
              if (next) setContextMenuCol(null);
              setPickerOpen(next);
            }}
            visible={selectedColumns}
            onChange={changeVisibleColumns}
          />
        </Suspense>
      )}

      {openFilterKey && filters && onFiltersChange && (
        <Suspense fallback={null}>
          <ColumnFilterPopover
            key={openFilterKey}
            columnKey={openFilterKey}
            anchorRef={activeFilterAnchorRef}
            anchorKey={openFilterKey}
            returnFocusRef={activeFilterAnchorRef}
            onClose={handleCloseFilterPopover}
            filters={filters}
            onFiltersChange={onFiltersChange}
            assignees={assignees ?? []}
            statuses={statuses ?? []}
            statusTypeByStatus={statusTypeByStatus}
          />
        </Suspense>
      )}

      {contextMenuCol &&
        (() => {
          const colLabel = contextMenuCol === 'task' && !isProjectScope ? 'Item' : getColumnDef(contextMenuCol).label;
          return (
            <AnchoredPopover
              anchorRef={contextMenuAnchorRef}
              anchorKey={contextMenuCol}
              returnFocusRef={contextMenuAnchorRef}
              open
              onClose={handleCloseContextMenu}
              onKeyDown={(e) => {
                if (e.key === 'Tab') {
                  handleCloseContextMenu(false);
                  return;
                }
                const dir = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
                if (!dir && e.key !== 'Home' && e.key !== 'End') return;
                const items = Array.from(
                  e.currentTarget.querySelectorAll<HTMLButtonElement>(
                    '[role="menuitemcheckbox"]:not(:disabled), [role="menuitem"]:not(:disabled)',
                  ),
                );
                if (items.length === 0) return;
                e.preventDefault();
                e.stopPropagation();
                const idx =
                  document.activeElement instanceof HTMLButtonElement ? items.indexOf(document.activeElement) : -1;
                const nextIdx = dir
                  ? dir > 0
                    ? (idx + 1) % items.length
                    : idx <= 0
                      ? items.length - 1
                      : idx - 1
                  : e.key === 'Home'
                    ? 0
                    : items.length - 1;
                items[nextIdx]?.focus();
              }}
              gap={4}
              viewportMargin={8}
              role="menu"
              aria-label={`${colLabel} column options`}
              data-column-context-menu={contextMenuCol}
              className="z-[250] w-[224px] bg-bg-card border border-border-secondary rounded-lg shadow-xl p-1 normal-case tracking-normal text-left print:hidden"
            >
              <Suspense fallback={null}>
                <ColumnContextMenu
                  columnKey={contextMenuCol}
                  columnLabel={colLabel}
                  freezeUpTo={freezeUpTo}
                  exceedsLimit={exceedsMaxFrozenWidth(
                    contextMenuCol,
                    visibleColumns,
                    effectiveColWidths,
                    viewportWidth,
                  )}
                  onSelectFreeze={updateFreezeUpTo}
                  onAutosizeColumn={() => {
                    autosizeColumns([contextMenuCol]);
                  }}
                  onAutosizeAllColumns={() => {
                    autosizeColumns(visibleColumns);
                  }}
                  onOpenColumnPicker={() => {
                    setPickerOpen(true);
                  }}
                  onClose={handleCloseContextMenu}
                />
              </Suspense>
            </AnchoredPopover>
          );
        })()}
    </div>
  );
}
