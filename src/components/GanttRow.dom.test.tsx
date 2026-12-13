// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeRow as buildRow, makeTask } from '@/test/factories';
import type { GanttRowItem, RowInlineEditHandlers, Task } from '@/types';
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

  it('disables drag grip and draggable attribute when isSorted is true', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(<GanttRow {...baseProps} row={makeRow({ rowKey: 'ENG-1', id: 'ENG-1' })} isSorted={true} />);
    });

    const tr = tbody?.querySelector<HTMLTableRowElement>('tr[data-row-key="ENG-1"]');
    const grip = tbody?.querySelector<HTMLElement>('[data-reorder-grip="ENG-1"]');
    expect(tr?.getAttribute('draggable')).toBe('false');
    expect(grip?.getAttribute('data-disabled')).toBe('true');
    expect(grip?.getAttribute('title')).toBe('Clear active sort to reorder rows manually');
    expect(grip?.className).toContain('cursor-not-allowed');
    expect(grip?.className).toContain('opacity-30');
  });

  it('renders reorder grip in the leftmost visible column before ID (or task when ID is hidden) and toggles draggable on mousedown/mouseup (IT-298)', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <GanttRow
          {...baseProps}
          visibleColumns={['id', 'task', 'status']}
          row={makeRow({ rowKey: 'ENG-1', id: 'ENG-1' })}
        />,
      );
    });

    const idCell = tbody?.querySelector('td[data-column-key="id"]');
    const taskCell = tbody?.querySelector('td[data-column-key="task"]');
    expect(idCell?.querySelector('[data-reorder-grip="ENG-1"]')).not.toBeNull();
    expect(taskCell?.querySelector('[data-reorder-grip="ENG-1"]')).toBeNull();

    const grip = idCell?.querySelector<HTMLElement>('[data-reorder-grip="ENG-1"]');
    const tr = tbody?.querySelector<HTMLTableRowElement>('tr[data-row-key="ENG-1"]');
    expect(tr?.getAttribute('draggable')).toBe('false');

    act(() => {
      grip?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(tr?.getAttribute('draggable')).toBe('true');

    act(() => {
      grip?.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    expect(tr?.getAttribute('draggable')).toBe('false');

    // When ID is hidden, grip follows leftmost visible column (task)
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <GanttRow {...baseProps} visibleColumns={['task', 'status']} row={makeRow({ rowKey: 'ENG-1', id: 'ENG-1' })} />,
      );
    });
    expect(tbody?.querySelector('td[data-column-key="task"] [data-reorder-grip="ENG-1"]')).not.toBeNull();
    expect(tbody?.querySelector('td[data-column-key="status"] [data-reorder-grip="ENG-1"]')).toBeNull();

    // Unfrozen leftmost cell applies `relative` so absolute grip stays anchored, and completed rows exclude grip from done opacity rules
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <GanttRow
          {...baseProps}
          visibleColumns={['id', 'task', 'status']}
          stickyOffsets={{}}
          row={makeRow({ rowKey: 'ENG-DONE', id: 'ENG-DONE', statusType: 'completed' })}
        />,
      );
    });
    const doneTr = tbody?.querySelector<HTMLTableRowElement>('tr[data-row-key="ENG-DONE"]');
    const doneFirstCell = doneTr?.querySelector<HTMLElement>('td[data-column-key="id"]');
    expect(doneFirstCell?.className).toContain('relative');
    expect(doneTr?.className).toContain(':not([data-reorder-grip])');
  });

  it('renders read-only project dependency names in Blocked by and Blocks cells with violation highlighting while keeping initiative rows as em-dash (IT-229)', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <GanttRow
          {...baseProps}
          visibleColumns={['task', 'blockedBy', 'blocks']}
          depViolation={['Core Platform']}
          row={makeRow({
            rowKey: 'proj:p-app',
            kind: 'project',
            id: 'APP',
            uuid: 'p-app',
            projectId: 'p-app',
            title: 'Mobile App',
            blockedBy: ['Core Platform', 'Auth Service'],
            blocks: ['Web Launch'],
          })}
        />,
      );
    });

    const blockedByCell = tbody?.querySelector<HTMLElement>('[data-blocked-by-cell="proj:p-app"]');
    const blocksCell = tbody?.querySelector<HTMLElement>('[data-blocks-cell="proj:p-app"]');
    expect(blockedByCell?.textContent).toBe('Core Platform, Auth Service');
    expect(blocksCell?.textContent).toBe('Web Launch');
    expect(blockedByCell?.querySelector('button')).toBeNull();
    expect(blocksCell?.querySelector('button')).toBeNull();
    expect(blockedByCell?.getAttribute('title')).toContain('Read-only');

    const spans = Array.from(blockedByCell?.querySelectorAll('span span') ?? []);
    const coreSpan = spans.find((s) => s.textContent === 'Core Platform');
    const authSpan = spans.find((s) => s.textContent === 'Auth Service');
    expect(coreSpan?.className).toContain('text-high');
    expect(authSpan?.className).not.toContain('text-high');

    // Clicking read-only project dependency cell does not open DependencyCellPopover
    await act(async () => {
      blockedByCell?.click();
      await Promise.resolve();
    });
    expect(document.body.querySelector('[role="listbox"]')).toBeNull();

    // Initiative rows keep em-dash
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <GanttRow
          {...baseProps}
          visibleColumns={['task', 'blockedBy', 'blocks']}
          row={makeRow({
            rowKey: 'init:i-1',
            kind: 'initiative',
            id: 'INIT',
            uuid: 'i-1',
            title: 'Program Alpha',
          })}
        />,
      );
    });
    expect(tbody?.querySelector('[data-blocked-by-cell="init:i-1"]')?.textContent).toBe('—');
    expect(tbody?.querySelector('[data-blocks-cell="init:i-1"]')?.textContent).toBe('—');
  });
});

