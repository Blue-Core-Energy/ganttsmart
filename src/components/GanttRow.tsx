import { Fragment, lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Lock } from 'lucide-react';
import {
  PRIORITY_MAP,
  type AssignableUser,
  type DayOff,
  type GanttRowItem,
  type InitiativeStatus,
  type ProjectStatus,
  type RowInlineEditHandlers,
  type Task,
  type WorkflowState,
} from '@/types';
import { getColumnDef, type ColumnKey, type ColumnWidths } from '@/utils/scheduleColumns';
import { Avatar } from '@/utils/avatar';
import { isSafeUrl } from '@/utils/url';
import { BAR_HEIGHT, CELL_HIT_PAD, computeTaskIndent, ROW_HEIGHT } from '@/utils/ganttLayout';
import { priorityBadgeClasses, priorityClass, statusDotColorFor } from '@/utils/colors';
import {
  addDays,
  addWorkdaysInclusive,
  countWorkdaysInclusive,
  daysBetween,
  formatDateCompact,
  formatIsoDate,
  MAX_DURATION_WORKDAYS,
  moveTaskDatesPreservingWorkdays,
  parseIsoLocal,
  snapToWorkday,
  subtractWorkdaysInclusive,
} from '@/utils/date';
import { resolveBarDrag, resolveBarStartBaseDate } from '@/utils/barDrag';
import { buildNonWorkSpans, calendarFor } from '@/utils/daysOff';
import {
  assignMilestoneLanes,
  classifyMilestones,
  estimateMilestoneWidth,
  type ClassifiedMilestone,
} from '@/utils/milestones';
import {
  normalizeInitiativeStatusType,
  normalizeProjectStatusType,
  scheduleState,
  scheduleStateClass,
} from '@/utils/scheduleState';
import { isTaskDone } from '@/utils/tasks';
import { isMilestoneLabelFlipped, type TimelineGeometry } from '@/utils/timelineGeometry';
import { findWorkflowStateForTask, sortWorkflowStatesForMenu } from '@/utils/workflowStates';
import { isIgnoredTask } from '@/utils/issues';
import { useDragGesture } from '@/hooks/useDragGesture';
import type { ActiveBarDrag } from './DependencyArrows';
import CellMenu, { type CellMenuOption } from './CellMenu';
import { openDetailPanel } from './detailPanelStore';
import InfoTooltip from './InfoTooltip';
import NonWorkSpanOverlays from './NonWorkSpanOverlays';
import PriorityIcon from './PriorityIcon';
import SingleDatePicker from './SingleDatePicker';
import StatusIcon from './StatusIcon';
import { areGanttRowPropsEqual } from './ganttRowCompare';
import { toast, toastError } from './toastStore';

const DependencyCellPopover = lazy(() => import('./DependencyCellPopover'));

const INITIATIVE_STATUSES: InitiativeStatus[] = ['Proposed', 'Planned', 'Active', 'Completed', 'Canceled'];
const PRIORITY_LEVELS = [1, 2, 3, 4, 0] as const;

export interface GanttRowProps {
  row: GanttRowItem;
  today: Date;
  geometry: TimelineGeometry;
  visibleColumns: ColumnKey[];
  colWidths: ColumnWidths;
  stickyOffsets?: Partial<Record<ColumnKey, number>>;
  lastFrozenColumn?: ColumnKey | null;
  onRescheduleRow: (row: GanttRowItem, newDueDate: string) => Promise<unknown>;
  onRescheduleStartRow: (row: GanttRowItem, newStartDate: string | null) => Promise<unknown>;
  onRescheduleRangeRow: (row: GanttRowItem, newDueDate: string, newStartDate: string | null) => Promise<unknown>;
  /** Inline edit handlers for status, assignee, priority, and title (suppressed on read-only external rows) */
  rowInlineEdit: RowInlineEditHandlers;
  onOpenDetail?: ((row: GanttRowItem) => void) | undefined;
  showInlineMilestones?: boolean;
  onMilestoneMouseDown: (
    e: React.MouseEvent,
    milestone: ClassifiedMilestone & { dayOffset: number },
    allowDrag: boolean,
  ) => void;
  onMilestoneClick: (milestone: ClassifiedMilestone) => void;
  onMilestoneKeyReschedule: (milestone: ClassifiedMilestone, deltaDays: number) => void;
  activeMilestoneDrag?: { id: string; delta: number } | null;
  multiYear?: boolean;
  onConnectStart: (taskId: string, direction: 'blocks' | 'blockedBy', e: React.MouseEvent) => void;
  getAllKnownTasks?: () => Task[];
  projectTasks?: Task[] | undefined;
  taskByIdMap?: ReadonlyMap<string, Task> | undefined;
  getTaskByIdMap?: () => ReadonlyMap<string, Task> | undefined;
  onCreateRelationsByIdentifiers: (
    anchorTaskId: string,
    direction: 'blockedBy' | 'blocks',
    identifiers: string[],
  ) => Promise<{ added: string[]; failed: Array<{ id: string; reason: string }> }>;
  onRemoveRelation: (sourceTaskId: string, targetTaskId: string) => Promise<void>;
  isConnecting?: boolean;
  depViolation?: string[] | undefined; // list of blocker IDs whose schedule is violated
  onReorder: (draggedUuid: string, targetUuid: string, placeAfter: boolean) => void;
  isSorted?: boolean;
  isExternalReadOnly?: boolean;
  isHighlighted?: boolean;
  /** Whether this row is on the zero-float critical path (Critical Path mode ON) */
  isCritical?: boolean;
  /** Whether this row is dimmed by Critical Path mode (Critical Path mode ON and not critical) */
  isDimmedByCriticalPath?: boolean;
  connectHighlight?: 'valid' | 'cycle' | undefined;
  /** Nesting level under parent rows (0 = top level) */
  depth?: number;
  /** Number of sub-issue rows grouped under this task in the schedule */
  childCount?: number;
  /** Reserve the expand/collapse gutter, so rows line up whenever the schedule has any parent */
  showTreeGutter?: boolean;
  collapsed?: boolean;
  /** The chevron is shown but inert — every matching row is revealed while filtering */
  toggleLocked?: boolean;
  onToggleCollapse?: ((rowKey: string) => void) | undefined;
  /** Days off: shaded on the row and skipped by workday math for this task's assignee */
  daysOff?: DayOff[] | undefined;
  /** Reports rAF-coalesced live bar coordinates during edge/move drags for dependency arrow tracking */
  onBarDrag?: (drag: ActiveBarDrag | null) => void;
  /** Total row height in px, including 1px bottom border (defaults to ROW_HEIGHT) */
  rowHeight?: number;
  /** Task bar height in px (defaults to BAR_HEIGHT) */
  barHeight?: number;
  /** Vertical hit-pad for inline menu triggers in px (defaults to CELL_HIT_PAD) */
  cellHitPad?: number;
}

const REORDER_MIME = 'application/x-gantt-task';

