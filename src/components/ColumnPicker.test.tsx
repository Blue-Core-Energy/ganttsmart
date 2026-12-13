// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_VISIBLE_COLUMNS, type ColumnKey } from '@/utils/scheduleColumns';
import ColumnPicker from './ColumnPicker';

describe('ColumnPicker', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      await Promise.resolve();
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
    vi.unstubAllGlobals();
  });

  function Harness({
    initialColumns = DEFAULT_VISIBLE_COLUMNS,
    onChangeSpy,
  }: {
    initialColumns?: ColumnKey[];
    onChangeSpy: (next: ColumnKey[]) => void;
  }) {
    const [open, setOpen] = useState(false);
    const [visible, setVisible] = useState<ColumnKey[]>(initialColumns);
    return (
      <ColumnPicker
        open={open}
        onOpenChange={setOpen}
        visible={visible}
        onChange={(next) => {
          setVisible(next);
          onChangeSpy(next);
        }}
      />
    );
  }

  it('opens popover, locks required and last-optional columns, toggles optional columns, resets defaults, and closes on Escape', async () => {
    const onChangeSpy = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(<Harness initialColumns={['task', 'due']} onChangeSpy={onChangeSpy} />);
    });

    const trigger = container?.querySelector<HTMLButtonElement>('button[aria-label="Choose columns"]');
    expect(trigger).not.toBeNull();
    if (!trigger) return;
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    await act(async () => {
      await Promise.resolve();
      trigger.click();
    });

    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const group = document.body.querySelector<HTMLElement>('[role="group"][aria-label="Columns"]');
    expect(group).not.toBeNull();
    if (!group) return;
    expect(trigger.getAttribute('aria-controls')).toBe(group.id);

    const checkboxes = Array.from(group.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
    const byLabel = (text: string) => {
      const cb = checkboxes.find((item) => item.closest('label')?.textContent.trim() === text);
      if (!cb) throw new Error(`Missing checkbox for ${text}`);
      return cb;
    };

    // Required 'Issue' and last optional 'Due date' are both locked
    expect(byLabel('Issue').disabled).toBe(true);
    expect(byLabel('Due date').disabled).toBe(true);
    expect(byLabel('Priority').disabled).toBe(false);

    // Enable Priority -> now Due date is no longer the last optional column
    await act(async () => {
      await Promise.resolve();
      byLabel('Priority').click();
    });
    expect(onChangeSpy).toHaveBeenLastCalledWith(['task', 'due', 'priority']);
    expect(byLabel('Due date').disabled).toBe(false);

    // Reorder via Move up/down buttons (IT-290)
    const priorityRow = group.querySelector<HTMLElement>('[data-column-picker-row="priority"]');
    const movePriorityUp = priorityRow?.querySelector<HTMLButtonElement>('[data-column-move="up"]');
    expect(movePriorityUp).not.toBeNull();
    await act(async () => {
      await Promise.resolve();
      movePriorityUp?.click();
    });
    expect(onChangeSpy).toHaveBeenLastCalledWith(['task', 'priority', 'due']);
    expect(
      Array.from(group.querySelectorAll<HTMLElement>('[data-column-picker-row]'))
        .slice(0, 3)
        .map((r) => r.dataset['columnPickerRow']),
    ).toEqual(['task', 'priority', 'due']);

    // Reorder via Alt+ArrowUp keyboard shortcut on focused checkbox
    const priorityCheckbox = priorityRow?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    await act(async () => {
      await Promise.resolve();
      priorityCheckbox?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true }));
    });
    expect(onChangeSpy).toHaveBeenLastCalledWith(['priority', 'task', 'due']);

    // Reorder via drag-and-drop (drag 'due' above 'priority')
    const dueRow = group.querySelector<HTMLElement>('[data-column-picker-row="due"]');
    const firstRow = group.querySelector<HTMLElement>('[data-column-picker-row="priority"]');
    if (dueRow && firstRow) {
      firstRow.getBoundingClientRect = () => ({
        top: 0,
        height: 28,
        bottom: 28,
        left: 0,
        right: 200,
        width: 200,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });
      const dataMap = new Map<string, string>();
      const dataTransfer = {
        setData: (k: string, v: string) => dataMap.set(k, v),
        getData: (k: string) => dataMap.get(k) ?? '',
        effectAllowed: 'move',
        dropEffect: 'move',
      };
      await act(async () => {
        dueRow.dispatchEvent(Object.assign(new Event('dragstart', { bubbles: true }), { dataTransfer }));
        await Promise.resolve();
      });
      await act(async () => {
        firstRow.dispatchEvent(
          Object.assign(new Event('dragover', { bubbles: true, cancelable: true }), { dataTransfer, clientY: 4 }),
        );
        firstRow.dispatchEvent(
          Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer, clientY: 4 }),
        );
        await Promise.resolve();
      });
      expect(onChangeSpy).toHaveBeenLastCalledWith(['due', 'priority', 'task']);
    }

    // Reset to defaults restores both default visibility and canonical order
    const resetBtn = Array.from(group.querySelectorAll('button')).find((b) => b.textContent === 'Reset to defaults');
    expect(resetBtn).toBeDefined();
    await act(async () => {
      await Promise.resolve();
      resetBtn?.click();
    });
    expect(onChangeSpy).toHaveBeenLastCalledWith([...DEFAULT_VISIBLE_COLUMNS]);

    // Escape closes popover and restores focus to trigger
    await act(async () => {
      await Promise.resolve();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(document.body.querySelector('[role="group"][aria-label="Columns"]')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });
});
