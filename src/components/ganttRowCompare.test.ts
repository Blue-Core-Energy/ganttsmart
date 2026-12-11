import { describe, expect, it, vi } from 'vitest';
import { makeRow as buildRow, makeTask } from '@/test/factories';
import type { GanttRowItem, RowInlineEditHandlers, Task } from '@/types';
import { BAR_HEIGHT, CELL_HIT_PAD, ROW_HEIGHT } from '@/utils/ganttLayout';
import { DEFAULT_COLUMN_WIDTHS, DEFAULT_VISIBLE_COLUMNS, type ColumnKey } from '@/utils/scheduleColumns';
import { createTimelineGeometry } from '@/utils/timelineGeometry';
import type { GanttRowProps } from './GanttRow';
import { areGanttRowPropsEqual } from './ganttRowCompare';

type PropHandling = 'unconditional' | 'conditional' | 'ignored';

/**
 * Compile-time exhaustive contract for `GanttRowProps`.
 * Adding or removing a prop on `GanttRow` forces a compile error here until its memoization
 * classification is explicitly recorded. Waves 5A/5B may lower `BASELINE_PROP_COUNT`; nothing may raise it.
 */
const BASELINE_PROP_COUNT = 45;

const GANTT_ROW_PROP_CONTRACT = {
  row: 'unconditional',
  today: 'unconditional',
  geometry: 'unconditional',
  visibleColumns: 'unconditional',
  colWidths: 'unconditional',
  stickyOffsets: 'unconditional',
  lastFrozenColumn: 'unconditional',
  onRescheduleRow: 'unconditional',
  onRescheduleStartRow: 'unconditional',
  onRescheduleRangeRow: 'unconditional',
  rowInlineEdit: 'unconditional',
  onOpenDetail: 'unconditional',
  showInlineMilestones: 'unconditional',
  onMilestoneMouseDown: 'unconditional',
  onMilestoneClick: 'unconditional',
  onMilestoneKeyReschedule: 'unconditional',
  activeMilestoneDrag: 'unconditional',
  multiYear: 'unconditional',
  onConnectStart: 'unconditional',
  getAllKnownTasks: 'ignored',
  projectTasks: 'conditional',
  taskByIdMap: 'conditional',
  getTaskByIdMap: 'ignored',
  onCreateRelationsByIdentifiers: 'unconditional',
  onRemoveRelation: 'unconditional',
  isConnecting: 'unconditional',
  depViolation: 'unconditional',
  onReorder: 'unconditional',
  isSorted: 'unconditional',
  isExternalReadOnly: 'unconditional',
  isHighlighted: 'unconditional',
  isCritical: 'unconditional',
  isDimmedByCriticalPath: 'unconditional',
  connectHighlight: 'unconditional',
  depth: 'unconditional',
  childCount: 'unconditional',
  showTreeGutter: 'unconditional',
  collapsed: 'unconditional',
  toggleLocked: 'unconditional',
  onToggleCollapse: 'unconditional',
  daysOff: 'unconditional',
  onBarDrag: 'unconditional',
  rowHeight: 'unconditional',
  barHeight: 'unconditional',
  cellHitPad: 'unconditional',
} as const satisfies Record<keyof GanttRowProps, PropHandling>;

const makeRow = (overrides: Partial<GanttRowItem> = {}): GanttRowItem => buildRow({ isExpanded: true, ...overrides });

