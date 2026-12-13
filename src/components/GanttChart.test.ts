// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import GanttChart from './GanttChart';
import { registerMilestonePanelHandlers } from './milestonePanelStore';
import { makeFilters, makeIssueRow, makeMilestone, makeRow, makeTask as buildTask } from '@/test/factories';
import { computeLayoutDensity } from '@/utils/ganttLayout';
import { DEFAULT_COLUMN_WIDTHS, DEFAULT_VISIBLE_COLUMNS, MAX_COLUMN_WIDTH } from '@/utils/scheduleColumns';
import type { Milestone, RowInlineEditHandlers, Task } from '@/types';

const makeTask = (overrides: Partial<Task> = {}): Task =>
  buildTask({ startDate: '2026-05-01', status: 'In Progress', statusType: 'started', ...overrides });

const baseMilestone = makeMilestone({
  name: 'Beta Release',
  description: 'Initial release',
  targetDate: '2026-05-10',
  sortOrder: 1,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
});

const makeTestRow = (t: Task) => makeIssueRow(t);

const noopRowInlineEdit: RowInlineEditHandlers = {
  loadWorkflowStates: vi.fn().mockResolvedValue([]),
  loadAssignableUsers: vi.fn().mockResolvedValue([]),
  loadProjectStatuses: vi.fn().mockResolvedValue([]),
  setStatus: vi.fn().mockResolvedValue(undefined),
  setAssignee: vi.fn().mockResolvedValue(undefined),
  setPriority: vi.fn().mockResolvedValue(undefined),
  renameRow: vi.fn().mockResolvedValue(undefined),
};

const defaultChartCallbacks = {
  onReschedule: () => Promise.resolve(),
  onRescheduleRow: () => Promise.resolve(),
  onRescheduleStartRow: () => Promise.resolve(),
  onRescheduleRangeRow: () => Promise.resolve(),
  rowInlineEdit: noopRowInlineEdit,
  onCreateRelation: () => Promise.resolve(),
  onCreateRelationsByIdentifiers: () => Promise.resolve({ added: [], failed: [] }),
  onRemoveRelation: () => Promise.resolve(),
  onUpdateMilestoneDate: () => Promise.resolve(true),
  onReorder: () => undefined,
};

type ChartProps = React.ComponentProps<typeof GanttChart>;
type ChartTestInput = Omit<ChartProps, keyof typeof defaultChartCallbacks> & Partial<typeof defaultChartCallbacks>;

function withChartDefaults(props: ChartTestInput): ChartProps {
  return {
    ...defaultChartCallbacks,
    ...props,
  };
}

function withRows(props: ChartTestInput): ChartProps {
  const scheduledRows = props.rows ?? props.tasks.map(makeTestRow);
  const unschedRows = props.rows
    ? []
    : (props.unscheduledTasks ?? []).map((t) => makeTestRow({ ...t, due: '', isUnscheduled: true }));
  return {
    ...defaultChartCallbacks,
    ...props,
    rows: [...scheduledRows, ...unschedRows],
  };
}

describe('GanttChart pinned milestone row', () => {
  const defaultProps = {
    tasks: [makeTask()],
    unscheduledTasks: [],
    milestones: [],
    loading: false,
    error: '',
    dayWidth: 30,
    timeScale: 'day' as const,
  };

  it('always renders the pinned milestone row when tasks are shown, even with no milestones', () => {
    const html = renderToStaticMarkup(createElement(GanttChart, withRows({ ...defaultProps, milestones: [] })));
    expect(html).toContain('data-milestone-row');
    expect(html).toContain('data-collapse-toggle="__milestones__"');
    expect(html).toContain('Milestones');
    expect(html).toContain('data-testid="milestones-count"');
    expect(html).not.toContain('data-milestone-diamond');
  });

  it('renders the pinned milestone row when milestones exist even with 0 tasks, and omits when both are empty', () => {
    const withMsHtml = renderToStaticMarkup(
      createElement(GanttChart, withRows({ ...defaultProps, tasks: [], milestones: [baseMilestone] })),
    );
    expect(withMsHtml).toContain('data-milestone-row');

    const emptyHtml = renderToStaticMarkup(
      createElement(GanttChart, withRows({ ...defaultProps, tasks: [], milestones: [] })),
    );
    expect(emptyHtml).not.toContain('data-milestone-row');
    expect(emptyHtml).toContain('No tasks to display');
  });

  it('renders pinned milestone row when milestones are present within chart range', () => {
    const html = renderToStaticMarkup(
      createElement(GanttChart, withRows({ ...defaultProps, milestones: [baseMilestone] })),
    );
    expect(html).toContain('data-milestone-row');
    expect(html).toContain('data-milestone-diamond="ms-1"');
    expect(html).toContain('Milestones');
    expect(html).toContain('Beta Release');
  });

  it('renders draggable milestone diamonds when onUpdateMilestoneDate is provided', () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined);
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...defaultProps,
          milestones: [baseMilestone],
          onUpdateMilestoneDate: onUpdate,
        }),
      ),
    );
    expect(html).toContain('data-milestone-diamond="ms-1"');
    const diamondMatch = html.match(/data-milestone-diamond="ms-1"[^>]*class="([^"]*)"/);
    expect(diamondMatch?.[1]).toContain('cursor-grab');
    expect(diamondMatch?.[1]).not.toContain('cursor-pointer');
    expect(html).toContain('drag to reschedule, click for details');
  });
});

const makeUnscheduledTask = (id: string, uuid: string, title: string): Task =>
  makeTask({
    id,
    uuid,
    title,
    due: '',
    startDate: '',
    priorityVal: 4,
    priority: 'Low',
    status: 'Backlog',
    statusType: 'backlog',
    assignee: 'Bob',
  });

describe('GanttChart unscheduled section and exports', () => {
  const baseProps = {
    tasks: [makeTask()],
    unscheduledTasks: [],
    milestones: [],
    loading: false,
    error: '',
    dayWidth: 20,
  };

  it('renders unscheduled tasks inline inside the main table with blank timeline cells and no top Unscheduled drawer', () => {
    const unscheduledTasks = [
      makeUnscheduledTask('ENG-101', 'u-101', 'Draft architectural proposal'),
      makeUnscheduledTask('ENG-102', 'u-102', 'Order pressure test valves'),
    ];

    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...baseProps,
          unscheduledTasks,
        }),
      ),
    );

    expect(html).not.toContain('data-testid="unscheduled-section"');
    expect(html).not.toContain('data-testid="unscheduled-list-container"');
    expect(html).toContain('tr data-row-kind="issue" data-row-key="ENG-101"');
    expect(html).toContain('Draft architectural proposal');
    expect(html).toContain('ENG-102');
    expect(html).toContain('Order pressure test valves');
    // Unscheduled rows have no bar on the timeline
    expect(html).not.toContain('data-task-bar="ENG-101"');
    expect(html).not.toContain('data-task-bar="ENG-102"');
  });

  it('renders derived milestones on the pinned row and shows scheduled/total count badge when undated milestones exist', () => {
    const derivedMilestone: Milestone = {
      id: 'ms-derived',
      name: 'Derived Beta',
      targetDate: null,
      sortOrder: 1,
    };
    const emptyMilestone: Milestone = {
      id: 'ms-empty',
      name: 'Future Phase',
      targetDate: null,
      sortOrder: 2,
    };
    const taskLinked = makeTask({ id: 'ENG-10', uuid: 'u-10', due: '2026-05-15', milestoneId: 'ms-derived' });
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...baseProps,
          tasks: [taskLinked],
          unscheduledTasks: [],
          milestones: [derivedMilestone, emptyMilestone],
          onUpdateMilestoneDate: vi.fn().mockResolvedValue(undefined),
        }),
      ),
    );

    expect(html).toContain('data-milestone-diamond="ms-derived"');
    expect(html).toContain('data-milestone-implicit="true"');
    expect(html).toContain('~2026-05-15');
    expect(html).not.toContain('data-testid="unscheduled-section"');
    expect(html).toContain('data-testid="milestones-count"');
    expect(html).toContain('>1/2<');
  });

  it('renders the main schedule table with expandable MILESTONES row when only unscheduled milestones exist', () => {
    const emptyMilestone: Milestone = {
      id: 'ms-only',
      name: 'Solo Unscheduled MS',
      targetDate: null,
    };
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...baseProps,
          tasks: [],
          unscheduledTasks: [],
          milestones: [emptyMilestone],
          expandedRowKeys: new Set(['__milestones__']),
        }),
      ),
    );

    expect(html).not.toContain('No tasks to display');
    expect(html).not.toContain('No issues with dates yet');
    expect(html).toContain('data-milestone-row');
    expect(html).toContain('>0/1<');
    expect(html).toContain('data-milestone-subrow="ms-only"');
    expect(html).toContain('Solo Unscheduled MS');
  });

  it('omits unscheduled drawer completely when there are no unscheduled tasks', () => {
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...baseProps,
          unscheduledTasks: [],
        }),
      ),
    );

    expect(html).not.toContain('data-testid="unscheduled-section"');
    expect(html).not.toContain('Unscheduled');
  });

  it('renders main table centered around today with blank timeline cells when only unscheduled tasks exist', () => {
    const unscheduledTasks = [makeUnscheduledTask('ENG-201', 'u-201', 'Task without schedule')];

    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...baseProps,
          tasks: [],
          unscheduledTasks,
        }),
      ),
    );

    expect(html).not.toContain('No issues with dates yet');
    expect(html).toContain('id="gantt-export-target"');
    expect(html).toContain('<table');
    expect(html).toContain('ENG-201');
    expect(html).toContain('Task without schedule');
    expect(html).not.toContain('data-task-bar="ENG-201"');
    expect(html).toContain('data-today-cell="true"');
  });

  it('renders "No tasks to display" when neither scheduled nor unscheduled tasks exist', () => {
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...baseProps,
          tasks: [],
          unscheduledTasks: [],
        }),
      ),
    );

    expect(html).toContain('No tasks to display');
    expect(html).not.toContain('<table');
  });
});

describe('GanttChart column header filters', () => {
  const baseFilters = makeFilters();

  const defaultProps = {
    tasks: [makeTask()],
    unscheduledTasks: [],
    milestones: [],
    loading: false,
    error: '',
    dayWidth: 30,
    timeScale: 'day' as const,
    assignees: ['Alice', 'Bob'],
    statuses: ['In Progress', 'Done'],
  };

  it('renders filter trigger buttons on filterable columns (assignee, status, due) when filters prop is provided', () => {
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...defaultProps,
          filters: baseFilters,
          onFiltersChange: vi.fn(),
        }),
      ),
    );
    expect(html).toContain('data-testid="column-filter-assignee"');
    expect(html).toContain('data-testid="column-filter-status"');
    expect(html).toContain('data-testid="column-filter-due"');
    // Non-filterable columns like task and id have no filter trigger button
    expect(html).not.toContain('data-testid="column-filter-task"');
    expect(html).not.toContain('data-testid="column-filter-id"');
  });

  it('marks column as active when that column has an active filter', () => {
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...defaultProps,
          filters: { ...baseFilters, assignee: 'Alice' },
          onFiltersChange: vi.fn(),
        }),
      ),
    );
    const assigneeMatch = html.match(/<th[^>]*data-column-key="assignee"[^>]*>/);
    expect(assigneeMatch).not.toBeNull();
    expect(assigneeMatch?.[0]).toContain('data-filter-active="true"');

    const statusMatch = html.match(/<th[^>]*data-column-key="status"[^>]*>/);
    expect(statusMatch).not.toBeNull();
    expect(statusMatch?.[0]).not.toContain('data-filter-active="true"');
  });

  it('marks BOTH start and due columns active when date range filter is set', () => {
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...defaultProps,
          selectedColumns: ['task', 'start', 'due'],
          filters: { ...baseFilters, dateFrom: '2026-05-01', dateTo: '2026-05-15' },
          onFiltersChange: vi.fn(),
        }),
      ),
    );
    const startMatch = html.match(/<th[^>]*data-column-key="start"[^>]*>/);
    expect(startMatch).not.toBeNull();
    expect(startMatch?.[0]).toContain('data-filter-active="true"');

    const dueMatch = html.match(/<th[^>]*data-column-key="due"[^>]*>/);
    expect(dueMatch).not.toBeNull();
    expect(dueMatch?.[0]).toContain('data-filter-active="true"');
  });

  it('marks status column active when completed tasks are hidden', () => {
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...defaultProps,
          filters: { ...baseFilters, showCompleted: false },
          onFiltersChange: vi.fn(),
        }),
      ),
    );
    const statusMatch = html.match(/<th[^>]*data-column-key="status"[^>]*>/);
    expect(statusMatch).not.toBeNull();
    expect(statusMatch?.[0]).toContain('data-filter-active="true"');
  });

  it('renders interactive Clear filters button in empty state when filters are active', () => {
    const onFiltersChange = vi.fn();
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...defaultProps,
          tasks: [],
          unscheduledTasks: [],
          filters: { ...baseFilters, assignee: 'Alice' },
          onFiltersChange,
        }),
      ),
    );
    expect(html).toContain('Clear filters');
    expect(html).toContain('<button type="button" class="px-2 py-1 bg-bg-hover');
  });

  it('renders compact search input inside task column header with accessibility, export-hide, and print:hidden attributes', () => {
    const projectHtml = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...defaultProps,
          filters: baseFilters,
          onFiltersChange: vi.fn(),
        }),
      ),
    );
    const taskHeaderMatch = projectHtml.match(/<th[^>]*data-column-key="task"[^>]*>[\s\S]*?<\/th>/);
    expect(taskHeaderMatch).not.toBeNull();
    const taskHeaderHtml = taskHeaderMatch?.[0] ?? '';
    expect(taskHeaderHtml).toContain('data-testid="search-toggle"');
    expect(taskHeaderHtml).toContain('aria-expanded="false"');
    expect(taskHeaderHtml).toContain('aria-label="Search tasks…"');
    expect(taskHeaderHtml).toContain('data-export-hide="true"');
    expect(taskHeaderHtml).toContain('print:hidden');
    expect(taskHeaderHtml).not.toContain('data-search-input="true"');
    expect(taskHeaderHtml).not.toContain('aria-label="Clear search"');

    const initiativeHtml = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...defaultProps,
          activeScope: { kind: 'initiative', id: 'init-1' },
          filters: { ...baseFilters, search: 'valve' },
          onFiltersChange: vi.fn(),
        }),
      ),
    );
    const initTaskHeader = initiativeHtml.match(/<th[^>]*data-column-key="task"[^>]*>[\s\S]*?<\/th>/)?.[0] ?? '';
    expect(initTaskHeader).toContain('Item');
    expect(initTaskHeader).toContain('data-search-input="true"');
    expect(initTaskHeader).toContain('aria-label="Search items…"');
    expect(initTaskHeader).toContain('aria-label="Clear search"');
  });

  it('keeps ColumnPicker, Issue label, and search toggle together when id column is hidden', () => {
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          ...defaultProps,
          selectedColumns: ['task', 'due'],
          filters: baseFilters,
          onFiltersChange: vi.fn(),
        }),
      ),
    );
    const taskHeader = html.match(/<th[^>]*data-column-key="task"[^>]*>[\s\S]*?<\/th>/)?.[0] ?? '';
    expect(taskHeader).toContain('data-frozen="true"');
    expect(taskHeader).toMatch(/left:0(?:px)?(?:;|")/);
    expect(taskHeader).toContain('Issue');
    expect(taskHeader).toContain('aria-label="Choose columns"');
    expect(taskHeader).toContain('data-testid="search-toggle"');
  });

  it('toggles search input open from magnifying glass button, updates/clears filters.search, and collapses on Escape or empty blur (IT-280)', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onFiltersChange = vi.fn();

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              ...defaultProps,
              filters: baseFilters,
              onFiltersChange,
            }),
          ),
        );
      });

      const toggleBtn = host.querySelector<HTMLButtonElement>(
        'th[data-column-key="task"] [data-testid="search-toggle"]',
      );
      expect(toggleBtn).not.toBeNull();
      expect(host.querySelector('input[data-search-input="true"]')).toBeNull();

      await act(async () => {
        toggleBtn?.click();
        await Promise.resolve();
      });

      const openedInput = host.querySelector<HTMLInputElement>(
        'th[data-column-key="task"] input[data-search-input="true"]',
      );
      expect(openedInput).not.toBeNull();
      if (!openedInput) return;

      await act(async () => {
        await Promise.resolve();
        Reflect.set(HTMLInputElement.prototype, 'value', 'valve', openedInput);
        openedInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(onFiltersChange).toHaveBeenCalledWith({ ...baseFilters, search: 'valve' });

      // Blur while empty collapses back to search-toggle
      act(() => {
        openedInput.focus();
        openedInput.blur();
      });
      expect(host.querySelector('input[data-search-input="true"]')).toBeNull();
      expect(host.querySelector('[data-testid="search-toggle"]')).not.toBeNull();

      // When filters.search is non-empty, search bar renders open; blurring while non-empty keeps it open
      act(() => {
        root.render(
          createElement(
            GanttChart,
            withRows({
              ...defaultProps,
              filters: { ...baseFilters, search: 'manifold' },
              onFiltersChange,
            }),
          ),
        );
      });

      const input = host.querySelector<HTMLInputElement>('th[data-column-key="task"] input[data-search-input="true"]');
      expect(input?.value).toBe('manifold');
      act(() => {
        input?.focus();
        input?.blur();
      });
      expect(host.querySelector('input[data-search-input="true"]')).not.toBeNull();

      // Focusing a pre-populated input and backspacing to empty keeps it open and focused until blur
      act(() => {
        input?.focus();
      });
      act(() => {
        root.render(
          createElement(
            GanttChart,
            withRows({
              ...defaultProps,
              filters: { ...baseFilters, search: '' },
              onFiltersChange,
            }),
          ),
        );
      });
      expect(host.querySelector('input[data-search-input="true"]')).not.toBeNull();

      // External clear (while input is not focused) collapses back to search-toggle
      act(() => {
        root.render(
          createElement(
            GanttChart,
            withRows({
              ...defaultProps,
              filters: { ...baseFilters, search: 'manifold' },
              onFiltersChange,
            }),
          ),
        );
      });
      const repopulatedInput = host.querySelector<HTMLInputElement>(
        'th[data-column-key="task"] input[data-search-input="true"]',
      );
      expect(repopulatedInput).not.toBeNull();

      const clearBtn = host.querySelector<HTMLButtonElement>(
        'th[data-column-key="task"] button[aria-label="Clear search"]',
      );
      expect(clearBtn).not.toBeNull();
      const clearMouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      act(() => {
        clearBtn?.dispatchEvent(clearMouseDown);
        clearBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      expect(clearMouseDown.defaultPrevented).toBe(true);
      expect(onFiltersChange).toHaveBeenCalledWith({ ...baseFilters, search: '' });
      // After Clear click, re-rendering with search: '' keeps input open & focused
      act(() => {
        root.render(
          createElement(
            GanttChart,
            withRows({
              ...defaultProps,
              filters: { ...baseFilters, search: '' },
              onFiltersChange,
            }),
          ),
        );
      });
      expect(host.querySelector('input[data-search-input="true"]')).not.toBeNull();
      expect(document.activeElement).toBe(host.querySelector('input[data-search-input="true"]'));

      // External clear while unfocused collapses search input back to toggle
      act(() => {
        root.render(
          createElement(
            GanttChart,
            withRows({
              ...defaultProps,
              filters: { ...baseFilters, search: 'valve' },
              onFiltersChange,
            }),
          ),
        );
      });
      act(() => {
        host.querySelector<HTMLInputElement>('input[data-search-input="true"]')?.blur();
      });
      act(() => {
        root.render(
          createElement(
            GanttChart,
            withRows({
              ...defaultProps,
              filters: { ...baseFilters, search: '' },
              onFiltersChange,
            }),
          ),
        );
      });
      expect(host.querySelector('input[data-search-input="true"]')).toBeNull();
      expect(host.querySelector('[data-testid="search-toggle"]')).not.toBeNull();

      // Re-open with query and verify Escape clears & collapses
      act(() => {
        root.render(
          createElement(
            GanttChart,
            withRows({
              ...defaultProps,
              filters: { ...baseFilters, search: 'manifold' },
              onFiltersChange,
            }),
          ),
        );
      });
      const escapeInput = host.querySelector<HTMLInputElement>(
        'th[data-column-key="task"] input[data-search-input="true"]',
      );
      onFiltersChange.mockClear();
      await act(async () => {
        escapeInput?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await Promise.resolve();
      });
      expect(onFiltersChange).toHaveBeenCalledWith({ ...baseFilters, search: '' });
      act(() => {
        root.render(
          createElement(
            GanttChart,
            withRows({
              ...defaultProps,
              filters: { ...baseFilters, search: '' },
              onFiltersChange,
            }),
          ),
        );
      });
      expect(host.querySelector('input[data-search-input="true"]')).toBeNull();
      expect(host.querySelector('[data-testid="search-toggle"]')).not.toBeNull();
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });
});