const GanttRow = memo(function GanttRow({
  row,
  today,
  geometry,
  visibleColumns,
  colWidths,
  stickyOffsets,
  lastFrozenColumn,
  onRescheduleRow,
  onRescheduleStartRow,
  onRescheduleRangeRow,
  rowInlineEdit,
  onOpenDetail,
  showInlineMilestones = false,
  onMilestoneMouseDown,
  onMilestoneClick,
  onMilestoneKeyReschedule,
  activeMilestoneDrag,
  multiYear,
  onConnectStart,
  getAllKnownTasks,
  projectTasks: projectTasksProp,
  taskByIdMap,
  getTaskByIdMap,
  onCreateRelationsByIdentifiers,
  onRemoveRelation,
  isConnecting,
  depViolation,
  onReorder,
  isSorted = false,
  isExternalReadOnly = false,
  isHighlighted = false,
  isCritical = false,
  isDimmedByCriticalPath = false,
  connectHighlight,
  depth: depthProp,
  childCount: childCountProp,
  showTreeGutter = false,
  collapsed: collapsedProp,
  toggleLocked = false,
  onToggleCollapse,
  daysOff,
  onBarDrag,
  rowHeight = ROW_HEIGHT,
  barHeight = BAR_HEIGHT,
  cellHitPad = CELL_HIT_PAD,
}: GanttRowProps) {
  const item = row;

  const effectiveDepth = depthProp ?? item.depth;
  const effectiveChildCount = childCountProp ?? item.childCount;
  const effectiveCollapsed = collapsedProp ?? !item.isExpanded;
  const effectiveIsExpandable = item.isExpandable || effectiveChildCount > 0;
  const isIssueRow = item.kind === 'issue';
  const cellAttrId = isIssueRow ? item.id : item.rowKey;
  const accessibleName = isIssueRow ? item.id : item.title;

  const canDragDue = !isExternalReadOnly && !item.isUnscheduledExternal;
  const canDragStart = !isExternalReadOnly && !item.isUnscheduledExternal;
  const canConnect = isIssueRow && !isExternalReadOnly && !item.isExternal;
  const canInlineEdit = !isExternalReadOnly && !item.isUnscheduledExternal;
  const canEditDeps = isIssueRow && !isExternalReadOnly && !item.isExternal;

  const triggerReschedule = useCallback(
    (newDueDate: string) => onRescheduleRow(item, newDueDate),
    [onRescheduleRow, item],
  );

  const triggerRescheduleStart = useCallback(
    (newStartDate: string | null) => onRescheduleStartRow(item, newStartDate),
    [onRescheduleStartRow, item],
  );

  const triggerRescheduleRange = useCallback(
    (newDueDate: string, newStartDate: string | null) => onRescheduleRangeRow(item, newDueDate, newStartDate),
    [onRescheduleRangeRow, item],
  );

  const isDone = isTaskDone(item);
  const pCls = priorityClass(item.priorityVal);
  const hasDueDate = Boolean(item.due) && !item.isUnscheduled;
  const hasRealDue = hasDueDate && !item.isDuePlaceholder && !item.isUnscheduledExternal;
  const dueDate = useMemo(
    () => (item.due && !item.isUnscheduled ? parseIsoLocal(item.due) : null),
    [item.due, item.isUnscheduled],
  );
  const daysLeft = dueDate ? daysBetween(today, dueDate) : 0;
  const overdue = dueDate && !item.isDuePlaceholder ? daysLeft < 0 : false;

  const hasStartDate = !!item.startDate;
  const itemStartDate = useMemo(() => (item.startDate ? parseIsoLocal(item.startDate) : null), [item.startDate]);
  const canEditDuration = canDragDue && !item.isUnscheduledExternal;

  const includeYear = multiYear || geometry.chartStart.getFullYear() !== today.getFullYear();
  const todayYear = today.getFullYear();
  const formatCompactDateObj = (d: Date) =>
    formatDateCompact(formatIsoDate(d), includeYear || d.getFullYear() !== todayYear);
  const formatCompactIso = (iso: string) => {
    const d = parseIsoLocal(iso);
    return formatDateCompact(iso, includeYear || d.getFullYear() !== todayYear);
  };

  // Company-wide days off plus this assignee's own: what an issue bar move or duration math skips over
  const calendar = useMemo(
    () => (isIssueRow && daysOff && daysOff.length > 0 ? calendarFor(daysOff, item.assignee) : undefined),
    [isIssueRow, daysOff, item.assignee],
  );
  const workdays = useMemo(
    () =>
      itemStartDate && dueDate && hasRealDue
        ? isIssueRow
          ? countWorkdaysInclusive(itemStartDate, dueDate, calendar)
          : daysBetween(itemStartDate, dueDate) + 1
        : null,
    [itemStartDate, dueDate, hasRealDue, isIssueRow, calendar],
  );
  const depViolationSet = useMemo(
    () => (depViolation && depViolation.length > 0 ? new Set(depViolation) : null),
    [depViolation],
  );

  // What the bar's colour says: how this item is tracking, not how important it is
  const barState = useMemo(() => scheduleState(item, today), [item, today]);

  // Drag state — due date (right edge)
  const [dragDelta, setDragDelta] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const dragRef = useRef<{ startX: number } | null>(null);

  // Drag state — start date (left edge)
  const [startDragDelta, setStartDragDelta] = useState(0);
  const [isDraggingStart, setIsDraggingStart] = useState(false);
  const startDragRef = useRef<{ startX: number } | null>(null);

  // Drag state — whole bar (move both dates)
  const [moveDelta, setMoveDelta] = useState(0);
  const [isMoving, setIsMoving] = useState(false);
  const moveRef = useRef<{ startX: number } | null>(null);
  const didDragRef = useRef(false);
  const startDragGesture = useDragGesture();
  const dragRafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (dragRafRef.current !== null) {
        cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
    };
  }, []);

  const isAnyDrag = isDragging || isDraggingStart || isMoving;

  // Inline cell editing: status/assignee/dependency dropdowns (portaled menus), title rename, duration edit
  const [menu, setMenu] = useState<'status' | 'assignee' | 'priority' | 'blockedBy' | 'blocks' | null>(null);
  const [menuErrors, setMenuErrors] = useState<{ status: string; assignee: string }>({ status: '', assignee: '' });
  const menuLoadIdRef = useRef({ status: 0, assignee: 0 });
  const [teamStates, setTeamStates] = useState<WorkflowState[] | null>(null);
  const [projectStatuses, setProjectStatuses] = useState<ProjectStatus[] | null>(null);
  const [teamUsers, setTeamUsers] = useState<AssignableUser[] | null>(null);
  const statusAnchorRef = useRef<HTMLDivElement>(null);
  const issueStatusAnchorRef = useRef<HTMLButtonElement>(null);
  const assigneeAnchorRef = useRef<HTMLDivElement>(null);
  const priorityAnchorRef = useRef<HTMLDivElement>(null);
  const blockedByAnchorRef = useRef<HTMLDivElement>(null);
  const blocksAnchorRef = useRef<HTMLDivElement>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const rowRef = useRef<HTMLTableRowElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const titleDoneRef = useRef(false);
  const isEditingTitle = editingTitle && canInlineEdit;

  const [editingDuration, setEditingDuration] = useState(false);
  const [durationDraft, setDurationDraft] = useState('');
  const durationInputRef = useRef<HTMLInputElement>(null);
  const durationButtonRef = useRef<HTMLButtonElement>(null);
  const durationDoneRef = useRef(false);
  const isEditingDuration = editingDuration && canEditDuration && !item.isUnscheduledExternal;

  useEffect(() => {
    if (!isEditingTitle) return;
    titleInputRef.current?.focus();
    titleInputRef.current?.select();
  }, [isEditingTitle]);

  useEffect(() => {
    if (!isEditingDuration) return;
    durationInputRef.current?.focus();
    durationInputRef.current?.select();
  }, [isEditingDuration]);

  const toggleMenu = (kind: 'status' | 'assignee') => {
    if (!canInlineEdit) return;
    if (menu === kind) {
      setMenu(null);
      return;
    }
    setMenu(kind);
    const loadId = ++menuLoadIdRef.current[kind];
    setMenuErrors((prev) => ({ ...prev, [kind]: '' }));
    const fail = (label: string) => (e: unknown) => {
      // A newer load for the same menu supersedes this one
      if (menuLoadIdRef.current[kind] !== loadId) return;
      setMenuErrors((prev) => ({ ...prev, [kind]: `Failed to load ${label}: ${(e as Error).message}` }));
    };
    if (kind === 'status') {
      if (item.kind === 'issue' && !teamStates) {
        rowInlineEdit.loadWorkflowStates(item.teamId).then(setTeamStates).catch(fail('statuses'));
      } else if (item.kind === 'project' && !projectStatuses) {
        rowInlineEdit.loadProjectStatuses().then(setProjectStatuses).catch(fail('statuses'));
      }
    }
    if (kind === 'assignee' && !teamUsers) {
      const teamIdForUsers = item.kind === 'issue' ? item.teamId : '';
      rowInlineEdit.loadAssignableUsers(teamIdForUsers).then(setTeamUsers).catch(fail('users'));
    }
  };

  const toggleDepMenu = (kind: 'blockedBy' | 'blocks') => {
    if (!canEditDeps) return;
    setMenu((prev) => (prev === kind ? null : kind));
  };

  const statusMenuOptions = useMemo<CellMenuOption[]>(() => {
    if (item.kind === 'initiative') {
      return INITIATIVE_STATUSES.map((st) => {
        const normType = normalizeInitiativeStatusType(st);
        return {
          value: st,
          label: st,
          icon: <StatusIcon type={normType} color={statusDotColorFor(normType)} size={14} />,
        };
      });
    }
    if (item.kind === 'project') {
      return (projectStatuses ?? [])
        .slice()
        .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
        .map((s) => {
          const normType = normalizeProjectStatusType(s.type);
          return {
            value: s.id,
            label: s.name,
            icon: <StatusIcon type={normType} color={s.color || statusDotColorFor(normType)} size={14} />,
          };
        });
    }
    return sortWorkflowStatesForMenu(teamStates ?? []).map((s) => ({
      value: s.id,
      label: s.name,
      icon: <StatusIcon type={s.type} color={statusDotColorFor(s.type)} size={14} />,
    }));
  }, [item.kind, teamStates, projectStatuses]);

  const activeStatusId =
    item.kind === 'initiative'
      ? item.status
      : item.kind === 'project'
        ? (item.statusId ?? projectStatuses?.find((s) => s.name.toLowerCase() === item.status.toLowerCase())?.id ?? '')
        : teamStates
          ? (findWorkflowStateForTask(item, teamStates)?.id ?? '')
          : '';

  const statusLoading =
    item.kind === 'initiative'
      ? false
      : item.kind === 'project'
        ? !projectStatuses && !menuErrors.status
        : !teamStates && !menuErrors.status;

  const renderStatusMenu = (anchorRef: React.RefObject<HTMLElement | null>) =>
    canInlineEdit && menu === 'status' ? (
      <CellMenu
        anchorRef={anchorRef}
        options={statusMenuOptions}
        value={activeStatusId}
        loading={statusLoading}
        error={menuErrors.status}
        emptyMessage="No workflow states"
        ariaLabel={`Status for ${accessibleName}`}
        onClose={() => {
          setMenu(null);
        }}
        onSelect={(val) => {
          if (item.kind === 'initiative') {
            const st = INITIATIVE_STATUSES.find((s) => s === val);
            if (st) void rowInlineEdit.setStatus(item, st);
            return;
          }
          if (item.kind === 'project') {
            const ps = projectStatuses?.find((s) => s.id === val);
            if (ps) void rowInlineEdit.setStatus(item, ps);
            return;
          }
          const state = teamStates?.find((st) => st.id === val);
          if (state) void rowInlineEdit.setStatus(item, state);
        }}
      />
    ) : null;

  const assigneeMenuOptions = useMemo<CellMenuOption[]>(
    () => [
      { value: '', label: 'Unassigned', icon: <Avatar name="Unassigned" size="sm" /> },
      ...(teamUsers ?? []).map((u) => ({
        value: u.id,
        label: u.name,
        keywords: u.displayName,
        icon: <Avatar name={u.name} size="sm" />,
      })),
    ],
    [teamUsers],
  );
  const activeAssigneeId =
    item.assigneeId ?? (teamUsers?.find((u) => u.name === item.assignee && item.assignee !== 'Unassigned')?.id || '');

  const triggerOpenDetail = useCallback(() => {
    if (onOpenDetail) onOpenDetail(item);
    else if (isIssueRow) openDetailPanel({ ...item });
  }, [onOpenDetail, item, isIssueRow]);

  const startTitleEdit = () => {
    if (!canInlineEdit) return;
    setMenu(null);
    titleDoneRef.current = false;
    setTitleDraft(item.title);
    setEditingTitle(true);
  };

  const finishTitleEdit = (save: boolean, restoreFocus = false) => {
    if (titleDoneRef.current) return;
    titleDoneRef.current = true;
    setEditingTitle(false);
    if (restoreFocus) {
      requestAnimationFrame(() => rowRef.current?.focus());
    }
    const next = titleDraft.trim();
    if (save && next && next !== item.title) {
      void rowInlineEdit.renameRow(item, next);
    }
  };

  const startDurationEdit = () => {
    if (!canEditDuration) return;
    setMenu(null);
    durationDoneRef.current = false;
    setDurationDraft(hasDueDate && !item.isDuePlaceholder && workdays !== null ? String(workdays) : '');
    setEditingDuration(true);
  };

  const durationUnit = isIssueRow ? 'workday' : 'day';

  const finishDurationEdit = (save: boolean, restoreFocus = false) => {
    if (durationDoneRef.current) return;
    durationDoneRef.current = true;
    setEditingDuration(false);
    if (restoreFocus) {
      requestAnimationFrame(() => durationButtonRef.current?.focus());
    }
    if (!save) return;
    const raw = durationDraft.trim().replace(/d$/i, '').trim();
    if (!/^\d+$/.test(raw)) return;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1) return;
    if (n > MAX_DURATION_WORKDAYS) {
      toastError(`Duration cannot exceed ${MAX_DURATION_WORKDAYS} ${durationUnit}s`);
      return;
    }
    // 1. Has startDate -> anchor startDate, compute nextDue forward
    if (itemStartDate) {
      if (hasDueDate && workdays !== null && n === workdays && !item.isDueImplicit) return;
      const nextDueDate = isIssueRow ? addWorkdaysInclusive(itemStartDate, n, calendar) : addDays(itemStartDate, n - 1);
      const nextDue = formatIsoDate(nextDueDate);
      if (!hasDueDate || nextDue !== item.due || item.isDueImplicit || item.isDuePlaceholder) {
        void triggerReschedule(nextDue);
      }
      return;
    }

    // 2. Only due (no startDate, real due present) -> anchor dueDate, compute nextStart backward
    if (hasRealDue && dueDate) {
      const nextStartDate = isIssueRow ? subtractWorkdaysInclusive(dueDate, n, calendar) : addDays(dueDate, -(n - 1));
      const nextStart = formatIsoDate(nextStartDate);
      if (item.isDueImplicit) {
        void triggerRescheduleRange(item.due, nextStart);
      } else {
        void triggerRescheduleStart(nextStart);
      }
      return;
    }

    // 3. Unscheduled (no startDate and no real due)
    if (isIssueRow) {
      const map = taskByIdMap ?? getTaskByIdMap?.();
      let maxBlockerDue = '';
      if (map && item.blockedBy.length > 0) {
        for (const blockerId of item.blockedBy) {
          const b = map.get(blockerId);
          if (!b || isTaskDone(b) || isIgnoredTask(b) || b.isUnscheduled || b.isUnscheduledExternal || !b.due) continue;
          if (!maxBlockerDue || b.due > maxBlockerDue) {
            maxBlockerDue = b.due;
          }
        }
      }
      const rawStart = maxBlockerDue ? addDays(parseIsoLocal(maxBlockerDue), 1) : today;
      const nextStartDate = snapToWorkday(rawStart, 1, calendar);
      const nextDueDate = addWorkdaysInclusive(nextStartDate, n, calendar);
      void triggerRescheduleRange(formatIsoDate(nextDueDate), formatIsoDate(nextStartDate));
      return;
    }

    const nextStartDate = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const nextDueDate = addDays(nextStartDate, n - 1);
    void triggerRescheduleRange(formatIsoDate(nextDueDate), formatIsoDate(nextStartDate));
  };

  // Row reorder drag state (HTML5 DnD, initiated from the grip handle only)
  const [rowDragEnabled, setRowDragEnabled] = useState(false);
  const [isRowDragging, setIsRowDragging] = useState(false);
  const [dropPosition, setDropPosition] = useState<'above' | 'below' | null>(null);

  // Bar position & drag preview — single pure computation shared with ChartLayout and rAF arrow tracking
  const dragMode = isDragging ? 'due' : isDraggingStart ? 'start' : isMoving ? 'move' : 'none';
  const barDisplay = resolveBarDrag({
    row: item,
    geometry,
    today,
    calendar,
    dragDelta,
    startDragDelta,
    moveDelta,
    mode: dragMode,
    includeYear,
  });
  const displayBarLeft = barDisplay.left;
  const displayBarWidth = barDisplay.width;
  const barLabel = barDisplay.label;
  const barIsNarrow = barDisplay.isNarrow;

  // Base start date for start-edge commit on mouseup and keyboard nudging
  const barStartBaseDate = useMemo(
    () =>
      resolveBarStartBaseDate({
        startDate: itemStartDate,
        dueDate,
        isDone,
        overdue,
        today,
      }),
    [itemStartDate, dueDate, isDone, overdue, today],
  );

  const computeDraggedRange = useCallback(
    (
      dDelta: number,
      sDelta: number,
      mDelta: number,
      mode: 'due' | 'start' | 'move',
    ): { barLeft: number; barRight: number } => {
      const resolved = resolveBarDrag({
        row: item,
        geometry,
        today,
        calendar,
        dragDelta: dDelta,
        startDragDelta: sDelta,
        moveDelta: mDelta,
        mode,
        includeYear,
      });
      return { barLeft: resolved.left, barRight: resolved.visualRight };
    },
    [item, geometry, today, calendar, includeYear],
  );

  const scheduleBarDragReport = useCallback(
    (dDelta: number, sDelta: number, mDelta: number, mode: 'due' | 'start' | 'move') => {
      if (!onBarDrag) return;
      if (dragRafRef.current !== null) cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = requestAnimationFrame(() => {
        dragRafRef.current = null;
        const range = computeDraggedRange(dDelta, sDelta, mDelta, mode);
        onBarDrag({ rowKey: item.rowKey, id: item.id, ...range });
      });
    },
    [onBarDrag, computeDraggedRange, item.rowKey, item.id],
  );

  const clearBarDragReport = useCallback(() => {
    if (dragRafRef.current !== null) {
      cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
    onBarDrag?.(null);
  }, [onBarDrag]);

  // Due date drag (right edge)
  const handleDragStart = useCallback(
    (e: React.MouseEvent) => {
      if (!dueDate) return;
      e.preventDefault();
      e.stopPropagation();
      dragRef.current = { startX: e.clientX };
      setIsDragging(true);

      const resetState = () => {
        setIsDragging(false);
        dragRef.current = null;
        setDragDelta(0);
        clearBarDragReport();
      };

      startDragGesture({
        cursor: 'col-resize',
        onMove: (ev) => {
          if (!dragRef.current) return;
          const delta = ev.clientX - dragRef.current.startX;
          setDragDelta(delta);
          scheduleBarDragReport(delta, 0, 0, 'due');
        },
        onCancel: resetState,
        onEnd: (ev) => {
          const delta = dragRef.current ? ev.clientX - dragRef.current.startX : 0;
          const days = geometry.dayDeltaForPixels(delta);

          // Reset all drag state BEFORE the mutation to avoid double-applying the delta
          resetState();

          if (days !== 0) {
            const nd = new Date(dueDate);
            nd.setDate(nd.getDate() + days);
            const nextDue = formatIsoDate(nd);
            if (item.startDate && nextDue < item.startDate) return;
            void triggerReschedule(nextDue);
          }
        },
      });
    },
    [geometry, dueDate, triggerReschedule, item.startDate, scheduleBarDragReport, clearBarDragReport, startDragGesture],
  );

  // Start date drag (left edge)
  const handleStartDragStart = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      startDragRef.current = { startX: e.clientX };
      setIsDraggingStart(true);

      const resetState = () => {
        setIsDraggingStart(false);
        startDragRef.current = null;
        setStartDragDelta(0);
        clearBarDragReport();
      };

      startDragGesture({
        cursor: 'col-resize',
        onMove: (ev) => {
          if (!startDragRef.current) return;
          const delta = ev.clientX - startDragRef.current.startX;
          setStartDragDelta(delta);
          scheduleBarDragReport(0, delta, 0, 'start');
        },
        onCancel: resetState,
        onEnd: (ev) => {
          const delta = startDragRef.current ? ev.clientX - startDragRef.current.startX : 0;
          const days = geometry.dayDeltaForPixels(delta);

          // Reset all drag state BEFORE the mutation
          resetState();

          if (days !== 0) {
            const nd = new Date(barStartBaseDate);
            nd.setDate(nd.getDate() + days);
            const nextStart = formatIsoDate(nd);
            if (item.due && nextStart > item.due) return;
            void triggerRescheduleStart(nextStart);
          }
        },
      });
    },
    [
      geometry,
      barStartBaseDate,
      triggerRescheduleStart,
      item.due,
      scheduleBarDragReport,
      clearBarDragReport,
      startDragGesture,
    ],
  );

  // Whole bar move (shift both start and due dates while preserving workday duration)
  const handleMoveStart = useCallback(
    (e: React.MouseEvent) => {
      if (!dueDate) return;
      e.preventDefault();
      e.stopPropagation();
      moveRef.current = { startX: e.clientX };
      didDragRef.current = false;
      setIsMoving(true);

      const resetState = () => {
        setIsMoving(false);
        moveRef.current = null;
        setMoveDelta(0);
        clearBarDragReport();
      };

      startDragGesture({
        cursor: 'grabbing',
        onMove: (ev) => {
          if (!moveRef.current) return;
          const delta = ev.clientX - moveRef.current.startX;
          if (Math.abs(delta) > 3) didDragRef.current = true;
          setMoveDelta(delta);
          scheduleBarDragReport(0, 0, delta, 'move');
        },
        onCancel: resetState,
        onEnd: (ev) => {
          const delta = moveRef.current ? ev.clientX - moveRef.current.startX : 0;
          const days = geometry.dayDeltaForPixels(delta);

          // Reset all drag state BEFORE mutations
          resetState();

          if (days !== 0) {
            const moved = isIssueRow
              ? moveTaskDatesPreservingWorkdays(barStartBaseDate, dueDate, days, calendar)
              : { start: addDays(barStartBaseDate, days), due: addDays(dueDate, days) };
            const nextDue = formatIsoDate(moved.due);
            const nextStart = formatIsoDate(moved.start);
            if (nextDue !== item.due || nextStart !== item.startDate || item.isDueImplicit) {
              void triggerRescheduleRange(nextDue, nextStart);
            }
          }
        },
      });
    },
    [
      geometry,
      dueDate,
      barStartBaseDate,
      isIssueRow,
      calendar,
      triggerRescheduleRange,
      item.due,
      item.startDate,
      item.isDueImplicit,
      scheduleBarDragReport,
      clearBarDragReport,
      startDragGesture,
    ],
  );

  // CSS background grid style (eliminates per-day DOM nodes)
  const timelineBackgroundStyle = useMemo(() => geometry.gridBackgroundStyle(), [geometry]);

  // Days off shading: spans positioned over the grid (issues only for personal days off; company-wide for all)
  const nonWorkSpans = useMemo(
    () =>
      daysOff
        ? buildNonWorkSpans(daysOff, isIssueRow ? item.assignee : '', geometry.chartStart, geometry.totalDays)
        : [],
    [daysOff, isIssueRow, item.assignee, geometry.chartStart, geometry.totalDays],
  );

  // Inline project milestones (only when enabled on project rows)
  const inlineMilestones = useMemo(() => {
    if (!showInlineMilestones || item.kind !== 'project' || !item.milestones || item.milestones.length === 0) {
      return [];
    }
    const projectTasks = projectTasksProp ?? [];
    const { scheduled } = classifyMilestones({
      milestones: item.milestones,
      tasks: projectTasks,
      projectTargetDate: item.due || null,
      today,
    });
    return scheduled
      .map((m) => ({ ...m, dayOffset: geometry.dayOffsetForDate(m.effectiveTargetDate) }))
      .filter((m) => geometry.isDayOffsetInRange(m.dayOffset));
  }, [showInlineMilestones, item.kind, item.milestones, item.due, projectTasksProp, today, geometry]);

  const inlineMilestoneLanes = useMemo(
    () =>
      inlineMilestones.length > 0
        ? assignMilestoneLanes(inlineMilestones, geometry.dayWidth, geometry.timelineWidth)
        : new Map<string, 0 | 1>(),
    [inlineMilestones, geometry],
  );

  // At week/month scale a whole cell spans many days, so mark today with a thin line instead
  const todayMarker = geometry.todayRect(today);

  const progressWidth = item.totalChildren > 0 ? `${item.progress}%` : undefined;
  const statusDotColor = statusDotColorFor(item.statusType);

  const showsColumn = (key: ColumnKey) => visibleColumns.includes(key);

  /** Status dot in the Issue/Title cell when the status column is hidden */
  const renderIssueStatusDot = () => {
    if (!canInlineEdit) {
      return (
        <span
          data-status-bubble={cellAttrId}
          className="w-4 h-4 flex items-center justify-center shrink-0"
          title={item.isExternal ? `${item.status} · ${item.projectName || 'External'} (read-only)` : item.status}
        >
          <StatusIcon type={item.statusType} color={statusDotColor} size={14} />
        </span>
      );
    }
    return (
      <button
        ref={issueStatusAnchorRef}
        type="button"
        data-status-bubble={cellAttrId}
        aria-haspopup="listbox"
        aria-expanded={menu === 'status'}
        aria-label={`Change status, currently ${item.status}`}
        title={`${item.status} — click to change`}
        onClick={(e) => {
          e.stopPropagation();
          toggleMenu('status');
        }}
        onMouseDown={(e) => {
          e.stopPropagation();
        }}
        className="group/status w-6 h-6 -m-1 flex items-center justify-center rounded shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span className="transition-transform group-hover/status:scale-110 flex items-center justify-center">
          <StatusIcon type={item.statusType} color={statusDotColor} size={14} />
        </span>
      </button>
    );
  };

  const dueColor = !hasRealDue
    ? 'var(--color-text-muted)'
    : isDone
      ? 'var(--color-text-primary)'
      : 'var(--color-text-secondary)';

  const renderIdCell = () => {
    if (!isIssueRow) return null;

    return isSafeUrl(item.url) ? (
      <a
        href={item.url}
        target="_blank"
        rel="noopener noreferrer"
        className={`font-mono text-[11px] tracking-[0.03em] hover:text-accent hover:underline shrink-0 ${isDone ? 'text-text-primary' : 'text-text-muted'}`}
        onClick={(e) => {
          e.stopPropagation();
        }}
      >
        {item.id}
      </a>
    ) : (
      <span
        className={`font-mono text-[11px] tracking-[0.03em] shrink-0 ${isDone ? 'text-text-primary' : 'text-text-muted'}`}
      >
        {item.id}
      </span>
    );
  };

  /** Spinner while loading children, chevron for expandable rows, empty space otherwise */
  const treeGutter = item.isLoadingChildren ? (
    <span
      data-loading-children={item.rowKey}
      className="w-[18px] h-[18px] -ml-0.5 shrink-0 flex items-center justify-center text-accent"
      aria-label={`Loading children of ${item.title}`}
      title="Loading…"
    >
      <span className="w-3 h-3 border-[1.5px] border-border-secondary border-t-accent rounded-full animate-spin" />
    </span>
  ) : effectiveIsExpandable ? (
    <button
      type="button"
      data-collapse-toggle={item.rowKey}
      aria-expanded={!effectiveCollapsed}
      aria-label={`${effectiveCollapsed ? 'Expand' : 'Collapse'}${effectiveChildCount > 0 ? ` ${effectiveChildCount}` : ''} ${item.kind === 'initiative' ? (effectiveChildCount === 1 ? 'child' : 'children') : item.kind === 'project' ? (effectiveChildCount === 1 ? 'issue' : 'issues') : effectiveChildCount === 1 ? 'sub-issue' : 'sub-issues'} of ${accessibleName}`}
      title={
        toggleLocked
          ? item.kind === 'issue'
            ? 'Sub-issues stay expanded while filtering'
            : 'Matching items stay expanded while filtering'
          : `${effectiveCollapsed ? 'Expand' : 'Collapse'}${effectiveChildCount > 0 ? ` ${effectiveChildCount}` : ''}`
      }
      disabled={toggleLocked}
      onClick={(e) => {
        e.stopPropagation();
        onToggleCollapse?.(item.rowKey);
      }}
      onMouseDown={(e) => {
        e.stopPropagation();
      }}
      className="w-6 h-6 -ml-0.5 -mr-1.5 shrink-0 flex items-center justify-center rounded text-text-muted hover:text-text-primary hover:bg-bg-hover disabled:opacity-50 disabled:cursor-default disabled:hover:bg-transparent cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <ChevronRight
        size={12}
        strokeWidth={1.5}
        className="transition-transform duration-150"
        style={{ transform: effectiveCollapsed ? 'rotate(0deg)' : 'rotate(90deg)' }}
        aria-hidden="true"
      />
    </button>
  ) : (
    <span className="w-[18px] shrink-0 -ml-0.5" aria-hidden="true" />
  );

  const titleSizeCls = rowHeight >= 40 ? 'text-[13px] leading-snug' : 'text-[12.5px] leading-snug';

  const reorderGrip = (
    <span
      data-reorder-grip={cellAttrId}
      data-disabled={isSorted ? 'true' : undefined}
      className={`absolute left-[2px] top-1/2 -translate-y-1/2 z-[1] text-text-muted transition-opacity ${
        isSorted
          ? 'opacity-30 cursor-not-allowed'
          : `opacity-0 group-hover:opacity-60 hover:!opacity-100 ${isRowDragging ? 'cursor-grabbing' : 'cursor-grab'}`
      }`}
      onMouseDown={
        isSorted
          ? (e) => {
              e.stopPropagation();
            }
          : () => {
              setRowDragEnabled(true);
            }
      }
      onMouseUp={
        isSorted
          ? undefined
          : () => {
              setRowDragEnabled(false);
            }
      }
      onClick={
        isSorted
          ? (e) => {
              e.stopPropagation();
              toast('Clear active sort to reorder rows manually', 'info');
            }
          : undefined
      }
      title={isSorted ? 'Clear active sort to reorder rows manually' : 'Drag to reorder (Alt+↑/↓)'}
      aria-hidden="true"
    >
      <svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor">
        <circle cx="3" cy="2.5" r="1.2" />
        <circle cx="7" cy="2.5" r="1.2" />
        <circle cx="3" cy="7" r="1.2" />
        <circle cx="7" cy="7" r="1.2" />
        <circle cx="3" cy="11.5" r="1.2" />
        <circle cx="7" cy="11.5" r="1.2" />
      </svg>
    </span>
  );

  function renderCell(key: ColumnKey) {
    switch (key) {
      case 'task': {
        const indent = computeTaskIndent(effectiveDepth);
        return (
          <div className="flex items-center gap-2 min-w-0">
            <div
              className="min-w-0 flex-1 flex items-center gap-1"
              style={indent > 0 ? { paddingLeft: indent } : undefined}
              data-task-indent={effectiveDepth}
            >
              {showTreeGutter && treeGutter}
              <div className="min-w-0 flex-1 flex items-center gap-1.5">
                {/* Dependency violation warning steps aside while renaming to give the input room. */}
                {!isEditingTitle &&
                  depViolation &&
                  depViolation.length > 0 &&
                  (() => {
                    const depViolationMsg = `Starts before ${depViolation.length === 1 ? `${depViolation[0] ?? ''} is` : `${depViolation.join(', ')} are`} due — dependency may be violated`;
                    return (
                      <span
                        role="img"
                        aria-label={depViolationMsg}
                        className="inline-flex items-center gap-0.5 shrink-0 cursor-help text-high"
                        title={depViolationMsg}
                      >
                        <svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                          <path d="M8.893 1.5c-.183-.31-.52-.5-.887-.5s-.703.19-.886.5L.138 13.499a.98.98 0 00.016 1.001c.184.31.524.5.893.5h13.906c.37 0 .709-.19.893-.5a.98.98 0 00.016-1.001L8.893 1.5zM8 5c.535 0 .954.462.9.995l-.35 3.507a.552.552 0 01-1.1 0L7.1 5.995A.905.905 0 018 5zm.002 6.5a.75.75 0 110 1.5.75.75 0 010-1.5z" />
                        </svg>
                      </span>
                    );
                  })()}
                {isEditingTitle ? (
                  <input
                    ref={titleInputRef}
                    type="text"
                    data-inline-edit="title"
                    aria-label={`Rename ${item.kind}`}
                    value={titleDraft}
                    onChange={(e) => {
                      setTitleDraft(e.target.value);
                    }}
                    onBlur={() => {
                      finishTitleEdit(true);
                    }}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        finishTitleEdit(true, true);
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        finishTitleEdit(false, true);
                      }
                    }}
                    onMouseDown={(e) => {
                      e.stopPropagation();
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                    }}
                    className={`min-w-0 flex-auto -my-0.5 px-1 py-0.5 rounded bg-bg-primary border border-accent ${titleSizeCls} font-medium text-text-primary outline-none`}
                  />
                ) : (
                  <>
                    <button
                      type="button"
                      data-task-title={cellAttrId}
                      aria-label={`View details for ${item.title}`}
                      title={`${item.title} — click to view details`}
                      style={{ paddingBlock: cellHitPad, marginBlock: -cellHitPad }}
                      onMouseDown={(e) => {
                        e.stopPropagation();
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        triggerOpenDetail();
                      }}
                      className={`min-w-0 text-left cursor-pointer hover:underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded ${titleSizeCls} font-medium truncate ${isDimmedByCriticalPath ? 'text-text-secondary' : 'text-text-primary'} ${isDone ? 'line-through' : ''}`}
                    >
                      {item.title}
                    </button>
                    {canInlineEdit && (
                      <button
                        type="button"
                        data-rename-title={cellAttrId}
                        aria-label={`Rename ${accessibleName}`}
                        title="Rename (F2)"
                        onMouseDown={(e) => {
                          e.stopPropagation();
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          startTitleEdit();
                        }}
                        className="w-6 h-6 -m-0.5 shrink-0 flex items-center justify-center rounded text-text-muted opacity-0 group-hover:opacity-60 hover:!opacity-100 focus-visible:opacity-100 hover:text-text-primary hover:bg-bg-hover cursor-pointer transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        <svg
                          width="11"
                          height="11"
                          viewBox="0 0 16 16"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M11.5 2.5a1.4 1.4 0 0 1 2 2L5 13l-3 1 1-3 8.5-8.5z" />
                        </svg>
                      </button>
                    )}
                  </>
                )}
                {/* Keep status dropdown reachable when the status column is hidden, stepping aside during rename */}
                {!showsColumn('status') && !isEditingTitle && (
                  <span className="ml-auto flex items-center shrink-0">
                    {renderIssueStatusDot()}
                    {renderStatusMenu(issueStatusAnchorRef)}
                  </span>
                )}
              </div>
            </div>
          </div>
        );
      }

      case 'assignee':
        if (!canInlineEdit) {
          return (
            <div className="flex items-center gap-2 min-w-0" title={item.assignee}>
              <Avatar name={item.assignee} size="sm" />
              <span className="text-[11.5px] text-text-secondary truncate">{item.assignee}</span>
            </div>
          );
        }
        return (
          <div ref={assigneeAnchorRef} data-assignee-cell={cellAttrId} className="flex items-center min-w-0">
            <button
              type="button"
              aria-haspopup="listbox"
              aria-expanded={menu === 'assignee'}
              aria-label={`Change assignee, currently ${item.assignee}`}
              title={`${item.assignee} — click to change`}
              style={{ paddingBlock: cellHitPad, marginBlock: -cellHitPad }}
              onMouseDown={(e) => {
                e.stopPropagation();
              }}
              onClick={(e) => {
                e.stopPropagation();
                toggleMenu('assignee');
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
              }}
              className={`w-full flex items-center gap-2 text-[11.5px] min-w-0 text-left cursor-pointer outline-none hover:text-text-primary focus-visible:ring-2 focus-visible:ring-accent rounded ${isDone ? 'text-text-primary' : 'text-text-secondary'}`}
            >
              <Avatar name={item.assignee} size="sm" as="span" omitTitle />
              <span className="truncate">{item.assignee}</span>
            </button>
            {menu === 'assignee' && (
              <CellMenu
                anchorRef={assigneeAnchorRef}
                options={assigneeMenuOptions}
                value={activeAssigneeId}
                searchable
                searchPlaceholder="Search people…"
                emptyMessage="No matching people"
                loading={!teamUsers && !menuErrors.assignee}
                error={menuErrors.assignee}
                ariaLabel={`Assignee for ${accessibleName}`}
                onClose={() => {
                  setMenu(null);
                }}
                onSelect={(id) => {
                  const user = id ? (teamUsers?.find((u) => u.id === id) ?? null) : null;
                  if (id && !user) return;
                  void rowInlineEdit.setAssignee(item, user);
                }}
              />
            )}
          </div>
        );

      case 'status': {
        const healthDotClass =
          item.kind === 'initiative'
            ? item.health === 'onTrack'
              ? 'bg-success'
              : item.health === 'atRisk'
                ? 'bg-medium'
                : item.health === 'offTrack'
                  ? 'bg-urgent'
                  : null
            : null;
        const healthTitle =
          item.health === 'onTrack'
            ? 'On track'
            : item.health === 'atRisk'
              ? 'At risk'
              : item.health === 'offTrack'
                ? 'Off track'
                : undefined;
        const healthDotEl = healthDotClass ? (
          <span
            data-health-dot={item.health}
            className={`w-2 h-2 rounded-full shrink-0 ml-auto ${healthDotClass}`}
            title={healthTitle}
            aria-label={healthTitle}
          />
        ) : null;
        if (!canInlineEdit) {
          return (
            <div className="flex items-center gap-2 min-w-0">
              <span
                data-status-bubble={cellAttrId}
                className="w-4 h-4 flex items-center justify-center shrink-0"
                title={item.isExternal ? `${item.status} · ${item.projectName || 'External'} (read-only)` : item.status}
              >
                <StatusIcon type={item.statusType} color={statusDotColor} size={14} />
              </span>
              <span className="text-[11.5px] text-text-secondary truncate" title={item.status}>
                {item.status}
              </span>
              {healthDotEl}
            </div>
          );
        }
        return (
          <div ref={statusAnchorRef} data-status-cell={cellAttrId} className="flex items-center min-w-0">
            <button
              type="button"
              data-status-bubble={cellAttrId}
              aria-haspopup="listbox"
              aria-expanded={menu === 'status'}
              aria-label={`Change status, currently ${item.status}`}
              title={`${item.status} — click to change`}
              style={{ paddingBlock: cellHitPad, marginBlock: -cellHitPad }}
              onMouseDown={(e) => {
                e.stopPropagation();
              }}
              onClick={(e) => {
                e.stopPropagation();
                toggleMenu('status');
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
              }}
              className="group/status w-full flex items-center gap-2 min-w-0 text-left cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
            >
              <span className="w-5 h-5 -m-0.5 flex items-center justify-center rounded shrink-0">
                <span className="transition-transform group-hover/status:scale-110 flex items-center justify-center">
                  <StatusIcon type={item.statusType} color={statusDotColor} size={14} />
                </span>
              </span>
              <span
                className={`text-[11.5px] truncate group-hover/status:text-text-primary ${isDone ? 'text-text-primary' : 'text-text-secondary'}`}
              >
                {item.status}
              </span>
              {healthDotEl}
            </button>
            {renderStatusMenu(statusAnchorRef)}
          </div>
        );
      }

      case 'start': {
        const formattedStart = item.startDate ? formatCompactIso(item.startDate) : '';
        const startTitle = hasStartDate ? formattedStart : 'No start date — the bar starts on its due date';
        const implicitStartTooltip = item.isStartImplicit
          ? isIssueRow
            ? "Estimated from the parent project's dates because this issue has no explicit start date in Linear."
            : 'Estimated from child dates because no explicit start date is set in Linear.'
          : undefined;
        const startLabel = hasStartDate ? (
          item.isStartImplicit ? (
            <span className="italic">~{formattedStart}</span>
          ) : (
            formattedStart
          )
        ) : (
          <span className={isDone ? 'text-text-primary' : 'text-text-muted'}>—</span>
        );
        if (canDragStart) {
          return (
            <SingleDatePicker
              taskId={cellAttrId}
              kind="start"
              value={item.startDate}
              title={startTitle}
              tooltip={implicitStartTooltip}
              color={isDone ? 'var(--color-text-primary)' : undefined}
              maxDate={hasDueDate ? item.due : undefined}
              onClear={
                hasStartDate && !item.isStartImplicit
                  ? () => {
                      void triggerRescheduleStart(null);
                    }
                  : undefined
              }
              onChange={(iso) => {
                if (iso === item.startDate && !item.isStartImplicit) return;
                if (hasDueDate && iso > item.due) return;
                void triggerRescheduleStart(iso);
              }}
            >
              {startLabel}
            </SingleDatePicker>
          );
        }
        return (
          <InfoTooltip content={implicitStartTooltip ?? ''} disabled={!implicitStartTooltip}>
            {(tipProps) => (
              <span
                data-start-cell={cellAttrId}
                className={`text-[11.5px] font-mono tabular-nums whitespace-nowrap ${isDone ? 'text-text-primary' : 'text-text-secondary'}`}
                title={implicitStartTooltip ? undefined : startTitle}
                {...tipProps}
              >
                {startLabel}
              </span>
            )}
          </InfoTooltip>
        );
      }

      case 'due': {
        const hasRealDue = hasDueDate && !item.isDuePlaceholder;
        const formattedDue = hasRealDue ? formatCompactIso(item.due) : '';
        const dueTitle = hasRealDue
          ? (item.startDate ? `${formatCompactIso(item.startDate)} → ` : '') +
            formattedDue +
            (item.isDueImplicit ? (isIssueRow ? ' (from project target)' : ' (estimated from child dates)') : '') +
            (isDone ? ' · Completed' : overdue ? ` · ${Math.abs(daysLeft)}d late` : ` · ${daysLeft}d left`)
          : 'No target date — click to set date';
        const implicitDueTooltip =
          hasRealDue && item.isDueImplicit
            ? isIssueRow
              ? "Estimated from the parent project's target date because this issue has no explicit due date in Linear."
              : 'Estimated from child dates because no explicit target date is set in Linear.'
            : undefined;
        const dueLabel = !hasRealDue ? (
          <span className={isDone ? 'text-text-primary' : 'text-text-muted'}>—</span>
        ) : item.isDueImplicit ? (
          <span className="italic">~{formattedDue}</span>
        ) : (
          formattedDue
        );
        if (canDragDue) {
          return (
            <SingleDatePicker
              taskId={cellAttrId}
              kind="due"
              value={hasRealDue ? item.due : ''}
              title={dueTitle}
              tooltip={implicitDueTooltip}
              color={dueColor}
              minDate={item.startDate}
              onChange={(iso) => {
                // Same explicit date is a no-op; an implicit (~) date still needs confirming as explicit
                if (iso === item.due && !item.isDueImplicit) return;
                if (item.startDate && iso < item.startDate) return;
                void triggerReschedule(iso);
              }}
            >
              {dueLabel}
            </SingleDatePicker>
          );
        }
        return (
          <InfoTooltip content={implicitDueTooltip ?? ''} disabled={!implicitDueTooltip}>
            {(tipProps) => (
              <span
                data-due-cell={cellAttrId}
                className="text-[11.5px] font-mono tabular-nums whitespace-nowrap"
                style={{ color: dueColor }}
                title={implicitDueTooltip ? undefined : dueTitle}
                {...tipProps}
              >
                {dueLabel}
              </span>
            )}
          </InfoTooltip>
        );
      }

      case 'duration': {
        if (isEditingDuration) {
          return (
            <input
              ref={durationInputRef}
              type="text"
              inputMode="numeric"
              data-inline-edit="duration"
              aria-label={`Duration in ${durationUnit}s for ${accessibleName}`}
              value={durationDraft}
              onChange={(e) => {
                setDurationDraft(e.target.value);
              }}
              onBlur={() => {
                finishDurationEdit(true, false);
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') {
                  e.preventDefault();
                  finishDurationEdit(true, true);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  finishDurationEdit(false, true);
                }
              }}
              onMouseDown={(e) => {
                e.stopPropagation();
              }}
              onClick={(e) => {
                e.stopPropagation();
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
              }}
              className="w-full min-w-0 -my-0.5 px-1 py-0.5 rounded bg-bg-primary border border-accent text-[11.5px] font-mono tabular-nums text-text-primary outline-none"
            />
          );
        }
        const hasDurationValue = workdays !== null;
        const durationLabel = hasDurationValue ? `${workdays}d` : '—';
        const durationTitle = hasDurationValue
          ? workdays === 1
            ? `1 ${durationUnit}`
            : `${workdays} ${durationUnit}s`
          : null;

        if (canEditDuration) {
          const tooltipText = hasDurationValue
            ? isIssueRow
              ? "Counts workdays between start and due dates, excluding weekends and the assignee's Days Off. Click to edit and shift the due date."
              : 'Counts days between start and target dates. Click to edit and shift the target date.'
            : itemStartDate
              ? `No ${isIssueRow ? 'due' : 'target'} date — click to enter duration in ${durationUnit}s and set the ${isIssueRow ? 'due' : 'target'} date.`
              : hasRealDue
                ? `No start date — click to enter duration in ${durationUnit}s and set the start date.`
                : `Unscheduled — click to enter duration in ${durationUnit}s and schedule dates.`;
          return (
            <InfoTooltip content={tooltipText}>
              {({ ref: tipRef, onMouseDown: tipMouseDown, ...tipProps }) => (
                <button
                  ref={(el) => {
                    durationButtonRef.current = el;
                    tipRef(el);
                  }}
                  type="button"
                  data-duration-cell={cellAttrId}
                  aria-label={
                    durationTitle
                      ? `Edit duration for ${accessibleName}, currently ${durationTitle}`
                      : `Set duration for ${accessibleName}`
                  }
                  {...tipProps}
                  onMouseDown={(e) => {
                    tipMouseDown();
                    e.stopPropagation();
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    startDurationEdit();
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
                  }}
                  style={{ minWidth: 24 }}
                  className={`h-6 inline-flex items-center -mx-1.5 px-1.5 py-0.5 rounded text-[11.5px] font-mono tabular-nums whitespace-nowrap bg-transparent border-0 cursor-pointer hover:bg-bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    isDone ? 'text-text-primary' : hasDurationValue ? 'text-text-secondary' : 'text-text-muted'
                  }`}
                >
                  {durationLabel}
                </button>
              )}
            </InfoTooltip>
          );
        }

        if (hasDurationValue) {
          return (
            <InfoTooltip
              content={
                isIssueRow
                  ? "Counts workdays between start and due dates, excluding weekends and the assignee's Days Off."
                  : 'Counts days between start and target dates.'
              }
            >
              {(tipProps) => (
                <span
                  data-duration-cell={cellAttrId}
                  className={`text-[11.5px] font-mono tabular-nums whitespace-nowrap ${isDone ? 'text-text-primary' : 'text-text-secondary'}`}
                  {...tipProps}
                >
                  {durationLabel}
                </span>
              )}
            </InfoTooltip>
          );
        }
        return (
          <span
            data-duration-cell={cellAttrId}
            className={`text-[11.5px] font-mono tabular-nums whitespace-nowrap ${isDone ? 'text-text-primary' : 'text-text-muted'}`}
            title={
              item.isUnscheduledExternal ? 'Unscheduled external issue' : !hasDueDate ? 'No due date' : 'No start date'
            }
          >
            —
          </span>
        );
      }

      case 'priority': {
        const canEditPriority = canInlineEdit && Boolean(rowInlineEdit.setPriority);
        const priorityBadge = (
          <span
            className={`flex w-fit items-center gap-1.5 text-[11px] font-medium py-[2px] px-2 rounded-[4px] ${priorityBadgeClasses[pCls] ?? ''}`}
          >
            <PriorityIcon priority={item.priorityVal} size={13} className="shrink-0" />
            <span>{item.priority}</span>
          </span>
        );
        if (!canEditPriority) return priorityBadge;
        const priorityOptions: CellMenuOption[] = PRIORITY_LEVELS.map((val) => ({
          value: String(val),
          label: PRIORITY_MAP[val] || 'None',
          icon: <PriorityIcon priority={val} size={13} className="shrink-0" />,
        }));
        return (
          <div ref={priorityAnchorRef} data-priority-cell={cellAttrId} className="flex items-center">
            <button
              type="button"
              aria-haspopup="listbox"
              aria-expanded={menu === 'priority'}
              aria-label={`Change priority, currently ${item.priority}`}
              title={`${item.priority} — click to change`}
              style={{ paddingBlock: cellHitPad, marginBlock: -cellHitPad }}
              onMouseDown={(e) => {
                e.stopPropagation();
              }}
              onClick={(e) => {
                e.stopPropagation();
                setMenu((prev) => (prev === 'priority' ? null : 'priority'));
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
              }}
              className="w-full flex items-center cursor-pointer outline-none rounded hover:brightness-110 focus-visible:ring-2 focus-visible:ring-accent"
            >
              {priorityBadge}
            </button>
            {menu === 'priority' && (
              <CellMenu
                anchorRef={priorityAnchorRef}
                options={priorityOptions}
                value={String(item.priorityVal)}
                ariaLabel={`Priority for ${accessibleName}`}
                onClose={() => {
                  setMenu(null);
                }}
                onSelect={(id) => {
                  const val = Number(id);
                  if (!Number.isInteger(val)) return;
                  void rowInlineEdit.setPriority?.(item, val);
                }}
              />
            )}
          </div>
        );
      }

      case 'progress':
        return item.totalChildren > 0 ? (
          <div
            className="flex items-center gap-1.5 min-w-0"
            title={`${item.completedChildren} of ${item.totalChildren} subtasks complete`}
          >
            <span
              className={`text-[11px] font-mono tabular-nums shrink-0 ${isDone ? 'text-text-primary' : 'text-text-secondary'}`}
            >
              {item.completedChildren}/{item.totalChildren}
            </span>
            <span className="h-1 flex-1 min-w-[16px] rounded-full bg-bg-hover overflow-hidden">
              <span className="block h-full rounded-full bg-accent" style={{ width: `${item.progress}%` }} />
            </span>
          </div>
        ) : (
          <span className={`text-[11.5px] ${isDone ? 'text-text-primary' : 'text-text-muted'}`}>—</span>
        );

      case 'blockedBy':
      case 'blocks': {
        const isBlockedBy = key === 'blockedBy';
        const isProjectRow = item.kind === 'project';
        const cellAttr = isBlockedBy ? { 'data-blocked-by-cell': cellAttrId } : { 'data-blocks-cell': cellAttrId };
        if (!isIssueRow && !isProjectRow) {
          return (
            <div {...cellAttr} className="flex items-center min-w-0">
              <span className={`text-[11.5px] ${isDone ? 'text-text-primary' : 'text-text-muted'}`}>—</span>
            </div>
          );
        }
        const ids = isBlockedBy ? item.blockedBy : item.blocks;
        const anchorRef = isBlockedBy ? blockedByAnchorRef : blocksAnchorRef;
        const entries = isIssueRow
          ? ids.map((id) => {
              const linked = taskByIdMap?.get(id);
              return linked ? `${id} · ${linked.title}` : id;
            })
          : ids;
        const emptyLabel = isProjectRow
          ? isBlockedBy
            ? 'No project blockers'
            : 'Not blocking any projects'
          : isBlockedBy
            ? 'No blockers'
            : 'Not blocking any issues';
        const baseTitle = entries.length > 0 ? entries.join('\n') : emptyLabel;
        const depTitle = isProjectRow
          ? entries.length > 0
            ? `${baseTitle}\nRead-only: edit project dependencies in Linear`
            : `${emptyLabel} (read-only)`
          : item.isExternal
            ? entries.length > 0
              ? `${baseTitle}\nRead-only: external row shows partial links only`
              : 'Read-only: external row shows partial links only'
            : canEditDeps
              ? entries.length > 0
                ? `${baseTitle}\nClick to edit`
                : `${emptyLabel} — click to add`
              : baseTitle;

        const depContent =
          ids.length === 0 ? (
            <span className={`text-[11.5px] ${isDone ? 'text-text-primary' : 'text-text-muted'}`}>—</span>
          ) : (
            <span className={`block truncate ${isProjectRow ? '' : 'font-mono '}text-[11.5px]`}>
              {ids.map((id, idx) => {
                const isViolated = isBlockedBy && (depViolationSet?.has(id) ?? false);
                return (
                  <Fragment key={id}>
                    {idx > 0 && <span className={isDone ? 'text-text-primary' : 'text-text-muted'}>, </span>}
                    <span
                      className={
                        isViolated ? 'text-high font-medium' : isDone ? 'text-text-primary' : 'text-text-secondary'
                      }
                    >
                      {id}
                    </span>
                  </Fragment>
                );
              })}
            </span>
          );

        if (!canEditDeps) {
          return (
            <div {...cellAttr} className="flex items-center min-w-0" title={depTitle}>
              {depContent}
            </div>
          );
        }

        const popoverTask: Task = { ...item };

        return (
          <div ref={anchorRef} {...cellAttr} className="flex items-center min-w-0">
            <InfoTooltip
              content="Linear dependency links for this issue. Click to add dependencies, or drag from a bar's edge dot."
              disabled={menu === key || entries.length > 0}
            >
              {({ onMouseDown: tipMouseDown, ...tipProps }) => (
                <button
                  type="button"
                  aria-haspopup="listbox"
                  aria-expanded={menu === key}
                  aria-label={`${isBlockedBy ? 'Edit blockers' : 'Edit blocked issues'} for ${item.id}${ids.length > 0 ? `, currently ${ids.join(', ')}` : ''}`}
                  title={entries.length > 0 ? depTitle : undefined}
                  style={{ paddingBlock: cellHitPad, marginBlock: -cellHitPad }}
                  {...tipProps}
                  onMouseDown={(e) => {
                    tipMouseDown();
                    e.stopPropagation();
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleDepMenu(key);
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                  }}
                  className="min-w-0 w-full text-left truncate cursor-pointer outline-none rounded hover:text-text-primary focus-visible:ring-2 focus-visible:ring-accent"
                >
                  {depContent}
                </button>
              )}
            </InfoTooltip>
            {menu === key && (
              <Suspense fallback={null}>
                <DependencyCellPopover
                  task={popoverTask}
                  direction={key}
                  anchorRef={anchorRef}
                  allKnownTasks={getAllKnownTasks ? getAllKnownTasks() : []}
                  taskByIdMap={taskByIdMap ?? getTaskByIdMap?.()}
                  depViolation={depViolation}
                  onAddIdentifiers={(identifiers) => onCreateRelationsByIdentifiers(item.id, key, identifiers)}
                  onRemoveRelation={onRemoveRelation}
                  onClose={() => {
                    setMenu(null);
                  }}
                />
              </Suspense>
            )}
          </div>
        );
      }

      case 'id':
        return renderIdCell();
    }
  }

  // Reorder drop indicator: box-shadow won't render on <tr>, so paint it on the cells
  const dropIndicatorCls =
    dropPosition === 'above'
      ? '[&>td]:shadow-[inset_0_2px_0_var(--color-accent)]'
      : dropPosition === 'below'
        ? '[&>td]:shadow-[inset_0_-2px_0_var(--color-accent)]'
        : '';

  const rowTintCls = isHighlighted
    ? '!bg-accent/[0.08]'
    : item.kind === 'initiative'
      ? 'bg-bg-header/60'
      : item.kind === 'project' || item.isExternal
        ? 'bg-bg-header/35'
        : '';

  const barAttr = isIssueRow ? item.id : item.rowKey;

  return (
    <tr
      ref={rowRef}
      data-row-kind={item.kind}
      data-row-key={item.rowKey}
      data-task-id={item.id}
      data-task-uuid={item.uuid}
      data-task-depth={effectiveDepth}
      data-task-done={isDone ? 'true' : undefined}
      data-external-task={item.isExternal ? 'true' : undefined}
      data-highlighted={isHighlighted ? 'true' : undefined}
      data-critical={isCritical ? 'true' : undefined}
      data-critical-dimmed={isDimmedByCriticalPath ? 'true' : undefined}
      className={`group group/row transition-[background-color,border-color] duration-150 [&>td:not(:last-child)>*]:transition-opacity [&>td:not(:last-child)>*]:duration-150 hover:bg-accent/[0.03] ${rowTintCls} focus-within:bg-accent/[0.04] ${isRowDragging ? '[&>td:not(:last-child)>*]:opacity-40' : isDone ? '[&>td:not(:last-child)>:not([data-reorder-grip])]:opacity-65 hover:[&>td:not(:last-child)>:not([data-reorder-grip])]:opacity-100 focus-within:[&>td:not(:last-child)>:not([data-reorder-grip])]:opacity-100' : ''} ${dropIndicatorCls}`}
      tabIndex={0}
      role="row"
      aria-label={`${isIssueRow ? `${item.id}: ` : ''}${item.title}${item.isExternal ? `, from ${item.projectName || 'External project'}` : ''}, ${item.priority} priority, ${dueDate ? `due ${formatCompactIso(item.due)}` : 'unscheduled'}, ${item.status}`}
      draggable={rowDragEnabled && !isSorted}
      onDragStart={(e) => {
        if (!rowDragEnabled || isSorted) {
          e.preventDefault();
          return;
        }
        const reorderKey = item.rowKey;
        e.dataTransfer.setData(REORDER_MIME, reorderKey);
        e.dataTransfer.setData('text/plain', reorderKey);
        e.dataTransfer.effectAllowed = 'move';
        setIsRowDragging(true);
      }}
      onDragEnd={() => {
        setIsRowDragging(false);
        setRowDragEnabled(false);
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(REORDER_MIME)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const rect = e.currentTarget.getBoundingClientRect();
        setDropPosition(e.clientY < rect.top + rect.height / 2 ? 'above' : 'below');
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setDropPosition(null);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes(REORDER_MIME)) return;
        e.preventDefault();
        const rect = e.currentTarget.getBoundingClientRect();
        const placeAfter = e.clientY >= rect.top + rect.height / 2;
        setDropPosition(null);
        const draggedKey = e.dataTransfer.getData(REORDER_MIME);
        const targetKey = item.rowKey;
        if (draggedKey && draggedKey !== targetKey) onReorder(draggedKey, targetKey, placeAfter);
      }}
      onKeyDown={(e) => {
        const targetEl = e.target instanceof Element ? e.target : null;
        // Keys typed in an inline editor or a portaled cell menu belong to that editor, not the row
        if (targetEl && (!e.currentTarget.contains(targetEl) || targetEl.closest('[data-inline-edit]'))) return;
        const isInteractiveChild = Boolean(
          targetEl && targetEl !== e.currentTarget && targetEl.closest('button, a, input, select, textarea'),
        );
        if (e.key === 'Enter' || e.key === ' ') {
          if (isInteractiveChild) return;
          e.preventDefault();
          triggerOpenDetail();
        }
        if (e.key.toLowerCase() === 'i' && !e.ctrlKey && !e.metaKey && !e.altKey) {
          if (targetEl?.closest('input, select, textarea')) return;
          e.preventDefault();
          triggerOpenDetail();
        }
        if (e.key === 'F2' && !e.ctrlKey && !e.metaKey && !e.altKey && canInlineEdit) {
          if (targetEl?.closest('input, select, textarea')) return;
          e.preventDefault();
          startTitleEdit();
        }
        if (e.key === 's' && !e.ctrlKey && !e.metaKey && !e.altKey && canInlineEdit) {
          if (targetEl?.closest('input, select, textarea')) return;
          e.preventDefault();
          toggleMenu('status');
        }
        // Shift+ArrowLeft/Right: nudge bar dates by ±1 workday (calendar day for projects/initiatives)
        if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
          if (
            isInteractiveChild ||
            targetEl?.closest('input, select, textarea, [data-inline-edit]') ||
            (targetEl instanceof HTMLElement && targetEl.isContentEditable) ||
            !dueDate ||
            (!canDragDue && !canDragStart)
          ) {
            return;
          }
          e.preventDefault();
          const delta = e.key === 'ArrowRight' ? 1 : -1;
          const moved = isIssueRow
            ? moveTaskDatesPreservingWorkdays(barStartBaseDate, dueDate, delta, calendar)
            : { start: addDays(barStartBaseDate, delta), due: addDays(dueDate, delta) };
          const nextDue = formatIsoDate(moved.due);
          const nextStart = formatIsoDate(moved.start);
          void triggerRescheduleRange(nextDue, nextStart);
          return;
        }
        // Alt+Arrow: move row up/down in the custom order
        if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
          e.preventDefault();
          const rowEl = e.currentTarget;
          let sibling = (
            e.key === 'ArrowDown' ? rowEl.nextElementSibling : rowEl.previousElementSibling
          ) as HTMLElement | null;
          // Moving a parent down/up steps over a sibling's expanded children
          while (e.key === 'ArrowDown' && sibling && Number(sibling.dataset['taskDepth'] ?? 0) > effectiveDepth) {
            sibling = sibling.nextElementSibling as HTMLElement | null;
          }
          while (e.key === 'ArrowUp' && sibling && Number(sibling.dataset['taskDepth'] ?? 0) > effectiveDepth) {
            sibling = sibling.previousElementSibling as HTMLElement | null;
          }
          if (sibling?.hasAttribute('data-project-group')) return;
          const siblingKey = sibling?.dataset['rowKey'] || sibling?.dataset['taskUuid'];
          if (siblingKey) {
            const hadFocus = rowEl.contains(document.activeElement);
            onReorder(item.rowKey, siblingKey, e.key === 'ArrowDown');
            requestAnimationFrame(() => {
              if (
                hadFocus &&
                rowEl.isConnected &&
                (!document.activeElement ||
                  document.activeElement === document.body ||
                  document.activeElement === document.documentElement)
              ) {
                rowEl.focus();
              }
            });
          }
          return;
        }
        // Arrow key navigation between rows
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          const next = e.currentTarget.nextElementSibling as HTMLElement | null;
          next?.focus();
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          const prev = e.currentTarget.previousElementSibling as HTMLElement | null;
          prev?.focus();
        }
      }}
    >
      {visibleColumns.map((key, i) => {
        const stickyLeft = stickyOffsets?.[key];
        const isSticky = stickyLeft !== undefined;
        const isLastFrozen = key === lastFrozenColumn;
        const isFirstCol = i === 0;

        return (
          <td
            key={key}
            data-column-key={key}
            data-frozen={isSticky ? 'true' : undefined}
            data-frozen-edge={isLastFrozen ? 'true' : undefined}
            className={`border-b border-r border-border-primary align-middle overflow-hidden gantt-sticky-cell ${
              isFirstCol ? 'pl-4 pr-3' : 'px-3'
            } ${isSticky ? 'sticky z-[6]' : 'relative'} ${
              isFirstCol
                ? `border-l-2 ${isHighlighted ? 'border-l-accent' : isCritical ? 'border-l-critical' : item.isExternal ? 'border-l-accent/45' : 'border-l-transparent'} group-hover:border-l-accent group-focus-within:border-l-accent`
                : ''
            } ${isLastFrozen ? 'border-r-border-secondary shadow-[2px_0_4px_-1px_rgba(0,0,0,0.2)]' : ''}`}
            style={{
              width: colWidths[key],
              minWidth: Math.min(getColumnDef(key).minWidth, colWidths[key]),
              maxWidth: colWidths[key],
              left: isSticky ? stickyLeft : undefined,
              height: rowHeight,
            }}
          >
            {isFirstCol && reorderGrip}
            {renderCell(key)}
          </td>
        );
      })}
      {/* Chart */}
      <td className="p-0 relative border-b border-border-primary align-middle" style={{ height: rowHeight }}>
        <div className="relative h-full flex items-center" style={{ width: geometry.timelineWidth }}>
          {/* Background grid — CSS gradients at day/week scale, plus today cell and days-off spans */}
          <div data-timeline-background className="absolute inset-0 cursor-grab" style={timelineBackgroundStyle}>
            {todayMarker?.showCell && (
              <div
                data-today-cell="true"
                className="absolute top-0 bottom-0 border-r border-border-primary/30 bg-accent/[0.08] pointer-events-none"
                style={{ left: todayMarker.left, width: todayMarker.width }}
              />
            )}
            <NonWorkSpanOverlays
              spans={nonWorkSpans}
              daysOff={daysOff}
              geometry={geometry}
              assigneeName={isIssueRow ? item.assignee : undefined}
            />
          </div>

          {/* Today marker at week/month scale (cells are too coarse to highlight) */}
          {todayMarker?.showLine && (
            <div
              data-today-line
              className="absolute top-0 bottom-0 w-px bg-accent/50 pointer-events-none z-[1]"
              style={{ left: todayMarker.lineLeft }}
            />
          )}

          {/* Bar wrapper — sized to the bar height so the vertical margin pans (no transform, avoiding a z-auto stacking context under DependencyArrows z-[1]) */}
          {dueDate && !item.isUnscheduled && (
            <div
              className="group/bar absolute pointer-events-none"
              style={{
                top: (rowHeight - barHeight) / 2,
                left: displayBarLeft,
                width: barDisplay.visualWidth + 20,
                height: barHeight,
              }}
            >
              {/* Main bar */}
              <div
                role="presentation"
                data-task-bar={barAttr}
                data-bar-row-key={item.rowKey}
                data-non-issue-bar={!isIssueRow ? 'true' : undefined}
                data-external-bar={item.isExternal ? 'true' : undefined}
                data-highlighted={isHighlighted ? 'true' : undefined}
                data-critical={isCritical ? 'true' : undefined}
                data-critical-dimmed={isDimmedByCriticalPath ? 'true' : undefined}
                data-connect-cycle={connectHighlight === 'cycle' ? 'true' : undefined}
                className={`gantt-bar pointer-events-auto absolute rounded-[4px] top-0 flex items-center ${barIsNarrow ? 'justify-center' : 'justify-start pl-2.5'} text-[11px] font-semibold leading-none text-white z-[2] min-w-[20px] transition-[filter,box-shadow,opacity] duration-150 hover:brightness-115 ${
                  connectHighlight === 'cycle'
                    ? 'ring-2 ring-urgent ring-offset-1 ring-offset-bg-card brightness-105 shadow-lg'
                    : connectHighlight === 'valid' || isHighlighted
                      ? 'ring-2 ring-accent ring-offset-1 ring-offset-bg-card brightness-110 shadow-lg'
                      : isCritical
                        ? 'ring-2 ring-critical ring-offset-1 ring-offset-bg-primary shadow-md'
                        : isConnecting
                          ? 'ring-2 ring-accent/40 ring-offset-1 ring-offset-transparent'
                          : ''
                } ${isDimmedByCriticalPath ? 'bar-dimmed' : scheduleStateClass(barState)} ${
                  isRowDragging ? 'opacity-40' : isAnyDrag ? '!transition-none opacity-80' : ''
                } ${canDragDue || canDragStart ? (isMoving ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-pointer'}`}
                style={{
                  left: 0,
                  width: displayBarWidth,
                  height: barHeight,
                  overflow: 'hidden',
                  outline: item.isExternal
                    ? '1.5px dashed rgba(255,255,255,0.6)'
                    : item.isDueImplicit
                      ? '1.5px dashed rgba(255,255,255,0.45)'
                      : undefined,
                  outlineOffset: item.isExternal || item.isDueImplicit ? '-3px' : undefined,
                }}
                onClick={() => {
                  const wasDrag = didDragRef.current;
                  didDragRef.current = false;
                  if (!wasDrag || (!canDragDue && !canDragStart)) {
                    triggerOpenDetail();
                  }
                }}
                onMouseDown={canDragDue || canDragStart ? handleMoveStart : undefined}
              >
                {/* Left drag handle (start date — works for setting new or editing existing) */}
                {canDragStart && (
                  <div
                    role="presentation"
                    data-resize-edge="start"
                    className="absolute left-0 top-0 bottom-0 w-[6px] cursor-col-resize z-[3] hover:bg-white/20 rounded-l-[4px]"
                    onMouseDown={handleStartDragStart}
                    onClick={(e) => {
                      e.stopPropagation();
                    }}
                  />
                )}
                {progressWidth && (
                  <div
                    className="absolute left-0 top-0 bottom-0 rounded-[4px] opacity-30 bg-white"
                    style={{ width: progressWidth }}
                  />
                )}
                {/* Label inside bar — title at rest, drag feedback when dragging */}
                {!barIsNarrow && (
                  <span
                    className="relative z-[1] whitespace-nowrap tracking-[0.01em] overflow-hidden text-ellipsis max-w-full pr-2 inline-flex items-center gap-1"
                    style={{ textShadow: '0 1px 3px rgba(0,0,0,0.3)' }}
                    title={
                      isAnyDrag
                        ? undefined
                        : item.isExternal
                          ? `${item.projectName || 'External'}: ${item.title}`
                          : item.title
                    }
                  >
                    {item.isExternal && isExternalReadOnly && !isAnyDrag && (
                      <Lock size={9} strokeWidth={1.5} className="shrink-0 opacity-85" aria-hidden="true" />
                    )}
                    <span className="truncate">{isAnyDrag ? barLabel : item.title}</span>
                  </span>
                )}

                {canDragDue && (
                  <div
                    role="presentation"
                    data-resize-edge="due"
                    className="absolute right-0 top-0 bottom-0 w-[6px] cursor-col-resize z-[3] hover:bg-white/20 rounded-r-[4px]"
                    onMouseDown={handleDragStart}
                    onClick={(e) => {
                      e.stopPropagation();
                    }}
                  />
                )}
              </div>

              {/* Bi-directional connection dots — outside bar div to avoid overflow:hidden clipping (issues only) */}
              {canConnect && !isDone && !isAnyDrag && (
                <>
                  {(
                    [
                      {
                        dir: 'blockedBy' as const,
                        tip: 'Drag onto another task bar to mark it as blocking this issue in Linear.',
                        label: 'Add blocker (drag to another task)',
                        left: -16,
                      },
                      {
                        dir: 'blocks' as const,
                        tip: 'Drag onto another task bar to mark this issue as blocking it in Linear.',
                        label: 'Add blocked task (drag to another task)',
                        left: barDisplay.visualWidth + 4,
                      },
                    ] as const
                  ).map(({ dir, tip, label, left }) => (
                    <InfoTooltip key={dir} content={tip} placement="top" disabled={isConnecting || isAnyDrag}>
                      {({ onMouseDown: tipMouseDown, ...tipProps }) => (
                        <div
                          role="button"
                          tabIndex={-1}
                          data-connect-dot={dir}
                          aria-label={label}
                          {...tipProps}
                          className="absolute w-[18px] h-[24px] flex items-center justify-center pointer-events-auto cursor-crosshair z-[4] top-1/2 -translate-y-1/2 transition-opacity opacity-0 group-hover/row:opacity-100 group-hover/bar:opacity-100 hover:!opacity-100"
                          style={{ left }}
                          onMouseDown={(e) => {
                            tipMouseDown();
                            e.preventDefault();
                            e.stopPropagation();
                            onConnectStart(item.id, dir, e);
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
                          }}
                        >
                          <span className="w-[10px] h-[10px] rounded-full bg-accent border-2 border-bg-card shadow-sm transition-transform hover:scale-125" />
                        </div>
                      )}
                    </InfoTooltip>
                  ))}
                </>
              )}
            </div>
          )}

          {/* Floating label for narrow bars — positioned to the right of the visual bar (min 20px) */}
          {dueDate && !item.isUnscheduled && barIsNarrow && !isAnyDrag && (
            <span
              className={`absolute top-1/2 -translate-y-1/2 z-[3] text-[10px] font-semibold whitespace-nowrap pointer-events-none bg-bg-card/95 border border-border-primary/70 rounded px-1.5${
                canConnect && !isDone ? ' transition-transform duration-150 group-hover/row:translate-x-[14px]' : ''
              }`}
              style={{
                left: barDisplay.visualRight + 6,
                color: isDone ? 'var(--color-success)' : overdue ? 'var(--color-urgent)' : 'var(--color-text-muted)',
              }}
            >
              {barLabel}
            </span>
          )}

          {/* Inline project milestone diamonds (project rows only, when enabled) */}
          {inlineMilestones.map((m) => {
            const allowDrag = !isExternalReadOnly;
            const isDraggingMilestone = activeMilestoneDrag?.id === m.id;
            const dragDelta = isDraggingMilestone ? activeMilestoneDrag.delta : 0;
            const lane = inlineMilestoneLanes.get(m.id) ?? 0;
            const anchorDate = m.effectiveTargetDate;
            const dragDays = isDraggingMilestone ? geometry.dayDeltaForPixels(dragDelta) : 0;
            const dragDateLabel =
              isDraggingMilestone && dragDays !== 0 && anchorDate
                ? (() => {
                    const nd = addDays(parseIsoLocal(anchorDate), dragDays);
                    return formatCompactDateObj(nd);
                  })()
                : null;
            const labelText = dragDateLabel ?? m.name;
            const width = estimateMilestoneWidth(labelText);
            const hasMultipleLanes = inlineMilestoneLanes.size > 1;
            const msRect = geometry.milestoneRect({
              dayOffset: m.dayOffset,
              labelWidth: width,
              lane,
              hasMultipleLanes,
              rowHeight,
            });
            const x = msRect.x + dragDelta;
            const flipLeft =
              dragDelta !== 0 ? isMilestoneLabelFlipped(x, geometry.timelineWidth, width) : msRect.flipped;
            const dateDisplay = m.isTargetImplicit ? `~${m.effectiveTargetDate} (estimated)` : m.effectiveTargetDate;
            const tooltip = allowDrag
              ? `${m.name} — ${dateDisplay} · drag to reschedule, click for details`
              : `${m.name} — ${dateDisplay}`;
            return (
              <div
                key={m.id}
                className="absolute pointer-events-none select-none"
                style={{
                  left: x,
                  top: hasMultipleLanes ? msRect.top : '50%',
                  transform: hasMultipleLanes ? undefined : 'translateY(-50%)',
                  height: msRect.height,
                  zIndex: isDraggingMilestone ? 10 : 4,
                }}
              >
                <div
                  data-milestone-diamond={m.id}
                  data-inline-milestone={m.id}
                  data-milestone-implicit={m.isTargetImplicit ? 'true' : undefined}
                  role="button"
                  tabIndex={0}
                  className={`pointer-events-auto absolute left-0 top-1/2 -translate-x-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-accent rounded ${
                    allowDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
                  }`}
                  title={tooltip}
                  aria-label={
                    allowDrag
                      ? `${m.name}, milestone target date ${dateDisplay}. Use Left/Right arrow keys or drag to reschedule, Enter for details.`
                      : `${m.name}, milestone target date ${dateDisplay}`
                  }
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    onMilestoneMouseDown(e, m, allowDrag);
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      e.stopPropagation();
                      onMilestoneClick(m);
                    } else if (allowDrag && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                      e.preventDefault();
                      e.stopPropagation();
                      onMilestoneKeyReschedule(m, e.key === 'ArrowRight' ? 1 : -1);
                    }
                  }}
                >
                  <span
                    className={`w-2.5 h-2.5 rotate-45 rounded-[2px] transition-transform ${
                      isDraggingMilestone
                        ? 'bg-accent border-2 border-accent scale-125 shadow-md'
                        : m.isTargetImplicit
                          ? 'bg-milestone/40 border border-dashed border-milestone opacity-80 hover:scale-125'
                          : 'bg-milestone border border-milestone-border shadow-sm hover:scale-125'
                    }`}
                  />
                </div>
                {(dragDateLabel || inlineMilestoneLanes.size > 0) && (
                  <span
                    className={`pointer-events-none absolute top-1/2 -translate-y-1/2 whitespace-nowrap text-[10px] max-w-[120px] truncate px-1 rounded bg-bg-primary/90 border border-border-primary/40 shadow-sm ${
                      flipLeft ? 'right-[11px] text-right' : 'left-[11px] text-left'
                    } ${isDraggingMilestone ? 'font-bold text-accent' : 'font-medium text-text-primary'}`}
                  >
                    {labelText}
                  </span>
                )}
              </div>
            );
          })}

          {/* Overdue marker — subtle due date indicator within the unified bar */}
        </div>
      </td>
    </tr>
  );
}, areGanttRowPropsEqual);

export default GanttRow;
