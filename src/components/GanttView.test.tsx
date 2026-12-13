// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeFilters } from '@/test/factories';
import type { Filters } from '@/types';

import type GanttChartType from './GanttChart';

type ChartProps = React.ComponentProps<typeof GanttChartType>;
const capturedChartProps: ChartProps[] = [];
const capturedHeaderProps: Array<Record<string, unknown>> = [];
const capturedFilterBarProps: Array<Record<string, unknown>> = [];
let mockHookReturn: Record<string, unknown>;

vi.mock('@/hooks/useLinearData', () => ({
  useLinearData: () => mockHookReturn,
}));

vi.mock('@/hooks/useDaysOff', () => ({
  useDaysOff: () => ({
    entries: [],
    addEntry: vi.fn(),
    removeEntry: vi.fn(),
  }),
}));

vi.mock('@/api/linear', () => ({
  fetchViewer: () => Promise.resolve({ name: 'Andrew' }),
}));

vi.mock('@/components/Header', () => ({
  default: (props: Record<string, unknown>) => {
    capturedHeaderProps.push(props);
    return null;
  },
}));

vi.mock('@/components/FilterBar', () => ({
  default: (props: Record<string, unknown>) => {
    capturedFilterBarProps.push(props);
    return null;
  },
}));

vi.mock('@/components/Onboarding', () => ({
  default: () => null,
}));

vi.mock('@/components/GanttChart', () => ({
  default: (props: ChartProps) => {
    capturedChartProps.push(props);
    return null;
  },
}));

import GanttView from './GanttView';

function buildHookReturn(filters: Filters, deferredFilters: Filters) {
  const noop = vi.fn();
  const noopAsync = vi.fn().mockResolvedValue(undefined);
  return {
    initiatives: [],
    initiativesById: new Map(),
    projectNodes: [],
    projectsById: new Map(),
    projectRelations: [],
    activeScope: { kind: 'project', id: 'proj-1' },
    preferredInitiativePath: [],
    selectScope: noop,
    expandedRowKeys: new Set(),
    toggleExpanded: noop,
    expandAll: noop,
    collapseAll: noop,
    expandableRowCount: 0,
    allExpanded: false,
    rows: [],
    hiddenInto: new Map(),
    projectHiddenInto: new Map(),
    memberProjectIds: new Set(),
    unloadedProjectIds: [],
    loadedPrimaryTasks: [],
    loadingAllProjects: false,
    loadAllScopeProjects: noopAsync,
    selectedProjectId: 'proj-1',
    projectName: 'Core',
    projectStartDate: null,
    projectTargetDate: null,
    externalProjects: [],
    linearProjectUrl: null,
    isLinkedInLinear: false,
    linkingToLinear: false,
    addProjectLinkToLinear: noopAsync,
    tasks: [],
    unscheduledTasks: [],
    externalTasks: [],
    externalUnscheduledTasks: [],
    displayTasks: [],
    allKnownTasks: [],
    showExternal: true,
    setShowExternal: noop,
    allowExternalEdits: false,
    setAllowExternalEdits: noop,
    milestones: [],
    assignees: [],
    statuses: [],
    loading: false,
    error: '',
    lastSynced: null,
    dayWidth: 28,
    setDayWidth: noop,
    timeScale: 'day',
    filters,
    deferredFilters,
    setFilters: noop,
    refresh: noopAsync,
    zoomIn: noop,
    zoomOut: noop,
    reschedule: noopAsync,
    rescheduleStart: noopAsync,
    rescheduleRange: noopAsync,
    snapTasksToDaysOff: noopAsync,
    updateMilestoneDate: vi.fn().mockResolvedValue(true),
    loadTeamWorkflowStates: vi.fn().mockResolvedValue([]),
    loadAssignableUsers: vi.fn().mockResolvedValue([]),
    loadProjectStatusList: vi.fn().mockResolvedValue([]),
    setTaskStatus: noopAsync,
    setTaskAssignee: noopAsync,
    setTaskPriority: noopAsync,
    setTaskMilestone: vi.fn().mockResolvedValue(true),
    renameTask: noopAsync,
    rescheduleNode: noopAsync,
    rescheduleNodeStart: noopAsync,
    rescheduleNodeRange: noopAsync,
    setProjectStatus: noopAsync,
    setProjectLead: noopAsync,
    setProjectPriority: noopAsync,
    renameProject: noopAsync,
    setInitiativeStatus: noopAsync,
    setInitiativeOwner: noopAsync,
    setInitiativePriority: noopAsync,
    renameInitiative: noopAsync,
    createRelation: noopAsync,
    createRelationsByIdentifiers: vi.fn().mockResolvedValue({ added: [], failed: [] }),
    removeRelation: noopAsync,
    reorderTask: noop,
    sortRules: [],
    setSortRules: noop,
    toggleSort: noop,
    clearSort: noop,
    reconcileSortColumns: noop,
    undo: vi.fn().mockResolvedValue(false),
    workflowStates: [],
  };
}