describe('GanttChart project grouping (IT-172)', () => {
  const localTask = makeTask({
    id: 'COMM-1',
    uuid: 'u-comm-1',
    projectId: 'proj-1',
    projectName: 'Commissioning',
    startDate: '2026-05-01',
    due: '2026-05-15',
  });
  const extTask = makeTask({
    id: 'CTRL-1',
    uuid: 'u-ctrl-1',
    isExternal: true,
    projectId: 'proj-2',
    projectName: 'Controls',
    startDate: '2026-05-03',
    due: '2026-05-12',
  });

  it('groups rows by project, hides the top milestone row, and renders project summary bars + milestones when 2+ projects are visible', () => {
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [localTask, extTask],
          unscheduledTasks: [],
          milestones: [baseMilestone],
          projectId: 'proj-1',
          projectName: 'Commissioning',
          projectStartDate: '2026-05-01',
          projectTargetDate: '2026-05-20',
          externalProjects: [
            {
              id: 'proj-2',
              name: 'Controls',
              startDate: '2026-05-02',
              targetDate: '2026-05-18',
              milestones: [{ id: 'ms-ext-1', name: 'PLC Freeze', targetDate: '2026-05-11' }],
            },
          ],
          loading: false,
          error: '',
          dayWidth: 30,
        }),
      ),
    );

    expect(html).not.toContain('data-milestone-row');
    expect(html).toContain('data-project-group="proj-1"');
    expect(html).toContain('data-project-group="proj-2"');
    expect(html).toContain('data-project-summary-bar="proj-1"');
    expect(html).toContain('data-project-summary-bar="proj-2"');
    expect(html).toContain('data-task-bar="project-group:proj-1"');
    expect(html).toContain('data-task-bar="project-group:proj-2"');
    expect(html).toContain('data-milestone-diamond="ms-1"');
    expect(html).toContain('data-milestone-diamond="ms-ext-1"');
    expect(html).toContain('PLC Freeze');
    expect(html).not.toContain('data-external-project-jump');
  });

  it('renders inline unscheduled tasks in project-grouped view without unscheduled drawer groups', () => {
    const localUnsched = makeUnscheduledTask('COMM-2', 'u-comm-2', 'Local Unsched');
    const extUnsched = makeTask({
      id: 'CTRL-2',
      uuid: 'u-ctrl-2',
      title: 'Ext Unsched',
      due: '',
      startDate: null,
      isExternal: true,
      isUnscheduledExternal: true,
      projectId: 'proj-2',
      projectName: 'Controls',
    });
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withChartDefaults({
          tasks: [localTask, extTask],
          unscheduledTasks: [localUnsched],
          externalUnscheduledTasks: [extUnsched],
          milestones: [{ id: 'ms-unsched', name: 'Local Unsched MS', targetDate: null }],
          projectId: 'proj-1',
          projectName: 'Commissioning',
          externalProjects: [
            {
              id: 'proj-2',
              name: 'Controls',
              startDate: null,
              targetDate: null,
              milestones: [{ id: 'ms-ext-unsched', name: 'Controls Unsched MS', targetDate: null }],
            },
          ],
          rows: [
            makeTestRow(localTask),
            makeRow({ ...makeTestRow(localUnsched), due: '', isUnscheduled: true }),
            makeTestRow(extTask),
            makeRow({ ...makeTestRow(extUnsched), due: '', isUnscheduled: true }),
          ],
          loading: false,
          error: '',
          dayWidth: 30,
        }),
      ),
    );

    expect(html).not.toContain('data-unscheduled-project-group');
    expect(html).toContain('data-project-group="proj-1"');
    expect(html).toContain('data-project-group="proj-2"');
    expect(html).toContain('Local Unsched');
    expect(html).toContain('Ext Unsched');
    expect(html).not.toContain('data-task-bar="COMM-2"');
    expect(html).not.toContain('data-task-bar="CTRL-2"');
  });

  it('stays flat with the top milestone row when only 1 project is visible', () => {
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [localTask],
          unscheduledTasks: [],
          milestones: [baseMilestone],
          projectId: 'proj-1',
          projectName: 'Commissioning',
          loading: false,
          error: '',
          dayWidth: 30,
        }),
      ),
    );

    expect(html).toContain('data-milestone-row');
    expect(html).not.toContain('data-project-group=');
  });
});

describe('GanttChart dependency columns and connection dots', () => {
  const rowInlineEdit: RowInlineEditHandlers = {
    loadWorkflowStates: vi.fn().mockResolvedValue([]),
    loadAssignableUsers: vi.fn().mockResolvedValue([]),
    loadProjectStatuses: vi.fn().mockResolvedValue([]),
    setStatus: vi.fn().mockResolvedValue(undefined),
    setAssignee: vi.fn().mockResolvedValue(undefined),
    renameRow: vi.fn().mockResolvedValue(undefined),
  };

  it('passes taskByIdMap and dependency handlers cleanly and renders duration, blockedBy, and blocks columns', () => {
    const blocker = makeTask({
      id: 'ENG-10',
      uuid: 'uuid-10',
      title: 'Blocker task',
      blocks: ['ENG-1'],
    });
    const blocked = makeTask({
      id: 'ENG-1',
      uuid: 'uuid-1',
      title: 'Target task',
      blockedBy: ['ENG-10'],
      blocks: ['ENG-20'],
    });
    const externalKnown = makeTask({
      id: 'ENG-20',
      uuid: 'uuid-20',
      title: 'Downstream external',
      isExternal: true,
      projectId: 'proj-2',
      projectName: 'External',
    });

    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [blocker, blocked],
          allKnownTasks: [blocker, blocked, externalKnown],
          unscheduledTasks: [],
          milestones: [],
          loading: false,
          error: '',
          dayWidth: 30,
          selectedColumns: ['id', 'task', 'duration', 'blockedBy', 'blocks'],
          rowInlineEdit,
          onCreateRelation: vi.fn().mockResolvedValue(undefined),
          onCreateRelationsByIdentifiers: vi.fn().mockResolvedValue({ added: [], failed: [] }),
          onRemoveRelation: vi.fn().mockResolvedValue(undefined),
        }),
      ),
    );

    expect(html).toContain('<th data-column-key="duration"');
    expect(html).toContain('<th data-column-key="blockedBy"');
    expect(html).toContain('<th data-column-key="blocks"');
    expect(html).toContain('<td data-column-key="duration"');
    expect(html).toContain('<td data-column-key="blockedBy"');
    expect(html).toContain('<td data-column-key="blocks"');
  });

  it('renders data-project-summary-bar alongside data-task-bar without data-connect-dot on summary bars', () => {
    const localTask = makeTask({
      id: 'COMM-1',
      uuid: 'u-comm-1',
      projectId: 'proj-1',
      projectName: 'Commissioning',
      startDate: '2026-05-01',
      due: '2026-05-15',
    });
    const extTask = makeTask({
      id: 'CTRL-1',
      uuid: 'u-ctrl-1',
      isExternal: true,
      projectId: 'proj-2',
      projectName: 'Controls',
      startDate: '2026-05-03',
      due: '2026-05-12',
    });

    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [localTask, extTask],
          unscheduledTasks: [],
          milestones: [baseMilestone],
          projectId: 'proj-1',
          projectName: 'Commissioning',
          projectStartDate: '2026-05-01',
          projectTargetDate: '2026-05-20',
          externalProjects: [
            {
              id: 'proj-2',
              name: 'Controls',
              startDate: '2026-05-02',
              targetDate: '2026-05-18',
              milestones: [{ id: 'ms-ext-1', name: 'PLC Freeze', targetDate: '2026-05-11' }],
            },
          ],
          loading: false,
          error: '',
          dayWidth: 30,
          onCreateRelation: vi.fn().mockResolvedValue(undefined),
        }),
      ),
    );

    const summaryBarMatch = html.match(/<div[^>]*data-project-summary-bar="proj-1"[^>]*>/);
    expect(summaryBarMatch).not.toBeNull();
    expect(summaryBarMatch?.[0]).toContain('data-task-bar="project-group:proj-1"');

    const projectGroupRowMatch = html.match(/<tr[^>]*data-project-group="proj-1"[\s\S]*?<\/tr>/);
    expect(projectGroupRowMatch).not.toBeNull();
    expect(projectGroupRowMatch?.[0]).toContain('data-project-summary-bar="proj-1"');
    expect(projectGroupRowMatch?.[0]).not.toContain('data-connect-dot');
  });

  it('renders both blockedBy and blocks connection dots on editable task bars', () => {
    const editableHtml = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [makeTask({ id: 'ENG-1', uuid: 'uuid-1' })],
          unscheduledTasks: [],
          milestones: [],
          loading: false,
          error: '',
          dayWidth: 30,
          onCreateRelation: vi.fn().mockResolvedValue(undefined),
        }),
      ),
    );

    expect(editableHtml).toContain('data-connect-dot="blockedBy"');
    expect(editableHtml).toContain('data-connect-dot="blocks"');
  });
});

describe('GanttChart unified tree, unscheduled parity, and quarter scale (IT-187)', () => {
  it('renders external unscheduled tasks in unified project scope when ungrouped (count matches list)', () => {
    const extUnsched = makeTask({
      id: 'EXT-U1',
      uuid: 'u-ext-u1',
      title: 'External Undated',
      due: '',
      startDate: null,
      isExternal: true,
      isUnscheduledExternal: true,
      projectId: 'proj-ext',
      projectName: 'Controls',
    });

    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withChartDefaults({
          tasks: [makeTask({ id: 'ENG-1', uuid: 'u-1', projectId: 'proj-1', projectName: 'Alpha' })],
          unscheduledTasks: [],
          externalUnscheduledTasks: [extUnsched],
          externalProjects: [{ id: 'proj-ext', name: 'Controls', startDate: null, targetDate: null, milestones: [] }],
          milestones: [],
          loading: false,
          error: '',
          dayWidth: 28,
          activeScope: { kind: 'project', id: 'proj-1' },
          rows: [
            makeRow({
              uuid: 'u-1',
              title: 'Task 1',
              startDate: '2026-05-01',
              due: '2026-05-10',
              url: '',
              projectName: 'Alpha',
            }),
            makeRow({
              uuid: 'u-ext-u1',
              id: 'EXT-U1',
              title: 'External Undated',
              startDate: null,
              due: '',
              isExternal: true,
              isUnscheduled: true,
              isUnscheduledExternal: true,
              url: '',
              projectId: 'proj-ext',
              projectName: 'Controls',
            }),
          ],
        }),
      ),
    );

    expect(html).not.toContain('data-testid="unscheduled-count"');
    expect(html).toContain('EXT-U1');
    expect(html).toContain('External Undated');
    expect(html).not.toContain('data-task-bar="EXT-U1"');
  });

  it('renders initiative scope with quarter headers, shared grid backdrop, and keeps project collapse toggles unlocked while filtering', () => {
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withChartDefaults({
          tasks: [],
          unscheduledTasks: [],
          milestones: [],
          loading: false,
          error: '',
          dayWidth: 1,
          timeScale: 'quarter',
          ignoreCollapsed: true,
          activeScope: { kind: 'initiative', id: 'init-1' },
          onToggleExpand: vi.fn(),
          rows: [
            makeRow({
              rowKey: 'proj:p-1',
              kind: 'project',
              id: 'PROJ',
              uuid: 'p-1',
              title: 'Reactor Core',
              startDate: '2026-01-01',
              due: '2028-12-31',
              status: 'Active',
              statusType: 'started',
              priorityVal: 1,
              priority: 'Urgent',
              assignee: 'Bob',
              assigneeId: 'u-2',
              url: '',
              childCount: 2,
              isExpandable: true,
              projectId: 'p-1',
              projectName: 'Reactor Core',
              totalChildren: 2,
            }),
          ],
        }),
      ),
    );

    expect(html).toContain('Q1');
    expect(html).toContain('data-shared-grid-backdrop');
    expect(html).toContain('data-non-issue-bar="true"');
    // Collapsed project toggle must NOT be disabled when ignoreCollapsed is true
    const toggleMatch = html.match(/<button[^>]*data-collapse-toggle="proj:p-1"[^>]*>/);
    expect(toggleMatch).not.toBeNull();
    expect(toggleMatch?.[0]).not.toContain('disabled=""');
    expect(toggleMatch?.[0]).not.toContain('disabled ');
  });

  it('renders inline unscheduled tasks in project rows without an unscheduled drawer', () => {
    const u1 = makeTask({
      id: 'ENG-10',
      uuid: 'u-10',
      title: 'Valve check',
      due: '',
      startDate: null,
      isUnscheduled: true,
      projectId: 'proj-1',
      projectName: 'Alpha',
    });

    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withChartDefaults({
          tasks: [
            makeTask({ id: 'ENG-1', uuid: 'u-1', title: 'Valve scheduled', projectId: 'proj-1', projectName: 'Alpha' }),
          ],
          unscheduledTasks: [u1],
          milestones: [],
          loading: false,
          error: '',
          dayWidth: 28,
          filters: makeFilters({ search: 'valve' }),
          activeScope: { kind: 'project', id: 'proj-1' },
          rows: [
            makeRow({
              uuid: 'u-1',
              title: 'Valve scheduled',
              startDate: '2026-05-01',
              due: '2026-05-10',
              url: '',
              projectName: 'Alpha',
            }),
            makeRow({
              id: 'ENG-10',
              rowKey: 'ENG-10',
              uuid: 'u-10',
              title: 'Valve check',
              startDate: null,
              due: '',
              isUnscheduled: true,
              url: '',
              projectName: 'Alpha',
            }),
          ],
        }),
      ),
    );

    expect(html).not.toContain('data-testid="unscheduled-count"');
    expect(html).toContain('ENG-10');
    expect(html).not.toContain('data-task-bar="ENG-10"');
    expect(html).not.toContain('ENG-11');
  });

  it('does not leak filters into milestone issue grouping or issuesByMilestone', async () => {
    const msTaskSched = makeTask({
      id: 'ENG-1',
      uuid: 'u-1',
      title: 'Feature alpha',
      milestoneId: 'ms-1',
      projectId: 'proj-1',
      projectName: 'Alpha',
    });
    const msTaskFilteredSched = makeTask({
      id: 'ENG-3',
      uuid: 'u-3',
      title: 'Unrelated scheduled',
      due: '2026-05-18',
      milestoneId: 'ms-1',
      projectId: 'proj-1',
      projectName: 'Alpha',
    });
    const msTaskUnsched = makeTask({
      id: 'ENG-2',
      uuid: 'u-2',
      title: 'Unrelated undated',
      due: '',
      startDate: null,
      milestoneId: 'ms-1',
      projectId: 'proj-1',
      projectName: 'Alpha',
    });
    const chartProps = withChartDefaults({
      tasks: [msTaskSched],
      milestoneTasks: [msTaskSched, msTaskFilteredSched],
      unscheduledTasks: [msTaskUnsched],
      milestones: [{ id: 'ms-1', name: 'Release', targetDate: null }],
      loading: false,
      error: '',
      dayWidth: 28,
      filters: makeFilters({ search: 'feature' }),
      activeScope: { kind: 'project' as const, id: 'proj-1' },
      rows: [
        makeRow({
          uuid: 'u-1',
          title: 'Feature alpha',
          startDate: '2026-05-01',
          due: '2026-05-10',
          url: '',
          projectName: 'Alpha',
        }),
      ],
    });
    const html = renderToStaticMarkup(createElement(GanttChart, chartProps));

    // Filtered out of rows, so table doesn't show ENG-2
    expect(html).not.toContain('ENG-2');
    // Milestone diamond derives count from all assigned issues (milestoneTasks + unscheduledTasks)
    expect(html).toContain('data-milestone-diamond="ms-1"');
    expect(html).toContain('estimated from 3 issues');

    // Verify issuesByMilestone handed to MilestonePanel includes all 3 unfiltered issues
    const openSpy = vi.fn();
    registerMilestonePanelHandlers(openSpy, null);
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        await Promise.resolve();
        root.render(createElement(GanttChart, chartProps));
      });
      const diamond = container.querySelector<HTMLElement>('[data-milestone-diamond="ms-1"]');
      expect(diamond).not.toBeNull();
      await act(async () => {
        await Promise.resolve();
        diamond?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      expect(openSpy).toHaveBeenCalledTimes(1);
      const passedIssues = (openSpy.mock.calls[0]?.[1] as Task[] | undefined) ?? [];
      expect(passedIssues.map((t) => t.id).sort()).toEqual(['ENG-1', 'ENG-2', 'ENG-3']);
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      container.remove();
      registerMilestonePanelHandlers(null, null);
    }
  });

  it('classifies external undated milestones from unfiltered tasks without rendering unscheduled drawer', () => {
    const primarySched = makeTask({
      id: 'ENG-1',
      uuid: 'u-1',
      title: 'Valve work',
      projectId: 'proj-1',
      projectName: 'Alpha',
    });
    const primaryUnsched = makeTask({
      id: 'ENG-2',
      uuid: 'u-2',
      title: 'Unmatched primary undated',
      due: '',
      startDate: null,
      projectId: 'proj-1',
      projectName: 'Alpha',
    });
    const extUnschedAssigned = makeTask({
      id: 'EXT-U1',
      uuid: 'u-ext-1',
      title: 'Unmatched external undated',
      due: '',
      startDate: null,
      milestoneId: 'ext-ms-1',
      isExternal: true,
      isUnscheduledExternal: true,
      projectId: 'proj-ext',
      projectName: 'Controls',
    });

    const baseRow = makeRow({
      uuid: 'u-1',
      title: 'Valve work',
      startDate: '2026-05-01',
      due: '2026-05-10',
      url: '',
      projectName: 'Alpha',
    });

    const prunedHtml = renderToStaticMarkup(
      createElement(
        GanttChart,
        withChartDefaults({
          tasks: [primarySched],
          unscheduledTasks: [primaryUnsched],
          externalUnscheduledTasks: [extUnschedAssigned],
          externalProjects: [
            {
              id: 'proj-ext',
              name: 'Controls',
              startDate: null,
              targetDate: null,
              milestones: [{ id: 'ext-ms-1', name: 'Controls Implicit MS', targetDate: null }],
            },
          ],
          milestones: [],
          loading: false,
          error: '',
          dayWidth: 28,
          filters: makeFilters({ search: 'valve' }),
          activeScope: { kind: 'project', id: 'proj-1' },
          rows: [baseRow],
        }),
      ),
    );

    expect(prunedHtml).not.toContain('data-testid="unscheduled-count"');
    expect(prunedHtml).not.toContain('Controls Implicit MS');
    expect(prunedHtml).not.toContain('data-unscheduled-project-group');
  });

  it('locks chevrons only on auto-expanded rows while keeping collapsed/unloaded and user-expanded rows unlocked', () => {
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withChartDefaults({
          tasks: [],
          unscheduledTasks: [],
          milestones: [],
          loading: false,
          error: '',
          dayWidth: 2,
          timeScale: 'month',
          ignoreCollapsed: true,
          activeScope: { kind: 'initiative', id: 'init-root' },
          onToggleExpand: vi.fn(),
          rows: [
            makeRow({
              rowKey: 'init:i-auto',
              kind: 'initiative',
              id: 'I-1',
              uuid: 'i-auto',
              title: 'Auto Initiative',
              startDate: '2026-01-01',
              due: '2026-12-31',
              status: 'Active',
              statusType: 'started',
              priorityVal: 1,
              priority: 'Urgent',
              assigneeId: 'u-1',
              url: '',
              childCount: 1,
              isExpandable: true,
              isExpanded: true,
              isAutoExpanded: true,
              totalChildren: 1,
            }),
            makeRow({
              rowKey: 'init:i-auto/proj:p-auto',
              kind: 'project',
              id: 'PROJ',
              uuid: 'p-auto',
              title: 'Auto Project',
              startDate: '2026-02-01',
              due: '2026-09-30',
              status: 'Active',
              statusType: 'started',
              assignee: 'Bob',
              assigneeId: 'u-2',
              url: '',
              depth: 1,
              childCount: 1,
              isExpandable: true,
              isExpanded: true,
              isAutoExpanded: true,
              projectId: 'p-auto',
              projectName: 'Auto Project',
              totalChildren: 1,
            }),
            makeRow({
              rowKey: 'init:i-auto/proj:p-auto/ENG-1',
              kind: 'issue',
              id: 'ENG-1',
              uuid: 'u-eng-1',
              title: 'Parent Issue',
              startDate: '2026-03-01',
              due: '2026-04-01',
              assigneeId: 'u-1',
              url: '',
              depth: 2,
              childCount: 1,
              isExpandable: true,
              isExpanded: true,
              isAutoExpanded: true,
              teamId: 't-1',
              projectId: 'p-auto',
              projectName: 'Auto Project',
              totalChildren: 1,
            }),
            makeRow({
              rowKey: 'proj:p-collapsed',
              kind: 'project',
              id: 'PROJ',
              uuid: 'p-collapsed',
              title: 'Unloaded Project',
              startDate: '2026-02-01',
              due: '2026-08-30',
              status: 'Planned',
              priorityVal: 3,
              priority: 'Medium',
              assignee: 'Bob',
              assigneeId: 'u-2',
              url: '',
              isExpandable: true,
              isAutoExpanded: false,
              projectId: 'p-collapsed',
              projectName: 'Unloaded Project',
            }),
            makeRow({
              rowKey: 'proj:p-user',
              kind: 'project',
              id: 'PROJ',
              uuid: 'p-user',
              title: 'User Expanded Project',
              startDate: '2026-02-01',
              due: '2026-08-30',
              status: 'Planned',
              priorityVal: 3,
              priority: 'Medium',
              assignee: 'Bob',
              assigneeId: 'u-2',
              url: '',
              childCount: 1,
              isExpandable: true,
              isExpanded: true,
              isAutoExpanded: false,
              projectId: 'p-user',
              projectName: 'User Expanded Project',
              totalChildren: 1,
            }),
          ],
        }),
      ),
    );

    const initToggle = html.match(/<button[^>]*data-collapse-toggle="init:i-auto"[^>]*>/)?.[0] ?? '';
    expect(initToggle).toContain('disabled=""');
    expect(initToggle).toContain('title="Matching items stay expanded while filtering"');

    const projAutoToggle = html.match(/<button[^>]*data-collapse-toggle="init:i-auto\/proj:p-auto"[^>]*>/)?.[0] ?? '';
    expect(projAutoToggle).toContain('disabled=""');
    expect(projAutoToggle).toContain('title="Matching items stay expanded while filtering"');

    const issueAutoToggle =
      html.match(/<button[^>]*data-collapse-toggle="init:i-auto\/proj:p-auto\/ENG-1"[^>]*>/)?.[0] ?? '';
    expect(issueAutoToggle).toContain('disabled=""');
    expect(issueAutoToggle).toContain('title="Sub-issues stay expanded while filtering"');

    const collapsedToggle = html.match(/<button[^>]*data-collapse-toggle="proj:p-collapsed"[^>]*>/)?.[0] ?? '';
    expect(collapsedToggle).not.toContain('disabled=""');

    const userToggle = html.match(/<button[^>]*data-collapse-toggle="proj:p-user"[^>]*>/)?.[0] ?? '';
    expect(userToggle).not.toContain('disabled=""');
  });

  it('uses unfiltered externalTasksForViolations for external milestone classification without unscheduled drawer', () => {
    const primarySched = makeTask({
      id: 'ENG-1',
      uuid: 'u-1',
      title: 'Valve work',
      projectId: 'proj-1',
      projectName: 'Alpha',
    });
    const extDatedAssigned = makeTask({
      id: 'EXT-9',
      uuid: 'u-ext-9',
      title: 'Unrelated external dated work',
      projectId: 'proj-ext',
      projectName: 'Controls',
      milestoneId: 'ext-ms-dated',
      isExternal: true,
    });
    const baseRow = makeRow({
      uuid: 'u-1',
      title: 'Valve work',
      startDate: '2026-05-01',
      due: '2026-05-10',
      url: '',
      projectName: 'Alpha',
    });

    for (const activeFilters of [undefined, makeFilters({ search: 'valve' })]) {
      const html = renderToStaticMarkup(
        createElement(
          GanttChart,
          withChartDefaults({
            tasks: activeFilters ? [primarySched] : [primarySched, extDatedAssigned],
            milestoneTasks: [primarySched],
            externalTasksForViolations: [extDatedAssigned],
            unscheduledTasks: [],
            externalUnscheduledTasks: [],
            externalProjects: [
              {
                id: 'proj-ext',
                name: 'Controls',
                startDate: null,
                targetDate: null,
                milestones: [{ id: 'ext-ms-dated', name: 'Controls Dated MS', targetDate: null }],
              },
            ],
            milestones: [],
            loading: false,
            error: '',
            dayWidth: 28,
            ...(activeFilters ? { filters: activeFilters } : {}),
            activeScope: { kind: 'project', id: 'proj-1' },
            rows: [baseRow],
          }),
        ),
      );

      if (!activeFilters) {
        expect(html).toContain('data-milestone-diamond="ext-ms-dated"');
      }
      expect(html).not.toContain('data-testid="unscheduled-section"');
    }
  });

  it('renders read-only external unscheduled tasks inline in non-project scope when allowExternalEdits is false', () => {
    const extUnsched = makeTask({
      id: 'EXT-INIT-U1',
      uuid: 'u-ext-init-u1',
      title: 'External initiative unscheduled task',
      due: '',
      startDate: null,
      isExternal: true,
      isUnscheduledExternal: true,
      projectId: 'proj-ext',
      projectName: 'Controls',
    });

    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withChartDefaults({
          tasks: [],
          unscheduledTasks: [],
          externalUnscheduledTasks: [extUnsched],
          milestones: [],
          loading: false,
          error: '',
          dayWidth: 2,
          timeScale: 'month',
          activeScope: { kind: 'initiative', id: 'init-1' },
          allowExternalEdits: false,
          onReschedule: vi.fn(),
          onRescheduleRow: vi.fn(),
          rows: [
            makeRow({
              rowKey: 'proj:p-1',
              kind: 'project',
              id: 'PROJ',
              uuid: 'p-1',
              title: 'Alpha Project',
              startDate: '2026-05-01',
              due: '2026-06-01',
              status: 'Active',
              statusType: 'started',
              priorityVal: 1,
              priority: 'Urgent',
              assigneeId: 'u-1',
              url: '',
              projectId: 'p-1',
              projectName: 'Alpha Project',
            }),
            makeRow({
              rowKey: 'proj:p-1/EXT-INIT-U1',
              kind: 'issue',
              id: 'EXT-INIT-U1',
              uuid: 'u-ext-init-u1',
              title: 'External initiative unscheduled task',
              startDate: null,
              due: '',
              isExternal: true,
              isUnscheduled: true,
              isUnscheduledExternal: true,
              url: '',
              projectId: 'proj-ext',
              projectName: 'Controls',
            }),
          ],
        }),
      ),
    );

    expect(html).toContain('EXT-INIT-U1');
    expect(html).not.toContain('data-task-bar="EXT-INIT-U1"');
    expect(html).not.toContain('data-due-cell="EXT-INIT-U1" href');
  });
});