const STABLE_CHART_START = new Date(2026, 4, 1);
const STABLE_TODAY = new Date(2026, 4, 10);
const STABLE_GEOMETRY = createTimelineGeometry({
  chartStart: STABLE_CHART_START,
  totalDays: 30,
  dayWidth: 28,
  timeScale: 'day',
  fixedColsWidth: 0,
  today: STABLE_TODAY,
});
const STABLE_STICKY_OFFSETS = { id: 0 };
const STABLE_ON_RESCHEDULE_ROW = vi.fn();
const STABLE_ON_RESCHEDULE_START_ROW = vi.fn();
const STABLE_ON_RESCHEDULE_RANGE_ROW = vi.fn();
const STABLE_ROW_INLINE_EDIT: RowInlineEditHandlers = {
  loadWorkflowStates: vi.fn(),
  loadAssignableUsers: vi.fn(),
  loadProjectStatuses: vi.fn(),
  setStatus: vi.fn(),
  setAssignee: vi.fn(),
  setPriority: vi.fn(),
  renameRow: vi.fn(),
};
const STABLE_ON_OPEN_DETAIL = vi.fn();
const STABLE_ON_MILESTONE_MOUSE_DOWN = vi.fn();
const STABLE_ON_MILESTONE_CLICK = vi.fn();
const STABLE_ON_MILESTONE_KEY_RESCHEDULE = vi.fn();
const STABLE_ON_CONNECT_START = vi.fn();
const STABLE_EMPTY_TASKS: Task[] = [];
const STABLE_GET_ALL_KNOWN_TASKS = vi.fn(() => STABLE_EMPTY_TASKS);
const STABLE_TASK_BY_ID_MAP = new Map<string, Task>();
const STABLE_GET_TASK_BY_ID_MAP = vi.fn(() => undefined);
const STABLE_ON_CREATE_RELATIONS = vi.fn();
const STABLE_ON_REMOVE_RELATION = vi.fn();
const STABLE_ON_REORDER = vi.fn();
const STABLE_ON_TOGGLE_COLLAPSE = vi.fn();
const STABLE_ON_BAR_DRAG = vi.fn();

function makeBaseProps(overrides: Partial<GanttRowProps> = {}): GanttRowProps {
  return {
    row: makeRow(),
    today: STABLE_TODAY,
    geometry: STABLE_GEOMETRY,
    visibleColumns: DEFAULT_VISIBLE_COLUMNS,
    colWidths: DEFAULT_COLUMN_WIDTHS,
    stickyOffsets: STABLE_STICKY_OFFSETS,
    lastFrozenColumn: 'task',
    onRescheduleRow: STABLE_ON_RESCHEDULE_ROW,
    onRescheduleStartRow: STABLE_ON_RESCHEDULE_START_ROW,
    onRescheduleRangeRow: STABLE_ON_RESCHEDULE_RANGE_ROW,
    rowInlineEdit: STABLE_ROW_INLINE_EDIT,
    onOpenDetail: STABLE_ON_OPEN_DETAIL,
    showInlineMilestones: false,
    onMilestoneMouseDown: STABLE_ON_MILESTONE_MOUSE_DOWN,
    onMilestoneClick: STABLE_ON_MILESTONE_CLICK,
    onMilestoneKeyReschedule: STABLE_ON_MILESTONE_KEY_RESCHEDULE,
    activeMilestoneDrag: null,
    multiYear: false,
    onConnectStart: STABLE_ON_CONNECT_START,
    getAllKnownTasks: STABLE_GET_ALL_KNOWN_TASKS,
    projectTasks: STABLE_EMPTY_TASKS,
    taskByIdMap: STABLE_TASK_BY_ID_MAP,
    getTaskByIdMap: STABLE_GET_TASK_BY_ID_MAP,
    onCreateRelationsByIdentifiers: STABLE_ON_CREATE_RELATIONS,
    onRemoveRelation: STABLE_ON_REMOVE_RELATION,
    isConnecting: false,
    onReorder: STABLE_ON_REORDER,
    isSorted: false,
    isExternalReadOnly: false,
    isHighlighted: false,
    isCritical: false,
    isDimmedByCriticalPath: false,
    depth: 0,
    childCount: 0,
    showTreeGutter: false,
    collapsed: false,
    toggleLocked: false,
    onToggleCollapse: STABLE_ON_TOGGLE_COLLAPSE,
    onBarDrag: STABLE_ON_BAR_DRAG,
    rowHeight: ROW_HEIGHT,
    barHeight: BAR_HEIGHT,
    cellHitPad: CELL_HIT_PAD,
    ...overrides,
  };
}

function trackReads(obj: GanttRowProps): { proxy: GanttRowProps; readKeys: Set<string> } {
  const readKeys = new Set<string>();
  const proxy = new Proxy(obj, {
    get(target, prop, receiver): unknown {
      if (typeof prop === 'string') readKeys.add(prop);
      return Reflect.get(target, prop, receiver) as unknown;
    },
  });
  return { proxy, readKeys };
}