describe('GanttView deferredFilters alignment (IT-250)', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    localStorage.setItem('gantt_onboarding_done', '1');
    capturedChartProps.length = 0;
    capturedHeaderProps.length = 0;
    capturedFilterBarProps.length = 0;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      await Promise.resolve();
      root.unmount();
    });
    host.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it('derives ignoreCollapsed and GanttChart deferredFilters from deferredFilters while passing live filters for input control', async () => {
    const liveFilters = makeFilters({ search: 'needle' });
    const deferredFilters = makeFilters({ search: '' });
    mockHookReturn = buildHookReturn(liveFilters, deferredFilters);

    await act(async () => {
      await Promise.resolve();
      root.render(
        createElement(
          MemoryRouter,
          null,
          createElement(GanttView, {
            onDisconnectLinear: vi.fn(),
            onLinearAuthError: vi.fn(),
            onSignOut: vi.fn(),
            theme: 'dark',
            setTheme: vi.fn(),
          }),
        ),
      );
    });

    const props = capturedChartProps[capturedChartProps.length - 1];
    expect(props).toBeDefined();
    expect(props?.ignoreCollapsed).toBe(false);
    expect(props?.deferredFilters).toBe(deferredFilters);
    expect(props?.filters).toBe(liveFilters);

    // Once deferredFilters catches up to liveFilters, ignoreCollapsed flips in the same frame
    const caughtUpDeferred = makeFilters({ search: 'needle' });
    mockHookReturn = buildHookReturn(liveFilters, caughtUpDeferred);

    await act(async () => {
      await Promise.resolve();
      root.render(
        createElement(
          MemoryRouter,
          null,
          createElement(GanttView, {
            onDisconnectLinear: vi.fn(),
            onLinearAuthError: vi.fn(),
            onSignOut: vi.fn(),
            theme: 'dark',
            setTheme: vi.fn(),
          }),
        ),
      );
    });

    const nextProps = capturedChartProps[capturedChartProps.length - 1];
    expect(nextProps?.ignoreCollapsed).toBe(true);
    expect(nextProps?.deferredFilters).toBe(caughtUpDeferred);
    expect(nextProps?.filters).toBe(liveFilters);
    expect(nextProps?.expandableRowCount).toBe(mockHookReturn['expandableRowCount']);
    expect(nextProps?.allExpanded).toBe(mockHookReturn['allExpanded']);
    expect(nextProps?.onExpandAll).toBe(mockHookReturn['expandAll']);
    expect(nextProps?.onCollapseAll).toBe(mockHookReturn['collapseAll']);

    const headerProps = capturedHeaderProps[capturedHeaderProps.length - 1];
    const filterBarProps = capturedFilterBarProps[capturedFilterBarProps.length - 1];
    expect(headerProps?.['onSortRulesChange']).toBe(mockHookReturn['setSortRules']);
    expect(headerProps?.['sortRules']).toBe(mockHookReturn['sortRules']);
    expect(headerProps?.['isProjectScope']).toBe(true);
    expect(filterBarProps?.['onSortRulesChange']).toBeUndefined();
    expect(filterBarProps?.['sortRules']).toBeUndefined();
  });
});