describe('GanttChart arrow deletion and connection-drag preview (IT-195)', () => {
  it('deletes selected arrow on Delete/Backspace (ignoring inputs) and snaps/tints connection-drag preview without clobbering ring-2 ring-accent', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      },
    );

    const taskA = makeTask({
      id: 'ENG-1',
      uuid: 'u-1',
      title: 'Blocker A',
      startDate: '2026-05-01',
      due: '2026-05-04',
      blocks: ['ENG-2'],
      blockedBy: [],
    });
    const taskB = makeTask({
      id: 'ENG-2',
      uuid: 'u-2',
      title: 'Target B',
      startDate: '2026-05-06',
      due: '2026-05-09',
      blocks: [],
      blockedBy: ['ENG-1'],
    });
    const taskC = makeTask({
      id: 'ENG-3',
      uuid: 'u-3',
      title: 'Task C',
      startDate: '2026-05-11',
      due: '2026-05-14',
      blocks: [],
      blockedBy: [],
    });

    const onRemoveRelation = vi.fn().mockResolvedValue(undefined);
    const onCreateRelation = vi.fn().mockResolvedValue(undefined);

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    const rectFor = (left: number, right: number, top: number, bottom: number) =>
      ({
        left,
        right,
        top,
        bottom,
        width: right - left,
        height: bottom - top,
        x: left,
        y: top,
        toJSON: () => {},
      }) as DOMRect;

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [taskA, taskB, taskC],
              allKnownTasks: [taskA, taskB, taskC],
              unscheduledTasks: [],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 20,
              onRemoveRelation,
              onCreateRelation,
            }),
          ),
        );
      });

      const body = host.querySelector<HTMLDivElement>('[data-testid="gantt-chart-body"]');
      const barA = host.querySelector<HTMLDivElement>('[data-task-bar="ENG-1"]');
      const barB = host.querySelector<HTMLDivElement>('[data-task-bar="ENG-2"]');
      const barC = host.querySelector<HTMLDivElement>('[data-task-bar="ENG-3"]');
      expect(body).not.toBeNull();
      expect(barA).not.toBeNull();
      expect(barB).not.toBeNull();
      expect(barC).not.toBeNull();
      if (!body || !barA || !barB || !barC) return;

      body.getBoundingClientRect = () => rectFor(0, 1200, 0, 400);

      // Re-trigger arrow measurement after stubbing DOM rects
      await act(async () => {
        await Promise.resolve();
        window.dispatchEvent(new Event('resize'));
      });

      const hitTarget = host.querySelector<SVGPathElement>('path[data-arrow-hit-target="ENG-1->ENG-2"]');
      expect(hitTarget).not.toBeNull();

      // 1. Select ENG-1 -> ENG-2 arrow
      await act(async () => {
        await Promise.resolve();
        hitTarget?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      expect(barA.className).toContain('ring-2');
      expect(barA.className).toContain('ring-accent');

      // 2. Drag connection dot from ENG-2 ("blocks") over ENG-1 (creates cycle ENG-2 -> ENG-1) and verify red tint + snapping,
      // then move to ENG-3 (valid) and verify barA keeps its React-managed ring-2 ring-accent!
      const dotBBlocks = host.querySelector<HTMLElement>('[data-task-id="ENG-2"] [data-connect-dot="blocks"]');
      expect(dotBBlocks).not.toBeNull();
      if (!dotBBlocks) return;

      // Derive model coordinates of barA and barC from fixed columns + bar wrapper style.left + row slot Y
      const { rowHeight, barHeight, milestoneRowHeight } = computeLayoutDensity(window.innerHeight);
      const fixedCols = Array.from(host.querySelectorAll<HTMLTableCellElement>('thead th[data-column-key]')).reduce(
        (sum, th) => sum + (parseFloat(th.style.width) || 0),
        0,
      );
      const barALeft = fixedCols + parseFloat(barA.parentElement?.style.left ?? '0');
      const barACenterY = milestoneRowHeight + 0 * rowHeight + rowHeight / 2;
      const barCLeft = fixedCols + parseFloat(barC.parentElement?.style.left ?? '0');
      const barCTop = milestoneRowHeight + 2 * rowHeight + (rowHeight - barHeight) / 2;
      const barCCenterY = milestoneRowHeight + 2 * rowHeight + rowHeight / 2;

      await act(async () => {
        await Promise.resolve();
        dotBBlocks.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 524, clientY: 104 }));
      });

      // Move over barA -> cycle (red) + snapped endpoint to barA.left
      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(
          new MouseEvent('mousemove', { bubbles: true, clientX: barALeft + 20, clientY: barACenterY }),
        );
      });

      const previewPath = host.querySelector<SVGPathElement>('svg.z-\\[4\\] path:first-of-type');
      const previewHead = host.querySelector<SVGPathElement>('svg.z-\\[4\\] path:last-of-type');
      expect(previewPath).not.toBeNull();
      expect(previewHead).not.toBeNull();
      if (!previewPath || !previewHead) return;
      expect(previewPath.getAttribute('data-connect-cycle')).toBe('true');
      expect(previewPath.style.stroke).toBe('var(--color-urgent)');
      expect(previewHead.style.fill).toBe('var(--color-urgent)');
      expect(barA.getAttribute('data-connect-cycle')).toBe('true');
      expect(barA.className).toContain('ring-urgent');

      // Head tip snapped 3px short of barA left edge, centered at barA y
      const headCoords = (previewHead.getAttribute('d')?.match(/-?[\d.]+/g) ?? []).map(Number);
      expect(headCoords[2]).toBe(barALeft - 3);
      expect(headCoords[3]).toBe(barACenterY);

      // Move over barC -> valid (accent) + snapped endpoint to barC.left + barA keeps ring-2 ring-accent!
      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(
          new MouseEvent('mousemove', { bubbles: true, clientX: barCLeft + 20, clientY: barCCenterY }),
        );
      });
      expect(previewPath.getAttribute('data-connect-cycle')).toBeNull();
      expect(previewPath.style.stroke).toBe('var(--color-accent)');
      expect(barA.className).toContain('ring-2');
      expect(barA.className).toContain('ring-accent');
      expect(barC.className).toContain('ring-2');
      expect(barC.className).toContain('ring-accent');
      const headCoordsC = (previewHead.getAttribute('d')?.match(/-?[\d.]+/g) ?? []).map(Number);
      // ENG-2 -> ENG-3 has a 1-day (20px < 22px) gap so IT-279 enters ENG-3's top edge 3px clear of barCTop
      expect(headCoordsC[2]).toBe(barCLeft + 8);
      expect(headCoordsC[3]).toBe(barCTop - 3);

      // Cancel drag with Escape -> capture listener stops propagation so selectedArrow and barA's ring-2 ring-accent stay intact!
      await act(async () => {
        await Promise.resolve();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      expect(host.querySelector('svg[data-connect-preview]')).toBeNull();
      expect(barA.className).toContain('ring-2');
      expect(barA.className).toContain('ring-accent');
      expect(host.querySelector('path[data-arrow-source="ENG-1"][data-selected="true"]')).not.toBeNull();

      // 3. Delete/Backspace inside an <input> does NOT remove the selected arrow
      const input = document.createElement('input');
      host.appendChild(input);
      await act(async () => {
        await Promise.resolve();
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }));
      });
      expect(onRemoveRelation).not.toHaveBeenCalled();

      // 4. Pressing Delete on window removes the selected arrow via onRemoveRelation
      await act(async () => {
        await Promise.resolve();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
      });
      expect(onRemoveRelation).toHaveBeenCalledTimes(1);
      expect(onRemoveRelation).toHaveBeenCalledWith('ENG-1', 'ENG-2');
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });
});

describe('GanttChart milestone right-edge bounds & empty-state scope switch (IT-205)', () => {
  it('excludes milestones at dayOffset === totalDays while keeping dayOffset === totalDays - 1', () => {
    const task = makeTask({ id: 'ENG-1', uuid: 'u-1', startDate: '2026-05-01', due: '2026-05-10' });
    // Explicit dateFrom..dateTo gives totalDays = 10 (May 1 .. May 10, dayOffsets 0..9)
    // Wait: dateTo = '2026-05-11' -> daysBetween(May 1, May 11) = 10 days (offsets 0..9).
    // A milestone on 2026-05-11 has dayOffset = 10 === totalDays (must be excluded!).
    // A milestone on 2026-05-10 has dayOffset = 9 === totalDays - 1 (must be rendered!).
    const inRangeMs: Milestone = {
      id: 'ms-in',
      name: 'In Bounds',
      targetDate: '2026-05-10',
    };
    const rightEdgeMs: Milestone = {
      id: 'ms-edge',
      name: 'At Right Edge',
      targetDate: '2026-05-11',
    };

    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [task],
          unscheduledTasks: [],
          milestones: [inRangeMs, rightEdgeMs],
          dateFrom: '2026-05-01',
          dateTo: '2026-05-11',
          loading: false,
          error: '',
          // dayWidth: 45 keeps 10 data days wider than minDaysToFill under 1024px compact columns
          dayWidth: 45,
          timeScale: 'day',
        }),
      ),
    );

    expect(html).toContain('data-milestone-diamond="ms-in"');
    expect(html).not.toContain('data-milestone-diamond="ms-edge"');

    // Also verify grouped project milestone rows obey dayOffset < totalDays
    const extTask = makeTask({
      id: 'EXT-1',
      uuid: 'u-ext-1',
      isExternal: true,
      projectId: 'proj-2',
      projectName: 'Controls',
      startDate: '2026-05-01',
      due: '2026-05-10',
    });
    const groupedHtml = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [task, extTask],
          unscheduledTasks: [],
          milestones: [inRangeMs, rightEdgeMs],
          projectId: 'proj-1',
          projectName: 'Primary',
          externalProjects: [
            {
              id: 'proj-2',
              name: 'Controls',
              startDate: '2026-05-01',
              targetDate: '2026-05-11',
              milestones: [
                { id: 'ms-ext-in', name: 'Ext In', targetDate: '2026-05-10' },
                { id: 'ms-ext-edge', name: 'Ext Edge', targetDate: '2026-05-11' },
              ],
            },
          ],
          dateFrom: '2026-05-01',
          dateTo: '2026-05-11',
          loading: false,
          error: '',
          // dayWidth: 45 keeps 10 data days wider than minDaysToFill under 1024px compact columns
          dayWidth: 45,
          timeScale: 'day',
        }),
      ),
    );

    expect(groupedHtml).toContain('data-milestone-diamond="ms-in"');
    expect(groupedHtml).not.toContain('data-milestone-diamond="ms-edge"');
    expect(groupedHtml).toContain('data-milestone-diamond="ms-ext-in"');
    expect(groupedHtml).not.toContain('data-milestone-diamond="ms-ext-edge"');
  });

  it('renders Switch project/folder as an interactive button when onSwitchScope is provided and plain text otherwise', async () => {
    const onSwitchScope = vi.fn();

    // Without onSwitchScope -> plain text, no dead button-styled pill
    const plainHtml = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [],
          unscheduledTasks: [],
          milestones: [],
          loading: false,
          error: '',
          dayWidth: 30,
        }),
      ),
    );
    expect(plainHtml).toContain('or switch project above');
    expect(plainHtml).not.toContain('>Switch project<');

    // With onSwitchScope -> clickable button that invokes onSwitchScope
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [],
              unscheduledTasks: [],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 30,
              activeScope: { kind: 'initiative', id: 'init-1' },
              onSwitchScope,
            }),
          ),
        );
      });

      const switchBtn = Array.from(host.querySelectorAll('button')).find(
        (b) => b.textContent.trim() === 'Switch folder',
      );
      expect(switchBtn).toBeDefined();

      await act(async () => {
        await Promise.resolve();
        switchBtn?.click();
      });
      expect(onSwitchScope).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });
});

