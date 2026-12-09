// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeRow as buildRow } from '@/test/factories';
import type { GanttRowItem, RowInlineEditHandlers } from '@/types';
import { DEFAULT_COLUMN_WIDTHS, DEFAULT_VISIBLE_COLUMNS } from '@/utils/scheduleColumns';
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
    chartStart: new Date('2026-05-01T00:00:00'),
    totalDays: 30,
    today: new Date('2026-05-10T00:00:00'),
    dayWidth: 20,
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
});