describe('areGanttRowPropsEqual contract', () => {
  it('keeps total prop count at or below baseline and reads every unconditional prop on a full pass', () => {
    const entries = Object.entries(GANTT_ROW_PROP_CONTRACT) as Array<[keyof GanttRowProps, PropHandling]>;
    expect(entries.length).toBeLessThanOrEqual(BASELINE_PROP_COUNT);

    const prev = makeBaseProps();
    const next = makeBaseProps({ row: makeRow() });
    const trackedPrev = trackReads(prev);
    const trackedNext = trackReads(next);

    expect(areGanttRowPropsEqual(trackedPrev.proxy, trackedNext.proxy)).toBe(true);

    for (const [key, mode] of entries) {
      if (mode === 'unconditional') {
        expect(trackedPrev.readKeys.has(key), `prev.${key} not read`).toBe(true);
        expect(trackedNext.readKeys.has(key), `next.${key} not read`).toBe(true);
      } else {
        expect(trackedPrev.readKeys.has(key), `conditional prev.${key} read unexpectedly`).toBe(false);
        expect(trackedNext.readKeys.has(key), `conditional next.${key} read unexpectedly`).toBe(false);
      }
    }
  });

  it('skips conditional lookups on plain issue rows and engages them only when deps or milestones require them', () => {
    const depColumns: ColumnKey[] = ['id', 'task', 'blockedBy'];

    // Plain issue row with no deps and no dep columns: taskByIdMap and projectTasks changes are ignored
    const plainPrev = makeBaseProps();
    const plainNext = makeBaseProps({
      row: makeRow(),
      taskByIdMap: new Map([['ENG-2', makeTask({ id: 'ENG-2' })]]),
      projectTasks: [makeTask()],
    });
    expect(areGanttRowPropsEqual(plainPrev, plainNext)).toBe(true);

    // Issue row with dep columns visible, blocksLen === 0: taskByIdMap change is STILL ignored, and stable getters are never checked
    const depColPrev = makeBaseProps({ visibleColumns: depColumns });
    const depColNext = makeBaseProps({
      visibleColumns: depColumns,
      row: makeRow(),
      taskByIdMap: new Map([['ENG-2', makeTask({ id: 'ENG-2' })]]),
      getAllKnownTasks: vi.fn(() => STABLE_EMPTY_TASKS),
      getTaskByIdMap: vi.fn(() => undefined),
    });
    expect(areGanttRowPropsEqual(depColPrev, depColNext)).toBe(true);

    // Issue row with blocksLen > 0: taskByIdMap change triggers re-render, projectTasks does not
    const hasBlockPrev = makeBaseProps({ row: makeRow({ blocks: ['ENG-2'] }) });
    const trackedPrev = trackReads(hasBlockPrev);
    const trackedNext = trackReads(
      makeBaseProps({
        row: makeRow({ blocks: ['ENG-2'] }),
        taskByIdMap: new Map([['ENG-2', makeTask({ id: 'ENG-2' })]]),
      }),
    );
    expect(areGanttRowPropsEqual(trackedPrev.proxy, trackedNext.proxy)).toBe(false);
    expect(trackedPrev.readKeys.has('taskByIdMap')).toBe(true);
    expect(trackedPrev.readKeys.has('projectTasks')).toBe(false);

    // Project row with showInlineMilestones=true: projectTasks change triggers re-render; issue row ignores projectTasks
    const projPrev = makeBaseProps({
      row: makeRow({ rowKey: 'proj:1', kind: 'project', projectId: 'proj-1' }),
      showInlineMilestones: true,
    });
    const projNext = makeBaseProps({
      row: makeRow({ rowKey: 'proj:1', kind: 'project', projectId: 'proj-1' }),
      showInlineMilestones: true,
      projectTasks: [makeTask()],
    });
    expect(areGanttRowPropsEqual(projPrev, projNext)).toBe(false);

    const issueWithMilestonesPrev = makeBaseProps({ showInlineMilestones: true });
    const issueWithMilestonesNext = makeBaseProps({
      row: makeRow(),
      showInlineMilestones: true,
      projectTasks: [makeTask()],
    });
    expect(areGanttRowPropsEqual(issueWithMilestonesPrev, issueWithMilestonesNext)).toBe(true);
  });

  it('detects scalar, date, row, and array mutations while treating content-equal arrays as equal', () => {
    const base = makeBaseProps({ depViolation: ['ENG-0'] });

    expect(areGanttRowPropsEqual(base, makeBaseProps({ ...base, row: makeRow(), depViolation: ['ENG-0'] }))).toBe(true);
    expect(areGanttRowPropsEqual(base, makeBaseProps({ ...base, row: makeRow({ isAutoExpanded: true }) }))).toBe(false);
    expect(
      areGanttRowPropsEqual(
        base,
        makeBaseProps({
          ...base,
          geometry: createTimelineGeometry({
            chartStart: STABLE_CHART_START,
            totalDays: 30,
            dayWidth: 32,
            timeScale: 'day',
            fixedColsWidth: 0,
            today: STABLE_TODAY,
          }),
        }),
      ),
    ).toBe(false);
    expect(
      areGanttRowPropsEqual(
        base,
        makeBaseProps({
          ...base,
          geometry: createTimelineGeometry({
            chartStart: new Date(2026, 4, 2),
            totalDays: 30,
            dayWidth: 28,
            timeScale: 'day',
            fixedColsWidth: 0,
            today: STABLE_TODAY,
          }),
        }),
      ),
    ).toBe(false);
    expect(
      areGanttRowPropsEqual(
        base,
        makeBaseProps({
          ...base,
          geometry: createTimelineGeometry({
            chartStart: new Date(STABLE_CHART_START),
            totalDays: 30,
            dayWidth: 28,
            timeScale: 'day',
            fixedColsWidth: 0,
            today: STABLE_TODAY,
          }),
        }),
      ),
    ).toBe(true);
    expect(
      areGanttRowPropsEqual(
        base,
        makeBaseProps({
          ...base,
          geometry: createTimelineGeometry({
            chartStart: STABLE_CHART_START,
            totalDays: 45,
            dayWidth: 28,
            timeScale: 'day',
            fixedColsWidth: 0,
            today: STABLE_TODAY,
          }),
        }),
      ),
    ).toBe(false);
    expect(
      areGanttRowPropsEqual(
        base,
        makeBaseProps({
          ...base,
          geometry: createTimelineGeometry({
            chartStart: STABLE_CHART_START,
            totalDays: 30,
            dayWidth: 28,
            timeScale: 'week',
            fixedColsWidth: 0,
            today: STABLE_TODAY,
          }),
        }),
      ),
    ).toBe(false);
    expect(areGanttRowPropsEqual(base, makeBaseProps({ ...base, depViolation: ['ENG-9'] }))).toBe(false);
    expect(areGanttRowPropsEqual(base, makeBaseProps({ ...base, rowHeight: 32 }))).toBe(false);
    expect(areGanttRowPropsEqual(base, makeBaseProps({ ...base, barHeight: 20 }))).toBe(false);
    expect(areGanttRowPropsEqual(base, makeBaseProps({ ...base, cellHitPad: 5.5 }))).toBe(false);
    expect(areGanttRowPropsEqual(base, makeBaseProps({ ...base, isCritical: true }))).toBe(false);
    expect(areGanttRowPropsEqual(base, makeBaseProps({ ...base, isDimmedByCriticalPath: true }))).toBe(false);

    const msBase = makeBaseProps({
      row: makeRow({
        milestones: [
          {
            id: 'ms-1',
            name: 'Alpha',
            description: '',
            targetDate: '2026-05-12',
            effectiveTargetDate: '2026-05-12',
            sortOrder: 0,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z',
          },
        ],
      }),
    });
    const firstMs = msBase.row.milestones?.[0];
    if (!firstMs) throw new Error('expected milestone');
    expect(areGanttRowPropsEqual(msBase, makeBaseProps({ row: makeRow({ milestones: [{ ...firstMs }] }) }))).toBe(true);
    expect(
      areGanttRowPropsEqual(msBase, makeBaseProps({ row: makeRow({ milestones: [{ ...firstMs, name: 'Beta' }] }) })),
    ).toBe(false);
    expect(
      areGanttRowPropsEqual(
        msBase,
        makeBaseProps({ row: makeRow({ milestones: [{ ...firstMs, targetDate: '2026-05-14' }] }) }),
      ),
    ).toBe(false);
    expect(
      areGanttRowPropsEqual(
        msBase,
        makeBaseProps({ row: makeRow({ milestones: [{ ...firstMs, effectiveTargetDate: '2026-05-15' }] }) }),
      ),
    ).toBe(false);
  });
});