describe('GanttChart drag/resize Escape & unmount cleanup and Escape defaultPrevented (IT-204)', () => {
  it('cancels milestone drag and column resize on Escape, cleans up on unmount, and ignores defaultPrevented Escape on selectedArrow', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      },
    );

    const taskA = makeTask({
      id: 'ENG-1',
      uuid: 'u-1',
      startDate: '2026-05-01',
      due: '2026-05-05',
      blocks: ['ENG-2'],
    });
    const taskB = makeTask({
      id: 'ENG-2',
      uuid: 'u-2',
      startDate: '2026-05-07',
      due: '2026-05-15',
      blockedBy: ['ENG-1'],
    });
    const onUpdateMilestoneDate = vi.fn().mockResolvedValue(true);

    localStorage.removeItem('gantt_column_widths');

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    const rectFor = (left: number, right: number, top: number, bottom: number) =>
      ({
        left,
        right,
        top,
        bottom,
        width: right - left,
        height: bottom - top,
        x: left,
        y: top,
        toJSON: () => {},
      }) as DOMRect;

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [taskA, taskB],
              allKnownTasks: [taskA, taskB],
              unscheduledTasks: [],
              milestones: [baseMilestone],
              loading: false,
              error: '',
              dayWidth: 20,
              onUpdateMilestoneDate,
            }),
          ),
        );
      });

      // 1. Selected arrow stays selected when Escape is already defaultPrevented (e.g. popover dismissed)
      const body = host.querySelector<HTMLDivElement>('[data-testid="gantt-chart-body"]');
      const barA = host.querySelector<HTMLDivElement>('[data-task-bar="ENG-1"]');
      const barB = host.querySelector<HTMLDivElement>('[data-task-bar="ENG-2"]');
      expect(body).not.toBeNull();
      expect(barA).not.toBeNull();
      expect(barB).not.toBeNull();
      if (!body || !barA || !barB) return;
      body.getBoundingClientRect = () => rectFor(0, 1200, 0, 400);
      barA.getBoundingClientRect = () => rectFor(200, 300, 100, 124);
      barB.getBoundingClientRect = () => rectFor(340, 500, 144, 168);

      await act(async () => {
        await Promise.resolve();
        window.dispatchEvent(new Event('resize'));
      });
      const hitTarget = host.querySelector<SVGPathElement>('path[data-arrow-hit-target="ENG-1->ENG-2"]');
      expect(hitTarget).not.toBeNull();
      await act(async () => {
        await Promise.resolve();
        hitTarget?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      expect(host.querySelector('path[data-arrow-source="ENG-1"][data-selected="true"]')).not.toBeNull();

      const preventedEsc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      preventedEsc.preventDefault();
      await act(async () => {
        await Promise.resolve();
        window.dispatchEvent(preventedEsc);
      });
      expect(host.querySelector('path[data-arrow-source="ENG-1"][data-selected="true"]')).not.toBeNull();

      // Unprevented Escape deselects arrow
      await act(async () => {
        await Promise.resolve();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });
      expect(host.querySelector('path[data-arrow-source="ENG-1"][data-selected="true"]')).toBeNull();

      // 2. Milestone drag -> Escape cancels without calling onUpdateMilestoneDate and restores cursor
      const diamond = host.querySelector<HTMLElement>('[data-milestone-diamond="ms-1"]');
      const diamondWrapper = diamond?.parentElement ?? null;
      expect(diamond).not.toBeNull();
      expect(diamondWrapper).not.toBeNull();
      if (!diamond || !diamondWrapper) return;
      const initialLeft = diamondWrapper.style.left;

      await act(async () => {
        await Promise.resolve();
        diamond.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 200 }));
      });
      expect(document.body.style.cursor).toBe('col-resize');

      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 260 }));
      });
      expect(diamondWrapper.style.left).not.toBe(initialLeft);

      await act(async () => {
        await Promise.resolve();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });
      expect(diamondWrapper.style.left).toBe(initialLeft);
      expect(document.body.style.cursor).toBe('');

      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 260 }));
      });
      expect(onUpdateMilestoneDate).not.toHaveBeenCalled();

      // 3. Column resize -> Escape reverts width without persisting and restores cursor
      const taskTh = host.querySelector<HTMLElement>('th[data-column-key="task"]');
      const resizeHandle = host.querySelector<HTMLElement>('[data-column-resize="task"]');
      expect(taskTh).not.toBeNull();
      expect(resizeHandle).not.toBeNull();
      if (!taskTh || !resizeHandle) return;
      const initialWidth = taskTh.style.width;

      await act(async () => {
        await Promise.resolve();
        resizeHandle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 300 }));
      });
      expect(document.body.style.cursor).toBe('col-resize');

      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 360 }));
      });
      expect(taskTh.style.width).not.toBe(initialWidth);

      await act(async () => {
        await Promise.resolve();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });
      expect(taskTh.style.width).toBe(initialWidth);
      expect(document.body.style.cursor).toBe('');
      expect(localStorage.getItem('gantt_column_widths')).toBeNull();

      // 4. Unmount mid-milestone-drag cleans up listeners and restores cursor
      await act(async () => {
        await Promise.resolve();
        diamond.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 200 }));
      });
      expect(document.body.style.cursor).toBe('col-resize');

      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      expect(document.body.style.cursor).toBe('');

      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 280 }));
      });
      expect(onUpdateMilestoneDate).not.toHaveBeenCalled();
    } finally {
      document.body.style.cursor = '';
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it('cleans up column resize listeners and restores cursor when GanttChart unmounts mid-resize', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      },
    );

    localStorage.removeItem('gantt_column_widths');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [makeTask()],
              unscheduledTasks: [],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 20,
            }),
          ),
        );
      });

      const resizeHandle = host.querySelector<HTMLElement>('[data-column-resize="task"]');
      expect(resizeHandle).not.toBeNull();
      await act(async () => {
        await Promise.resolve();
        resizeHandle?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 300 }));
      });
      expect(document.body.style.cursor).toBe('col-resize');

      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      expect(document.body.style.cursor).toBe('');

      // Mouseup after unmount must not persist column widths
      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 360 }));
      });
      expect(localStorage.getItem('gantt_column_widths')).toBeNull();
    } finally {
      document.body.style.cursor = '';
      host.remove();
      vi.unstubAllGlobals();
    }
  });
});

describe('GanttChart keyboard & accessibility parity (IT-202)', () => {
  it('renders clickable Retry button in error state and aria-expanded on Unscheduled toggle', async () => {
    const onRetry = vi.fn();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withChartDefaults({
              tasks: [],
              milestones: [],
              loading: false,
              error: 'Network timeout',
              onRetry,
              dayWidth: 20,
            }),
          ),
        );
      });

      const retryBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Retry');
      expect(retryBtn).toBeDefined();
      await act(async () => {
        await Promise.resolve();
        retryBtn?.click();
      });
      expect(onRetry).toHaveBeenCalledTimes(1);

      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [makeTask()],
              unscheduledTasks: [makeUnscheduledTask('ENG-99', 'u-99', 'Unsched item')],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 20,
              onReschedule: vi.fn().mockResolvedValue(undefined),
            }),
          ),
        );
      });

      const milestonesToggle = host.querySelector<HTMLButtonElement>('[data-collapse-toggle="__milestones__"]');
      expect(milestonesToggle).not.toBeNull();
      expect(milestonesToggle?.getAttribute('aria-expanded')).toBe('false');

      await act(async () => {
        await Promise.resolve();
        milestonesToggle?.click();
      });
      expect(milestonesToggle?.getAttribute('aria-expanded')).toBe('true');
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it('renders inline unscheduled tasks in main table and expands MILESTONES sub-rows with inline due editing, assigned issues popover, conflict flagging, and milestone arrows', async () => {
    await import('react-day-picker');
    const onUpdateMilestoneDate = vi.fn().mockResolvedValue(true);
    const onSetTaskMilestone = vi.fn().mockResolvedValue(true);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    const msDated: Milestone = {
      id: 'ms-dated-1',
      name: 'Alpha Release',
      targetDate: '2026-05-10',
      sortOrder: 1,
    };
    const msUndated: Milestone = {
      id: 'ms-unsched-1',
      name: 'Future Phase',
      targetDate: null,
      sortOrder: 2,
    };
    const lateTask = makeTask({
      id: 'ENG-10',
      uuid: 'u-10',
      title: 'Late assigned task',
      startDate: '2026-05-05',
      due: '2026-05-15',
      milestoneId: 'ms-dated-1',
      projectId: 'proj-1',
    });
    const unschedTask = makeUnscheduledTask('ENG-11', 'u-11', 'Inline unscheduled task');

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [lateTask],
              unscheduledTasks: [unschedTask],
              milestones: [msDated, msUndated],
              selectedColumns: ['id', 'task', 'due', 'blockedBy', 'progress'],
              loading: false,
              error: '',
              dayWidth: 20,
              onUpdateMilestoneDate,
              onSetTaskMilestone,
            }),
          ),
        );
      });

      // Collapsed by default: no milestone sub-rows and zero milestone-assignment arrows
      expect(host.querySelector('[data-milestone-subrow]')).toBeNull();
      expect(host.querySelector('[data-arrow-kind="milestone"]')).toBeNull();
      expect(host.querySelector('[data-testid="milestones-count"]')?.textContent).toBe('1/2');

      // Expand MILESTONES row
      const msToggle = host.querySelector<HTMLButtonElement>('[data-collapse-toggle="__milestones__"]');
      expect(msToggle?.getAttribute('aria-expanded')).toBe('false');
      await act(async () => {
        msToggle?.click();
        await Promise.resolve();
      });
      expect(msToggle?.getAttribute('aria-expanded')).toBe('true');

      // Both dated and undated milestones render as inline sub-rows with MS badge and sticky cells
      const subDated = host.querySelector<HTMLElement>('tr[data-milestone-subrow="ms-dated-1"]');
      const subUndated = host.querySelector<HTMLElement>('tr[data-milestone-subrow="ms-unsched-1"]');
      expect(subDated).not.toBeNull();
      expect(subUndated).not.toBeNull();
      expect(subDated?.querySelector('[data-column-key="id"]')?.textContent).toBe('MS');
      expect(subDated?.querySelector('[data-column-key="task"]')?.className).toContain('gantt-sticky-cell');
      expect(subDated?.querySelector('[data-milestone-conflict="ms-dated-1"]')).not.toBeNull();
      expect(subDated?.querySelector('[data-milestone-assigned-cell="ms-dated-1"]')?.textContent).toContain('ENG-10');
      expect(subDated?.querySelector('[data-column-key="progress"]')?.textContent).toContain('0/1');
      expect(subDated?.querySelector('[data-milestone-subrow-diamond="ms-dated-1"]')).not.toBeNull();
      expect(subUndated?.querySelector('[data-milestone-subrow-diamond="ms-unsched-1"]')).toBeNull();

      // Subtle milestone-assignment arrow renders from ENG-10 bar to ms:ms-dated-1 diamond while expanded
      const msArrow = host.querySelector<SVGPathElement>('path[data-arrow-kind="milestone"]');
      expect(msArrow).not.toBeNull();
      expect(msArrow?.getAttribute('data-arrow-source')).toBe('ENG-10');
      expect(msArrow?.getAttribute('data-arrow-target')).toBe('ms:ms-dated-1');
      expect(msArrow?.getAttribute('stroke-dasharray')).toBe('3 3');
      expect(host.querySelector('circle[data-milestone-arrow-terminus="ENG-10->ms:ms-dated-1"]')).not.toBeNull();
      // Milestone arrows are non-deletable / pointer-events-none (no hit-target)
      expect(host.querySelector('[data-arrow-hit-target="ENG-10->ms:ms-dated-1"]')).toBeNull();

      // Open Assigned Issues popover on undated milestone and assign ENG-11
      const assignBtn = subUndated?.querySelector<HTMLButtonElement>(
        '[data-milestone-assigned-cell="ms-unsched-1"] button',
      );
      expect(assignBtn).not.toBeNull();
      await act(async () => {
        assignBtn?.click();
        await Promise.resolve();
      });
      const assignPopover = document.body.querySelector<HTMLElement>(
        '[data-popover="milestone-issues"][data-popover-milestone="ms-unsched-1"]',
      );
      expect(assignPopover).not.toBeNull();
      expect(assignPopover?.textContent).toContain('Assigned Issues');
      const optEng11 = Array.from(assignPopover?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? []).find(
        (b) => b.textContent.includes('ENG-11'),
      );
      expect(optEng11).not.toBeUndefined();
      await act(async () => {
        optEng11?.click();
        await Promise.resolve();
      });
      expect(onSetTaskMilestone).toHaveBeenCalledWith('u-11', 'ms-unsched-1');

      // Close popover with Escape
      await act(async () => {
        assignPopover?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await Promise.resolve();
      });
      expect(document.body.querySelector('[data-popover="milestone-issues"]')).toBeNull();

      // Open SingleDatePicker on undated milestone Due cell and pick a date
      const dueBtn = subUndated?.querySelector<HTMLButtonElement>('button[data-due-cell="ms-unsched-1"]');
      expect(dueBtn).not.toBeNull();
      await act(async () => {
        dueBtn?.click();
        await Promise.resolve();
      });
      const duePopover = document.body.querySelector<HTMLElement>(
        '[data-popover="due-date"][data-popover-task="ms-unsched-1"]',
      );
      expect(duePopover).not.toBeNull();
      const targetDayEl = duePopover?.querySelector<HTMLElement>('td[data-day]:not([data-outside="true"])');
      const targetIso = targetDayEl?.getAttribute('data-day');
      const targetDayBtn = targetDayEl?.querySelector<HTMLButtonElement>('button');
      expect(targetDayBtn).not.toBeUndefined();
      if (targetDayBtn) {
        await act(async () => {
          targetDayBtn.click();
          await Promise.resolve();
        });
      }
      expect(onUpdateMilestoneDate).toHaveBeenCalledTimes(1);
      if (targetIso) {
        expect(onUpdateMilestoneDate).toHaveBeenCalledWith('ms-unsched-1', targetIso);
      }

      // Collapsing MILESTONES removes sub-rows and milestone arrows cleanly
      await act(async () => {
        msToggle?.click();
        await Promise.resolve();
      });
      expect(host.querySelector('[data-milestone-subrow]')).toBeNull();
      expect(host.querySelector('[data-arrow-kind="milestone"]')).toBeNull();
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it('supports keyboard rescheduling with ArrowLeft/ArrowRight on milestone diamonds and separator resize handles with MAX_COLUMN_WIDTH', async () => {
    const onUpdateMilestoneDate = vi.fn().mockResolvedValue(true);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [makeTask()],
              unscheduledTasks: [],
              milestones: [baseMilestone],
              loading: false,
              error: '',
              dayWidth: 20,
              onUpdateMilestoneDate,
            }),
          ),
        );
      });

      const diamond = host.querySelector<HTMLElement>('[data-milestone-diamond="ms-1"]');
      expect(diamond).not.toBeNull();

      await act(async () => {
        await Promise.resolve();
        diamond?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      });
      expect(onUpdateMilestoneDate).toHaveBeenCalledWith('ms-1', '2026-05-11');

      await act(async () => {
        await Promise.resolve();
        diamond?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      });
      expect(onUpdateMilestoneDate).toHaveBeenCalledWith('ms-1', '2026-05-09');

      // Column resize separator attributes & keyboard resize
      const separator = host.querySelector<HTMLElement>('th[data-column-key="id"] [role="separator"]');
      expect(separator).not.toBeNull();
      if (!separator) return;
      expect(separator.getAttribute('tabindex')).toBe('0');
      expect(separator.getAttribute('aria-orientation')).toBe('vertical');
      expect(separator.getAttribute('aria-label')).toBe('Resize ID column');
      expect(separator.getAttribute('aria-valuemax')).toBe(String(MAX_COLUMN_WIDTH));

      const initialVal = Number(separator.getAttribute('aria-valuenow'));
      await act(async () => {
        await Promise.resolve();
        separator.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      });
      expect(Number(separator.getAttribute('aria-valuenow'))).toBe(initialVal + 12);

      // Enforces MAX_COLUMN_WIDTH upper bound
      for (let i = 0; i < 60; i++) {
        await act(async () => {
          await Promise.resolve();
          separator.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }));
        });
      }
      expect(Number(separator.getAttribute('aria-valuenow'))).toBe(MAX_COLUMN_WIDTH);
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it('adds onKeyDown, aria-label, and companyNonWorkSpans shading on unified-tree external group headers', async () => {
    const extTask = makeTask({
      id: 'EXT-1',
      uuid: 'u-ext-1',
      title: 'External work',
      isExternal: true,
      projectId: 'proj-ext',
      projectName: 'Controls',
      startDate: '2026-05-03',
      due: '2026-05-12',
    });

    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withChartDefaults({
              tasks: [extTask],
              unscheduledTasks: [],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 20,
              activeScope: { kind: 'initiative', id: 'init-1' },
              externalProjects: [
                { id: 'proj-ext', name: 'Controls', startDate: null, targetDate: null, milestones: [] },
              ],
              daysOff: [
                {
                  id: 'hol-1',
                  label: 'Company Holiday',
                  startDate: '2026-05-05',
                  endDate: '2026-05-05',
                  assigneeName: null,
                },
              ],
              rows: [
                makeRow({
                  rowKey: 'proj:p-1',
                  kind: 'project',
                  id: 'PROJ',
                  uuid: 'p-1',
                  title: 'Primary Project',
                  startDate: '2026-05-01',
                  due: '2026-05-20',
                  status: 'Active',
                  statusType: 'started',
                  priorityVal: 1,
                  priority: 'Urgent',
                  assigneeId: 'u-1',
                  url: '',
                  projectId: 'p-1',
                  projectName: 'Primary Project',
                }),
              ],
            }),
          ),
        );
      });

      const extGroupRow = host.querySelector<HTMLElement>('tr[data-project-group="proj-ext"]');
      expect(extGroupRow).not.toBeNull();
      expect(extGroupRow?.querySelector('[data-day-off="Company Holiday"]')).not.toBeNull();

      const toggleBtn = extGroupRow?.querySelector<HTMLButtonElement>('button[data-project-group-toggle="proj-ext"]');
      expect(toggleBtn).not.toBeNull();
      expect(toggleBtn?.getAttribute('aria-label')).toBe('Collapse Controls (1 issue)');
      expect(toggleBtn?.getAttribute('aria-expanded')).toBe('true');

      await act(async () => {
        await Promise.resolve();
        extGroupRow?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      expect(toggleBtn?.getAttribute('aria-expanded')).toBe('false');
      expect(toggleBtn?.getAttribute('aria-label')).toBe('Expand Controls (1 issue)');
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it('renders data-today-line on the pinned milestone row at week scale (B6)', () => {
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [makeTask()],
          unscheduledTasks: [],
          milestones: [baseMilestone],
          loading: false,
          error: '',
          dayWidth: 10,
          timeScale: 'week',
        }),
      ),
    );

    const msRowStart = html.indexOf('data-milestone-row');
    const msRowEnd = html.indexOf('</tr>', msRowStart);
    expect(msRowStart).toBeGreaterThan(-1);
    expect(msRowEnd).toBeGreaterThan(msRowStart);
    const msRowHtml = html.slice(msRowStart, msRowEnd);
    expect(msRowHtml).toContain('data-today-line');
  });

  it('cleans up an orphaned connect drag before initializing a restarted connect drag', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      },
    );

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [makeTask({ id: 'ENG-1', uuid: 'u-1', startDate: '2026-05-05', due: '2026-05-12' })],
              unscheduledTasks: [],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 20,
            }),
          ),
        );
      });

      const dot = host.querySelector<HTMLElement>('[data-connect-dot="blocks"]');
      expect(dot).not.toBeNull();
      if (!dot) return;

      // Start first connect drag and abandon without mouseup
      await act(async () => {
        dot.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 100, clientY: 50 }));
        await Promise.resolve();
      });
      expect(document.body.style.cursor).toBe('crosshair');

      // Start a second connect drag while the first is still active
      await act(async () => {
        dot.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 110, clientY: 55 }));
        document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 220, clientY: 80 }));
        await Promise.resolve();
      });

      const previewSvg = host.querySelector<SVGSVGElement>('svg[data-connect-preview]');
      expect(previewSvg).not.toBeNull();
      const paths = previewSvg ? Array.from(previewSvg.querySelectorAll('path')) : [];
      expect(paths).toHaveLength(2);
      expect(paths[0]?.getAttribute('d')).toBeTruthy();
      expect(paths[1]?.getAttribute('d')).toBeTruthy();

      await act(async () => {
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 220, clientY: 80 }));
        await Promise.resolve();
      });

      expect(host.querySelector('svg[data-connect-preview]')).toBeNull();
      expect(document.body.style.cursor).toBe('');
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });
});