describe('GanttRow numeric duration editor (IT-284)', () => {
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
    today: new Date('2026-05-11T00:00:00'), // Monday
    geometry: createTimelineGeometry({
      chartStart: new Date('2026-05-01T00:00:00'),
      totalDays: 30,
      dayWidth: 20,
      timeScale: 'day',
      fixedColsWidth: 0,
      today: new Date('2026-05-11T00:00:00'),
    }),
    visibleColumns: ['id', 'task', 'start', 'due', 'duration'] as typeof DEFAULT_VISIBLE_COLUMNS,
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

  async function enterDuration(
    rowEl: HTMLTableRowElement,
    id: string,
    value: string,
    key: 'Enter' | 'Escape' = 'Enter',
  ) {
    const btn = rowEl.querySelector<HTMLButtonElement>(`button[data-duration-cell="${id}"]`);
    expect(btn).not.toBeNull();
    if (!btn) return;
    await act(async () => {
      await Promise.resolve();
      btn.click();
    });
    expect(document.querySelector('[data-popover="start-date"]')).toBeNull();
    const input = rowEl.querySelector<HTMLInputElement>('input[data-inline-edit="duration"]');
    expect(input).not.toBeNull();
    if (!input) return;
    await act(async () => {
      await Promise.resolve();
      Reflect.set(HTMLInputElement.prototype, 'value', value, input);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      await Promise.resolve();
      input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    });
  }

  it('commits forward due date when startDate is set and rejects 0, negative, float, and non-numeric inputs', async () => {
    const onRescheduleRow = vi.fn(() => Promise.resolve());
    const onRescheduleStartRow = vi.fn(() => Promise.resolve());
    const onRescheduleRangeRow = vi.fn(() => Promise.resolve());
    const row = makeRow({
      rowKey: 'ENG-1',
      id: 'ENG-1',
      uuid: 'uuid-1',
      startDate: '2026-05-11', // Mon
      due: '2026-05-13', // Wed (3 workdays)
    });

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <GanttRow
          {...baseProps}
          row={row}
          onRescheduleRow={onRescheduleRow}
          onRescheduleStartRow={onRescheduleStartRow}
          onRescheduleRangeRow={onRescheduleRangeRow}
        />,
      );
    });

    const tr = tbody?.querySelector<HTMLTableRowElement>('tr[data-task-id="ENG-1"]') ?? null;
    expect(tr).not.toBeNull();
    if (!tr) return;

    for (const invalid of ['0', '-5', '2.5', 'abc', '']) {
      await enterDuration(tr, 'ENG-1', invalid);
      expect(onRescheduleRow).not.toHaveBeenCalled();
      expect(onRescheduleStartRow).not.toHaveBeenCalled();
      expect(onRescheduleRangeRow).not.toHaveBeenCalled();
    }

    // Valid duration with trailing 'd': 6 workdays from Mon May 11 -> Mon May 18
    await enterDuration(tr, 'ENG-1', '6d');
    expect(onRescheduleRow).toHaveBeenCalledTimes(1);
    expect(onRescheduleRow).toHaveBeenCalledWith(row, '2026-05-18');
  });

  it('never opens SingleDatePicker when startDate is missing and backward-computes startDate from due', async () => {
    const onRescheduleRow = vi.fn(() => Promise.resolve());
    const onRescheduleStartRow = vi.fn(() => Promise.resolve());
    const onRescheduleRangeRow = vi.fn(() => Promise.resolve());

    const explicitDueRow = makeRow({
      rowKey: 'ENG-2',
      id: 'ENG-2',
      uuid: 'uuid-2',
      startDate: null,
      due: '2026-05-15', // Fri
      isDueImplicit: false,
    });
    const implicitDueRow = makeRow({
      rowKey: 'ENG-3',
      id: 'ENG-3',
      uuid: 'uuid-3',
      startDate: null,
      due: '2026-05-15', // Fri
      isDueImplicit: true,
    });
    const projectDueOnlyRow = makeRow({
      kind: 'project',
      rowKey: 'proj:p-1',
      id: 'P-1',
      uuid: 'p-1',
      startDate: null,
      due: '2026-05-15',
    });

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <>
          <GanttRow
            {...baseProps}
            row={explicitDueRow}
            onRescheduleRow={onRescheduleRow}
            onRescheduleStartRow={onRescheduleStartRow}
            onRescheduleRangeRow={onRescheduleRangeRow}
          />
          <GanttRow
            {...baseProps}
            row={implicitDueRow}
            onRescheduleRow={onRescheduleRow}
            onRescheduleStartRow={onRescheduleStartRow}
            onRescheduleRangeRow={onRescheduleRangeRow}
          />
          <GanttRow
            {...baseProps}
            row={projectDueOnlyRow}
            onRescheduleRow={onRescheduleRow}
            onRescheduleStartRow={onRescheduleStartRow}
            onRescheduleRangeRow={onRescheduleRangeRow}
          />
        </>,
      );
    });

    const tr2 = tbody?.querySelector<HTMLTableRowElement>('tr[data-task-id="ENG-2"]') ?? null;
    const tr3 = tbody?.querySelector<HTMLTableRowElement>('tr[data-task-id="ENG-3"]') ?? null;
    const trP = tbody?.querySelector<HTMLTableRowElement>('tr[data-row-key="proj:p-1"]') ?? null;
    expect(tr2).not.toBeNull();
    expect(tr3).not.toBeNull();
    expect(trP).not.toBeNull();
    if (!tr2 || !tr3 || !trP) return;

    // Explicit due: 5 workdays ending Fri May 15 -> Mon May 11 via onRescheduleStartRow
    await enterDuration(tr2, 'ENG-2', '5');
    expect(onRescheduleStartRow).toHaveBeenCalledTimes(1);
    expect(onRescheduleStartRow).toHaveBeenLastCalledWith(explicitDueRow, '2026-05-11');

    // Implicit due: 6 workdays ending Fri May 15 -> Fri May 08 via onRescheduleRangeRow(due, start)
    await enterDuration(tr3, 'ENG-3', '6');
    expect(onRescheduleRangeRow).toHaveBeenCalledTimes(1);
    expect(onRescheduleRangeRow).toHaveBeenLastCalledWith(implicitDueRow, '2026-05-15', '2026-05-08');

    // Project due-only: 5 calendar days ending Fri May 15 -> Mon May 11 via onRescheduleStartRow
    await enterDuration(trP, 'proj:p-1', '5');
    expect(onRescheduleStartRow).toHaveBeenCalledTimes(2);
    expect(onRescheduleStartRow).toHaveBeenLastCalledWith(projectDueOnlyRow, '2026-05-11');
  });

  it('schedules unscheduled rows from latest active scheduled blocker (or today) via triggerRescheduleRange', async () => {
    const onRescheduleRangeRow = vi.fn(() => Promise.resolve());

    const activeBlocker = makeTask({
      id: 'ENG-10',
      uuid: 'uuid-10',
      due: '2026-05-15', // Fri -> next workday is Mon May 18
      statusType: 'started',
    });
    const doneBlocker = makeTask({
      id: 'ENG-11',
      uuid: 'uuid-11',
      due: '2026-05-29',
      statusType: 'completed',
      completedAt: '2026-05-10',
    });
    const unscheduledBlocker = makeTask({
      id: 'ENG-12',
      uuid: 'uuid-12',
      due: '2026-05-29',
      isUnscheduled: true,
    });
    const canceledBlocker = makeTask({
      id: 'ENG-13',
      uuid: 'uuid-13',
      due: '2026-06-05',
      statusType: 'canceled',
    });
    const duplicateBlocker = makeTask({
      id: 'ENG-14',
      uuid: 'uuid-14',
      due: '2026-06-12',
      statusType: 'duplicate',
    });
    const taskMap = new Map<string, Task>([
      [activeBlocker.id, activeBlocker],
      [doneBlocker.id, doneBlocker],
      [unscheduledBlocker.id, unscheduledBlocker],
      [canceledBlocker.id, canceledBlocker],
      [duplicateBlocker.id, duplicateBlocker],
    ]);

    const unschedWithBlocker = makeRow({
      rowKey: 'ENG-20',
      id: 'ENG-20',
      uuid: 'uuid-20',
      startDate: null,
      due: '',
      isUnscheduled: true,
      blockedBy: ['ENG-10', 'ENG-11', 'ENG-12', 'ENG-13', 'ENG-14'],
    });
    const unschedNoBlocker = makeRow({
      rowKey: 'ENG-21',
      id: 'ENG-21',
      uuid: 'uuid-21',
      startDate: null,
      due: '',
      isUnscheduled: true,
    });
    const unschedProject = makeRow({
      kind: 'project',
      rowKey: 'proj:p-2',
      id: 'P-2',
      uuid: 'p-2',
      startDate: null,
      due: '',
      isUnscheduled: true,
    });

    const weekendToday = new Date('2026-05-09T00:00:00'); // Sat -> snaps to Mon May 11

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <>
          <GanttRow
            {...baseProps}
            today={weekendToday}
            row={unschedWithBlocker}
            getTaskByIdMap={() => taskMap}
            onRescheduleRangeRow={onRescheduleRangeRow}
          />
          <GanttRow
            {...baseProps}
            today={weekendToday}
            row={unschedNoBlocker}
            onRescheduleRangeRow={onRescheduleRangeRow}
          />
          <GanttRow
            {...baseProps}
            today={weekendToday}
            row={unschedProject}
            onRescheduleRangeRow={onRescheduleRangeRow}
          />
        </>,
      );
    });

    const tr20 = tbody?.querySelector<HTMLTableRowElement>('tr[data-task-id="ENG-20"]') ?? null;
    const tr21 = tbody?.querySelector<HTMLTableRowElement>('tr[data-task-id="ENG-21"]') ?? null;
    const trP2 = tbody?.querySelector<HTMLTableRowElement>('tr[data-row-key="proj:p-2"]') ?? null;
    expect(tr20).not.toBeNull();
    expect(tr21).not.toBeNull();
    expect(trP2).not.toBeNull();
    if (!tr20 || !tr21 || !trP2) return;

    // Issue with active blocker Fri May 15 -> Mon May 18 + 3 workdays -> Wed May 20
    await enterDuration(tr20, 'ENG-20', '3');
    expect(onRescheduleRangeRow).toHaveBeenNthCalledWith(1, unschedWithBlocker, '2026-05-20', '2026-05-18');

    // Issue with no active blocker on Sat May 09 -> Mon May 11 + 5 workdays -> Fri May 15
    await enterDuration(tr21, 'ENG-21', '5');
    expect(onRescheduleRangeRow).toHaveBeenNthCalledWith(2, unschedNoBlocker, '2026-05-15', '2026-05-11');

    // Unscheduled project anchors directly to today (Sat May 09) + 5 calendar days -> Wed May 13
    await enterDuration(trP2, 'proj:p-2', '5');
    expect(onRescheduleRangeRow).toHaveBeenNthCalledWith(3, unschedProject, '2026-05-13', '2026-05-09');
  });
});

