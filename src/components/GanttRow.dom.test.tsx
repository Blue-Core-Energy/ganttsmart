// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeRow as buildRow } from '@/test/factories';
import type { GanttRowItem, RowInlineEditHandlers } from '@/types';
import { DEFAULT_COLUMN_WIDTHS, DEFAULT_VISIBLE_COLUMNS } from '@/utils/scheduleColumns';
import { createTimelineGeometry } from '@/utils/timelineGeometry';
import GanttRow from './GanttRow';

const makeRow = (overrides: Partial<GanttRowItem> = {}): GanttRowItem =>
  buildRow({ projectName: 'Alpha', ...overrides });

describe('GanttRow keyboard shortcuts & inline milestones (happy-dom)', () => {
  let table: HTMLTableElement | null = null;
  let tbody: HTMLTableSectionElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    table = document.createElement('table');
    tbody = document.createElement('tbody');
    table.appendChild(tbody);
    document.body.appendChild(table);
    root = createRoot(tbody);
  });

  afterEach(async () => {
    await act(async () => {
      await Promise.resolve();
      root?.unmount();
    });
    root = null;
    table?.remove();
    table = null;
    tbody = null;
    vi.unstubAllGlobals();
  });

  const defaultRowInlineEdit: RowInlineEditHandlers = {
    loadWorkflowStates: vi.fn(() => Promise.resolve([])),
    loadAssignableUsers: vi.fn(() => Promise.resolve([])),
    loadProjectStatuses: vi.fn(() => Promise.resolve([])),
    setStatus: vi.fn(() => Promise.resolve()),
    setAssignee: vi.fn(() => Promise.resolve()),
    renameRow: vi.fn(() => Promise.resolve()),
  };

  const baseProps = {
    today: new Date('2026-05-10T00:00:00'),
    geometry: createTimelineGeometry({
      chartStart: new Date('2026-05-01T00:00:00'),
      totalDays: 30,
      dayWidth: 20,
      timeScale: 'day',
      fixedColsWidth: 0,
      today: new Date('2026-05-10T00:00:00'),
    }),
    visibleColumns: DEFAULT_VISIBLE_COLUMNS,
    colWidths: DEFAULT_COLUMN_WIDTHS,
    onRescheduleRow: vi.fn(() => Promise.resolve()),
    onRescheduleStartRow: vi.fn(() => Promise.resolve()),
    onRescheduleRangeRow: vi.fn(() => Promise.resolve()),
    rowInlineEdit: defaultRowInlineEdit,
    onMilestoneMouseDown: vi.fn(),
    onMilestoneClick: vi.fn(),
    onMilestoneKeyReschedule: vi.fn(),
    onConnectStart: vi.fn(),
    onCreateRelationsByIdentifiers: vi.fn(() => Promise.resolve({ added: [], failed: [] })),
    onRemoveRelation: vi.fn(() => Promise.resolve()),
    onReorder: vi.fn(),
  };

  it('opens DetailPanel on Enter and i, and starts inline title rename on F2 without conflicting with s or Alt+Arrow', async () => {
    const onOpenDetail = vi.fn();
    const renameRow = vi.fn(() => Promise.resolve());
    const onReorder = vi.fn();
    const rowInlineEdit: RowInlineEditHandlers = {
      loadWorkflowStates: vi.fn(() => Promise.resolve([])),
      loadAssignableUsers: vi.fn(() => Promise.resolve([])),
      loadProjectStatuses: vi.fn(() => Promise.resolve([])),
      setStatus: vi.fn(() => Promise.resolve()),
      setAssignee: vi.fn(() => Promise.resolve()),
      renameRow,
    };

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <>
          <GanttRow
            {...baseProps}
            row={makeRow({ rowKey: 'ENG-1', id: 'ENG-1', uuid: 'uuid-1' })}
            rowInlineEdit={rowInlineEdit}
            onOpenDetail={onOpenDetail}
            onReorder={onReorder}
          />
          <GanttRow
            {...baseProps}
            row={makeRow({ rowKey: 'ENG-2', id: 'ENG-2', uuid: 'uuid-2', title: 'Second Task' })}
            rowInlineEdit={rowInlineEdit}
            onOpenDetail={onOpenDetail}
            onReorder={onReorder}
          />
        </>,
      );
    });

    const row1 = tbody?.querySelector<HTMLTableRowElement>('tr[data-task-id="ENG-1"]') ?? null;
    expect(row1).not.toBeNull();
    if (!row1) return;
    row1.focus();

    // Enter opens DetailPanel
    await act(async () => {
      await Promise.resolve();
      row1.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onOpenDetail).toHaveBeenCalledTimes(1);

    // 'i' opens DetailPanel
    await act(async () => {
      await Promise.resolve();
      row1.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', bubbles: true }));
    });
    expect(onOpenDetail).toHaveBeenCalledTimes(2);

    // 's' opens Status menu without opening DetailPanel
    await act(async () => {
      await Promise.resolve();
      row1.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true }));
    });
    expect(onOpenDetail).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[data-inline-menu="Status for ENG-1"]')).not.toBeNull();

    // Close menu with Escape before testing F2
    await act(async () => {
      await Promise.resolve();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    // Alt+ArrowDown still reorders
    await act(async () => {
      await Promise.resolve();
      row1.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true }));
    });
    expect(onReorder).toHaveBeenCalledWith('ENG-1', 'ENG-2', true);

    // F2 starts inline rename and Enter saves
    await act(async () => {
      await Promise.resolve();
      row1.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
    });
    const titleInput = row1.querySelector<HTMLInputElement>('input[data-inline-edit="title"]');
    expect(titleInput).not.toBeNull();
    if (!titleInput) return;

    await act(async () => {
      await Promise.resolve();
      Reflect.set(HTMLInputElement.prototype, 'value', 'Renamed Task', titleInput);
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      await Promise.resolve();
      titleInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(renameRow).toHaveBeenCalledWith(expect.objectContaining({ uuid: 'uuid-1' }), 'Renamed Task');

    // F2 followed by Escape cancels rename and restores focus to the row
    await act(async () => {
      await Promise.resolve();
      row1.focus();
      row1.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
    });
    const cancelInput = row1.querySelector<HTMLInputElement>('input[data-inline-edit="title"]');
    expect(cancelInput).not.toBeNull();
    await act(async () => {
      await Promise.resolve();
      cancelInput?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(row1.querySelector('input[data-inline-edit="title"]')).toBeNull();
    expect(document.activeElement).toBe(row1);
  });

  it('supports ArrowLeft/ArrowRight and Enter/Space on inline project milestone diamonds', async () => {
    const onMilestoneClick = vi.fn();
    const onMilestoneKeyReschedule = vi.fn();

    const projectRow = makeRow({
      rowKey: 'proj:p-1',
      kind: 'project',
      id: 'PROJ',
      uuid: 'p-1',
      title: 'Project Alpha',
      projectId: 'p-1',
      projectName: 'Project Alpha',
      milestones: [{ id: 'ms-inline', name: 'Launch', targetDate: '2026-05-12' }],
    });

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <GanttRow
          {...baseProps}
          row={projectRow}
          showInlineMilestones={true}
          onMilestoneMouseDown={vi.fn()}
          onMilestoneClick={onMilestoneClick}
          onMilestoneKeyReschedule={onMilestoneKeyReschedule}
        />,
      );
    });

    const diamond = tbody?.querySelector<HTMLElement>('[data-milestone-diamond="ms-inline"]') ?? null;
    expect(diamond).not.toBeNull();
    if (!diamond) return;

    await act(async () => {
      await Promise.resolve();
      diamond.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(onMilestoneKeyReschedule).toHaveBeenCalledWith(expect.objectContaining({ id: 'ms-inline' }), 1);

    await act(async () => {
      await Promise.resolve();
      diamond.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    expect(onMilestoneKeyReschedule).toHaveBeenCalledWith(expect.objectContaining({ id: 'ms-inline' }), -1);

    await act(async () => {
      await Promise.resolve();
      diamond.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onMilestoneClick).toHaveBeenCalledTimes(1);
  });

  it('restores focus on Alt+Arrow reorder only when focus was dropped, without stealing focus moved to another row', async () => {
    const rafQueue: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });

    const onReorder = vi.fn();
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <>
          <GanttRow
            {...baseProps}
            row={makeRow({ rowKey: 'ENG-1', id: 'ENG-1', uuid: 'uuid-1' })}
            onReorder={onReorder}
          />
          <GanttRow
            {...baseProps}
            row={makeRow({ rowKey: 'ENG-2', id: 'ENG-2', uuid: 'uuid-2', title: 'Second Task' })}
            onReorder={onReorder}
          />
        </>,
      );
    });

    const row1 = tbody?.querySelector<HTMLTableRowElement>('tr[data-task-id="ENG-1"]') ?? null;
    const row2 = tbody?.querySelector<HTMLTableRowElement>('tr[data-task-id="ENG-2"]') ?? null;
    expect(row1).not.toBeNull();
    expect(row2).not.toBeNull();
    if (!row1 || !row2) return;

    // Case 1: DOM move drops focus to body -> rAF restores focus to row1
    row1.focus();
    await act(async () => {
      await Promise.resolve();
      row1.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true }));
    });
    expect(onReorder).toHaveBeenCalledTimes(1);
    row1.blur();
    expect(document.activeElement).toBe(document.body);
    rafQueue.splice(0).forEach((cb) => {
      cb(0);
    });
    expect(document.activeElement).toBe(row1);

    // Case 2: Focus intentionally moves to row2 before rAF fires -> rAF must NOT steal focus back to row1
    await act(async () => {
      await Promise.resolve();
      row1.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true }));
    });
    expect(onReorder).toHaveBeenCalledTimes(2);
    row2.focus();
    expect(document.activeElement).toBe(row2);
    rafQueue.splice(0).forEach((cb) => {
      cb(0);
    });
    expect(document.activeElement).toBe(row2);
  });

  it('nudges bar dates by ±1 workday on Shift+ArrowRight/Left, skipping weekends and days off', async () => {
    const onRescheduleRangeRow = vi.fn(() => Promise.resolve());
    const daysOff = [
      { id: 'do-1', label: 'Midweek Off', startDate: '2026-05-13', endDate: '2026-05-13', assigneeName: null },
    ];

    // Row 1: Fri May 8 -> Tue May 12 (3 workdays); Shift+ArrowRight skips Sat/Sun -> Mon May 11 -> Wed May 13
    const weekendRow = makeRow({
      rowKey: 'ENG-1',
      id: 'ENG-1',
      uuid: 'uuid-1',
      startDate: '2026-05-08', // Fri
      due: '2026-05-12', // Tue (Fri, Mon, Tue = 3 workdays)
    });

    const dayOffRow = makeRow({
      rowKey: 'ENG-2',
      id: 'ENG-2',
      uuid: 'uuid-2',
      startDate: '2026-05-14', // Thu
      due: '2026-05-15', // Fri (Thu, Fri = 2 workdays)
    });

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <>
          <GanttRow {...baseProps} row={weekendRow} onRescheduleRangeRow={onRescheduleRangeRow} />
          <GanttRow {...baseProps} row={dayOffRow} daysOff={daysOff} onRescheduleRangeRow={onRescheduleRangeRow} />
        </>,
      );
    });

    const row1 = tbody?.querySelector<HTMLTableRowElement>('tr[data-task-id="ENG-1"]') ?? null;
    const row2 = tbody?.querySelector<HTMLTableRowElement>('tr[data-task-id="ENG-2"]') ?? null;
    expect(row1).not.toBeNull();
    expect(row2).not.toBeNull();
    if (!row1 || !row2) return;

    // Shift+ArrowRight on Friday start skips Sat/Sun -> Mon May 11 .. Wed May 13
    row1.focus();
    await act(async () => {
      await Promise.resolve();
      row1.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }));
    });
    expect(onRescheduleRangeRow).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ id: 'ENG-1' }),
      '2026-05-13',
      '2026-05-11',
    );

    // Shift+ArrowLeft on Monday May 11 -> Friday May 8 .. Monday May 11 (testing Shift+ArrowLeft over weekend)
    const mondayRow = makeRow({
      rowKey: 'ENG-3',
      id: 'ENG-3',
      uuid: 'uuid-3',
      startDate: '2026-05-11', // Mon
      due: '2026-05-12', // Tue (2 workdays)
    });
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <>
          <GanttRow {...baseProps} row={mondayRow} onRescheduleRangeRow={onRescheduleRangeRow} />
          <GanttRow {...baseProps} row={dayOffRow} daysOff={daysOff} onRescheduleRangeRow={onRescheduleRangeRow} />
        </>,
      );
    });
    const row3 = tbody?.querySelector<HTMLTableRowElement>('tr[data-task-id="ENG-3"]') ?? null;
    expect(row3).not.toBeNull();
    if (!row3) return;
    row3.focus();
    await act(async () => {
      await Promise.resolve();
      row3.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true }));
    });
    expect(onRescheduleRangeRow).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ id: 'ENG-3' }),
      '2026-05-11',
      '2026-05-08',
    );

    // Shift+ArrowLeft on Thu May 14 -> Fri May 15 with Wed May 13 off skips Wed -> Tue May 12 .. Thu May 14
    const row2After = tbody?.querySelector<HTMLTableRowElement>('tr[data-task-id="ENG-2"]') ?? null;
    expect(row2After).not.toBeNull();
    if (!row2After) return;
    row2After.focus();
    await act(async () => {
      await Promise.resolve();
      row2After.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true }));
    });
    expect(onRescheduleRangeRow).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ id: 'ENG-2' }),
      '2026-05-14',
      '2026-05-12',
    );
  });

  it('ignores Shift+ArrowLeft/Right on isExternalReadOnly rows and inside inline editors or inputs', async () => {
    const onRescheduleRangeRow = vi.fn(() => Promise.resolve());
    const editableRow = makeRow({
      rowKey: 'ENG-1',
      id: 'ENG-1',
      uuid: 'uuid-1',
      startDate: '2026-05-05',
      due: '2026-05-07',
    });
    const externalRow = makeRow({
      rowKey: 'EXT-1',
      id: 'EXT-1',
      uuid: 'uuid-ext-1',
      isExternal: true,
      startDate: '2026-05-05',
      due: '2026-05-07',
    });

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <>
          <GanttRow {...baseProps} row={editableRow} onRescheduleRangeRow={onRescheduleRangeRow} />
          <GanttRow
            {...baseProps}
            row={externalRow}
            isExternalReadOnly={true}
            onRescheduleRangeRow={onRescheduleRangeRow}
          />
        </>,
      );
    });

    const row1 = tbody?.querySelector<HTMLTableRowElement>('tr[data-task-id="ENG-1"]') ?? null;
    const extRow = tbody?.querySelector<HTMLTableRowElement>('tr[data-task-id="EXT-1"]') ?? null;
    expect(row1).not.toBeNull();
    expect(extRow).not.toBeNull();
    if (!row1 || !extRow) return;

    // External read-only row ignores Shift+ArrowRight/Left
    extRow.focus();
    await act(async () => {
      await Promise.resolve();
      extRow.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }));
      extRow.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true }));
    });
    expect(onRescheduleRangeRow).not.toHaveBeenCalled();

    // Focus inside inline title editor (<input data-inline-edit="title">) ignores Shift+ArrowRight/Left
    row1.focus();
    await act(async () => {
      await Promise.resolve();
      row1.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
    });
    const titleInput = row1.querySelector<HTMLInputElement>('input[data-inline-edit="title"]');
    expect(titleInput).not.toBeNull();
    if (!titleInput) return;
    titleInput.focus();
    await act(async () => {
      await Promise.resolve();
      titleInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }));
      titleInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true }));
    });
    expect(onRescheduleRangeRow).not.toHaveBeenCalled();

    // Cancel rename so row returns to normal state, then test interactive child (button) ignores Shift+Arrow
    await act(async () => {
      await Promise.resolve();
      titleInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    const statusButton = row1.querySelector<HTMLButtonElement>('td[data-column-key="status"] button');
    expect(statusButton).not.toBeNull();
    if (!statusButton) return;
    statusButton.focus();
    await act(async () => {
      await Promise.resolve();
      statusButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }));
    });
    expect(onRescheduleRangeRow).not.toHaveBeenCalled();

    // Ctrl/Meta/Alt+Shift+ArrowRight is ignored
    row1.focus();
    await act(async () => {
      await Promise.resolve();
      row1.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, ctrlKey: true, bubbles: true }),
      );
    });
    expect(onRescheduleRangeRow).not.toHaveBeenCalled();

    // Unscheduled row (no due date) is ignored, and project rows shift by calendar days
    const undatedRow = makeRow({ rowKey: 'ENG-NODUE', id: 'ENG-NODUE', uuid: 'uuid-nodue', startDate: null, due: '' });
    const projRow = makeRow({
      kind: 'project',
      rowKey: 'proj:p-1',
      id: 'P-1',
      uuid: 'p-1',
      startDate: '2026-05-08',
      due: '2026-05-10',
    });
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <>
          <GanttRow {...baseProps} row={undatedRow} onRescheduleRangeRow={onRescheduleRangeRow} />
          <GanttRow {...baseProps} row={projRow} onRescheduleRangeRow={onRescheduleRangeRow} />
        </>,
      );
    });
    const undatedTr = tbody?.querySelector<HTMLTableRowElement>('tr[data-row-key="ENG-NODUE"]') ?? null;
    const projTr = tbody?.querySelector<HTMLTableRowElement>('tr[data-row-key="proj:p-1"]') ?? null;
    expect(undatedTr).not.toBeNull();
    expect(projTr).not.toBeNull();
    if (!undatedTr || !projTr) return;

    undatedTr.focus();
    await act(async () => {
      await Promise.resolve();
      undatedTr.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }));
    });
    expect(onRescheduleRangeRow).not.toHaveBeenCalled();

    projTr.focus();
    await act(async () => {
      await Promise.resolve();
      projTr.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }));
    });
    expect(onRescheduleRangeRow).toHaveBeenCalledTimes(1);
    expect(onRescheduleRangeRow).toHaveBeenLastCalledWith(projRow, '2026-05-11', '2026-05-09');
  });
});