describe('GanttChart deferredFilters alignment (IT-250)', () => {
  it('uses deferredFilters for unscheduled filtering and filter indicators while keeping live filters on the search input', () => {
    const sched = makeTask({ id: 'ENG-1', uuid: 'u-1', title: 'Scheduled task' });
    const unschedA = makeTask({
      id: 'ENG-2',
      uuid: 'u-2',
      title: 'Alpha unscheduled',
      due: '',
      startDate: null,
      isUnscheduled: true,
      projectId: 'proj-1',
      projectName: 'Core',
    });
    const unschedB = makeTask({
      id: 'ENG-3',
      uuid: 'u-3',
      title: 'Beta unscheduled',
      due: '',
      startDate: null,
      isUnscheduled: true,
      projectId: 'proj-1',
      projectName: 'Core',
    });
    const extUnschedA = makeTask({
      id: 'EXT-1',
      uuid: 'u-ext-1',
      title: 'Alpha external unscheduled',
      due: '',
      startDate: null,
      isExternal: true,
      projectId: 'proj-ext',
      projectName: 'External',
    });
    const extUnschedB = makeTask({
      id: 'EXT-2',
      uuid: 'u-ext-2',
      title: 'Beta external unscheduled',
      due: '',
      startDate: null,
      isExternal: true,
      projectId: 'proj-ext',
      projectName: 'External',
    });

    const sharedProps = withRows({
      tasks: [sched],
      unscheduledTasks: [unschedA, unschedB],
      externalUnscheduledTasks: [extUnschedA, extUnschedB],
      externalProjects: [{ id: 'proj-ext', name: 'External', startDate: null, targetDate: null, milestones: [] }],
      projectId: 'proj-1',
      projectName: 'Core',
      milestones: [],
      loading: false,
      error: '',
      dayWidth: 28,
      activeScope: { kind: 'project', id: 'proj-1' },
      rows: [
        makeTestRow(sched),
        makeTestRow({ ...unschedA, due: '', isUnscheduled: true }),
        makeTestRow({ ...unschedB, due: '', isUnscheduled: true }),
        makeTestRow({ ...extUnschedA, due: '', isUnscheduled: true, isUnscheduledExternal: true }),
        makeTestRow({ ...extUnschedB, due: '', isUnscheduled: true, isUnscheduledExternal: true }),
      ],
      filters: makeFilters({ search: 'Alpha', assignee: 'Alice' }),
      deferredFilters: makeFilters({ search: '', assignee: '' }),
      onFiltersChange: vi.fn(),
    });

    const urgentHtml = renderToStaticMarkup(createElement(GanttChart, sharedProps));

    // Search input stays controlled by live filters.search so typing never lags
    expect(urgentHtml).toContain('value="Alpha"');
    // Inline unscheduled rows and column-filter indicator follow deferredFilters
    expect(urgentHtml).toContain('Alpha unscheduled');
    expect(urgentHtml).toContain('Beta unscheduled');
    expect(urgentHtml).toContain('Alpha external unscheduled');
    expect(urgentHtml).toContain('Beta external unscheduled');
    expect(urgentHtml).not.toContain('data-filter-active="true"');

    // Once deferredFilters catches up, rows and filter indicators update together
    const settledHtml = renderToStaticMarkup(
      createElement(GanttChart, {
        ...sharedProps,
        rows: [
          makeTestRow(sched),
          makeTestRow({ ...unschedA, due: '', isUnscheduled: true }),
          makeTestRow({ ...extUnschedA, due: '', isUnscheduled: true, isUnscheduledExternal: true }),
        ],
        deferredFilters: makeFilters({ search: 'Alpha', assignee: 'Alice' }),
      }),
    );
    expect(settledHtml).toContain('Alpha unscheduled');
    expect(settledHtml).not.toContain('Beta unscheduled');
    expect(settledHtml).toContain('Alpha external unscheduled');
    expect(settledHtml).not.toContain('Beta external unscheduled');
    expect(settledHtml).toContain('data-filter-active="true"');
  });
});

describe('GanttChart row virtualization & 1024px compact columns (S-02, S-04)', () => {
  it('renders all rows without spacers for <=60 rows and virtualizes with exact-height spacers for >60 rows', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      },
    );

    const makeBatch = (count: number) =>
      Array.from({ length: count }, (_, i) =>
        makeTask({
          id: `ENG-${i + 1}`,
          uuid: `u-${i + 1}`,
          title: `Task ${i + 1}`,
          startDate: '2026-05-01',
          due: '2026-05-10',
          blocks: i === 0 ? ['ENG-100'] : [],
          blockedBy: i === 99 ? ['ENG-1'] : [],
        }),
      );

    // 1. <=60 rows: renders all 60 rows, no virtual spacers
    const tasks60 = makeBatch(60);
    const html60 = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: tasks60,
          unscheduledTasks: [],
          milestones: [],
          loading: false,
          error: '',
          dayWidth: 28,
        }),
      ),
    );
    expect(html60.match(/data-task-id="ENG-\d+"/g)?.length).toBe(60);
    expect(html60).not.toContain('data-virtual-spacer');

    // 2. >60 rows (100 rows): renders windowed subset + spacers and preserves full DependencyArrows SVG height
    const tasks100 = makeBatch(100);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: tasks100,
              allKnownTasks: tasks100,
              unscheduledTasks: [],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 28,
            }),
          ),
        );
      });

      const scrollContainer = host.querySelector<HTMLDivElement>('#gantt-export-target');
      expect(scrollContainer).not.toBeNull();
      if (!scrollContainer) return;

      const initialRows = host.querySelectorAll('tbody tr[data-task-id]');
      expect(initialRows.length).toBeGreaterThan(0);
      expect(initialRows.length).toBeLessThan(100);
      expect(host.querySelector('[data-virtual-spacer="top"]')).toBeNull();
      expect(host.querySelector('table')?.getAttribute('aria-rowcount')).toBe('102');
      expect(host.querySelector('thead tr')?.getAttribute('aria-rowindex')).toBe('1');
      expect(host.querySelector('tr[data-milestone-row]')?.getAttribute('aria-rowindex')).toBe('2');
      expect(initialRows[0]?.getAttribute('aria-rowindex')).toBe('3');

      const { rowHeight, milestoneRowHeight } = computeLayoutDensity(window.innerHeight);
      const initialBottomSpacer = host.querySelector<HTMLElement>('[data-virtual-spacer="bottom"] td');
      expect(initialBottomSpacer).not.toBeNull();
      expect(Number.parseInt(initialBottomSpacer?.style.height ?? '0', 10)).toBe(
        (100 - initialRows.length) * rowHeight,
      );

      // DependencyArrows SVG height still spans all 100 rows (off-screen target ENG-100 included)
      const arrowSvg = host.querySelector<SVGSVGElement>('svg.z-\\[1\\]');
      expect(arrowSvg).not.toBeNull();
      const theadHeight = host.querySelector('thead')?.getBoundingClientRect().height ?? 0;
      const expectedTotalHeight = theadHeight + milestoneRowHeight + 100 * rowHeight;
      expect(Number(arrowSvg?.getAttribute('height'))).toBe(expectedTotalHeight);

      // Scroll halfway down -> top & bottom spacers both present, later rows mounted
      Object.defineProperty(scrollContainer, 'clientHeight', { value: 600, configurable: true });
      Object.defineProperty(scrollContainer, 'scrollTop', {
        value: Math.round(50 * rowHeight),
        writable: true,
        configurable: true,
      });
      await act(async () => {
        scrollContainer.dispatchEvent(new Event('scroll'));
        await Promise.resolve();
      });

      const midRows = host.querySelectorAll('tbody tr[data-task-id]');
      expect(midRows.length).toBeGreaterThan(0);
      expect(midRows.length).toBeLessThan(100);
      expect(host.querySelector('tr[data-task-id="ENG-1"]')).toBeNull();
      expect(host.querySelector('tr[data-task-id="ENG-55"]')).not.toBeNull();

      const topSpacerTd = host.querySelector<HTMLElement>('[data-virtual-spacer="top"] td');
      const bottomSpacerTd = host.querySelector<HTMLElement>('[data-virtual-spacer="bottom"] td');
      expect(topSpacerTd).not.toBeNull();
      expect(bottomSpacerTd).not.toBeNull();
      const topH = Number.parseInt(topSpacerTd?.style.height ?? '0', 10);
      const bottomH = Number.parseInt(bottomSpacerTd?.style.height ?? '0', 10);
      expect(topH + midRows.length * rowHeight + bottomH).toBe(100 * rowHeight);

      // Printing and PNG/PDF export synchronously disable virtualization so all 100 rows render before layout/capture
      window.dispatchEvent(new Event('beforeprint'));
      expect(host.querySelectorAll('tbody tr[data-task-id]').length).toBe(100);
      expect(host.querySelector('[data-virtual-spacer]')).toBeNull();
      expect(host.querySelector('table')?.getAttribute('aria-rowcount')).toBeNull();

      await act(async () => {
        window.dispatchEvent(new Event('afterprint'));
        await Promise.resolve();
      });
      expect(host.querySelectorAll('tbody tr[data-task-id]').length).toBeLessThan(100);

      window.dispatchEvent(new Event('gantt:export-start'));
      expect(host.querySelectorAll('tbody tr[data-task-id]').length).toBe(100);
      expect(host.querySelector('[data-virtual-spacer]')).toBeNull();

      await act(async () => {
        window.dispatchEvent(new Event('gantt:export-end'));
        await Promise.resolve();
      });
      expect(host.querySelectorAll('tbody tr[data-task-id]').length).toBeLessThan(100);

      // Expanding MILESTONES with 2 milestones adjusts leadingSlots, aria-rowcount, aria-rowindex, and SVG height
      scrollContainer.scrollTop = 0;
      await act(async () => {
        scrollContainer.dispatchEvent(new Event('scroll'));
        await Promise.resolve();
      });
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: tasks100,
              allKnownTasks: tasks100,
              unscheduledTasks: [],
              milestones: [
                makeMilestone({ id: 'ms-v1', name: 'V1', targetDate: '2026-05-05' }),
                makeMilestone({ id: 'ms-v2', name: 'V2', targetDate: null }),
              ],
              expandedRowKeys: new Set(['__milestones__']),
              loading: false,
              error: '',
              dayWidth: 28,
            }),
          ),
        );
      });
      expect(host.querySelectorAll('tr[data-milestone-subrow]').length).toBe(2);
      expect(host.querySelector('table')?.getAttribute('aria-rowcount')).toBe('104');
      const firstIssueAfterMs = host.querySelectorAll('tbody tr[data-task-id]')[0];
      expect(firstIssueAfterMs?.getAttribute('aria-rowindex')).toBe('5');
      expect(Number(arrowSvg?.getAttribute('height'))).toBe(
        theadHeight + milestoneRowHeight + 2 * rowHeight + 100 * rowHeight,
      );
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it('scales default columns proportionally at 1024px so all 5 stay pinned without mutating saved widths, while keeping 800px onlyTaskFrozen fallback', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    localStorage.removeItem('gantt_column_widths');

    const prevInnerWidth = window.innerWidth;
    const host = document.createElement('div');
    document.body.appendChild(host);
    let activeRoot: ReturnType<typeof createRoot> | null = createRoot(host);
    const root = activeRoot;

    try {
      Object.defineProperty(window, 'innerWidth', { value: 1024, writable: true, configurable: true });
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [makeTask({ id: 'ENG-1', uuid: 'u-1' })],
              unscheduledTasks: [],
              milestones: [],
              selectedColumns: DEFAULT_VISIBLE_COLUMNS,
              loading: false,
              error: '',
              dayWidth: 28,
            }),
          ),
        );
      });

      let totalWidth1024 = 0;
      for (const col of DEFAULT_VISIBLE_COLUMNS) {
        const th = host.querySelector<HTMLElement>(`th[data-column-key="${col}"]`);
        expect(th?.getAttribute('data-frozen')).toBe('true');
        totalWidth1024 += Number.parseInt(th?.style.width ?? '0', 10);
      }
      expect(totalWidth1024).toBeLessThanOrEqual(Math.floor(1024 * 0.65));
      expect(localStorage.getItem('gantt_column_widths')).toBeNull();

      // Resize down to 800px -> sum of minWidths > 520, so scaling stands down and only id & task stay frozen
      Object.defineProperty(window, 'innerWidth', { value: 800, writable: true, configurable: true });
      await act(async () => {
        window.dispatchEvent(new Event('resize'));
        await Promise.resolve();
      });

      expect(host.querySelector('th[data-column-key="id"]')?.getAttribute('data-frozen')).toBe('true');
      expect(host.querySelector('th[data-column-key="task"]')?.getAttribute('data-frozen')).toBe('true');
      expect(host.querySelector('th[data-column-key="assignee"]')?.getAttribute('data-frozen')).toBeNull();
      expect(host.querySelector('th[data-column-key="status"]')?.getAttribute('data-frozen')).toBeNull();
      expect(host.querySelector('th[data-column-key="due"]')?.getAttribute('data-frozen')).toBeNull();

      // At 1024px in workspace/initiative scope, id stays 80px and due stays >= 108px while all 5 columns stay pinned,
      // and manual column resize reports rendered aria-valuenow and tracks 1:1 without compressing sibling columns
      Object.defineProperty(window, 'innerWidth', { value: 1024, writable: true, configurable: true });
      await act(async () => {
        window.dispatchEvent(new Event('resize'));
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [makeTask({ id: 'ENG-1', uuid: 'u-1' })],
              unscheduledTasks: [],
              milestones: [],
              activeScope: { kind: 'workspace', id: '' },
              selectedColumns: DEFAULT_VISIBLE_COLUMNS,
              loading: false,
              error: '',
              dayWidth: 28,
            }),
          ),
        );
      });

      const idTh1024 = host.querySelector<HTMLElement>('th[data-column-key="id"]');
      const taskTh1024 = host.querySelector<HTMLElement>('th[data-column-key="task"]');
      const assigneeTh1024 = host.querySelector<HTMLElement>('th[data-column-key="assignee"]');
      const dueTh1024 = host.querySelector<HTMLElement>('th[data-column-key="due"]');
      expect(Number.parseInt(idTh1024?.style.width ?? '0', 10)).toBe(80);
      expect(Number.parseInt(dueTh1024?.style.width ?? '0', 10)).toBeGreaterThanOrEqual(108);
      expect(idTh1024?.getAttribute('data-frozen')).toBe('true');
      expect(assigneeTh1024?.getAttribute('data-frozen')).toBe('true');
      expect(dueTh1024?.getAttribute('data-frozen')).toBe('true');

      const taskSeparator = taskTh1024?.querySelector<HTMLElement>('[role="separator"]') ?? null;
      expect(taskSeparator).not.toBeNull();
      const renderedTaskBefore = Number.parseInt(taskTh1024?.style.width ?? '0', 10);
      const renderedAssigneeBefore = Number.parseInt(assigneeTh1024?.style.width ?? '0', 10);
      expect(Number(taskSeparator?.getAttribute('aria-valuenow'))).toBe(renderedTaskBefore);

      await act(async () => {
        taskSeparator?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        await Promise.resolve();
      });

      const renderedTaskAfter = Number.parseInt(
        host.querySelector<HTMLElement>('th[data-column-key="task"]')?.style.width ?? '0',
        10,
      );
      const renderedAssigneeAfter = Number.parseInt(
        host.querySelector<HTMLElement>('th[data-column-key="assignee"]')?.style.width ?? '0',
        10,
      );
      expect(renderedTaskAfter).toBe(renderedTaskBefore + 12);
      expect(renderedAssigneeAfter).toBe(renderedAssigneeBefore);
      expect(
        Number(host.querySelector('th[data-column-key="task"] [role="separator"]')?.getAttribute('aria-valuenow')),
      ).toBe(renderedTaskAfter);

      // Fresh mount with Start enabled (5 columns = 772px > 665px) preserves Start's 108px floor at 1024px
      localStorage.removeItem('gantt_column_widths');
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      activeRoot = null;
      const freshRoot = createRoot(host);
      activeRoot = freshRoot;
      await act(async () => {
        await Promise.resolve();
        freshRoot.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [makeTask({ id: 'ENG-1', uuid: 'u-1' })],
              unscheduledTasks: [],
              milestones: [],
              activeScope: { kind: 'workspace', id: '' },
              selectedColumns: ['id', 'task', 'assignee', 'start', 'due'],
              loading: false,
              error: '',
              dayWidth: 28,
            }),
          ),
        );
      });
      const startTh1024 = host.querySelector<HTMLElement>('th[data-column-key="start"]');
      expect(Number.parseInt(startTh1024?.style.width ?? '0', 10)).toBeGreaterThanOrEqual(108);
      expect(startTh1024?.getAttribute('data-frozen')).toBe('true');
    } finally {
      localStorage.removeItem('gantt_column_widths');
      Object.defineProperty(window, 'innerWidth', { value: prevInnerWidth, writable: true, configurable: true });
      await act(async () => {
        await Promise.resolve();
        activeRoot?.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });
});