describe('GanttRow Critical Path highlighting (IT-287)', () => {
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

  it('applies ring-2 ring-accent and border-l-accent to critical rows while using opaque bar-dimmed (no opacity-*) on non-critical rows', async () => {
    const critRow = makeRow({
      rowKey: 'ENG-1',
      id: 'ENG-1',
      uuid: 'u-1',
      title: 'Critical Task',
      status: 'In Progress',
      statusType: 'started',
      startDate: '2026-05-04',
      due: '2026-05-15',
    });
    const dimmedRow = makeRow({
      rowKey: 'ENG-2',
      id: 'ENG-2',
      uuid: 'u-2',
      title: 'Slack Task',
      status: 'In Progress',
      statusType: 'started',
      startDate: '2026-05-04',
      due: '2026-05-12',
    });

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <>
          <GanttRow {...baseProps} row={critRow} isCritical={true} isDimmedByCriticalPath={false} />
          <GanttRow {...baseProps} row={dimmedRow} isCritical={false} isDimmedByCriticalPath={true} />
        </>,
      );
    });

    const critTr = tbody?.querySelector<HTMLTableRowElement>('tr[data-task-id="ENG-1"]');
    const critBar = tbody?.querySelector<HTMLElement>('[data-task-bar="ENG-1"]');
    const critFirstTd = critTr?.querySelector<HTMLTableCellElement>('td:first-child');
    expect(critTr?.getAttribute('data-critical')).toBe('true');
    expect(critFirstTd?.className).toContain('border-l-critical');
    expect(critBar?.className).toContain('ring-2');
    expect(critBar?.className).toContain('ring-critical');
    expect(critBar?.className).toContain('bar-in-progress');
    expect(critBar?.className).not.toContain('bar-dimmed');

    const dimmedTr = tbody?.querySelector<HTMLTableRowElement>('tr[data-task-id="ENG-2"]');
    const dimmedBar = tbody?.querySelector<HTMLElement>('[data-task-bar="ENG-2"]');
    const dimmedTitle = dimmedTr?.querySelector<HTMLElement>('[data-task-title="ENG-2"]');
    expect(dimmedTr?.getAttribute('data-critical-dimmed')).toBe('true');
    expect(dimmedTr?.className).not.toContain('opacity-40');
    expect(dimmedTitle?.className).toContain('text-text-secondary');
    expect(dimmedBar?.getAttribute('data-critical-dimmed')).toBe('true');
    expect(dimmedBar?.className).toContain('bar-dimmed');
    expect(dimmedBar?.className).toContain('text-white');
    expect(dimmedBar?.className).not.toContain('bar-in-progress');
    expect(dimmedBar?.className).not.toMatch(/\bopacity-\d+/);
  });
});

