// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeFilters } from '@/test/factories';
import FilterBar from './FilterBar';

describe('FilterBar', () => {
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

  const baseFilters = makeFilters();

  it('renders filter-bar without standalone search input, mobile Filter drawer, or Plan vs Actual button', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(<FilterBar filters={baseFilters} onFiltersChange={vi.fn()} />);
    });

    const bar = container?.querySelector('[data-testid="filter-bar"]');
    expect(bar).not.toBeNull();
    expect(container?.querySelector('input')).toBeNull();
    const buttons = Array.from(container?.querySelectorAll('button') ?? []);
    expect(buttons.find((b) => b.textContent.trim() === 'Filter')).toBeUndefined();
    expect(buttons.find((b) => b.textContent.includes('Plan vs Actual'))).toBeUndefined();
    expect(buttons).toHaveLength(0);
  });

  it('renders compact Completed toggle when status column is hidden', async () => {
    const onFiltersChange = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(<FilterBar filters={baseFilters} onFiltersChange={onFiltersChange} statusColumnHidden={true} />);
    });

    const completedBtn = Array.from(container?.querySelectorAll('button') ?? []).find(
      (b) => b.textContent.trim() === 'Completed',
    );
    expect(completedBtn).toBeDefined();

    await act(async () => {
      await Promise.resolve();
      completedBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(onFiltersChange).toHaveBeenCalledWith({
      ...baseFilters,
      showCompleted: false,
    });
  });

  it('renders active filter chips and resets all filters on Clear all', async () => {
    const onFiltersChange = vi.fn();
    const activeFilters = makeFilters({
      search: 'test',
      assignee: 'Alice',
      status: 'Done',
      dateFrom: '2026-05-01',
      dateTo: '2026-05-15',
      showCompleted: false,
    });

    await act(async () => {
      await Promise.resolve();
      root?.render(<FilterBar filters={activeFilters} onFiltersChange={onFiltersChange} />);
    });

    expect(container?.textContent).toContain('"test"');
    expect(container?.textContent).toContain('Alice');
    expect(container?.textContent).toContain('Done');
    expect(container?.textContent).toContain('2026-05-01 → 2026-05-15');
    expect(container?.textContent).toContain('Completed hidden');

    const clearAllBtn = Array.from(container?.querySelectorAll('button') ?? []).find(
      (b) => b.textContent.trim() === 'Clear all',
    );
    expect(clearAllBtn).toBeDefined();

    await act(async () => {
      await Promise.resolve();
      clearAllBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(onFiltersChange).toHaveBeenCalledWith({
      search: '',
      assignee: '',
      status: '',
      dateFrom: '',
      dateTo: '',
      showCompleted: true,
    });
  });

  it('does not render a Legend button (moved to Header)', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(<FilterBar filters={baseFilters} onFiltersChange={vi.fn()} />);
    });

    expect(container?.querySelector('[data-testid="legend-button"]')).toBeNull();
    expect(document.querySelector('[role="dialog"][aria-label="Chart legend"]')).toBeNull();
  });

  it('renders active search chip and clears search when chip clear button is clicked', async () => {
    const onFiltersChange = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(<FilterBar filters={{ ...baseFilters, search: 'valve' }} onFiltersChange={onFiltersChange} />);
    });

    expect(container?.textContent).toContain('"valve"');
    const clearChipBtn =
      container?.querySelector<HTMLButtonElement>('button[aria-label="Clear search filter"]') ?? null;
    expect(clearChipBtn).not.toBeNull();

    await act(async () => {
      await Promise.resolve();
      clearChipBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(onFiltersChange).toHaveBeenCalledWith({
      ...baseFilters,
      search: '',
    });
  });

  it('renders and triggers the Load all projects button when search/filter is active and unloaded projects exist', async () => {
    const onLoadAllProjects = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <FilterBar
          filters={{ ...baseFilters, search: '   ', showCompleted: false }}
          onFiltersChange={vi.fn()}
          unloadedProjectCount={4}
          onLoadAllProjects={onLoadAllProjects}
        />,
      );
    });
    expect(container?.querySelector('[data-testid="load-all-projects-btn"]')).toBeNull();

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <FilterBar
          filters={{ ...baseFilters, search: 'auth' }}
          onFiltersChange={vi.fn()}
          unloadedProjectCount={4}
          onLoadAllProjects={onLoadAllProjects}
        />,
      );
    });

    const btn = container?.querySelector<HTMLButtonElement>('[data-testid="load-all-projects-btn"]') ?? null;
    expect(btn).not.toBeNull();
    expect(btn?.textContent).toBe('Load all 4 projects to search issues');
    expect(btn?.disabled).toBe(false);

    await act(async () => {
      await Promise.resolve();
      btn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onLoadAllProjects).toHaveBeenCalledTimes(1);

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <FilterBar
          filters={{ ...baseFilters, assignee: 'Alice' }}
          onFiltersChange={vi.fn()}
          unloadedProjectCount={4}
          loadingAllProjects={true}
          onLoadAllProjects={onLoadAllProjects}
        />,
      );
    });

    const loadingBtn = container?.querySelector<HTMLButtonElement>('[data-testid="load-all-projects-btn"]') ?? null;
    expect(loadingBtn).not.toBeNull();
    expect(loadingBtn?.textContent).toBe('Loading projects…');
    expect(loadingBtn?.disabled).toBe(true);

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <FilterBar
          filters={{ ...baseFilters, status: 'Done' }}
          onFiltersChange={vi.fn()}
          unloadedProjectCount={0}
          onLoadAllProjects={onLoadAllProjects}
        />,
      );
    });
    expect(container?.querySelector('[data-testid="load-all-projects-btn"]')).toBeNull();
  });

  it('gives each active filter chip a distinct Clear <field> filter aria-label and clears only that field', async () => {
    const onFiltersChange = vi.fn();
    const activeFilters = makeFilters({
      search: 'valve',
      assignee: 'Alice',
      status: 'Done',
      dateFrom: '2026-05-01',
      dateTo: '2026-05-15',
      showCompleted: false,
    });

    await act(async () => {
      await Promise.resolve();
      root?.render(<FilterBar filters={activeFilters} onFiltersChange={onFiltersChange} />);
    });

    const clearSearch = container?.querySelector<HTMLButtonElement>('button[aria-label="Clear search filter"]');
    const clearAssignee = container?.querySelector<HTMLButtonElement>('button[aria-label="Clear assignee filter"]');
    const clearStatus = container?.querySelector<HTMLButtonElement>('button[aria-label="Clear status filter"]');
    const clearDate = container?.querySelector<HTMLButtonElement>('button[aria-label="Clear date range filter"]');
    const clearCompleted = container?.querySelector<HTMLButtonElement>(
      'button[aria-label="Clear completed tasks filter"]',
    );

    expect(clearSearch).not.toBeNull();
    expect(clearAssignee).not.toBeNull();
    expect(clearStatus).not.toBeNull();
    expect(clearDate).not.toBeNull();
    expect(clearCompleted).not.toBeNull();

    await act(async () => {
      await Promise.resolve();
      clearAssignee?.click();
    });
    expect(onFiltersChange).toHaveBeenCalledWith({
      ...activeFilters,
      assignee: '',
    });

    await act(async () => {
      await Promise.resolve();
      clearDate?.click();
    });
    expect(onFiltersChange).toHaveBeenCalledWith({
      ...activeFilters,
      dateFrom: '',
      dateTo: '',
    });
  });

  it('shows styled InfoTooltips on Cross-project and Edit external toggles without native title', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <FilterBar
          filters={baseFilters}
          onFiltersChange={vi.fn()}
          externalCount={3}
          showExternal={true}
          onShowExternalChange={vi.fn()}
          allowExternalEdits={false}
          onAllowExternalEditsChange={vi.fn()}
        />,
      );
    });

    const buttons = Array.from(container?.querySelectorAll('button') ?? []);
    const crossBtn = buttons.find((b) => b.textContent.includes('Cross-project'));
    const editExtBtn = buttons.find((b) => b.textContent.includes('Edit external'));
    expect(crossBtn).toBeDefined();
    expect(editExtBtn).toBeDefined();
    expect(crossBtn?.getAttribute('title')).toBeNull();
    expect(editExtBtn?.getAttribute('title')).toBeNull();

    await act(async () => {
      await Promise.resolve();
      crossBtn?.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain('cross-project dependency arrows');

    await act(async () => {
      await Promise.resolve();
      crossBtn?.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      editExtBtn?.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain('inline editing directly in Linear');
  });

  it('renders Sort chip and Sort Builder popover for adding, changing, flipping, reordering, removing, and clearing sort rules (IT-296)', async () => {
    const onSortRulesChange = vi.fn();

    // 1. Unsorted state shows compact "Sort" trigger and no clear chip
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <FilterBar
          filters={baseFilters}
          onFiltersChange={vi.fn()}
          sortRules={[]}
          visibleColumns={['id', 'task', 'priority', 'due']}
          onSortRulesChange={onSortRulesChange}
        />,
      );
    });

    const trigger = container?.querySelector<HTMLButtonElement>('[data-testid="sort-builder-trigger"]') ?? null;
    expect(trigger).not.toBeNull();
    expect(trigger?.textContent).toContain('Sort');
    expect(container?.querySelector('[data-testid="clear-sort-chip"]')).toBeNull();

    // Open Sort Builder popover -> focuses first interactive control
    await act(async () => {
      trigger?.click();
      await import('./SortBuilderPopover');
      await Promise.resolve();
    });
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="Sort schedule"]');
    expect(dialog).not.toBeNull();
    const addBtn = Array.from(dialog?.querySelectorAll('button') ?? []).find(
      (b) => b.textContent.trim() === '+ Add sort level',
    );
    expect(addBtn).toBeDefined();
    expect(document.activeElement).toBe(addBtn);

    // Click "+ Add sort level" -> adds first visible column ('id', 'asc')
    await act(async () => {
      addBtn?.click();
      await Promise.resolve();
    });
    expect(onSortRulesChange).toHaveBeenCalledWith([{ key: 'id', direction: 'asc' }]);

    // Escape closes popover and restores focus to trigger
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await Promise.resolve();
    });
    expect(document.body.querySelector('[role="dialog"][aria-label="Sort schedule"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // 2. Render with 2 active rules -> shows "Sorted: ..." chip + quick clear button
    onSortRulesChange.mockClear();
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <FilterBar
          filters={baseFilters}
          onFiltersChange={vi.fn()}
          sortRules={[
            { key: 'priority', direction: 'asc' },
            { key: 'due', direction: 'desc' },
          ]}
          visibleColumns={['id', 'task', 'priority', 'due']}
          onSortRulesChange={onSortRulesChange}
        />,
      );
    });
    expect(container?.querySelector('[data-testid="sort-builder-trigger"]')?.textContent).toContain(
      'Sorted: Priority ↑, Due ↓',
    );
    const clearChip = container?.querySelector<HTMLButtonElement>('[data-testid="clear-sort-chip"]');
    expect(clearChip).not.toBeNull();

    // Open popover and exercise column swap, direction flip, move up/down, remove, and Clear sort
    await act(async () => {
      container?.querySelector<HTMLButtonElement>('[data-testid="sort-builder-trigger"]')?.click();
      await Promise.resolve();
    });
    const openDialog = document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="Sort schedule"]');
    expect(openDialog).not.toBeNull();

    // Select 'due' for level 1 -> swaps cleanly with level 2 ('priority')
    const select1 = openDialog?.querySelector<HTMLSelectElement>('select[aria-label="Sort level 1 column"]');
    expect(select1).not.toBeNull();
    await act(async () => {
      if (select1) {
        select1.value = 'due';
        select1.dispatchEvent(new Event('change', { bubbles: true }));
      }
      await Promise.resolve();
    });
    expect(onSortRulesChange).toHaveBeenCalledWith([
      { key: 'due', direction: 'asc' },
      { key: 'priority', direction: 'desc' },
    ]);

    // Flip level 1 direction
    onSortRulesChange.mockClear();
    await act(async () => {
      openDialog?.querySelector<HTMLButtonElement>('[data-sort-rule-dir="priority"]')?.click();
      await Promise.resolve();
    });
    expect(onSortRulesChange).toHaveBeenCalledWith([
      { key: 'priority', direction: 'desc' },
      { key: 'due', direction: 'desc' },
    ]);

    // Move level 2 up
    onSortRulesChange.mockClear();
    await act(async () => {
      openDialog?.querySelector<HTMLButtonElement>('button[aria-label="Move level 2 up"]')?.click();
      await Promise.resolve();
    });
    expect(onSortRulesChange).toHaveBeenCalledWith([
      { key: 'due', direction: 'desc' },
      { key: 'priority', direction: 'asc' },
    ]);

    // Remove level 1
    onSortRulesChange.mockClear();
    await act(async () => {
      openDialog?.querySelector<HTMLButtonElement>('button[aria-label="Remove level 1"]')?.click();
      await Promise.resolve();
    });
    expect(onSortRulesChange).toHaveBeenCalledWith([{ key: 'due', direction: 'desc' }]);

    // Clear sort button inside popover
    onSortRulesChange.mockClear();
    const clearBtn = Array.from(openDialog?.querySelectorAll('button') ?? []).find(
      (b) => b.textContent.trim() === 'Clear sort',
    );
    await act(async () => {
      clearBtn?.click();
      await Promise.resolve();
    });
    expect(onSortRulesChange).toHaveBeenCalledWith([]);
    expect(document.body.querySelector('[role="dialog"][aria-label="Sort schedule"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // Quick clear × chip also clears directly and restores focus to trigger
    onSortRulesChange.mockClear();
    clearChip?.focus();
    await act(async () => {
      clearChip?.click();
      await Promise.resolve();
    });
    expect(onSortRulesChange).toHaveBeenCalledWith([]);
    expect(document.activeElement).toBe(trigger);
  });
});