describe('GanttChart initial scroll to today and scope reset (IT-275)', () => {
  it('opens historical schedules at today, resets on scope switch, preserves manual scroll, and skips when today is out of range', async () => {
    localStorage.removeItem('gantt_column_widths');
    localStorage.removeItem('gantt_visible_columns');
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      },
    );

    const todayDate = new Date();
    todayDate.setHours(0, 0, 0, 0);
    const isoDaysAgo = (daysAgo: number) => {
      const d = new Date(todayDate);
      d.setDate(d.getDate() - daysAgo);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };

    const historicalTask = makeTask({
      id: 'HIST-1',
      uuid: 'u-hist-1',
      title: 'Started 90 days ago',
      startDate: isoDaysAgo(90),
      due: isoDaysAgo(-10),
    });
    const recentTask = makeTask({
      id: 'REC-1',
      uuid: 'u-rec-1',
      title: 'Started 3 days ago',
      startDate: isoDaysAgo(3),
      due: isoDaysAgo(-10),
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    try {
      // 1. Initial load of historical project (today is ~92 days into the chart -> scrolls to today)
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [historicalTask],
              unscheduledTasks: [],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 28,
              selectedColumns: ['id', 'task'],
              activeScope: { kind: 'project', id: 'proj-hist' },
            }),
          ),
        );
      });

      const scroller = host.querySelector<HTMLDivElement>('#gantt-export-target');
      expect(scroller).not.toBeNull();
      if (!scroller) return;
      const initialScrollLeft = scroller.scrollLeft;
      expect(initialScrollLeft).toBeGreaterThan(1500);

      // 2. Manual scroll + re-render within the SAME scope preserves user scroll position
      scroller.scrollLeft = 420;
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [{ ...historicalTask, title: 'Edited title' }],
              unscheduledTasks: [],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 28,
              selectedColumns: ['id', 'task'],
              activeScope: { kind: 'project', id: 'proj-hist' },
            }),
          ),
        );
      });
      expect(scroller.scrollLeft).toBe(420);

      // 3. Explicit dateFrom/dateTo outside today does not force-scroll on new scope
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [historicalTask],
              unscheduledTasks: [],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 28,
              dateFrom: '2020-01-01',
              dateTo: '2020-02-01',
              selectedColumns: ['id', 'task'],
              activeScope: { kind: 'project', id: 'proj-past-filter' },
            }),
          ),
        );
      });
      expect(scroller.scrollLeft).toBe(420);

      // 4. Switching to a recent scope resets scrollLeft back to 0 (today already in view)
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [recentTask],
              unscheduledTasks: [],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 28,
              selectedColumns: ['id', 'task'],
              activeScope: { kind: 'project', id: 'proj-recent' },
            }),
          ),
        );
      });
      expect(scroller.scrollLeft).toBe(0);

      // 5. Zooming (dayWidth change) within the same scope preserves manual scrollLeft
      scroller.scrollLeft = 180;
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [recentTask],
              unscheduledTasks: [],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 40,
              selectedColumns: ['id', 'task'],
              activeScope: { kind: 'project', id: 'proj-recent' },
            }),
          ),
        );
      });
      expect(scroller.scrollLeft).toBe(180);

      // 6. Switching Scope A -> empty Scope B (which unmounts #gantt-export-target) -> back to Scope A still scrolls to today
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [],
              unscheduledTasks: [],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 28,
              selectedColumns: ['id', 'task'],
              activeScope: { kind: 'workspace', id: '' },
            }),
          ),
        );
      });
      expect(host.querySelector('#gantt-export-target')).toBeNull();

      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [historicalTask],
              unscheduledTasks: [],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 28,
              selectedColumns: ['id', 'task'],
              activeScope: { kind: 'project', id: 'proj-hist' },
            }),
          ),
        );
      });
      const remountedScroller = host.querySelector<HTMLDivElement>('#gantt-export-target');
      expect(remountedScroller).not.toBeNull();
      expect(remountedScroller?.scrollLeft).toBeGreaterThan(1500);

      // 7. Refresh (loading: false -> true -> false) on the same historical scope re-scrolls to today after remount
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [historicalTask],
              unscheduledTasks: [],
              milestones: [],
              loading: true,
              error: '',
              dayWidth: 28,
              selectedColumns: ['id', 'task'],
              activeScope: { kind: 'project', id: 'proj-hist' },
            }),
          ),
        );
      });
      expect(host.querySelector('#gantt-export-target')).toBeNull();

      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [historicalTask],
              unscheduledTasks: [],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 28,
              selectedColumns: ['id', 'task'],
              activeScope: { kind: 'project', id: 'proj-hist' },
            }),
          ),
        );
      });
      const refreshedScroller = host.querySelector<HTMLDivElement>('#gantt-export-target');
      expect(refreshedScroller?.scrollLeft).toBeGreaterThan(1500);

      // 8. Stale deferredFilters.search during a scope switch does not prematurely lock scroll before search settles
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [recentTask],
              unscheduledTasks: [],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 28,
              selectedColumns: ['id', 'task'],
              activeScope: { kind: 'initiative', id: 'init-1' },
              filters: { search: '', assignee: '', status: '', showCompleted: true, dateFrom: '', dateTo: '' },
              deferredFilters: {
                search: 'Started 3 days ago',
                assignee: '',
                status: '',
                showCompleted: true,
                dateFrom: '',
                dateTo: '',
              },
            }),
          ),
        );
      });
      // Simulate deferred search settling while historical task becomes visible for the initiative
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [historicalTask],
              unscheduledTasks: [],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 28,
              selectedColumns: ['id', 'task'],
              activeScope: { kind: 'initiative', id: 'init-1' },
              filters: { search: '', assignee: '', status: '', showCompleted: true, dateFrom: '', dateTo: '' },
              deferredFilters: {
                search: '',
                assignee: '',
                status: '',
                showCompleted: true,
                dateFrom: '',
                dateTo: '',
              },
            }),
          ),
        );
      });
      expect(host.querySelector<HTMLDivElement>('#gantt-export-target')?.scrollLeft).toBeGreaterThan(1500);
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it('keeps virtualization leadingSlots and aria-rowindex/aria-rowcount exact when MILESTONES is expanded over >60 rows', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    try {
      const manyTasks = Array.from({ length: 70 }, (_, idx) =>
        makeTask({
          id: `ENG-${idx + 1}`,
          uuid: `u-${idx + 1}`,
          title: `Task ${idx + 1}`,
          startDate: '2026-05-01',
          due: '2026-05-10',
        }),
      );
      const milestones: Milestone[] = [
        { id: 'ms-1', name: 'Alpha Gate', targetDate: '2026-05-15' },
        { id: 'ms-2', name: 'Beta Gate', targetDate: null },
      ];

      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: manyTasks,
              unscheduledTasks: [],
              milestones,
              loading: false,
              error: '',
              dayWidth: 28,
            }),
          ),
        );
      });

      // Collapsed: milestone diamond shows in summary bar
      expect(host.querySelectorAll('tr[data-milestone-row] [data-milestone-diamond]')).toHaveLength(1);

      // Expand MILESTONES row -> summary bar hides diamonds; sub-rows show them
      const msToggle = host.querySelector<HTMLButtonElement>('[data-collapse-toggle="__milestones__"]');
      expect(msToggle).not.toBeNull();
      await act(async () => {
        msToggle?.click();
        await Promise.resolve();
      });

      expect(host.querySelectorAll('tr[data-milestone-row] [data-milestone-diamond]')).toHaveLength(0);
      expect(host.querySelectorAll('tr[data-milestone-subrow] [data-milestone-subrow-diamond]')).toHaveLength(1);

      const table = host.querySelector('table');
      expect(table?.getAttribute('aria-rowcount')).toBe(String(70 + 1 + 3)); // 70 tasks + 1 thead + (1 header + 2 milestone sub-rows)
      const msSubRows = host.querySelectorAll('tr[data-milestone-subrow]');
      expect(msSubRows).toHaveLength(2);
      expect(msSubRows[0]?.getAttribute('aria-rowindex')).toBe('3');
      expect(msSubRows[1]?.getAttribute('aria-rowindex')).toBe('4');

      const firstTaskRow = host.querySelector<HTMLTableRowElement>('tr[data-task-id="ENG-1"]');
      expect(firstTaskRow?.getAttribute('aria-rowindex')).toBe('5');
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it('uses filterExternalTasks parity for externalUnscheduledTasks so linked rows stay visible and unlinked rows never spawn empty groups', () => {
    const localSched = makeTask({
      id: 'ENG-1',
      uuid: 'u-1',
      assignee: 'Alice',
      blocks: ['EXT-L1'],
      projectId: 'proj-1',
      projectName: 'Alpha',
    });
    const extLinkedUnsched = makeTask({
      id: 'EXT-L1',
      uuid: 'u-ext-l1',
      assignee: 'Bob',
      blockedBy: ['ENG-1'],
      isExternal: true,
      isUnscheduledExternal: true,
      projectId: 'proj-ext-linked',
      projectName: 'Linked Ext',
      due: '',
      startDate: null,
    });
    const extUnlinkedUnsched = makeTask({
      id: 'EXT-U2',
      uuid: 'u-ext-u2',
      assignee: 'Alice',
      isExternal: true,
      isUnscheduledExternal: true,
      projectId: 'proj-ext-unlinked',
      projectName: 'Unlinked Ext',
      due: '',
      startDate: null,
    });

    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withChartDefaults({
          tasks: [localSched],
          unscheduledTasks: [],
          externalUnscheduledTasks: [extLinkedUnsched, extUnlinkedUnsched],
          milestones: [],
          loading: false,
          error: '',
          dayWidth: 28,
          filters: makeFilters({ assignee: 'Alice' }),
          activeScope: { kind: 'project', id: 'proj-1' },
          rows: [
            makeRow({ uuid: 'u-1', id: 'ENG-1', assignee: 'Alice', blocks: ['EXT-L1'], projectId: 'proj-1' }),
            makeRow({
              uuid: 'u-ext-l1',
              id: 'EXT-L1',
              rowKey: 'EXT-L1',
              assignee: 'Bob',
              blockedBy: ['ENG-1'],
              isExternal: true,
              isUnscheduledExternal: true,
              isUnscheduled: true,
              due: '',
              startDate: null,
              projectId: 'proj-ext-linked',
              projectName: 'Linked Ext',
            }),
          ],
        }),
      ),
    );

    expect(html).toContain('data-project-group="proj-ext-linked"');
    expect(html).toContain('data-task-id="EXT-L1"');
    expect(html).not.toContain('data-project-group="proj-ext-unlinked"');
  });

  it('shows empty state in initiative/workspace scope when all externalUnscheduledTasks are filtered out', () => {
    const doneExtUnsched = makeTask({
      id: 'EXT-DONE',
      uuid: 'u-ext-done',
      status: 'Done',
      statusType: 'completed',
      isExternal: true,
      isUnscheduledExternal: true,
      projectId: 'proj-ext-done',
      projectName: 'Done Ext',
      due: '',
      startDate: null,
    });

    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withChartDefaults({
          tasks: [],
          unscheduledTasks: [],
          externalUnscheduledTasks: [doneExtUnsched],
          milestones: [],
          loading: false,
          error: '',
          dayWidth: 28,
          filters: makeFilters({ showCompleted: false }),
          activeScope: { kind: 'initiative', id: 'init-1' },
          rows: [],
        }),
      ),
    );

    expect(html).not.toContain('data-project-group="proj-ext-done"');
    expect(html).toContain('No items to display');
  });
});

describe('GanttChart loading view (IT-292 Concept B)', () => {
  it('renders Concept B minimal status screen with 32px 2px ring spinner and avoids empty-state copy while loading=true', () => {
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [],
          unscheduledTasks: [],
          milestones: [],
          loading: true,
          error: '',
          dayWidth: 28,
          activeScope: { kind: 'workspace', id: '' },
        }),
      ),
    );

    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('w-8 h-8');
    expect(html).toContain('border-2');
    expect(html).toContain('border-t-accent');
    expect(html).toContain('gantt-loading-spinner');
    expect(html).toContain('Fetching schedule from Linear…');
    expect(html).toContain('Syncing projects, milestones, and dependencies');
    expect(html).not.toContain('No items to display');
    expect(html).not.toContain('No tasks to display');
    expect(html).not.toContain('<table');
  });
});

describe('GanttChart Expand All / Collapse All header control (IT-291)', () => {
  it('renders collapsed, expanded, loading, filter-disabled, and zero-expandable states with click & stopPropagation', async () => {
    const baseFilters = makeFilters();

    // 1. Collapsed / mixed state in non-project scope with unloaded projects
    const collapsedHtml = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [],
          unscheduledTasks: [],
          milestones: [],
          loading: false,
          error: '',
          dayWidth: 28,
          activeScope: { kind: 'initiative', id: 'init-1' },
          rows: [
            makeRow({
              rowKey: 'proj:p-1',
              kind: 'project',
              id: 'PROJ',
              uuid: 'p-1',
              title: 'Alpha Project',
              isExpandable: true,
              isExpanded: false,
              projectId: 'p-1',
              projectName: 'Alpha Project',
            }),
          ],
          expandableRowCount: 1,
          allExpanded: false,
          unloadedProjectCount: 2,
          filters: baseFilters,
          onFiltersChange: vi.fn(),
        }),
      ),
    );
    const collapsedBtn =
      collapsedHtml.match(/<button[^>]*data-testid="expand-collapse-all"[^>]*>[\s\S]*?<\/button>/)?.[0] ?? '';
    expect(collapsedBtn).toContain('aria-label="Expand all rows"');
    expect(collapsedBtn).toContain('title="Expand all rows (loads unloaded projects)"');
    expect(collapsedBtn).not.toContain('disabled=""');
    expect(collapsedBtn).toContain('lucide-chevrons-up-down');

    // 2. All expanded state
    const expandedHtml = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [makeTask()],
          unscheduledTasks: [],
          milestones: [baseMilestone],
          loading: false,
          error: '',
          dayWidth: 28,
          expandableRowCount: 1,
          allExpanded: true,
        }),
      ),
    );
    const expandedBtn =
      expandedHtml.match(/<button[^>]*data-testid="expand-collapse-all"[^>]*>[\s\S]*?<\/button>/)?.[0] ?? '';
    expect(expandedBtn).toContain('aria-label="Collapse all rows"');
    expect(expandedBtn).toContain('title="Collapse all rows"');
    expect(expandedBtn).toContain('text-accent-text');
    expect(expandedBtn).toContain('lucide-chevrons-down-up');

    // 3. Loading state
    const loadingHtml = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [makeTask()],
          unscheduledTasks: [],
          milestones: [baseMilestone],
          loading: false,
          error: '',
          dayWidth: 28,
          expandableRowCount: 1,
          allExpanded: false,
          loadingAllProjects: true,
        }),
      ),
    );
    const loadingBtn =
      loadingHtml.match(/<button[^>]*data-testid="expand-collapse-all"[^>]*>[\s\S]*?<\/button>/)?.[0] ?? '';
    expect(loadingBtn).toContain('aria-busy="true"');
    expect(loadingBtn).toContain('disabled=""');
    expect(loadingBtn).toContain('animate-spin');
    expect(loadingBtn).not.toContain('lucide-chevrons');

    // 4. Filter-locked (ignoreCollapsed) and zero-expandable disabled states
    const filterLockedHtml = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [makeTask()],
          unscheduledTasks: [],
          milestones: [baseMilestone],
          loading: false,
          error: '',
          dayWidth: 28,
          expandableRowCount: 1,
          allExpanded: false,
          ignoreCollapsed: true,
        }),
      ),
    );
    const filterLockedBtn =
      filterLockedHtml.match(/<button[^>]*data-testid="expand-collapse-all"[^>]*>[\s\S]*?<\/button>/)?.[0] ?? '';
    expect(filterLockedBtn).toContain('disabled=""');
    expect(filterLockedBtn).toContain('title="Active filters keep matching rows expanded"');

    const zeroExpandableHtml = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [makeTask()],
          unscheduledTasks: [],
          milestones: [],
          loading: false,
          error: '',
          dayWidth: 28,
        }),
      ),
    );
    const zeroBtn =
      zeroExpandableHtml.match(/<button[^>]*data-testid="expand-collapse-all"[^>]*>[\s\S]*?<\/button>/)?.[0] ?? '';
    expect(zeroBtn).toContain('disabled=""');
    expect(zeroBtn).toContain('title="No expandable rows"');

    // 5. Click fires onExpandAll / onCollapseAll and stops propagation
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onExpandAll = vi.fn();
    const onCollapseAll = vi.fn();
    const wrapperClick = vi.fn();

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            'div',
            { onClick: wrapperClick },
            createElement(
              GanttChart,
              withRows({
                tasks: [makeTask()],
                unscheduledTasks: [],
                milestones: [baseMilestone],
                loading: false,
                error: '',
                dayWidth: 28,
                expandableRowCount: 1,
                allExpanded: false,
                onExpandAll,
                onCollapseAll,
              }),
            ),
          ),
        );
      });

      const btn = host.querySelector<HTMLButtonElement>(
        'th[data-column-key="task"] [data-testid="expand-collapse-all"]',
      );
      expect(btn).not.toBeNull();
      await act(async () => {
        btn?.click();
        await Promise.resolve();
      });
      expect(onExpandAll).toHaveBeenCalledTimes(1);
      expect(onCollapseAll).not.toHaveBeenCalled();
      expect(wrapperClick).not.toHaveBeenCalled();

      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            'div',
            { onClick: wrapperClick },
            createElement(
              GanttChart,
              withRows({
                tasks: [makeTask()],
                unscheduledTasks: [],
                milestones: [baseMilestone],
                loading: false,
                error: '',
                dayWidth: 28,
                expandableRowCount: 1,
                allExpanded: true,
                onExpandAll,
                onCollapseAll,
              }),
            ),
          ),
        );
      });

      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-testid="expand-collapse-all"]')?.click();
        await Promise.resolve();
      });
      expect(onCollapseAll).toHaveBeenCalledTimes(1);
      expect(wrapperClick).not.toHaveBeenCalled();
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });
});

describe('GanttChart quantized row density (IT-282)', () => {
  it('scales row height, bar height, milestone row height, and title size across Compact/Standard/Comfortable and locks during print/export', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const prevInnerHeight = window.innerHeight;
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    const t1 = makeTask({ id: 'ENG-1', uuid: 'u-1', blocks: ['ENG-2'] });
    const t2 = makeTask({ id: 'ENG-2', uuid: 'u-2', blockedBy: ['ENG-1'], startDate: '2026-05-05', due: '2026-05-12' });

    const setViewportHeight = async (h: number) => {
      Object.defineProperty(window, 'innerHeight', { value: h, writable: true, configurable: true });
      await act(async () => {
        window.dispatchEvent(new Event('resize'));
        await Promise.resolve();
      });
    };

    try {
      Object.defineProperty(window, 'innerHeight', { value: 900, writable: true, configurable: true });
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [t1, t2],
              allKnownTasks: [t1, t2],
              unscheduledTasks: [],
              milestones: [baseMilestone],
              loading: false,
              error: '',
              dayWidth: 28,
            }),
          ),
        );
      });

      const expectTier = (
        expectedRowH: number,
        expectedBarH: number,
        expectedMsRowH: number,
        expectedTitleCls: string,
      ) => {
        const msCell = host.querySelector<HTMLElement>('tr[data-milestone-row] td');
        const rowCell = host.querySelector<HTMLElement>('tr[data-task-id="ENG-1"] td');
        const bar = host.querySelector<HTMLElement>('[data-task-bar="ENG-1"]');
        const titleEl = host.querySelector<HTMLElement>('[data-task-title="ENG-1"]');
        expect(msCell?.style.height).toBe(`${expectedMsRowH}px`);
        expect(rowCell?.style.height).toBe(`${expectedRowH}px`);
        expect(bar?.style.height).toBe(`${expectedBarH}px`);
        expect(titleEl?.className).toContain(expectedTitleCls);
      };

      // Standard (900px)
      expectTier(36, 24, 38, 'text-[12.5px]');

      // Compact (<= 780px)
      await setViewportHeight(720);
      expectTier(32, 20, 36, 'text-[12.5px]');

      // Comfortable (>= 1200px)
      await setViewportHeight(1280);
      expectTier(40, 26, 40, 'text-[13px]');

      // Print locks density even if resize fires mid-print, then re-syncs afterprint
      window.dispatchEvent(new Event('beforeprint'));
      await setViewportHeight(700);
      expectTier(40, 26, 40, 'text-[13px]');

      await act(async () => {
        window.dispatchEvent(new Event('afterprint'));
        await Promise.resolve();
      });
      expectTier(32, 20, 36, 'text-[12.5px]');

      // Export locks density even if resize fires mid-export, then re-syncs on export-end
      window.dispatchEvent(new Event('gantt:export-start'));
      await setViewportHeight(1440);
      expectTier(32, 20, 36, 'text-[12.5px]');

      await act(async () => {
        window.dispatchEvent(new Event('gantt:export-end'));
        await Promise.resolve();
      });
      expectTier(40, 26, 40, 'text-[13px]');
    } finally {
      Object.defineProperty(window, 'innerHeight', { value: prevInnerHeight, writable: true, configurable: true });
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });
});

