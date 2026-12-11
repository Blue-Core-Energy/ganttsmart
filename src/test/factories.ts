import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Filters, GanttRowItem, InitiativeNode, Milestone, ProjectNode, Task } from '@/types';

export function makeTask(overrides: Partial<Task> = {}): Task {
  const id = overrides.id ?? 'ENG-1';
  return {
    id,
    uuid: `uuid-${id}`,
    title: `Task ${id}`,
    description: '',
    due: '2026-05-15',
    startDate: '2026-05-05',
    priorityVal: 2,
    priority: 'High',
    status: 'Todo',
    statusType: 'unstarted',
    assignee: 'Alice',
    url: `https://linear.app/test/issue/${id}`,
    teamId: 'team-1',
    blocks: [],
    blockedBy: [],
    progress: 0,
    totalChildren: 0,
    completedChildren: 0,
    ...overrides,
  };
}

export function makeProject(overrides: Partial<ProjectNode> = {}): ProjectNode {
  const id = overrides.id ?? 'proj-1';
  return {
    id,
    name: `Project ${id}`,
    description: '',
    url: `https://linear.app/test/project/${id}`,
    startDate: null,
    startDateResolution: null,
    targetDate: null,
    targetDateResolution: null,
    status: 'In Progress',
    statusId: 'ps-1',
    statusType: 'started',
    priorityVal: 2,
    priority: 'High',
    leadName: 'Bob',
    leadId: 'user-2',
    initiativeIds: [],
    milestones: [],
    ...overrides,
  };
}

export function makeInitiative(overrides: Partial<InitiativeNode> = {}): InitiativeNode {
  const id = overrides.id ?? 'init-1';
  return {
    id,
    slugId: id,
    name: `Initiative ${id}`,
    description: '',
    content: '',
    url: `https://linear.app/test/initiative/${id}`,
    status: 'Active',
    statusType: 'started',
    health: 'onTrack',
    priorityVal: 2,
    priority: 'High',
    ownerName: 'Alice',
    ownerId: 'user-1',
    startDate: null,
    targetDate: null,
    targetDateResolution: null,
    parentInitiativeId: null,
    ...overrides,
  };
}

export function makeMilestone(overrides: Partial<Milestone> = {}): Milestone {
  const id = overrides.id ?? 'ms-1';
  return {
    id,
    name: `Milestone ${id}`,
    targetDate: '2026-06-15',
    description: '',
    ...overrides,
  };
}

export function makeRow(overrides: Partial<GanttRowItem> = {}): GanttRowItem {
  const id = overrides.id ?? 'ENG-1';
  const kind = overrides.kind ?? 'issue';
  return {
    rowKey: overrides.rowKey ?? id,
    kind,
    id,
    uuid: `uuid-${id}`,
    title: `Task ${id}`,
    description: '',
    startDate: '2026-05-05',
    due: '2026-05-15',
    status: 'Todo',
    statusType: 'unstarted',
    priorityVal: 2,
    priority: 'High',
    assignee: 'Alice',
    assigneeId: 'user-1',
    url: `https://linear.app/test/${kind}/${id}`,
    depth: 0,
    childCount: 0,
    isExpandable: false,
    isExpanded: false,
    teamId: kind === 'issue' ? 'team-1' : '',
    projectId: kind === 'issue' ? 'proj-1' : null,
    projectName: kind === 'issue' ? 'Core' : null,
    blocks: [],
    blockedBy: [],
    progress: 0,
    totalChildren: 0,
    completedChildren: 0,
    ...overrides,
  };
}

export function makeIssueRow(task: Task, overrides: Partial<GanttRowItem> = {}): GanttRowItem {
  return {
    rowKey: task.id,
    kind: 'issue',
    id: task.id,
    uuid: task.uuid,
    title: task.title,
    description: task.description,
    startDate: task.startDate,
    due: task.due,
    ...(task.isDueImplicit !== undefined ? { isDueImplicit: task.isDueImplicit } : {}),
    status: task.status,
    statusType: task.statusType,
    priorityVal: task.priorityVal,
    priority: task.priority,
    assignee: task.assignee,
    assigneeId: task.assigneeId ?? null,
    url: task.url,
    depth: 0,
    childCount: 0,
    isExpandable: false,
    isExpanded: false,
    teamId: task.teamId,
    projectId: task.projectId ?? null,
    projectName: task.projectName ?? null,
    blocks: task.blocks,
    blockedBy: task.blockedBy,
    progress: task.progress,
    totalChildren: task.totalChildren,
    completedChildren: task.completedChildren,
    ...(task.completedAt !== undefined ? { completedAt: task.completedAt } : {}),
    ...(task.milestoneId !== undefined ? { milestoneId: task.milestoneId } : {}),
    ...(task.isExternal !== undefined ? { isExternal: task.isExternal } : {}),
    ...(task.isUnscheduledExternal !== undefined ? { isUnscheduledExternal: task.isUnscheduledExternal } : {}),
    ...overrides,
  };
}

export function makeFilters(overrides: Partial<Filters> = {}): Filters {
  return {
    assignee: '',
    status: '',
    search: '',
    dateFrom: '',
    dateTo: '',
    showCompleted: true,
    ...overrides,
  };
}

const activeHookCleanups = new Set<() => Promise<void>>();

export async function cleanupHooks(): Promise<void> {
  for (const unmount of Array.from(activeHookCleanups)) {
    await unmount();
  }
  activeHookCleanups.clear();
}

async function renderHookWithProp<P, T>(
  hook: (prop: P) => T,
  initialProp: P,
): Promise<{
  result: { current: T };
  rerender: (nextProp: P) => Promise<void>;
  unmount: () => Promise<void>;
}> {
  const holder: Array<{ value: T }> = [];
  const container = document.createElement('div');
  (document as Partial<Document>).body?.appendChild(container);
  const root = createRoot(container);

  function Component({ prop }: { prop: P }) {
    const next = hook(prop);
    if (holder[0]) {
      holder[0].value = next;
    } else {
      holder[0] = { value: next };
    }
    return null;
  }

  await act(async () => {
    await Promise.resolve();
    root.render(createElement(Component, { prop: initialProp }));
  });

  const entry = holder[0];
  if (!entry) {
    throw new Error('renderHookWithProp: hook component did not render');
  }

  const rerender = async (nextProp: P) => {
    await act(async () => {
      await Promise.resolve();
      root.render(createElement(Component, { prop: nextProp }));
    });
  };

  const unmount = async () => {
    if (!activeHookCleanups.has(unmount)) return;
    activeHookCleanups.delete(unmount);
    await act(async () => {
      await Promise.resolve();
      root.unmount();
    });
    (container as Partial<HTMLDivElement>).remove?.();
  };

  activeHookCleanups.add(unmount);

  return {
    result: {
      get current(): T {
        return entry.value;
      },
    },
    rerender,
    unmount,
  };
}

export async function renderHook<T>(hook: () => T): Promise<{
  result: { current: T };
  unmount: () => Promise<void>;
}> {
  const { result, unmount } = await renderHookWithProp(() => hook(), undefined);
  return { result, unmount };
}