describe('GanttRow title click & inline rename (IT-283)', () => {
  let tbody: HTMLTableSectionElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const table = document.createElement('table');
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
    tbody?.parentElement?.remove();
    tbody = null;
    root = null;
    vi.unstubAllGlobals();
  });

  const noopInlineEdit: RowInlineEditHandlers = {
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
      timeScale: 'day' as const,
      fixedColsWidth: 0,
      today: new Date('2026-05-10T00:00:00'),
    }),
    visibleColumns: DEFAULT_VISIBLE_COLUMNS,
    colWidths: DEFAULT_COLUMN_WIDTHS,
    onRescheduleRow: vi.fn(() => Promise.resolve()),
    onRescheduleStartRow: vi.fn(() => Promise.resolve()),
    onRescheduleRangeRow: vi.fn(() => Promise.resolve()),
    rowInlineEdit: noopInlineEdit,
    onMilestoneMouseDown: vi.fn(),
    onMilestoneClick: vi.fn(),
    onMilestoneKeyReschedule: vi.fn(),
    onConnectStart: vi.fn(),
    onCreateRelationsByIdentifiers: vi.fn(() => Promise.resolve({ added: [], failed: [] })),
    onRemoveRelation: vi.fn(() => Promise.resolve()),
    onReorder: vi.fn(),
  };

  it('opens DetailPanel on title click for issue, project, initiative, external, and unscheduled-external rows while pencil / F2 triggers rename', async () => {
    const onOpenDetail = vi.fn();
    const renameRow = vi.fn().mockResolvedValue(undefined);
    const issueRow = makeRow({ id: 'ENG-10', uuid: 'u-10', title: 'Issue Ten' });
    const projRow = makeRow({
      rowKey: 'proj:p-1',
      kind: 'project',
      id: 'PROJ',
      uuid: 'p-1',
      title: 'Project Alpha',
      projectId: 'p-1',
      projectName: 'Project Alpha',
    });
    const initRow = makeRow({
      rowKey: 'init:i-1',
      kind: 'initiative',
      id: 'INIT',
      uuid: 'i-1',
      title: 'Initiative One',
    });
    const extRow = makeRow({
      id: 'EXT-1',
      uuid: 'u-ext',
      title: 'External Issue',
      isExternal: true,
    });
    const unschedExtRow = makeRow({
      id: 'EXT-2',
      uuid: 'u-ext-2',
      title: 'Unscheduled External',
      isExternal: true,
      isUnscheduledExternal: true,
      due: '',
    });

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <>
          <GanttRow
            {...baseProps}
            row={issueRow}
            rowInlineEdit={{ ...noopInlineEdit, renameRow }}
            onOpenDetail={onOpenDetail}
          />
          <GanttRow
            {...baseProps}
            row={projRow}
            rowInlineEdit={{ ...noopInlineEdit, renameRow }}
            onOpenDetail={onOpenDetail}
          />
          <GanttRow
            {...baseProps}
            row={initRow}
            rowInlineEdit={{ ...noopInlineEdit, renameRow }}
            onOpenDetail={onOpenDetail}
          />
          <GanttRow
            {...baseProps}
            row={extRow}
            isExternalReadOnly
            rowInlineEdit={{ ...noopInlineEdit, renameRow }}
            onOpenDetail={onOpenDetail}
          />
          <GanttRow
            {...baseProps}
            row={unschedExtRow}
            rowInlineEdit={{ ...noopInlineEdit, renameRow }}
            onOpenDetail={onOpenDetail}
          />
        </>,
      );
    });

    const clickEl = async (selector: string) => {
      const el = tbody?.querySelector<HTMLElement>(selector);
      expect(el).not.toBeNull();
      await act(async () => {
        await Promise.resolve();
        el?.click();
      });
      return el;
    };

    const issueTitleBtn = await clickEl('[data-task-title="ENG-10"]');
    expect(issueTitleBtn?.getAttribute('aria-label')).toBe('View details for Issue Ten');
    expect(onOpenDetail).toHaveBeenLastCalledWith(issueRow);
    expect(tbody?.querySelector('input[data-inline-edit="title"]')).toBeNull();

    await clickEl('[data-task-title="proj:p-1"]');
    expect(onOpenDetail).toHaveBeenLastCalledWith(projRow);

    await clickEl('[data-task-title="init:i-1"]');
    expect(onOpenDetail).toHaveBeenLastCalledWith(initRow);

    await clickEl('[data-task-title="EXT-1"]');
    expect(onOpenDetail).toHaveBeenLastCalledWith(extRow);
    expect(tbody?.querySelector('[data-rename-title="EXT-1"]')).toBeNull();

    await clickEl('[data-task-title="EXT-2"]');
    expect(onOpenDetail).toHaveBeenLastCalledWith(unschedExtRow);
    expect(tbody?.querySelector('[data-rename-title="EXT-2"]')).toBeNull();
    expect(onOpenDetail).toHaveBeenCalledTimes(5);

    // Enter on focused title button does not double-fire via <tr> onKeyDown
    if (issueTitleBtn) {
      await act(async () => {
        await Promise.resolve();
        issueTitleBtn.focus();
        issueTitleBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      expect(onOpenDetail).toHaveBeenCalledTimes(5);

      // F2 while focused on the title button starts inline rename
      await act(async () => {
        await Promise.resolve();
        issueTitleBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
      });
      const f2Input = tbody?.querySelector<HTMLInputElement>('input[data-inline-edit="title"]');
      expect(f2Input?.value).toBe('Issue Ten');
      await act(async () => {
        await Promise.resolve();
        f2Input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      expect(tbody?.querySelector('input[data-inline-edit="title"]')).toBeNull();
    }

    // Clicking the hover pencil button opens inline rename without calling onOpenDetail
    await clickEl('[data-rename-title="proj:p-1"]');
    expect(onOpenDetail).toHaveBeenCalledTimes(5);
    const titleInput = tbody?.querySelector<HTMLInputElement>('input[data-inline-edit="title"]');
    expect(titleInput).not.toBeNull();
    expect(titleInput?.value).toBe('Project Alpha');

    if (titleInput) {
      await act(async () => {
        await Promise.resolve();
        Reflect.set(HTMLInputElement.prototype, 'value', 'Project Alpha v2', titleInput);
        titleInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        await Promise.resolve();
        titleInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      expect(renameRow).toHaveBeenCalledWith(expect.objectContaining({ uuid: 'p-1' }), 'Project Alpha v2');
    }
  });
});