describe('GanttChart column header sorting (IT-288)', () => {
  it('renders separate sort triggers without nested buttons, sets aria-sort, omits hover icon on narrow <90px columns, and pins MILESTONES', () => {
    const html = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [makeTask()],
          unscheduledTasks: [],
          milestones: [baseMilestone],
          loading: false,
          error: '',
          dayWidth: 28,
          selectedColumns: ['id', 'task', 'assignee', 'status', 'due', 'duration'],
          sortRules: [{ key: 'due', direction: 'asc' }],
          filters: makeFilters(),
          onFiltersChange: vi.fn(),
          onToggleSort: vi.fn(),
        }),
      ),
    );

    const dueTh = html.match(/<th[^>]*data-column-key="due"[^>]*>[\s\S]*?<\/th>/)?.[0] ?? '';
    expect(dueTh).toContain('aria-sort="ascending"');
    expect(dueTh).toContain('data-sort-trigger="due"');
    expect(dueTh).toContain('data-sort-dir="asc"');
    expect(dueTh).toContain('lucide-arrow-up');
    expect(dueTh).toContain('data-testid="column-filter-due"');
    expect(dueTh).not.toMatch(/<button[^>]*>(?:(?!<\/button>)[\s\S])*?<button/);

    const statusTh = html.match(/<th[^>]*data-column-key="status"[^>]*>[\s\S]*?<\/th>/)?.[0] ?? '';
    expect(statusTh).toContain('aria-sort="none"');
    expect(statusTh).toContain('data-sort-trigger="status"');
    expect(statusTh).toContain('lucide-arrow-up-down');

    const idTh = html.match(/<th[^>]*data-column-key="id"[^>]*>[\s\S]*?<\/th>/)?.[0] ?? '';
    expect(idTh).toContain('aria-sort="none"');
    expect(idTh).toContain('data-sort-trigger="id"');
    expect(idTh).not.toContain('lucide-arrow-up-down');

    // Narrow (<90px) unsorted column (duration at 68px or id at 70px) omits hover ArrowUpDown so label never clips
    localStorage.setItem('gantt_column_widths', JSON.stringify({ duration: 68 }));
    try {
      const narrowHtml = renderToStaticMarkup(
        createElement(
          GanttChart,
          withRows({
            tasks: [makeTask()],
            unscheduledTasks: [],
            milestones: [baseMilestone],
            loading: false,
            error: '',
            dayWidth: 28,
            selectedColumns: ['id', 'task', 'duration'],
            sortRules: [],
            onToggleSort: vi.fn(),
          }),
        ),
      );
      const durTh = narrowHtml.match(/<th[^>]*data-column-key="duration"[^>]*>[\s\S]*?<\/th>/)?.[0] ?? '';
      expect(durTh).toContain('data-sort-trigger="duration"');
      expect(durTh).not.toContain('lucide-arrow-up-down');
    } finally {
      localStorage.removeItem('gantt_column_widths');
    }

    // Pinned MILESTONES row stays before task rows even when sorted, and drag grip is disabled
    expect(html.indexOf('data-milestone-row')).toBeLessThan(html.indexOf('data-row-key="ENG-1"'));
    expect(html).toContain('data-reorder-grip="ENG-1"');
    expect(html).toContain('title="Clear active sort to reorder rows manually"');
    expect(html).toContain('cursor-not-allowed');
  });

  it('invokes onToggleSort only when clicking the sort button and not sibling header controls', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onToggleSort = vi.fn();

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [makeTask()],
              unscheduledTasks: [],
              milestones: [baseMilestone],
              loading: false,
              error: '',
              dayWidth: 28,
              filters: makeFilters({ search: 'Task' }),
              onFiltersChange: vi.fn(),
              onToggleSort,
              onExpandAll: vi.fn(),
              expandableRowCount: 1,
            }),
          ),
        );
      });

      // Zero nested buttons inside thead
      expect(host.querySelectorAll('thead button button').length).toBe(0);

      // Sibling controls do NOT trigger onToggleSort
      await act(async () => {
        host.querySelector<HTMLButtonElement>('button[aria-label="Choose columns"]')?.click();
        host.querySelector<HTMLButtonElement>('[data-testid="expand-collapse-all"]')?.click();
        host.querySelector<HTMLButtonElement>('button[aria-label="Clear search"]')?.click();
        host.querySelector<HTMLButtonElement>('[data-testid="column-filter-due"]')?.click();
        await Promise.resolve();
      });
      expect(onToggleSort).not.toHaveBeenCalled();

      // Clicking sort trigger fires onToggleSort
      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-sort-trigger="due"]')?.click();
        await Promise.resolve();
      });
      expect(onToggleSort).toHaveBeenCalledWith('due', false);

      // Shift+Click and Shift+Enter pass additive = true
      await act(async () => {
        host
          .querySelector<HTMLButtonElement>('[data-sort-trigger="assignee"]')
          ?.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
        await Promise.resolve();
      });
      expect(onToggleSort).toHaveBeenCalledWith('assignee', true);

      await act(async () => {
        host
          .querySelector<HTMLButtonElement>('[data-sort-trigger="status"]')
          ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));
        await Promise.resolve();
      });
      expect(onToggleSort).toHaveBeenCalledWith('status', true);
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it('renders 1-based priority badges when multiple sortRules are active and omits them for single sort (IT-296)', () => {
    const singleHtml = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [makeTask()],
          unscheduledTasks: [],
          milestones: [baseMilestone],
          loading: false,
          error: '',
          dayWidth: 28,
          selectedColumns: ['id', 'task', 'priority', 'due'],
          sortRules: [{ key: 'priority', direction: 'asc' }],
          onToggleSort: vi.fn(),
        }),
      ),
    );
    expect(singleHtml).not.toContain('data-sort-priority=');

    const multiHtml = renderToStaticMarkup(
      createElement(
        GanttChart,
        withRows({
          tasks: [makeTask()],
          unscheduledTasks: [],
          milestones: [baseMilestone],
          loading: false,
          error: '',
          dayWidth: 28,
          selectedColumns: ['id', 'task', 'priority', 'due'],
          sortRules: [
            { key: 'priority', direction: 'asc' },
            { key: 'due', direction: 'desc' },
          ],
          onToggleSort: vi.fn(),
        }),
      ),
    );
    const prioTh = multiHtml.match(/<th[^>]*data-column-key="priority"[^>]*>[\s\S]*?<\/th>/)?.[0] ?? '';
    const dueTh = multiHtml.match(/<th[^>]*data-column-key="due"[^>]*>[\s\S]*?<\/th>/)?.[0] ?? '';
    expect(prioTh).toContain('aria-sort="ascending"');
    expect(prioTh).toContain('data-sort-priority="1"');
    expect(dueTh).toContain('aria-sort="descending"');
    expect(dueTh).toContain('data-sort-priority="2"');
  });
});

describe('GanttChart freeze up to column context menu (IT-293)', () => {
  const flushContextMenu = async () => {
    await act(async () => {
      await import('./ColumnContextMenu');
      await Promise.resolve();
    });
  };

  it('opens menu on right-click, freezes up to selected column across all row surfaces, unfreezes, resets to auto, and opens ColumnPicker', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    localStorage.removeItem('gantt_freeze_up_to');
    localStorage.removeItem('gantt_column_widths');
    const prevInnerWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 1440, writable: true, configurable: true });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    const task = makeTask({ id: 'ENG-1', uuid: 'u-1', milestoneId: 'ms-1' });
    const ms = makeMilestone({ id: 'ms-1', name: 'Alpha', targetDate: '2026-05-12' });

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [task],
              unscheduledTasks: [],
              milestones: [ms],
              selectedColumns: DEFAULT_VISIBLE_COLUMNS,
              loading: false,
              error: '',
              dayWidth: 28,
            }),
          ),
        );
      });

      // Expand MILESTONES so MilestoneSubRow is also mounted
      const msToggle = host.querySelector<HTMLButtonElement>('[data-collapse-toggle="__milestones__"]');
      await act(async () => {
        msToggle?.click();
        await Promise.resolve();
      });

      // Right-click Assignee header
      const assigneeTh = host.querySelector<HTMLElement>('th[data-column-key="assignee"]');
      expect(assigneeTh).not.toBeNull();
      await act(async () => {
        assigneeTh?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        await Promise.resolve();
      });
      await flushContextMenu();

      const menu = document.body.querySelector<HTMLElement>('[role="menu"][data-column-context-menu="assignee"]');
      expect(menu).not.toBeNull();
      expect(menu?.className).toContain('w-[224px]');
      expect(menu?.className).toContain('z-[250]');

      const items = Array.from(
        menu?.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"], [role="menuitem"]') ?? [],
      );
      expect(items.map((b) => b.textContent.trim())).toEqual([
        'Freeze up to \u201CAssignee\u201D',
        'Unfreeze columns',
        'Reset freeze to auto',
        'Autosize \u201CAssignee\u201D',
        'Autosize all columns',
        'Choose columns…',
      ]);
      expect(items[0]?.getAttribute('aria-checked')).toBe('false');
      expect(items[1]?.getAttribute('aria-checked')).toBe('false');
      expect(items[2]?.getAttribute('aria-checked')).toBe('true');

      // Click "Freeze up to Assignee"
      await act(async () => {
        items[0]?.click();
        await Promise.resolve();
      });
      expect(document.body.querySelector('[role="menu"]')).toBeNull();
      expect(localStorage.getItem('gantt_freeze_up_to')).toBe('assignee');

      // Verify sticky offsets and frozen-edge divider across thead, MILESTONES header, MilestoneSubRow, and GanttRow
      const rowSelectors = [
        'thead tr',
        'tr[data-milestone-row]',
        'tr[data-milestone-subrow="ms-1"]',
        'tr[data-task-id="ENG-1"]',
      ];
      for (const sel of rowSelectors) {
        const rowEl = host.querySelector(sel);
        expect(rowEl).not.toBeNull();
        expect(rowEl?.querySelector('[data-column-key="id"]')?.getAttribute('data-frozen')).toBe('true');
        expect(rowEl?.querySelector('[data-column-key="task"]')?.getAttribute('data-frozen')).toBe('true');
        expect(rowEl?.querySelector('[data-column-key="assignee"]')?.getAttribute('data-frozen')).toBe('true');
        expect(rowEl?.querySelector('[data-column-key="assignee"]')?.getAttribute('data-frozen-edge')).toBe('true');
        expect(rowEl?.querySelector('[data-column-key="assignee"]')?.className).toContain('border-r-border-secondary');
        expect(rowEl?.querySelector('[data-column-key="status"]')?.getAttribute('data-frozen')).toBeNull();
        expect(rowEl?.querySelector('[data-column-key="due"]')?.getAttribute('data-frozen')).toBeNull();
      }

      // Re-open on Assignee -> Freeze up to "Assignee" is checked; click "Unfreeze columns"
      await act(async () => {
        assigneeTh?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        await Promise.resolve();
      });
      await flushContextMenu();
      const menu2 = document.body.querySelector<HTMLElement>('[role="menu"]');
      const freezeBtn2 = menu2?.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]')[0];
      const unfreezeBtn = menu2?.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]')[1];
      expect(freezeBtn2?.getAttribute('aria-checked')).toBe('true');
      await act(async () => {
        unfreezeBtn?.click();
        await Promise.resolve();
      });
      expect(localStorage.getItem('gantt_freeze_up_to')).toBe('none');
      for (const sel of rowSelectors) {
        const rowEl = host.querySelector(sel);
        for (const col of DEFAULT_VISIBLE_COLUMNS) {
          expect(rowEl?.querySelector(`[data-column-key="${col}"]`)?.getAttribute('data-frozen')).toBeNull();
          expect(rowEl?.querySelector(`[data-column-key="${col}"]`)?.getAttribute('data-frozen-edge')).toBeNull();
        }
      }

      // Re-open -> click "Reset freeze to auto"
      await act(async () => {
        assigneeTh?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        await Promise.resolve();
      });
      await flushContextMenu();
      const resetBtn = document.body.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitemcheckbox"]')[2];
      await act(async () => {
        resetBtn?.click();
        await Promise.resolve();
      });
      expect(localStorage.getItem('gantt_freeze_up_to')).toBeNull();
      expect(host.querySelector('th[data-column-key="due"]')?.getAttribute('data-frozen-edge')).toBe('true');

      // Re-open -> click "Choose columns…" opens ColumnPicker
      await act(async () => {
        assigneeTh?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        await Promise.resolve();
      });
      await flushContextMenu();
      const chooseBtn = Array.from(
        document.body.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]'),
      ).at(-1);
      await act(async () => {
        chooseBtn?.click();
        await Promise.resolve();
      });
      await flushContextMenu();
      expect(document.body.querySelector('[role="menu"]')).toBeNull();
      expect(document.body.querySelector('[role="group"][aria-label="Columns"]')).not.toBeNull();
    } finally {
      localStorage.removeItem('gantt_freeze_up_to');
      localStorage.removeItem('gantt_column_widths');
      Object.defineProperty(window, 'innerWidth', { value: prevInnerWidth, writable: true, configurable: true });
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it('supports Shift+F10, ContextMenu key, arrow navigation, Escape focus restoration, 65% disabled hint, and project-group sticky edge', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    localStorage.removeItem('gantt_freeze_up_to');
    localStorage.removeItem('gantt_column_widths');
    const prevInnerWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 800, writable: true, configurable: true });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    const t1 = makeTask({ id: 'ENG-1', uuid: 'u-1', projectId: 'proj-1', projectName: 'Alpha' });
    const t2 = makeTask({
      id: 'EXT-1',
      uuid: 'u-ext-1',
      projectId: 'proj-ext',
      projectName: 'External',
      isExternal: true,
    });

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [t1, t2],
              unscheduledTasks: [],
              milestones: [],
              selectedColumns: DEFAULT_VISIBLE_COLUMNS,
              filters: makeFilters(),
              onFiltersChange: vi.fn(),
              loading: false,
              error: '',
              dayWidth: 28,
            }),
          ),
        );
      });

      // Open via Shift+F10 on Status header at 800px width -> Freeze up to Status disabled with hint (636 > 520)
      const statusTh = host.querySelector<HTMLElement>('th[data-column-key="status"]');
      expect(statusTh).not.toBeNull();
      statusTh?.focus();
      await act(async () => {
        statusTh?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true }),
        );
        await Promise.resolve();
      });
      await flushContextMenu();

      const menu = document.body.querySelector<HTMLElement>('[role="menu"][data-column-context-menu="status"]');
      expect(menu).not.toBeNull();
      const checkboxes = Array.from(menu?.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]') ?? []);
      expect(checkboxes[0]?.disabled).toBe(true);
      expect(checkboxes[0]?.textContent).toContain('Exceeds 65% viewport width');

      // First enabled item (Unfreeze columns) receives initial focus; ArrowDown/Home/End navigate enabled items
      const unfreezeItem = checkboxes[1];
      const resetItem = checkboxes[2];
      const chooseItem =
        Array.from(menu?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []).at(-1) ?? null;
      expect(document.activeElement).toBe(unfreezeItem);

      await act(async () => {
        menu?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        await Promise.resolve();
      });
      expect(document.activeElement).toBe(resetItem);

      await act(async () => {
        menu?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
        await Promise.resolve();
      });
      expect(document.activeElement).toBe(chooseItem);

      await act(async () => {
        menu?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
        await Promise.resolve();
      });
      expect(document.activeElement).toBe(unfreezeItem);

      await act(async () => {
        menu?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
        await Promise.resolve();
      });
      expect(document.activeElement).toBe(chooseItem);

      // Escape closes menu and restores focus to the <th>
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await Promise.resolve();
      });
      expect(document.body.querySelector('[role="menu"]')).toBeNull();
      expect(document.activeElement).toBe(statusTh);

      // Left-clicking ColumnPicker inside an open context menu's <th> dismisses the context menu
      const idTh = host.querySelector<HTMLElement>('th[data-column-key="id"]');
      await act(async () => {
        idTh?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        await Promise.resolve();
      });
      await flushContextMenu();
      expect(document.body.querySelector('[role="menu"][data-column-context-menu="id"]')).not.toBeNull();
      await act(async () => {
        host.querySelector<HTMLButtonElement>('button[aria-label="Choose columns"]')?.click();
        await Promise.resolve();
      });
      expect(document.body.querySelector('[role="menu"][data-column-context-menu="id"]')).toBeNull();
      // Close picker
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await Promise.resolve();
      });

      // Left-clicking filter button inside an open context menu's <th> dismisses the context menu
      const assigneeTh = host.querySelector<HTMLElement>('th[data-column-key="assignee"]');
      await act(async () => {
        assigneeTh?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        await Promise.resolve();
      });
      await flushContextMenu();
      expect(document.body.querySelector('[role="menu"][data-column-context-menu="assignee"]')).not.toBeNull();
      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-testid="column-filter-assignee"]')?.click();
        await Promise.resolve();
      });
      expect(document.body.querySelector('[role="menu"][data-column-context-menu="assignee"]')).toBeNull();
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await Promise.resolve();
      });

      // Clicking search toggle inside an open task context menu dismisses the context menu
      const taskTh = host.querySelector<HTMLElement>('th[data-column-key="task"]');
      await act(async () => {
        taskTh?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        await Promise.resolve();
      });
      await flushContextMenu();
      expect(document.body.querySelector('[role="menu"][data-column-context-menu="task"]')).not.toBeNull();
      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-testid="search-toggle"]')?.click();
        await Promise.resolve();
      });
      expect(document.body.querySelector('[role="menu"][data-column-context-menu="task"]')).toBeNull();

      // ContextMenu key on ID header works cleanly even at 800px (120 <= 520)
      idTh?.focus();
      await act(async () => {
        idTh?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true, cancelable: true }));
        await Promise.resolve();
      });
      await flushContextMenu();

      const idMenu = document.body.querySelector<HTMLElement>('[role="menu"][data-column-context-menu="id"]');
      const freezeIdBtn = idMenu?.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]')[0];
      expect(freezeIdBtn?.disabled).toBe(false);
      await act(async () => {
        freezeIdBtn?.click();
        await Promise.resolve();
      });

      // project-group rows also reflect frozen edge on 'id'
      const groupRow = host.querySelector('tr[data-project-group="proj-1"]');
      expect(groupRow?.querySelector('[data-column-key="id"]')?.getAttribute('data-frozen')).toBe('true');
      expect(groupRow?.querySelector('[data-column-key="id"]')?.getAttribute('data-frozen-edge')).toBe('true');
      expect(groupRow?.querySelector('[data-column-key="task"]')?.getAttribute('data-frozen')).toBeNull();
    } finally {
      localStorage.removeItem('gantt_freeze_up_to');
      localStorage.removeItem('gantt_column_widths');
      Object.defineProperty(window, 'innerWidth', { value: prevInnerWidth, writable: true, configurable: true });
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it('pans horizontally on vertical mouse wheel over timeline header, Shift+wheel anywhere, and timeline body without vertical overflow while preserving vertical row scroll and Ctrl+wheel zoom (IT-297)', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onDayWidthChange = vi.fn();

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [makeTask({ id: 'ENG-1', uuid: 'u-1' })],
              unscheduledTasks: [],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 28,
              onDayWidthChange,
            }),
          ),
        );
      });

      const scroller = host.querySelector<HTMLDivElement>('#gantt-export-target');
      const timelineTh = host.querySelector<HTMLElement>('th[data-timeline-header="true"]');
      const timelineBodyBg = host.querySelector<HTMLElement>('tbody [data-timeline-background]');
      const taskTh = host.querySelector<HTMLElement>('th[data-column-key="task"]');
      expect(scroller).not.toBeNull();
      expect(timelineTh).not.toBeNull();
      expect(timelineBodyBg).not.toBeNull();
      expect(taskTh).not.toBeNull();
      if (!scroller || !timelineTh || !timelineBodyBg || !taskTh) return;

      let scrollHeightVal = 400;
      Object.defineProperty(scroller, 'scrollWidth', { value: 1800, configurable: true });
      Object.defineProperty(scroller, 'clientWidth', { value: 900, configurable: true });
      Object.defineProperty(scroller, 'scrollHeight', { get: () => scrollHeightVal, configurable: true });
      Object.defineProperty(scroller, 'clientHeight', { value: 400, configurable: true });
      scroller.scrollLeft = 100;

      const mkWheel = (init: WheelEventInit) => {
        const ev = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
        if (init.shiftKey !== undefined) Object.defineProperty(ev, 'shiftKey', { value: init.shiftKey });
        if (init.ctrlKey !== undefined) Object.defineProperty(ev, 'ctrlKey', { value: init.ctrlKey });
        return ev;
      };

      // 1. Wheel over timeline header pans horizontally (pixel mode, line mode, page mode)
      const headerWheelPx = mkWheel({ deltaY: 120, deltaMode: 0 });
      timelineTh.dispatchEvent(headerWheelPx);
      expect(headerWheelPx.defaultPrevented).toBe(true);
      expect(scroller.scrollLeft).toBe(220);

      const headerWheelLine = mkWheel({ deltaY: -3, deltaMode: 1 });
      timelineTh.dispatchEvent(headerWheelLine);
      expect(headerWheelLine.defaultPrevented).toBe(true);
      expect(scroller.scrollLeft).toBe(172); // 220 - 48

      const headerWheelPage = mkWheel({ deltaY: 1, deltaMode: 2 });
      timelineTh.dispatchEvent(headerWheelPage);
      expect(headerWheelPage.defaultPrevented).toBe(true);
      expect(scroller.scrollLeft).toBe(572); // 172 + 400

      // 2. Wheel over timeline body pans horizontally when table has no vertical overflow,
      //    while plain wheel over schedule columns (even when scrolled past fixedColsWidth) does not
      const taskTd = host.querySelector<HTMLElement>('td[data-column-key="task"]');
      expect(taskTd).not.toBeNull();
      const tableWheelNoOverflow = mkWheel({ deltaY: 100 });
      taskTh.dispatchEvent(tableWheelNoOverflow);
      expect(tableWheelNoOverflow.defaultPrevented).toBe(false);
      expect(scroller.scrollLeft).toBe(572);

      const tdWheelNoOverflow = mkWheel({ deltaY: 100 });
      taskTd?.dispatchEvent(tdWheelNoOverflow);
      expect(tdWheelNoOverflow.defaultPrevented).toBe(false);
      expect(scroller.scrollLeft).toBe(572);

      const bodyWheelNoOverflow = mkWheel({ deltaY: 80 });
      timelineBodyBg.dispatchEvent(bodyWheelNoOverflow);
      expect(bodyWheelNoOverflow.defaultPrevented).toBe(true);
      expect(scroller.scrollLeft).toBe(652);

      // 3. When table overflows vertically, plain wheel over timeline body lets vertical scroll pass through,
      //    while timeline header and Shift+wheel still pan horizontally
      scrollHeightVal = 900;
      const bodyWheelOverflow = mkWheel({ deltaY: 80 });
      timelineBodyBg.dispatchEvent(bodyWheelOverflow);
      expect(bodyWheelOverflow.defaultPrevented).toBe(false);
      expect(scroller.scrollLeft).toBe(652);

      const shiftWheel = mkWheel({ deltaY: 60, shiftKey: true });
      taskTh.dispatchEvent(shiftWheel);
      expect(shiftWheel.defaultPrevented).toBe(true);
      expect(scroller.scrollLeft).toBe(712);

      const headerWheelOverflow = mkWheel({ deltaY: 50 });
      timelineTh.dispatchEvent(headerWheelOverflow);
      expect(headerWheelOverflow.defaultPrevented).toBe(true);
      expect(scroller.scrollLeft).toBe(762);

      // 4. Plain wheel over schedule table cells does not hijack vertical scroll
      const tableWheel = mkWheel({ deltaY: 100 });
      taskTh.dispatchEvent(tableWheel);
      expect(tableWheel.defaultPrevented).toBe(false);
      expect(scroller.scrollLeft).toBe(762);

      // 5. Native horizontal deltaX wheel passes through untouched
      const trackpadHorizontal = mkWheel({ deltaX: 90, deltaY: 10 });
      timelineTh.dispatchEvent(trackpadHorizontal);
      expect(trackpadHorizontal.defaultPrevented).toBe(false);
      expect(scroller.scrollLeft).toBe(762);

      // 6. Ctrl+wheel still triggers zoom instead of horizontal pan
      const ctrlWheel = mkWheel({ deltaY: -120, ctrlKey: true });
      timelineTh.dispatchEvent(ctrlWheel);
      expect(ctrlWheel.defaultPrevented).toBe(true);
      expect(scroller.scrollLeft).toBe(762);
      expect(onDayWidthChange).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it('keeps ColumnPickerPopover mounted and preserves boundary focus when reordering column index 0 (IT-290)', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const rafCbs: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafCbs.push(cb);
      return rafCbs.length;
    });

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks: [makeTask({ id: 'ENG-1', uuid: 'u-1' })],
              unscheduledTasks: [],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 28,
            }),
          ),
        );
      });

      const initialTrigger = host.querySelector<HTMLButtonElement>(
        'th[data-column-key="id"] button[aria-label="Choose columns"]',
      );
      expect(initialTrigger).not.toBeNull();
      await act(async () => {
        initialTrigger?.click();
        await Promise.resolve();
      });
      await act(async () => {
        await import('./ColumnPickerPopover');
        await Promise.resolve();
      });

      const group = document.body.querySelector<HTMLElement>('[role="group"][aria-label="Columns"]');
      expect(group).not.toBeNull();
      const taskRow = group?.querySelector<HTMLElement>('[data-column-picker-row="task"]');
      const moveTaskUp = taskRow?.querySelector<HTMLButtonElement>('[data-column-move="up"]');
      const moveTaskDown = taskRow?.querySelector<HTMLButtonElement>('[data-column-move="down"]');
      moveTaskUp?.focus();
      expect(document.activeElement).toBe(moveTaskUp);

      // Moving task from index 1 -> index 0 changes which <th> holds the trigger,
      // but the popover stays mounted and shifts focus to Move down (not stolen by onPlaced)
      await act(async () => {
        moveTaskUp?.click();
        await Promise.resolve();
      });
      act(() => {
        for (const cb of rafCbs.splice(0)) cb(0);
      });

      expect(document.body.querySelector('[role="group"][aria-label="Columns"]')).toBe(group);
      expect(document.activeElement).toBe(moveTaskDown);
      expect(
        Array.from(host.querySelectorAll('thead th[data-column-key]'))
          .map((th) => th.getAttribute('data-column-key'))
          .slice(0, 2),
      ).toEqual(['task', 'id']);

      // Escape closes the popover and restores focus to the new index-0 trigger inside th[data-column-key="task"]
      await act(async () => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await Promise.resolve();
      });
      const movedTrigger = host.querySelector<HTMLButtonElement>(
        'th[data-column-key="task"] button[aria-label="Choose columns"]',
      );
      expect(movedTrigger).not.toBeNull();
      expect(document.activeElement).toBe(movedTrigger);
    } finally {
      localStorage.removeItem('gantt_columns');
      localStorage.removeItem('gantt_columns_id_added');
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  const flushAutosize = async () => {
    await act(async () => {
      await import('../utils/autosizeColumns');
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };

  it('autosizes single and all visible columns via divider double-click, Enter key, and ColumnContextMenu including off-screen virtualized rows (IT-277)', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    localStorage.removeItem('gantt_column_widths');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    // 70 rows (> ROW_VIRTUALIZATION_THRESHOLD = 60); row #69 is off-screen virtualized with a long title & assignee
    const tasks = Array.from({ length: 70 }, (_, idx) =>
      makeTask({
        id: `ENG-${idx + 1}`,
        uuid: `u-${idx + 1}`,
        title:
          idx === 68 ? 'Extremely detailed cryogenic propellant manifold pressure calibration task' : `Task ${idx + 1}`,
        assignee: idx === 68 ? 'Maximilian Bartholomew-Fitzpatrick' : 'Al',
      }),
    );

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(
            GanttChart,
            withRows({
              tasks,
              unscheduledTasks: [],
              milestones: [],
              loading: false,
              error: '',
              dayWidth: 28,
            }),
          ),
        );
      });

      const taskSep = host.querySelector<HTMLElement>('[data-column-resize="task"]');
      const assigneeSep = host.querySelector<HTMLElement>('[data-column-resize="assignee"]');
      expect(taskSep).not.toBeNull();
      expect(assigneeSep).not.toBeNull();
      const assigneeBeforeDblClick = Number.parseInt(
        host.querySelector<HTMLElement>('th[data-column-key="assignee"]')?.style.width ?? '0',
        10,
      );

      // 1. Double-clicking divider fits task column to off-screen virtualized row #69 and persists
      await act(async () => {
        taskSep?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
        await Promise.resolve();
      });
      await flushAutosize();
      const taskWidthAfterDblClick = Number.parseInt(
        host.querySelector<HTMLElement>('th[data-column-key="task"]')?.style.width ?? '0',
        10,
      );
      expect(taskWidthAfterDblClick).toBeGreaterThan(DEFAULT_COLUMN_WIDTHS.task);
      expect(taskWidthAfterDblClick).toBeLessThanOrEqual(MAX_COLUMN_WIDTH);
      // Untouched compacted sibling column must not jump when autosizing a single column
      const assigneeAfterTaskAutosize = Number.parseInt(
        host.querySelector<HTMLElement>('th[data-column-key="assignee"]')?.style.width ?? '0',
        10,
      );
      expect(assigneeAfterTaskAutosize).toBe(assigneeBeforeDblClick);
      expect(JSON.parse(localStorage.getItem('gantt_column_widths') ?? '{}')).toMatchObject({
        task: taskWidthAfterDblClick,
      });

      // 2. Pressing Enter on a resize handle autosizes that column
      await act(async () => {
        assigneeSep?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        await Promise.resolve();
      });
      await flushAutosize();
      const assigneeWidthAfterEnter = Number.parseInt(
        host.querySelector<HTMLElement>('th[data-column-key="assignee"]')?.style.width ?? '0',
        10,
      );
      expect(assigneeWidthAfterEnter).toBeGreaterThan(DEFAULT_COLUMN_WIDTHS.assignee);

      // 3. Context menu "Autosize all columns" fits remaining columns (e.g., id & due) cleanly
      const idTh = host.querySelector<HTMLElement>('th[data-column-key="id"]');
      await act(async () => {
        idTh?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        await Promise.resolve();
      });
      await flushContextMenu();
      const autosizeAllBtn = document.body.querySelector<HTMLButtonElement>('[data-autosize-all-columns="true"]');
      expect(autosizeAllBtn).not.toBeNull();
      await act(async () => {
        autosizeAllBtn?.click();
        await Promise.resolve();
      });
      await flushAutosize();
      const idWidthAfterAll = Number.parseInt(
        host.querySelector<HTMLElement>('th[data-column-key="id"]')?.style.width ?? '0',
        10,
      );
      expect(idWidthAfterAll).toBeGreaterThanOrEqual(70);
      expect(idWidthAfterAll).toBeLessThanOrEqual(MAX_COLUMN_WIDTH);
    } finally {
      localStorage.removeItem('gantt_column_widths');
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });
});

describe('GanttChart project dependency violations (IT-228)', () => {
  it('flags violated project rows with warning indicator and orange dashed arrow while skipping completed, canceled, and missing-date projects', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    const rows = [
      makeRow({
        rowKey: 'proj:p-src',
        kind: 'project',
        id: 'SRC',
        uuid: 'p-src',
        projectId: 'p-src',
        title: 'Core Platform',
        startDate: '2026-04-01',
        due: '2026-06-15',
        status: 'In Progress',
        statusType: 'started',
      }),
      makeRow({
        rowKey: 'proj:p-violated',
        kind: 'project',
        id: 'VIO',
        uuid: 'p-violated',
        projectId: 'p-violated',
        title: 'Mobile App',
        startDate: '2026-06-01',
        due: '2026-07-30',
        status: 'Planned',
        statusType: 'planned',
      }),
      makeRow({
        rowKey: 'proj:p-done',
        kind: 'project',
        id: 'DON',
        uuid: 'p-done',
        projectId: 'p-done',
        title: 'Legacy Portal',
        startDate: '2026-05-01',
        due: '2026-07-01',
        status: 'Completed',
        statusType: 'completed',
        completedAt: '2026-06-20T00:00:00Z',
      }),
      makeRow({
        rowKey: 'proj:p-no-end',
        kind: 'project',
        id: 'NOE',
        uuid: 'p-no-end',
        projectId: 'p-no-end',
        title: 'Open Ended',
        startDate: '2026-04-01',
        due: '2026-04-01',
        isDuePlaceholder: true,
        isDueImplicit: true,
        status: 'In Progress',
        statusType: 'started',
      }),
    ];

    const projectRelations = [
      {
        id: 'rel-violated',
        projectId: 'p-src',
        relatedProjectId: 'p-violated',
        anchorType: 'end' as const,
        relatedAnchorType: 'start' as const,
        projectMilestoneId: null,
        relatedProjectMilestoneId: null,
      },
      {
        id: 'rel-done',
        projectId: 'p-src',
        relatedProjectId: 'p-done',
        anchorType: 'end' as const,
        relatedAnchorType: 'start' as const,
        projectMilestoneId: null,
        relatedProjectMilestoneId: null,
      },
      {
        id: 'rel-no-end',
        projectId: 'p-no-end',
        relatedProjectId: 'p-violated',
        anchorType: 'end' as const,
        relatedAnchorType: 'start' as const,
        projectMilestoneId: null,
        relatedProjectMilestoneId: null,
      },
    ];

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(GanttChart, {
            tasks: [],
            unscheduledTasks: [],
            milestones: [],
            loading: false,
            error: '',
            dayWidth: 28,
            allKnownTasks: [],
            onCreateRelation: vi.fn(),
            onCreateRelationsByIdentifiers: vi.fn(),
            onRemoveRelation: vi.fn(),
            onReorder: vi.fn(),
            onUpdateMilestoneDate: vi.fn(),
            activeScope: { kind: 'workspace', id: '' },
            rows,
            projectRelations,
            onRescheduleRow: vi.fn().mockResolvedValue(undefined),
            onRescheduleStartRow: vi.fn().mockResolvedValue(undefined),
            onRescheduleRangeRow: vi.fn().mockResolvedValue(undefined),
            rowInlineEdit: noopRowInlineEdit,
          }),
        );
      });

      const violatedRow = host.querySelector('tr[data-row-key="proj:p-violated"]');
      const doneRow = host.querySelector('tr[data-row-key="proj:p-done"]');
      const warnIcon = violatedRow?.querySelector('[role="img"][aria-label*="dependency may be violated"]');
      expect(warnIcon?.getAttribute('aria-label')).toBe(
        'Starts before Core Platform is due — dependency may be violated',
      );
      expect(doneRow?.querySelector('[role="img"][aria-label*="dependency may be violated"]')).toBeNull();

      const violatedArrow = host.querySelector(
        'path[data-arrow-kind="project"][data-arrow-source="proj:p-src"][data-arrow-target="proj:p-violated"]',
      );
      expect(violatedArrow?.getAttribute('stroke')).toBe('#f97316');
      expect(violatedArrow?.getAttribute('stroke-dasharray')).toBe('8 4');

      const doneArrow = host.querySelector(
        'path[data-arrow-kind="project"][data-arrow-source="proj:p-src"][data-arrow-target="proj:p-done"]',
      );
      expect(doneArrow?.getAttribute('stroke')).not.toBe('#f97316');
      expect(doneArrow?.getAttribute('stroke-dasharray')).toBe('4 3');

      // IT-229: anchor-specific tooltip on project arrow + read-only project names in Blocked by / Blocks
      const violatedHit = host.querySelector(
        'path[data-arrow-kind="project"][data-arrow-hit-target="proj:p-src->proj:p-violated"]',
      );
      expect(violatedHit?.getAttribute('aria-label')).toBe(
        'Project dependency: Core Platform (end) → Mobile App (start) (conflict) (read-only)',
      );
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it('surfaces project dependencies in Blocked by / Blocks cells as read-only project names (IT-229)', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    const rows = [
      makeRow({
        rowKey: 'proj:p-src',
        kind: 'project',
        id: 'SRC',
        uuid: 'p-src',
        projectId: 'p-src',
        title: 'Core Platform',
        startDate: '2026-04-01',
        due: '2026-05-15',
        status: 'In Progress',
        statusType: 'started',
      }),
      makeRow({
        rowKey: 'proj:p-dst',
        kind: 'project',
        id: 'DST',
        uuid: 'p-dst',
        projectId: 'p-dst',
        title: 'Mobile App',
        startDate: '2026-06-01',
        due: '2026-07-30',
        status: 'Planned',
        statusType: 'planned',
      }),
    ];

    const projectRelations = [
      {
        id: 'rel-1',
        projectId: 'p-src',
        relatedProjectId: 'p-dst',
        anchorType: 'end' as const,
        relatedAnchorType: 'start' as const,
        projectMilestoneId: null,
        relatedProjectMilestoneId: null,
      },
    ];

    try {
      await act(async () => {
        await Promise.resolve();
        root.render(
          createElement(GanttChart, {
            tasks: [],
            unscheduledTasks: [],
            milestones: [],
            loading: false,
            error: '',
            dayWidth: 28,
            allKnownTasks: [],
            selectedColumns: ['id', 'task', 'blockedBy', 'blocks'],
            onCreateRelation: vi.fn(),
            onCreateRelationsByIdentifiers: vi.fn(),
            onRemoveRelation: vi.fn(),
            onReorder: vi.fn(),
            onUpdateMilestoneDate: vi.fn(),
            activeScope: { kind: 'workspace', id: '' },
            rows,
            projectRelations,
            onRescheduleRow: vi.fn().mockResolvedValue(undefined),
            onRescheduleStartRow: vi.fn().mockResolvedValue(undefined),
            onRescheduleRangeRow: vi.fn().mockResolvedValue(undefined),
            rowInlineEdit: noopRowInlineEdit,
          }),
        );
      });

      expect(host.querySelector('[data-blocks-cell="proj:p-src"]')?.textContent).toBe('Mobile App');
      expect(host.querySelector('[data-blocked-by-cell="proj:p-src"]')?.textContent).toBe('—');
      expect(host.querySelector('[data-blocked-by-cell="proj:p-dst"]')?.textContent).toBe('Core Platform');
      expect(host.querySelector('[data-blocks-cell="proj:p-dst"]')?.textContent).toBe('—');
      expect(host.querySelector('[data-blocked-by-cell="proj:p-dst"] button')).toBeNull();
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });
});
