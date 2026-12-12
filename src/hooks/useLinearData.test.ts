// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DebounceCancelled, LinearAuthExpired } from '@/api/linear';
import { cleanupHooks, makeInitiative, makeProject, makeTask as buildTask, renderHook } from '@/test/factories';
import type { Task, WorkflowState } from '@/types';

const { buildWorkspaceTreeRowsSpy } = vi.hoisted(() => ({
  buildWorkspaceTreeRowsSpy: vi.fn<typeof import('@/utils/workspaceTree').buildWorkspaceTreeRows>(),
}));

vi.mock('@/utils/workspaceTree', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/workspaceTree')>();
  buildWorkspaceTreeRowsSpy.mockImplementation(actual.buildWorkspaceTreeRows);
  return {
    ...actual,
    buildWorkspaceTreeRows: buildWorkspaceTreeRowsSpy,
  };
});

import { useLinearData } from './useLinearData';

const mockLinear = vi.hoisted(() => ({
  fetchProjects: vi.fn(),
  fetchInitiatives: vi.fn(),
  fetchProjectDirectory: vi.fn(),
  fetchProjectRelations: vi.fn(),
  fetchProjectStatuses: vi.fn(),
  fetchProjectMilestonesBatch: vi.fn(),
  fetchIssues: vi.fn(),
  fetchWorkflowStates: vi.fn(),
  fetchAssignableUsers: vi.fn(),
  fetchEntityExternalLinks: vi.fn(),
  createEntityExternalLink: vi.fn(),
  updateIssueDueDate: vi.fn(),
  updateIssueStartDate: vi.fn(),
  updateIssueSchedule: vi.fn(),
  writeIssueScheduleImmediate: vi.fn(),
  updateMilestoneTargetDate: vi.fn(),
  updateIssueState: vi.fn(),
  updateIssueAssignee: vi.fn(),
  updateIssuePriority: vi.fn(),
  updateIssueMilestone: vi.fn(),
  updateIssueTitle: vi.fn(),
  updateProjectSchedule: vi.fn(),
  updateProjectTitle: vi.fn(),
  updateProjectLead: vi.fn(),
  updateProjectStatus: vi.fn(),
  updateInitiativeSchedule: vi.fn(),
  updateInitiativeTitle: vi.fn(),
  updateInitiativeOwner: vi.fn(),
  updateInitiativeStatus: vi.fn(),
  createIssueRelation: vi.fn(),
  removeIssueRelation: vi.fn(),
  fetchIssueByIdentifier: vi.fn(),
}));

vi.mock('@/api/linear', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/linear')>();
  return {
    ...actual,
    ...mockLinear,
  };
});

const toastMocks = vi.hoisted(() => {
  const toasts: Array<{ message: string; type: string; action?: { label: string; onClick?: () => void } }> = [];
  return {
    toasts,
    toast: vi.fn((message: string, type?: string, action?: { label: string; onClick?: () => void }) => {
      toasts.push({ message, type: type ?? 'info', ...(action ? { action } : {}) });
    }),
    toastError: vi.fn((message: string, retry?: () => void) => {
      toasts.push({ message, type: 'error', ...(retry ? { action: { label: 'Retry', onClick: retry } } : {}) });
    }),
    toastSuccess: vi.fn((message: string, action?: { label: string; onClick?: () => void }) => {
      toasts.push({ message, type: 'success', ...(action ? { action } : {}) });
    }),
    clear: () => {
      toasts.length = 0;
    },
  };
});

vi.mock('@/components/toastStore', () => ({
  toast: toastMocks.toast,
  toastError: toastMocks.toastError,
  toastSuccess: toastMocks.toastSuccess,
}));

let keydownListener: ((e: unknown) => void) | null = null;
let visibilityListener: (() => void) | null = null;
let addListenerSpy: { mockRestore: () => void } | null = null;
let removeListenerSpy: { mockRestore: () => void } | null = null;

function setupDom() {
  keydownListener = null;
  visibilityListener = null;
  localStorage.clear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

  const origAdd = document.addEventListener.bind(document);
  const origRemove = document.removeEventListener.bind(document);
  addListenerSpy = vi.spyOn(document, 'addEventListener').mockImplementation((event, handler, opts) => {
    if (event === 'keydown' && typeof handler === 'function') keydownListener = handler as (e: unknown) => void;
    if (event === 'visibilitychange' && typeof handler === 'function') visibilityListener = handler as () => void;
    origAdd(event, handler, opts);
  });
  removeListenerSpy = vi.spyOn(document, 'removeEventListener').mockImplementation((event, handler, opts) => {
    if (event === 'keydown') keydownListener = null;
    if (event === 'visibilitychange') visibilityListener = null;
    origRemove(event, handler, opts);
  });
}

function teardownDom() {
  addListenerSpy?.mockRestore();
  removeListenerSpy?.mockRestore();
  addListenerSpy = null;
  removeListenerSpy = null;
}

const makeTask = (overrides: Partial<Task> = {}): Task =>
  buildTask({
    uuid: 'u-1',
    title: 'Task 1',
    due: '2026-03-05',
    startDate: '2026-03-01',
    assigneeId: 'user-1',
    priorityVal: 3,
    priority: 'Normal',
    url: 'https://linear.app/issue/ENG-1',
    ...overrides,
  });

const mockWorkflowStates: WorkflowState[] = [
  { id: 'st-todo', name: 'Todo', type: 'unstarted', position: 0 },
  { id: 'st-in-progress', name: 'In Progress', type: 'started', position: 1 },
  { id: 'st-done', name: 'Done', type: 'completed', position: 2 },
];

describe('useLinearData unified mutations and undo', () => {
  beforeEach(() => {
    setupDom();
    toastMocks.clear();
    vi.clearAllMocks();

    mockLinear.fetchProjects.mockResolvedValue([{ id: 'proj-1', name: 'Project Alpha' }]);
    mockLinear.fetchInitiatives.mockResolvedValue([]);
    mockLinear.fetchProjectDirectory.mockResolvedValue([]);
    mockLinear.fetchProjectRelations.mockResolvedValue([]);
    mockLinear.fetchProjectStatuses.mockResolvedValue([]);
    mockLinear.fetchProjectMilestonesBatch.mockResolvedValue(new Map());
    mockLinear.fetchEntityExternalLinks.mockResolvedValue({ url: null, externalLinks: [] });
    mockLinear.fetchWorkflowStates.mockResolvedValue(mockWorkflowStates);
    mockLinear.fetchAssignableUsers.mockResolvedValue([
      { id: 'user-1', name: 'Alice', displayName: 'Alice A' },
      { id: 'user-2', name: 'Bob', displayName: 'Bob B' },
    ]);
    mockLinear.updateIssueDueDate.mockResolvedValue(undefined);
    mockLinear.updateIssueStartDate.mockResolvedValue(undefined);
    mockLinear.updateIssueSchedule.mockResolvedValue(undefined);
    mockLinear.writeIssueScheduleImmediate.mockResolvedValue(undefined);
    mockLinear.updateIssueState.mockResolvedValue(undefined);
    mockLinear.updateIssueAssignee.mockResolvedValue(undefined);
    mockLinear.updateIssueTitle.mockResolvedValue(undefined);
    mockLinear.updateProjectSchedule.mockResolvedValue(undefined);
    mockLinear.updateProjectTitle.mockResolvedValue(undefined);
    mockLinear.updateProjectLead.mockResolvedValue(undefined);
    mockLinear.updateProjectStatus.mockResolvedValue(undefined);
    mockLinear.updateInitiativeSchedule.mockResolvedValue(undefined);
    mockLinear.updateInitiativeTitle.mockResolvedValue(undefined);
    mockLinear.updateInitiativeOwner.mockResolvedValue(undefined);
    mockLinear.updateInitiativeStatus.mockResolvedValue(undefined);
    mockLinear.createIssueRelation.mockResolvedValue(undefined);
    mockLinear.removeIssueRelation.mockResolvedValue(undefined);
    mockLinear.updateMilestoneTargetDate.mockResolvedValue(undefined);

    mockLinear.fetchIssues.mockResolvedValue({
      tasks: [
        makeTask({ id: 'ENG-1', uuid: 'u-1', title: 'Task 1', due: '2026-03-05', startDate: '2026-03-01' }),
        makeTask({
          id: 'ENG-2',
          uuid: 'u-2',
          title: 'Task 2',
          due: '2026-03-06',
          startDate: '2026-03-02',
          assignee: 'Bob',
          assigneeId: 'user-2',
          status: 'In Progress',
          statusType: 'started',
        }),
      ],
      unscheduledTasks: [makeTask({ id: 'ENG-3', uuid: 'u-3', title: 'Task 3', due: '', startDate: null })],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [
        { id: 'm-1', name: 'Alpha Milestone', targetDate: '2026-03-20' },
        { id: 'm-undated', name: 'Unscheduled Milestone', targetDate: null },
      ],
    });
  });

  afterEach(async () => {
    await cleanupHooks();
    teardownDom();
    vi.unstubAllGlobals();
  });

  it('persists Ctrl+Z revert back to Linear and reports toastSuccess', async () => {
    const { result } = await renderHook(() => useLinearData());

    // Reschedule Task 1
    let success = false;
    await act(async () => {
      success = await result.current.reschedule('u-1', '2026-03-10');
    });
    expect(success).toBe(true);
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.due).toBe('2026-03-10');
    expect(mockLinear.updateIssueDueDate).toHaveBeenCalledWith('u-1', '2026-03-10');

    // Press Ctrl+Z via undo()
    let undone = false;
    await act(async () => {
      undone = await result.current.undo();
    });
    expect(undone).toBe(true);
    // Task 1 reverted locally
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.due).toBe('2026-03-05');
    // Linear revert was persisted
    expect(mockLinear.updateIssueDueDate).toHaveBeenCalledWith('u-1', '2026-03-05');
    // Toast success announced
    expect(toastMocks.toastSuccess).toHaveBeenCalledWith('Undone: ENG-1 due date');
  });

  it('handles Ctrl+Z persist failure cleanly with rollback to forward state and toastError', async () => {
    const { result } = await renderHook(() => useLinearData());

    // Reschedule Task 1
    await act(async () => {
      await result.current.reschedule('u-1', '2026-03-10');
    });

    // Make the revert API call fail
    mockLinear.updateIssueDueDate.mockRejectedValueOnce(new Error('Linear API 500'));

    let undone = false;
    await act(async () => {
      undone = await result.current.undo();
    });
    expect(undone).toBe(false);
    // Rolled back to forward state
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.due).toBe('2026-03-10');
    expect(toastMocks.toastError).toHaveBeenCalledWith('Failed to undo ENG-1 due date: Linear API 500');
  });

  it('coordinates toast Undo button with Ctrl+Z stack to avoid double-undo', async () => {
    const { result } = await renderHook(() => useLinearData());

    await act(async () => {
      await result.current.reschedule('u-1', '2026-03-10');
    });

    // Find the toast with Undo button
    const toastItem = toastMocks.toasts.find((t) => t.action?.label === 'Undo');
    expect(toastItem).toBeDefined();

    // Click toast Undo button
    await act(async () => {
      await Promise.resolve();
      toastItem?.action?.onClick?.();
    });

    // Locally reverted and persisted to Linear
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.due).toBe('2026-03-05');
    expect(mockLinear.updateIssueDueDate).toHaveBeenCalledWith('u-1', '2026-03-05');
    // Toast click does not show extra "Undone: ..." toast
    expect(toastMocks.toastSuccess).not.toHaveBeenCalledWith('Undone: ENG-1 due date');

    // Calling undo() now should be a no-op because the entry was already consumed
    mockLinear.updateIssueDueDate.mockClear();
    let secondUndo = false;
    await act(async () => {
      secondUndo = await result.current.undo();
    });
    expect(secondUndo).toBe(false);
    expect(mockLinear.updateIssueDueDate).not.toHaveBeenCalled();
  });

  it('disables leftover toast Undo button if already undone via Ctrl+Z', async () => {
    const { result } = await renderHook(() => useLinearData());

    await act(async () => {
      await result.current.reschedule('u-1', '2026-03-10');
    });

    const toastItem = toastMocks.toasts.find((t) => t.action?.label === 'Undo');
    expect(toastItem).toBeDefined();

    // Undo first via Ctrl+Z
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.due).toBe('2026-03-05');
    expect(mockLinear.updateIssueDueDate).toHaveBeenCalledWith('u-1', '2026-03-05');

    // Now click the toast Undo button that was already on screen
    mockLinear.updateIssueDueDate.mockClear();
    await act(async () => {
      await Promise.resolve();
      toastItem?.action?.onClick?.();
    });
    // Must NOT fire another Linear mutation
    expect(mockLinear.updateIssueDueDate).not.toHaveBeenCalled();
  });

  it('triggers undo via keyboard Ctrl+Z event listener', async () => {
    const { result } = await renderHook(() => useLinearData());

    await act(async () => {
      await result.current.reschedule('u-1', '2026-03-10');
    });

    expect(keydownListener).not.toBeNull();
    const preventDefault = vi.fn();
    await act(async () => {
      await Promise.resolve();
      keydownListener?.({
        ctrlKey: true,
        key: 'z',
        shiftKey: false,
        target: { tagName: 'DIV' },
        preventDefault,
      });
    });

    expect(preventDefault).toHaveBeenCalled();
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.due).toBe('2026-03-05');
    expect(mockLinear.updateIssueDueDate).toHaveBeenCalledWith('u-1', '2026-03-05');
  });

  it('handles uppercase Z (Caps Lock) for Ctrl+Z and ignores defaultPrevented, SELECT, contentEditable, and open dialogs', async () => {
    const { result } = await renderHook(() => useLinearData());

    await act(async () => {
      await result.current.reschedule('u-1', '2026-03-10');
    });
    mockLinear.updateIssueDueDate.mockClear();

    // 1. Ignored when defaultPrevented is true
    const preventDefaultIgnored = vi.fn();
    await act(async () => {
      await Promise.resolve();
      keydownListener?.({
        ctrlKey: true,
        key: 'z',
        shiftKey: false,
        defaultPrevented: true,
        target: { tagName: 'DIV' },
        preventDefault: preventDefaultIgnored,
      });
    });
    expect(mockLinear.updateIssueDueDate).not.toHaveBeenCalled();

    // 2. Ignored when target is SELECT
    await act(async () => {
      await Promise.resolve();
      keydownListener?.({
        ctrlKey: true,
        key: 'z',
        shiftKey: false,
        target: { tagName: 'SELECT' },
        preventDefault: preventDefaultIgnored,
      });
    });
    expect(mockLinear.updateIssueDueDate).not.toHaveBeenCalled();

    // 3. Ignored when target is contentEditable
    await act(async () => {
      await Promise.resolve();
      keydownListener?.({
        ctrlKey: true,
        key: 'z',
        shiftKey: false,
        target: { tagName: 'DIV', isContentEditable: true },
        preventDefault: preventDefaultIgnored,
      });
    });
    expect(mockLinear.updateIssueDueDate).not.toHaveBeenCalled();

    // 4. Ignored when a [role="dialog"] modal is open
    const dialogEl = document.createElement('div');
    dialogEl.setAttribute('role', 'dialog');
    document.body.appendChild(dialogEl);
    await act(async () => {
      await Promise.resolve();
      keydownListener?.({
        metaKey: true,
        key: 'Z',
        shiftKey: false,
        target: { tagName: 'DIV' },
        preventDefault: preventDefaultIgnored,
      });
    });
    expect(mockLinear.updateIssueDueDate).not.toHaveBeenCalled();
    dialogEl.remove();

    // 5. Triggers undo with uppercase 'Z' (Caps Lock) when no dialog is open
    const preventDefaultZ = vi.fn();
    await act(async () => {
      await Promise.resolve();
      keydownListener?.({
        metaKey: true,
        key: 'Z',
        shiftKey: false,
        target: { tagName: 'DIV' },
        preventDefault: preventDefaultZ,
      });
    });
    expect(preventDefaultZ).toHaveBeenCalled();
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.due).toBe('2026-03-05');
    expect(mockLinear.updateIssueDueDate).toHaveBeenCalledWith('u-1', '2026-03-05');
  });

  it('preserves concurrent edits on other rows during field-level failure rollback', async () => {
    const { result } = await renderHook(() => useLinearData());

    // Make Task 1 update reject
    mockLinear.updateIssueDueDate.mockRejectedValueOnce(new Error('Network offline'));

    // Reschedule Task 1 (fails)
    let success = false;
    await act(async () => {
      success = await result.current.reschedule('u-1', '2026-03-10');
    });
    expect(success).toBe(false);
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.due).toBe('2026-03-05');

    // Mutate Task 2 title
    await act(async () => {
      await result.current.renameTask('u-2', 'Updated Task 2 Title');
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-2')?.title).toBe('Updated Task 2 Title');

    // Now if Task 1 fails another mutation, Task 2's title must NOT be clobbered
    mockLinear.updateIssueStartDate.mockRejectedValueOnce(new Error('Start update failed'));
    await act(async () => {
      await result.current.rescheduleStart('u-1', '2026-03-03');
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.startDate).toBe('2026-03-01');
    expect(result.current.tasks.find((t) => t.uuid === 'u-2')?.title).toBe('Updated Task 2 Title');
  });

  it('preserves concurrent edits on other rows during Ctrl+Z undo', async () => {
    const { result } = await renderHook(() => useLinearData());

    // Reschedule Task 1
    await act(async () => {
      await result.current.reschedule('u-1', '2026-03-10');
    });

    // Concurrently edit Task 2 assignee
    await act(async () => {
      await result.current.setTaskAssignee('u-2', { id: 'user-1', name: 'Alice', displayName: 'Alice A' });
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-2')?.assignee).toBe('Alice');

    // Now undo Task 2 (assignee)
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-2')?.assignee).toBe('Bob');
    // Task 1 is still in its updated state
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.due).toBe('2026-03-10');

    // Next undo reverts Task 1
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.due).toBe('2026-03-05');
    // Task 2 is still Bob
    expect(result.current.tasks.find((t) => t.uuid === 'u-2')?.assignee).toBe('Bob');
  });

  it('supports createRelation and persists removeIssueRelation on undo', async () => {
    const { result } = await renderHook(() => useLinearData());

    await act(async () => {
      await result.current.createRelation('ENG-1', 'ENG-2');
    });

    expect(mockLinear.createIssueRelation).toHaveBeenCalledWith('u-1', 'u-2');
    expect(result.current.tasks.find((t) => t.id === 'ENG-1')?.blocks).toContain('ENG-2');
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')?.blockedBy).toContain('ENG-1');

    // Undo via Ctrl+Z persists removeIssueRelation
    await act(async () => {
      await result.current.undo();
    });

    expect(mockLinear.removeIssueRelation).toHaveBeenCalledWith('u-1', 'u-2');
    expect(result.current.tasks.find((t) => t.id === 'ENG-1')?.blocks).not.toContain('ENG-2');
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')?.blockedBy).not.toContain('ENG-1');
  });

  it('supports removeRelation and persists createIssueRelation on undo', async () => {
    // Start with existing relation
    mockLinear.fetchIssues.mockResolvedValueOnce({
      tasks: [
        makeTask({ id: 'ENG-1', uuid: 'u-1', blocks: ['ENG-2'], blockedBy: [] }),
        makeTask({ id: 'ENG-2', uuid: 'u-2', blocks: [], blockedBy: ['ENG-1'] }),
      ],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData());

    await act(async () => {
      await result.current.removeRelation('ENG-1', 'ENG-2');
    });

    expect(mockLinear.removeIssueRelation).toHaveBeenCalledWith('u-1', 'u-2');
    expect(result.current.tasks.find((t) => t.id === 'ENG-1')?.blocks).toEqual([]);
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')?.blockedBy).toEqual([]);

    // Undo via Ctrl+Z persists createIssueRelation
    await act(async () => {
      await result.current.undo();
    });

    expect(mockLinear.createIssueRelation).toHaveBeenCalledWith('u-1', 'u-2');
    expect(result.current.tasks.find((t) => t.id === 'ENG-1')?.blocks).toContain('ENG-2');
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')?.blockedBy).toContain('ENG-1');
  });

  it('promotes unscheduled task and demotes it on undo or rollback', async () => {
    const { result } = await renderHook(() => useLinearData());

    expect(result.current.unscheduledTasks.some((t) => t.uuid === 'u-3')).toBe(true);
    expect(result.current.tasks.some((t) => t.uuid === 'u-3')).toBe(false);

    // Reschedule Task 3
    await act(async () => {
      await result.current.reschedule('u-3', '2026-03-12');
    });

    expect(result.current.unscheduledTasks.some((t) => t.uuid === 'u-3')).toBe(false);
    expect(result.current.tasks.find((t) => t.uuid === 'u-3')?.due).toBe('2026-03-12');

    // Undo demotes Task 3 back to unscheduled
    await act(async () => {
      await result.current.undo();
    });

    expect(result.current.tasks.some((t) => t.uuid === 'u-3')).toBe(false);
    expect(result.current.unscheduledTasks.find((t) => t.uuid === 'u-3')?.due).toBe('');
    // Scheduled tasks are intact
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.due).toBe('2026-03-05');
  });

  it('handles DebounceCancelled without rolling back or showing toastError', async () => {
    const { result } = await renderHook(() => useLinearData());

    mockLinear.updateIssueDueDate.mockRejectedValueOnce(new DebounceCancelled());

    let success = true;
    await act(async () => {
      success = await result.current.reschedule('u-1', '2026-03-15');
    });

    expect(success).toBe(false);
    // Did NOT rollback optimistic date
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.due).toBe('2026-03-15');
    // Did NOT show error toast
    expect(toastMocks.toastError).not.toHaveBeenCalled();
  });

  it('validates date ordering and returns false on error', async () => {
    const { result } = await renderHook(() => useLinearData());

    // Due date before start date
    let resDue = true;
    await act(async () => {
      resDue = await result.current.reschedule('u-1', '2026-02-20');
    });
    expect(resDue).toBe(false);
    expect(toastMocks.toastError).toHaveBeenCalledWith('Due date cannot be before start date');

    // Start date after due date
    let resStart = true;
    await act(async () => {
      resStart = await result.current.rescheduleStart('u-1', '2026-03-20');
    });
    expect(resStart).toBe(false);
    expect(toastMocks.toastError).toHaveBeenCalledWith('Start date cannot be after due date');

    // Range with start after due
    let resRange = true;
    await act(async () => {
      resRange = await result.current.rescheduleRange('u-1', '2026-03-10', '2026-03-15');
    });
    expect(resRange).toBe(false);
    expect(toastMocks.toastError).toHaveBeenCalledWith('Start date cannot be after due date');
  });

  it('supports updateMilestoneDate and undo', async () => {
    const { result } = await renderHook(() => useLinearData());

    await act(async () => {
      await result.current.updateMilestoneDate('m-1', '2026-03-25');
    });

    expect(result.current.milestones.find((m) => m.id === 'm-1')?.targetDate).toBe('2026-03-25');
    expect(mockLinear.updateMilestoneTargetDate).toHaveBeenCalledWith('m-1', '2026-03-25');

    // Undo via Ctrl+Z
    await act(async () => {
      await result.current.undo();
    });

    expect(result.current.milestones.find((m) => m.id === 'm-1')?.targetDate).toBe('2026-03-20');
    expect(mockLinear.updateMilestoneTargetDate).toHaveBeenCalledWith('m-1', '2026-03-20');
  });

  it('persists null back to Linear when undoing scheduling of a previously undated milestone', async () => {
    const { result } = await renderHook(() => useLinearData());

    await act(async () => {
      await result.current.updateMilestoneDate('m-undated', '2026-04-01');
    });

    expect(result.current.milestones.find((m) => m.id === 'm-undated')?.targetDate).toBe('2026-04-01');
    expect(mockLinear.updateMilestoneTargetDate).toHaveBeenCalledWith('m-undated', '2026-04-01');

    await act(async () => {
      await result.current.undo();
    });

    expect(result.current.milestones.find((m) => m.id === 'm-undated')?.targetDate).toBeNull();
    expect(mockLinear.updateMilestoneTargetDate).toHaveBeenCalledWith('m-undated', null);
  });

  it('supports rescheduleStart and rescheduleRange undo persistence to Linear', async () => {
    const { result } = await renderHook(() => useLinearData());

    // Reschedule start
    await act(async () => {
      await result.current.rescheduleStart('u-1', '2026-03-03');
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.startDate).toBe('2026-03-03');
    expect(mockLinear.updateIssueStartDate).toHaveBeenCalledWith('u-1', '2026-03-03');

    // Undo start
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.startDate).toBe('2026-03-01');
    expect(mockLinear.updateIssueStartDate).toHaveBeenCalledWith('u-1', '2026-03-01');

    // Reschedule range
    await act(async () => {
      await result.current.rescheduleRange('u-1', '2026-03-12', '2026-03-04');
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.due).toBe('2026-03-12');
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.startDate).toBe('2026-03-04');
    expect(mockLinear.updateIssueSchedule).toHaveBeenCalledWith('u-1', {
      dueDate: '2026-03-12',
      startDate: '2026-03-04',
    });

    // Undo range
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.due).toBe('2026-03-05');
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.startDate).toBe('2026-03-01');
    expect(mockLinear.updateIssueSchedule).toHaveBeenCalledWith('u-1', {
      dueDate: '2026-03-05',
      startDate: '2026-03-01',
    });
  });

  it('supports setTaskStatus and renameTask undo persistence to Linear', async () => {
    const { result } = await renderHook(() => useLinearData());

    // Status change
    const doneState = mockWorkflowStates.find((s) => s.id === 'st-done');
    expect(doneState).toBeDefined();
    if (!doneState) return;
    await act(async () => {
      await result.current.setTaskStatus('u-1', doneState);
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.status).toBe('Done');
    expect(mockLinear.updateIssueState).toHaveBeenCalledWith('u-1', 'st-done');

    // Undo status
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.status).toBe('Todo');
    expect(mockLinear.updateIssueState).toHaveBeenCalledWith('u-1', 'st-todo');

    // Rename task
    await act(async () => {
      await result.current.renameTask('u-1', 'Refactored Task 1');
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.title).toBe('Refactored Task 1');
    expect(mockLinear.updateIssueTitle).toHaveBeenCalledWith('u-1', 'Refactored Task 1');

    // Undo rename
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.title).toBe('Task 1');
    expect(mockLinear.updateIssueTitle).toHaveBeenCalledWith('u-1', 'Task 1');
  });

  it('clears undo stack on project switch', async () => {
    mockLinear.fetchProjects.mockResolvedValue([
      { id: 'proj-1', name: 'Project Alpha' },
      { id: 'proj-2', name: 'Project Beta' },
    ]);
    const { result } = await renderHook(() => useLinearData());

    // Perform mutation on proj-1
    await act(async () => {
      await result.current.reschedule('u-1', '2026-03-10');
    });

    // Switch to proj-2
    await act(async () => {
      await Promise.resolve();
      result.current.selectProject('proj-2');
    });

    // Attempt undo: should be empty / no-op
    mockLinear.updateIssueDueDate.mockClear();
    let undone = false;
    await act(async () => {
      undone = await result.current.undo();
    });
    expect(undone).toBe(false);
    expect(mockLinear.updateIssueDueDate).not.toHaveBeenCalled();
  });

  it('handles rapid Ctrl+Z DebounceCancelled inside undo without rolling back or error toast', async () => {
    const { result } = await renderHook(() => useLinearData());

    await act(async () => {
      await result.current.reschedule('u-1', '2026-03-10');
    });

    // Reverting dueDate throws DebounceCancelled (e.g. rapid double undo within 300ms)
    mockLinear.updateIssueDueDate.mockRejectedValueOnce(new DebounceCancelled());

    let undone = true;
    await act(async () => {
      undone = await result.current.undo();
    });

    expect(undone).toBe(false);
    // Did NOT roll back local optimistic revert
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.due).toBe('2026-03-05');
    // Did NOT show toastError
    expect(toastMocks.toastError).not.toHaveBeenCalled();
  });

  it('atomically reverts snapTasksToDaysOff on a 1-day task via updateIssueSchedule', async () => {
    mockLinear.fetchIssues.mockResolvedValueOnce({
      tasks: [makeTask({ id: 'ENG-1', uuid: 'u-1', startDate: '2026-03-02', due: '2026-03-02' })],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData());

    const holiday = {
      id: 'd-1',
      label: 'Holiday',
      startDate: '2026-03-02',
      endDate: '2026-03-02',
      assigneeName: null,
    };
    await act(async () => {
      await result.current.snapTasksToDaysOff([holiday], holiday);
    });

    // Undo the snap
    await act(async () => {
      await result.current.undo();
    });

    // Must call updateIssueSchedule with both startDate and dueDate together
    expect(mockLinear.updateIssueSchedule).toHaveBeenCalledWith('u-1', {
      dueDate: '2026-03-02',
      startDate: '2026-03-02',
    });
  });

  it('preserves concurrent edits on other rows during true in-flight deferred-promise failure', async () => {
    const { result } = await renderHook(() => useLinearData());

    let rejectTask1!: (e: Error) => void;
    mockLinear.updateIssueDueDate.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectTask1 = reject;
        }),
    );

    // Start reschedule on Task 1 (in flight)
    let p1: Promise<boolean>;
    act(() => {
      p1 = result.current.reschedule('u-1', '2026-03-10');
    });

    // Concurrently edit Task 2 title while Task 1 is pending
    await act(async () => {
      await result.current.renameTask('u-2', 'Concurrent Title Edit');
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-2')?.title).toBe('Concurrent Title Edit');

    // Reject Task 1
    await act(async () => {
      rejectTask1(new Error('Deferred network error'));
      await p1;
    });

    // Task 1 rolled back
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.due).toBe('2026-03-05');
    // Task 2 title remains intact
    expect(result.current.tasks.find((t) => t.uuid === 'u-2')?.title).toBe('Concurrent Title Edit');
  });

  it('preserves same-task concurrent different-field edit during in-flight undo', async () => {
    const { result } = await renderHook(() => useLinearData());

    await act(async () => {
      await result.current.reschedule('u-1', '2026-03-10');
    });

    let resolveUndo!: () => void;
    mockLinear.updateIssueDueDate.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveUndo = () => {
            resolve();
          };
        }),
    );

    // Start undo for due date (in flight)
    let undoPromise: Promise<boolean>;
    act(() => {
      undoPromise = result.current.undo();
    });

    // Concurrently edit title on Task 1 while undo is in flight
    await act(async () => {
      await result.current.renameTask('u-1', 'Title during in-flight undo');
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.title).toBe('Title during in-flight undo');

    // Resolve undo revert
    await act(async () => {
      resolveUndo();
      await undoPromise;
    });

    // Due date was reverted to 2026-03-05
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.due).toBe('2026-03-05');
    // Title is still preserved!
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.title).toBe('Title during in-flight undo');
  });

  it('does NOT promote unscheduled tasks in rescheduleStart', async () => {
    const { result } = await renderHook(() => useLinearData());

    expect(result.current.unscheduledTasks.some((t) => t.uuid === 'u-3')).toBe(true);
    expect(result.current.tasks.some((t) => t.uuid === 'u-3')).toBe(false);

    await act(async () => {
      await result.current.rescheduleStart('u-3', '2026-03-01');
    });

    // Task 3 must remain in unscheduledTasks
    expect(result.current.unscheduledTasks.some((t) => t.uuid === 'u-3')).toBe(true);
    expect(result.current.tasks.some((t) => t.uuid === 'u-3')).toBe(false);
    expect(result.current.unscheduledTasks.find((t) => t.uuid === 'u-3')?.startDate).toBe('2026-03-01');
  });

  it('clears dueDate: null on Linear when undoing unscheduled task promotion', async () => {
    const { result } = await renderHook(() => useLinearData());

    // Promote Task 3
    await act(async () => {
      await result.current.reschedule('u-3', '2026-03-12');
    });
    expect(result.current.tasks.some((t) => t.uuid === 'u-3')).toBe(true);

    // Undo promotion
    await act(async () => {
      await result.current.undo();
    });

    // Task 3 demoted back to unscheduled
    expect(result.current.unscheduledTasks.some((t) => t.uuid === 'u-3')).toBe(true);
    expect(result.current.tasks.some((t) => t.uuid === 'u-3')).toBe(false);
    // Linear dueDate cleared via null
    expect(mockLinear.updateIssueDueDate).toHaveBeenCalledWith('u-3', null);
  });

  it('handles out-of-order toast Undo stack coordination by ignoring superseded edit', async () => {
    const { result } = await renderHook(() => useLinearData());

    // Edit 1: change due date to 2026-03-10
    await act(async () => {
      await result.current.reschedule('u-1', '2026-03-10');
    });
    const toast1 = toastMocks.toasts[toastMocks.toasts.length - 1];

    // Edit 2: change due date to 2026-03-15
    await act(async () => {
      await result.current.reschedule('u-1', '2026-03-15');
    });

    // Click Toast 1's Undo (superseded by Edit 2)
    mockLinear.updateIssueDueDate.mockClear();
    await act(async () => {
      await Promise.resolve();
      toast1?.action?.onClick?.();
    });

    // Must be ignored (superseded), task stays 2026-03-15
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.due).toBe('2026-03-15');
    expect(mockLinear.updateIssueDueDate).not.toHaveBeenCalled();

    // Now Ctrl+Z correctly undoes Edit 2 back to 2026-03-10
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.due).toBe('2026-03-10');
    expect(mockLinear.updateIssueDueDate).toHaveBeenCalledWith('u-1', '2026-03-10');
  });

  it('forwards LinearAuthExpired error to onAuthError regardless of message wording', async () => {
    const onAuthError = vi.fn();
    const { result } = await renderHook(() => useLinearData(onAuthError));

    mockLinear.updateIssueDueDate.mockRejectedValueOnce(new LinearAuthExpired('Token revoked by Linear'));

    await act(async () => {
      await result.current.reschedule('u-1', '2026-03-10');
    });

    expect(onAuthError).toHaveBeenCalled();
    expect(toastMocks.toastError).toHaveBeenCalledWith('Linear session expired. Reconnecting...');
  });

  it('guards against project switch mid-flight in mutateTaskField', async () => {
    mockLinear.fetchProjects.mockResolvedValue([
      { id: 'proj-1', name: 'Project Alpha' },
      { id: 'proj-2', name: 'Project Beta' },
    ]);
    const { result } = await renderHook(() => useLinearData());

    let resolveMutation!: () => void;
    mockLinear.updateIssueDueDate.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveMutation = () => {
            resolve();
          };
        }),
    );

    // Reschedule on proj-1 in flight
    let resPromise: Promise<boolean>;
    act(() => {
      resPromise = result.current.reschedule('u-1', '2026-03-10');
    });

    // Switch to proj-2
    await act(async () => {
      await Promise.resolve();
      result.current.selectProject('proj-2');
    });

    // Mutation finishes
    let res = true;
    await act(async () => {
      resolveMutation();
      res = await resPromise;
    });

    // Discarded because project switched mid-flight
    expect(res).toBe(false);
  });

  it('skips silentRefresh state update when undo is in flight', async () => {
    const { result } = await renderHook(() => useLinearData());

    await act(async () => {
      await result.current.reschedule('u-1', '2026-03-10');
    });

    let resolveUndo!: () => void;
    mockLinear.updateIssueDueDate.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveUndo = () => {
            resolve();
          };
        }),
    );

    // Start undo in flight
    let undoPromise: Promise<boolean>;
    act(() => {
      undoPromise = result.current.undo();
    });

    // While undo is in flight, mock fetchIssues returning stale data from server
    mockLinear.fetchIssues.mockResolvedValueOnce({
      tasks: [makeTask({ id: 'ENG-1', uuid: 'u-1', due: '2026-03-10' })],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    // While undo is in flight, trigger silentRefresh via visibilitychange
    expect(visibilityListener).not.toBeNull();
    mockLinear.fetchIssues.mockClear();
    await act(async () => {
      await Promise.resolve();
      visibilityListener?.();
    });

    // silentRefresh bailed out early because pendingMutations > 0
    expect(mockLinear.fetchIssues).not.toHaveBeenCalled();

    // Complete undo
    await act(async () => {
      resolveUndo();
      await undoPromise;
    });

    // State correctly reflects the undone revert (2026-03-05)
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.due).toBe('2026-03-05');
  });

  it('exposes projectStartDate and externalProjects from loadIssues and silentRefresh', async () => {
    mockLinear.fetchIssues.mockReset();
    const extProjectsInitial = [
      {
        id: 'proj-ext-1',
        name: 'Controls',
        startDate: '2026-02-15',
        targetDate: '2026-03-25',
        milestones: [{ id: 'ms-ext-1', name: 'PLC Ready', targetDate: '2026-03-10' }],
      },
    ];
    mockLinear.fetchIssues.mockResolvedValueOnce({
      tasks: [makeTask({ id: 'ENG-1', uuid: 'u-1', projectId: 'proj-1', projectName: 'Project Alpha' })],
      unscheduledTasks: [],
      externalTasks: [
        makeTask({
          id: 'CTRL-1',
          uuid: 'u-ext-1',
          isExternal: true,
          projectId: 'proj-ext-1',
          projectName: 'Controls',
          blocks: ['ENG-1'],
        }),
      ],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      projectStartDate: '2026-02-01',
      projectTargetDate: '2026-04-01',
      milestones: [],
      externalProjects: extProjectsInitial,
    });

    const { result } = await renderHook(() => useLinearData());

    expect(result.current.projectStartDate).toBe('2026-02-01');
    expect(result.current.projectTargetDate).toBe('2026-04-01');
    expect(result.current.externalProjects).toEqual(extProjectsInitial);

    // silentRefresh via visibilitychange updates projectStartDate and externalProjects
    const extProjectsRefreshed = [
      {
        id: 'proj-ext-1',
        name: 'Controls',
        startDate: '2026-02-20',
        targetDate: '2026-03-30',
        milestones: [],
      },
    ];
    mockLinear.fetchIssues.mockResolvedValueOnce({
      tasks: [makeTask({ id: 'ENG-1', uuid: 'u-1', projectId: 'proj-1', projectName: 'Project Alpha' })],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      projectStartDate: '2026-02-10',
      projectTargetDate: '2026-04-15',
      milestones: [],
      externalProjects: extProjectsRefreshed,
    });

    await act(async () => {
      await Promise.resolve();
      visibilityListener?.();
    });

    expect(result.current.projectStartDate).toBe('2026-02-10');
    expect(result.current.externalProjects).toEqual(extProjectsRefreshed);
  });

  it('rejects cross-project reorderTask with project toast while keeping sub-issue parent toast for same-project moves', async () => {
    mockLinear.fetchIssues.mockReset();
    mockLinear.fetchIssues.mockResolvedValueOnce({
      tasks: [
        makeTask({ id: 'ENG-1', uuid: 'u-1', projectId: 'proj-1', projectName: 'Project Alpha' }),
        makeTask({
          id: 'ENG-2',
          uuid: 'u-2',
          parentId: 'ENG-1',
          projectId: 'proj-1',
          projectName: 'Project Alpha',
        }),
        makeTask({ id: 'ENG-3', uuid: 'u-3', projectId: 'proj-1', projectName: 'Project Alpha' }),
      ],
      unscheduledTasks: [],
      externalTasks: [
        makeTask({
          id: 'CTRL-1',
          uuid: 'u-ext-1',
          isExternal: true,
          projectId: 'proj-ctrl',
          projectName: 'Controls',
          blocks: ['ENG-1'],
        }),
        makeTask({
          id: 'OPS-1',
          uuid: 'u-ext-2',
          isExternal: true,
          projectId: 'proj-ops',
          projectName: 'Operations',
          blocks: ['ENG-3'],
        }),
      ],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      projectStartDate: null,
      projectTargetDate: null,
      milestones: [],
      externalProjects: [],
    });

    const { result } = await renderHook(() => useLinearData());

    // Cross-project: local task -> external task
    act(() => {
      result.current.reorderTask('u-1', 'u-ext-1', false);
    });
    expect(toastMocks.toast).toHaveBeenCalledWith('Issues can only be reordered within their project');

    // Cross-project: external task -> different external project task
    toastMocks.toast.mockClear();
    act(() => {
      result.current.reorderTask('u-ext-1', 'u-ext-2', true);
    });
    expect(toastMocks.toast).toHaveBeenCalledWith('Issues can only be reordered within their project');

    // Same-project hierarchy violation: sub-issue ENG-2 dragged next to top-level ENG-3
    toastMocks.toast.mockClear();
    act(() => {
      result.current.reorderTask('u-2', 'u-3', false);
    });
    expect(toastMocks.toast).toHaveBeenCalledWith('Sub-issues can only be reordered within their parent');
  });

  it('rejects transitive cycle in createRelation (ENG-1 -> ENG-2 -> ENG-3, attempting ENG-3 -> ENG-1)', async () => {
    mockLinear.fetchIssues.mockResolvedValueOnce({
      tasks: [
        makeTask({ id: 'ENG-1', uuid: 'u-1', blocks: ['ENG-2'], blockedBy: [] }),
        makeTask({ id: 'ENG-2', uuid: 'u-2', blocks: ['ENG-3'], blockedBy: ['ENG-1'] }),
        makeTask({ id: 'ENG-3', uuid: 'u-3', blocks: [], blockedBy: ['ENG-2'] }),
      ],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData());

    await act(async () => {
      await result.current.createRelation('ENG-3', 'ENG-1');
    });

    expect(mockLinear.createIssueRelation).not.toHaveBeenCalled();
    expect(toastMocks.toastError).toHaveBeenCalledWith(expect.stringContaining('Cannot create circular dependency'));
    expect(result.current.tasks.find((t) => t.id === 'ENG-3')?.blocks).toEqual([]);
  });

  it('prunes newly unlinked external ghost tasks on createRelation undo', async () => {
    mockLinear.fetchIssues.mockResolvedValueOnce({
      tasks: [makeTask({ id: 'ENG-1', uuid: 'u-1', blocks: [], blockedBy: [] })],
      unscheduledTasks: [],
      externalTasks: [
        makeTask({
          id: 'CTRL-1',
          uuid: 'u-ext-1',
          isExternal: true,
          projectId: 'proj-ctrl',
          projectName: 'Controls',
          blocks: [],
          blockedBy: [],
        }),
      ],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData());

    await act(async () => {
      await result.current.createRelation('CTRL-1', 'ENG-1');
    });

    expect(result.current.externalTasks.find((t) => t.id === 'CTRL-1')?.blocks).toContain('ENG-1');

    // Undo should remove the edge and prune CTRL-1 because it has no remaining local links
    await act(async () => {
      await result.current.undo();
    });

    expect(mockLinear.removeIssueRelation).toHaveBeenCalledWith('u-ext-1', 'u-1');
    expect(result.current.externalTasks.some((t) => t.id === 'CTRL-1')).toBe(false);
    expect(result.current.tasks.find((t) => t.id === 'ENG-1')?.blockedBy).toEqual([]);
  });

  it('restores pruned external ghost task via rollbackRevert when createRelation undo persist fails', async () => {
    mockLinear.fetchIssues.mockResolvedValueOnce({
      tasks: [makeTask({ id: 'ENG-1', uuid: 'u-1', blocks: [], blockedBy: [] })],
      unscheduledTasks: [],
      externalTasks: [
        makeTask({
          id: 'CTRL-2',
          uuid: 'u-ext-2',
          isExternal: true,
          projectId: 'proj-ctrl',
          projectName: 'Controls',
          blocks: [],
          blockedBy: [],
        }),
      ],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData());

    await act(async () => {
      await result.current.createRelation('CTRL-2', 'ENG-1');
    });
    mockLinear.removeIssueRelation.mockRejectedValueOnce(new Error('API 500'));

    let undone = true;
    await act(async () => {
      undone = await result.current.undo();
    });

    expect(undone).toBe(false);
    expect(result.current.externalTasks.find((t) => t.id === 'CTRL-2')?.blocks).toContain('ENG-1');
    expect(result.current.tasks.find((t) => t.id === 'ENG-1')?.blockedBy).toContain('CTRL-2');
  });

  it('appends (cross-project rows hidden) to createRelation toast when showExternal is false', async () => {
    mockLinear.fetchIssues.mockResolvedValueOnce({
      tasks: [makeTask({ id: 'ENG-1', uuid: 'u-1', blocks: [], blockedBy: [] })],
      unscheduledTasks: [],
      externalTasks: [
        makeTask({
          id: 'CTRL-1',
          uuid: 'u-ext-1',
          isExternal: true,
          projectId: 'proj-ctrl',
          projectName: 'Controls',
          blocks: [],
          blockedBy: [],
        }),
      ],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData());

    act(() => {
      result.current.setShowExternal(false);
    });
    toastMocks.clear();

    await act(async () => {
      await result.current.createRelation('CTRL-1', 'ENG-1');
    });

    const toastItem = toastMocks.toasts.find((t) => t.type === 'success');
    expect(toastItem?.message).toBe('CTRL-1 now blocks ENG-1 (cross-project rows hidden)');
    expect(toastItem?.action?.label).toBe('Undo');
  });

  it('handles rapid removeRelation calls using live tasksRef without stale closure loss', async () => {
    mockLinear.fetchIssues.mockResolvedValueOnce({
      tasks: [
        makeTask({ id: 'ENG-1', uuid: 'u-1', blocks: ['ENG-2', 'ENG-3'], blockedBy: [] }),
        makeTask({ id: 'ENG-2', uuid: 'u-2', blocks: [], blockedBy: ['ENG-1'] }),
        makeTask({ id: 'ENG-3', uuid: 'u-3', blocks: [], blockedBy: ['ENG-1'] }),
      ],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData());
    const initialRemoveRelation = result.current.removeRelation;

    await act(async () => {
      await Promise.all([initialRemoveRelation('ENG-1', 'ENG-2'), initialRemoveRelation('ENG-1', 'ENG-3')]);
    });

    expect(result.current.tasks.find((t) => t.id === 'ENG-1')?.blocks).toEqual([]);
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')?.blockedBy).toEqual([]);
    expect(result.current.tasks.find((t) => t.id === 'ENG-3')?.blockedBy).toEqual([]);
  });

  it('createRelationsByIdentifiers skips lookup for known IDs, resolves unloaded cross-project IDs, handles partial failure, pushes one batch UndoCommand, and supports hidden external notice', async () => {
    const extScheduled = makeTask({
      id: 'CTRL-1',
      uuid: 'u-ext-1',
      title: 'Controls task',
      isExternal: true,
      projectId: 'proj-ctrl',
      projectName: 'Controls',
      blocks: [],
      blockedBy: [],
    });
    const extUnscheduled = makeTask({
      id: 'OPS-1',
      uuid: 'u-ext-2',
      title: 'Ops unscheduled',
      isExternal: true,
      isUnscheduledExternal: true,
      projectId: 'proj-ops',
      projectName: 'Ops',
      blocks: [],
      blockedBy: [],
    });
    const extFailing = makeTask({
      id: 'FAIL-1',
      uuid: 'u-ext-fail',
      title: 'Failing ext',
      isExternal: true,
      projectId: 'proj-fail',
      projectName: 'FailProj',
      blocks: [],
      blockedBy: [],
    });

    mockLinear.fetchIssueByIdentifier.mockImplementation((id: string) => {
      if (id === 'CTRL-1') {
        return Promise.resolve({
          task: extScheduled,
          projectSummary: { id: 'proj-ctrl', name: 'Controls', startDate: null, targetDate: null, milestones: [] },
        });
      }
      if (id === 'OPS-1') {
        return Promise.resolve({
          task: extUnscheduled,
          projectSummary: { id: 'proj-ops', name: 'Ops', startDate: null, targetDate: null, milestones: [] },
        });
      }
      if (id === 'FAIL-1') {
        return Promise.resolve({
          task: extFailing,
          projectSummary: { id: 'proj-fail', name: 'FailProj', startDate: null, targetDate: null, milestones: [] },
        });
      }
      return Promise.reject(new Error(`Issue ${id} not found`));
    });

    mockLinear.createIssueRelation.mockImplementation((sourceUuid: string, targetUuid: string) => {
      if (sourceUuid === 'u-ext-fail' || targetUuid === 'u-ext-fail') {
        return Promise.reject(new Error('Linear API 500'));
      }
      return Promise.resolve(undefined);
    });

    const { result } = await renderHook(() => useLinearData());

    // Hide external rows to verify toast suffix
    act(() => {
      result.current.setShowExternal(false);
    });
    toastMocks.clear();

    let batchResult!: { added: string[]; failed: Array<{ id: string; reason: string }> };
    await act(async () => {
      batchResult = await result.current.createRelationsByIdentifiers('ENG-1', 'blockedBy', [
        ' eng-2 ',
        'ENG-2', // case-insensitive duplicate
        'ENG-1', // self-link
        'ctrl-1',
        'OPS-1',
        'FAIL-1',
        'MISSING-9',
      ]);
    });

    // Known ENG-2 skipped fetchIssueByIdentifier; self-link ENG-1 skipped fetchIssueByIdentifier
    expect(mockLinear.fetchIssueByIdentifier).toHaveBeenCalledTimes(4);
    expect(mockLinear.fetchIssueByIdentifier).not.toHaveBeenCalledWith('ENG-2', expect.anything());
    expect(mockLinear.fetchIssueByIdentifier).not.toHaveBeenCalledWith('ENG-1', expect.anything());

    expect(batchResult.added).toEqual(['ENG-2', 'CTRL-1', 'OPS-1']);
    expect(batchResult.failed).toEqual([
      { id: 'ENG-1', reason: 'Cannot link an issue to itself' },
      { id: 'MISSING-9', reason: 'Issue MISSING-9 not found' },
      { id: 'FAIL-1', reason: 'Linear API 500' },
    ]);

    // Succeeded links exist; FAIL-1 was reverted and pruned from externalTasks
    expect(result.current.tasks.find((t) => t.id === 'ENG-1')?.blockedBy).toEqual(['ENG-2', 'CTRL-1', 'OPS-1']);
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')?.blocks).toEqual(['ENG-1']);
    expect(result.current.externalTasks.some((t) => t.id === 'CTRL-1')).toBe(true);
    expect(result.current.externalUnscheduledTasks.some((t) => t.id === 'OPS-1')).toBe(true);
    expect(result.current.externalTasks.some((t) => t.id === 'FAIL-1')).toBe(false);
    expect(result.current.externalProjects.map((p) => p.id)).toEqual(['proj-ctrl', 'proj-fail', 'proj-ops']);

    // Single toast with Undo and cross-project hidden notice
    const successToast = toastMocks.toasts.find((t) => t.type === 'success');
    expect(successToast?.message).toBe('Added 3 dependencies to ENG-1 (cross-project rows hidden)');
    expect(successToast?.action?.label).toBe('Undo');

    // Single UndoCommand reverts all 3 succeeded links and prunes newly added external ghost rows
    mockLinear.removeIssueRelation.mockClear();
    await act(async () => {
      await result.current.undo();
    });

    expect(mockLinear.removeIssueRelation).toHaveBeenCalledTimes(3);
    expect(mockLinear.removeIssueRelation).toHaveBeenCalledWith('u-2', 'u-1');
    expect(mockLinear.removeIssueRelation).toHaveBeenCalledWith('u-ext-1', 'u-1');
    expect(mockLinear.removeIssueRelation).toHaveBeenCalledWith('u-ext-2', 'u-1');
    expect(result.current.tasks.find((t) => t.id === 'ENG-1')?.blockedBy).toEqual([]);
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')?.blocks).toEqual([]);
    expect(result.current.externalTasks).toEqual([]);
    expect(result.current.externalUnscheduledTasks).toEqual([]);
  });

  it('createRelationsByIdentifiers handles LinearAuthExpired in lookup and persist via onAuthError', async () => {
    const onAuthError = vi.fn();
    mockLinear.fetchIssueByIdentifier.mockRejectedValueOnce(new LinearAuthExpired());

    const { result } = await renderHook(() => useLinearData(onAuthError));

    await act(async () => {
      await result.current.createRelationsByIdentifiers('ENG-1', 'blocks', ['EXT-1']);
    });

    expect(onAuthError).toHaveBeenCalledTimes(1);
    expect(toastMocks.toastError).toHaveBeenCalledWith('Linear session expired. Reconnecting...');

    // Also test LinearAuthExpired during createIssueRelation
    onAuthError.mockClear();
    toastMocks.clear();
    mockLinear.createIssueRelation.mockRejectedValueOnce(new LinearAuthExpired('Linear token invalidated'));

    let res2!: { added: string[]; failed: Array<{ id: string; reason: string }> };
    await act(async () => {
      res2 = await result.current.createRelationsByIdentifiers('ENG-1', 'blocks', ['ENG-2']);
    });

    expect(onAuthError).toHaveBeenCalledTimes(1);
    expect(toastMocks.toastError).toHaveBeenCalledWith('Linear session expired. Reconnecting...');
    expect(res2.added).toEqual([]);
    expect(res2.failed).toEqual([{ id: 'ENG-2', reason: 'Linear token invalidated' }]);
    expect(result.current.tasks.find((t) => t.id === 'ENG-1')?.blocks).toEqual([]);
  });

  it('createRelationsByIdentifiers enforces 20-ID cap, rejects transitive cycles, and restores pruned tasks on batch undo rollbackRevert', async () => {
    mockLinear.fetchIssues.mockResolvedValueOnce({
      tasks: [
        makeTask({ id: 'ENG-1', uuid: 'u-1', blocks: ['ENG-2'], blockedBy: [] }),
        makeTask({ id: 'ENG-2', uuid: 'u-2', blocks: [], blockedBy: ['ENG-1'] }),
      ],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const extTask = makeTask({
      id: 'EXT-1',
      uuid: 'u-ext-1',
      isExternal: true,
      projectId: 'proj-ext',
      projectName: 'External',
      blocks: [],
      blockedBy: [],
    });

    mockLinear.fetchIssueByIdentifier.mockImplementation((id: string) => {
      if (id === 'EXT-1') {
        return Promise.resolve({ task: extTask, projectSummary: null });
      }
      return Promise.reject(new Error(`Issue ${id} not found`));
    });

    const { result } = await renderHook(() => useLinearData());

    // 25 identifiers: only first 20 processed; ENG-1 is a cycle when ENG-2 blocks ENG-1
    const manyIds = ['ENG-1', 'EXT-1', ...Array.from({ length: 23 }, (_, i) => `EXTRA-${i + 1}`)];
    let res!: { added: string[]; failed: Array<{ id: string; reason: string }> };
    await act(async () => {
      res = await result.current.createRelationsByIdentifiers('ENG-2', 'blocks', manyIds);
    });

    // Only 19 unloaded IDs fetched (ENG-1 was known, + 19 unloaded = 20 total processed)
    expect(mockLinear.fetchIssueByIdentifier).toHaveBeenCalledTimes(19);
    expect(res.added).toEqual(['EXT-1']);
    expect(res.failed.find((f) => f.id === 'ENG-1')?.reason).toBe('Would create a circular dependency');
    expect(result.current.externalTasks.some((t) => t.id === 'EXT-1')).toBe(true);

    // Undo fails -> rollbackRevert restores EXT-1 and its link
    mockLinear.removeIssueRelation.mockRejectedValueOnce(new Error('Undo failed'));
    let undone = true;
    await act(async () => {
      undone = await result.current.undo();
    });

    expect(undone).toBe(false);
    expect(result.current.externalTasks.find((t) => t.id === 'EXT-1')?.blockedBy).toContain('ENG-2');
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')?.blocks).toContain('EXT-1');
  });
});

describe('useLinearData initiatives, lazy loading, and project/initiative mutations', () => {
  beforeEach(() => {
    setupDom();
    toastMocks.clear();
    vi.clearAllMocks();

    mockLinear.fetchInitiatives.mockResolvedValue([
      {
        id: 'init-root',
        slugId: 'I-7',
        name: 'BC15 Gen 1',
        description: '',
        content: '**GanttSmart Schedule**\nstart: 2026-01-15',
        url: 'https://linear.app/init/I-7',
        status: 'Active',
        statusType: 'started',
        health: 'onTrack',
        priorityVal: 1,
        priority: 'Urgent',
        ownerName: 'Alice',
        ownerId: 'user-1',
        startDate: '2026-01-15',
        targetDate: '2028-12-31',
        targetDateResolution: 'year',
        parentInitiativeId: null,
      },
      {
        id: 'init-sub',
        slugId: 'I-13',
        name: 'Ops Software',
        description: '',
        content: '',
        url: 'https://linear.app/init/I-13',
        status: 'Planned',
        statusType: 'unstarted',
        health: null,
        priorityVal: 2,
        priority: 'High',
        ownerName: 'Bob',
        ownerId: 'user-2',
        startDate: null,
        targetDate: null,
        targetDateResolution: null,
        parentInitiativeId: 'init-root',
      },
    ]);
    mockLinear.fetchProjectDirectory.mockResolvedValue([
      {
        id: 'proj-ops',
        name: 'Ops MVP',
        description: '',
        url: 'https://linear.app/proj/ops',
        startDate: '2026-03-01',
        startDateResolution: null,
        targetDate: '2026-09-30',
        targetDateResolution: 'quarter',
        status: 'Planned',
        statusId: 'ps-1',
        statusType: 'unstarted',
        priorityVal: 2,
        priority: 'High',
        leadName: 'Bob',
        leadId: 'user-2',
        initiativeIds: ['init-root'],
        milestones: [],
      },
    ]);
    mockLinear.fetchProjectStatuses.mockResolvedValue([
      { id: 'ps-1', name: 'Planned', type: 'planned', position: 0 },
      { id: 'ps-2', name: 'In Progress', type: 'started', position: 1 },
    ]);
    mockLinear.fetchProjectMilestonesBatch.mockResolvedValue(new Map());
    mockLinear.fetchEntityExternalLinks.mockResolvedValue({ url: null, externalLinks: [] });
    mockLinear.fetchWorkflowStates.mockResolvedValue(mockWorkflowStates);
    mockLinear.fetchIssues.mockResolvedValue({
      tasks: [makeTask({ id: 'OPS-1', uuid: 'u-ops-1', title: 'Telemetry', projectId: 'proj-ops' })],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Ops MVP',
      milestones: [],
    });
    mockLinear.updateProjectSchedule.mockResolvedValue(undefined);
    mockLinear.updateProjectStatus.mockResolvedValue(undefined);
    mockLinear.updateProjectLead.mockResolvedValue(undefined);
    mockLinear.updateProjectTitle.mockResolvedValue(undefined);
    mockLinear.updateInitiativeSchedule.mockResolvedValue(undefined);
    mockLinear.updateInitiativeTitle.mockResolvedValue(undefined);
    mockLinear.updateInitiativeStatus.mockResolvedValue(undefined);
    mockLinear.updateInitiativeOwner.mockResolvedValue(undefined);
  });

  afterEach(async () => {
    await cleanupHooks();
    teardownDom();
    vi.unstubAllGlobals();
  });

  it('opens an initiative with collapsed children (zero upfront issue fetches) and lazy-loads issues on project expand', async () => {
    const { result } = await renderHook(() => useLinearData(undefined, { kind: 'initiative', value: 'init-root' }));

    expect(result.current.activeScope).toEqual({ kind: 'initiative', id: 'init-root' });
    expect(mockLinear.fetchIssues).not.toHaveBeenCalled();
    expect(result.current.rows.map((r) => [r.kind, r.rowKey, r.isExpanded, Boolean(r.isUnscheduled)])).toEqual([
      ['initiative', 'init:init-sub', false, true],
      ['project', 'proj:proj-ops', false, false],
    ]);

    await act(async () => {
      await Promise.resolve();
      result.current.toggleExpanded('proj:proj-ops');
    });

    expect(mockLinear.fetchIssues).toHaveBeenCalledWith('proj-ops');
    expect(result.current.rows.map((r) => r.rowKey)).toEqual(['init:init-sub', 'proj:proj-ops', 'proj:proj-ops/OPS-1']);
  });

  it('edits project and initiative schedules, clears date resolution, and restores prior resolution on Undo', async () => {
    const { result } = await renderHook(() => useLinearData(undefined, { kind: 'initiative', value: 'init-root' }));

    const projRow = result.current.rows.find((r) => r.kind === 'project');
    expect(projRow).toBeDefined();
    if (!projRow) return;
    await act(async () => {
      await result.current.rescheduleNode(projRow, '2026-11-15');
    });

    expect(mockLinear.updateProjectSchedule).toHaveBeenCalledWith('proj-ops', {
      targetDate: '2026-11-15',
      targetDateResolution: null,
    });
    expect(result.current.projectsById.get('proj-ops')?.targetDate).toBe('2026-11-15');
    expect(result.current.projectsById.get('proj-ops')?.targetDateResolution).toBeNull();

    await act(async () => {
      await result.current.undo();
    });

    expect(mockLinear.updateProjectSchedule).toHaveBeenCalledWith('proj-ops', {
      targetDate: '2026-09-30',
      targetDateResolution: 'quarter',
    });
    expect(result.current.projectsById.get('proj-ops')?.targetDateResolution).toBe('quarter');

    // Also test initiative rename & undo
    await act(async () => {
      await result.current.renameInitiative('init-sub', 'Ops Software v2');
    });
    expect(mockLinear.updateInitiativeTitle).toHaveBeenCalledWith('init-sub', 'Ops Software v2');
    expect(result.current.initiativesById.get('init-sub')?.name).toBe('Ops Software v2');

    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.initiativesById.get('init-sub')?.name).toBe('Ops Software');
  });

  it('supports rescheduleNodeStart, rescheduleNodeRange, validation, and initiative rescheduleNode with Undo', async () => {
    const { result } = await renderHook(() => useLinearData(undefined, { kind: 'initiative', value: 'init-root' }));

    const projRow = result.current.rows.find((r) => r.kind === 'project');
    expect(projRow).toBeDefined();
    if (!projRow) return;
    // Rejects start date after target date
    let ok = true;
    await act(async () => {
      ok = await result.current.rescheduleNodeStart(projRow, '2027-01-01');
    });
    expect(ok).toBe(false);
    expect(toastMocks.toastError).toHaveBeenCalledWith('Start date cannot be after target date');
    expect(mockLinear.updateProjectSchedule).not.toHaveBeenCalled();

    // rescheduleNodeStart on project + Undo
    await act(async () => {
      ok = await result.current.rescheduleNodeStart(projRow, '2026-02-15');
    });
    expect(ok).toBe(true);
    expect(mockLinear.updateProjectSchedule).toHaveBeenCalledWith('proj-ops', {
      startDate: '2026-02-15',
      startDateResolution: null,
    });
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.projectsById.get('proj-ops')?.startDate).toBe('2026-03-01');

    // rescheduleNodeRange on project + Undo
    await act(async () => {
      ok = await result.current.rescheduleNodeRange(projRow, '2026-10-30', '2026-04-01');
    });
    expect(ok).toBe(true);
    expect(mockLinear.updateProjectSchedule).toHaveBeenCalledWith('proj-ops', {
      startDate: '2026-04-01',
      startDateResolution: null,
      targetDate: '2026-10-30',
      targetDateResolution: null,
    });
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.projectsById.get('proj-ops')?.targetDateResolution).toBe('quarter');

    // rescheduleNode, rescheduleNodeStart, and rescheduleNodeRange on initiative
    const initNode = { kind: 'initiative' as const, uuid: 'init-root' };
    await act(async () => {
      ok = await result.current.rescheduleNode(initNode, '2029-06-30');
    });
    expect(ok).toBe(true);
    expect(mockLinear.updateInitiativeSchedule).toHaveBeenCalledWith('init-root', {
      targetDate: '2029-06-30',
      targetDateResolution: null,
    });
    await act(async () => {
      await result.current.undo();
    });
    expect(mockLinear.updateInitiativeSchedule).toHaveBeenCalledWith('init-root', {
      targetDate: '2028-12-31',
      targetDateResolution: 'year',
    });

    await act(async () => {
      ok = await result.current.rescheduleNodeStart(initNode, '2026-01-01');
    });
    expect(ok).toBe(true);
    expect(mockLinear.updateInitiativeSchedule).toHaveBeenCalledWith('init-root', {
      startDate: '2026-01-01',
    });

    await act(async () => {
      ok = await result.current.rescheduleNodeRange(initNode, '2029-01-31', '2026-02-01');
    });
    expect(ok).toBe(true);
    expect(mockLinear.updateInitiativeSchedule).toHaveBeenCalledWith('init-root', {
      startDate: '2026-02-01',
      targetDate: '2029-01-31',
      targetDateResolution: null,
    });
  });

  it('mutates project and initiative status, lead/owner, and name with Undo', async () => {
    const { result } = await renderHook(() => useLinearData(undefined, { kind: 'initiative', value: 'init-root' }));

    // Project status
    await act(async () => {
      await result.current.setProjectStatus('proj-ops', {
        id: 'ps-2',
        name: 'In Progress',
        type: 'started',
        position: 1,
      });
    });
    expect(mockLinear.updateProjectStatus).toHaveBeenCalledWith('proj-ops', 'ps-2');
    expect(result.current.projectsById.get('proj-ops')?.status).toBe('In Progress');
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.projectsById.get('proj-ops')?.status).toBe('Planned');

    // Project lead
    await act(async () => {
      await result.current.setProjectLead('proj-ops', { id: 'user-1', name: 'Alice', displayName: 'Alice' });
    });
    expect(mockLinear.updateProjectLead).toHaveBeenCalledWith('proj-ops', 'user-1');
    expect(result.current.projectsById.get('proj-ops')?.leadName).toBe('Alice');
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.projectsById.get('proj-ops')?.leadId).toBe('user-2');

    // Rename project
    await act(async () => {
      await result.current.renameProject('proj-ops', 'Ops MVP v2');
    });
    expect(mockLinear.updateProjectTitle).toHaveBeenCalledWith('proj-ops', 'Ops MVP v2');
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.projectsById.get('proj-ops')?.name).toBe('Ops MVP');

    // Initiative status & owner
    await act(async () => {
      await result.current.setInitiativeStatus('init-sub', 'Completed');
    });
    expect(mockLinear.updateInitiativeStatus).toHaveBeenCalledWith('init-sub', 'Completed');
    expect(result.current.initiativesById.get('init-sub')?.statusType).toBe('completed');
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.initiativesById.get('init-sub')?.status).toBe('Planned');

    await act(async () => {
      await result.current.setInitiativeOwner('init-sub', { id: 'user-1', name: 'Alice', displayName: 'Alice' });
    });
    expect(mockLinear.updateInitiativeOwner).toHaveBeenCalledWith('init-sub', 'user-1');
    expect(result.current.initiativesById.get('init-sub')?.ownerName).toBe('Alice');
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.initiativesById.get('init-sub')?.ownerId).toBe('user-2');
  });

  it('batches loadAllScopeProjects, short-circuits on auth expiry, and stops on scope switch', async () => {
    const manyProjects = Array.from({ length: 6 }, (_, i) => ({
      id: `proj-${i + 1}`,
      name: `Project ${i + 1}`,
      description: '',
      url: '',
      startDate: '2026-03-01',
      startDateResolution: null,
      targetDate: '2026-06-30',
      targetDateResolution: null,
      status: 'Planned',
      statusId: 'ps-1',
      statusType: 'unstarted' as const,
      priorityVal: 0,
      priority: 'None' as const,
      leadName: 'Bob',
      leadId: 'user-2',
      initiativeIds: ['init-root'],
      milestones: [],
    }));
    mockLinear.fetchProjectDirectory.mockResolvedValue(manyProjects);

    const onAuthError = vi.fn();
    const { result } = await renderHook(() => useLinearData(onAuthError, { kind: 'initiative', value: 'init-root' }));
    expect(result.current.unloadedProjectIds).toHaveLength(6);

    // Chunk 1 succeeds (4 projects), chunk 2 project fails with LinearAuthExpired -> stops & calls onAuthError once
    let calls = 0;
    mockLinear.fetchIssues.mockImplementation((pid: string) => {
      calls++;
      if (calls === 5) return Promise.reject(new LinearAuthExpired());
      return Promise.resolve({
        tasks: [makeTask({ id: `${pid}-1`, uuid: `u-${pid}-1`, projectId: pid })],
        unscheduledTasks: [],
        externalTasks: [],
        externalUnscheduledTasks: [],
        projectName: pid,
        milestones: [],
      });
    });

    await act(async () => {
      await result.current.loadAllScopeProjects();
    });
    expect(onAuthError).toHaveBeenCalledTimes(1);
    expect(result.current.loadingAllProjects).toBe(false);
    expect(mockLinear.fetchIssues).toHaveBeenCalledTimes(6); // only 2 chunks attempted (4 + 2), no further chunks

    // Scope switch during chunk 1 cancels remaining chunks
    mockLinear.fetchIssues.mockClear();
    let resolveFirstChunk!: () => void;
    mockLinear.fetchIssues.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirstChunk = () => {
            resolve({
              tasks: [],
              unscheduledTasks: [],
              externalTasks: [],
              externalUnscheduledTasks: [],
              projectName: 'proj-5',
              milestones: [],
            });
          };
        }),
    );

    let batchPromise!: Promise<void>;
    act(() => {
      batchPromise = result.current.loadAllScopeProjects();
    });
    await act(async () => {
      result.current.selectScope({ kind: 'workspace', id: '' });
      resolveFirstChunk();
      await batchPromise;
    });
    expect(result.current.loadingAllProjects).toBe(false);
  });

  it('preserves directory on transient silentRefresh failure, refreshes expanded projects, and skips when pendingMutations > 0', async () => {
    const { result } = await renderHook(() => useLinearData(undefined, { kind: 'initiative', value: 'init-root' }));

    // Expand proj-ops so it is in expandedRowKeys
    await act(async () => {
      await Promise.resolve();
      result.current.toggleExpanded('proj:proj-ops');
    });
    expect(result.current.rows.some((r) => r.id === 'OPS-1')).toBe(true);

    // Trigger silentRefresh while directory endpoints transiently reject -> existing initiatives/projects preserved
    mockLinear.fetchInitiatives.mockRejectedValueOnce(new Error('503 Service Unavailable'));
    mockLinear.fetchProjectDirectory.mockRejectedValueOnce(new Error('503 Service Unavailable'));
    mockLinear.fetchIssues.mockResolvedValueOnce({
      tasks: [makeTask({ id: 'OPS-1', uuid: 'u-ops-1', title: 'Telemetry Refreshed', projectId: 'proj-ops' })],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Ops MVP',
      milestones: [],
    });

    expect(visibilityListener).not.toBeNull();
    await act(async () => {
      visibilityListener?.();
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(result.current.initiativesById.get('init-root')?.name).toBe('BC15 Gen 1');
    expect(result.current.projectsById.get('proj-ops')?.startDate).toBe('2026-03-01');
    expect(result.current.rows.find((r) => r.id === 'OPS-1')?.title).toBe('Telemetry Refreshed');

    // If a mutation is in flight, silentRefresh does not clobber optimistic state
    let resolveUpdate!: () => void;
    mockLinear.updateProjectTitle.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveUpdate = () => {
            resolve();
          };
        }),
    );

    let renamePromise!: Promise<boolean>;
    act(() => {
      renamePromise = result.current.renameProject('proj-ops', 'Optimistic Name');
    });
    await act(async () => {
      visibilityListener?.();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(mockLinear.fetchProjectDirectory).toHaveBeenCalledTimes(2); // only initial + first silentRefresh
    expect(result.current.projectsById.get('proj-ops')?.name).toBe('Optimistic Name');
    await act(async () => {
      resolveUpdate();
      await renamePromise;
    });
  });

  it('reverts shared cache on failed mutation even after switching scopes mid-flight', async () => {
    const { result } = await renderHook(() => useLinearData(undefined, { kind: 'initiative', value: 'init-root' }));

    let rejectMutation!: (err: Error) => void;
    mockLinear.updateProjectTitle.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectMutation = reject;
        }),
    );

    let renamePromise!: Promise<boolean>;
    act(() => {
      renamePromise = result.current.renameProject('proj-ops', 'Broken Name');
    });
    expect(result.current.projectsById.get('proj-ops')?.name).toBe('Broken Name');

    // Switch scope while mutation is in flight
    await act(async () => {
      await Promise.resolve();
      result.current.selectScope({ kind: 'workspace', id: '' });
    });

    // Mutation fails -> shared projectsById cache must still be reverted
    await act(async () => {
      rejectMutation(new Error('Network down'));
      const ok = await renamePromise;
      expect(ok).toBe(false);
    });
    expect(result.current.projectsById.get('proj-ops')?.name).toBe('Ops MVP');
  });

  it('prevents reorderTask across different parents or mixed kinds in initiative scope', async () => {
    mockLinear.fetchProjectDirectory.mockResolvedValue([
      {
        id: 'proj-ops',
        name: 'Ops MVP',
        description: '',
        url: '',
        startDate: '2026-03-01',
        startDateResolution: null,
        targetDate: '2026-09-30',
        targetDateResolution: null,
        status: 'Planned',
        statusId: 'ps-1',
        statusType: 'unstarted',
        priorityVal: 0,
        priority: 'None',
        leadName: 'Bob',
        leadId: 'user-2',
        initiativeIds: ['init-root'],
        milestones: [],
      },
      {
        id: 'proj-sub',
        name: 'Sub Project',
        description: '',
        url: '',
        startDate: '2026-04-01',
        startDateResolution: null,
        targetDate: '2026-08-31',
        targetDateResolution: null,
        status: 'Planned',
        statusId: 'ps-1',
        statusType: 'unstarted',
        priorityVal: 0,
        priority: 'None',
        leadName: 'Bob',
        leadId: 'user-2',
        initiativeIds: ['init-sub'],
        milestones: [],
      },
    ]);
    mockLinear.fetchInitiatives.mockResolvedValue([
      {
        id: 'init-root',
        slugId: 'I-7',
        name: 'BC15 Gen 1',
        description: '',
        content: '',
        url: '',
        status: 'Active',
        statusType: 'started',
        health: 'onTrack',
        priorityVal: 1,
        priority: 'Urgent',
        ownerName: 'Alice',
        ownerId: 'user-1',
        startDate: '2026-01-15',
        targetDate: '2028-12-31',
        targetDateResolution: null,
        parentInitiativeId: null,
      },
      {
        id: 'init-sub',
        slugId: 'I-13',
        name: 'Ops Software',
        description: '',
        content: '',
        url: '',
        status: 'Active',
        statusType: 'started',
        health: null,
        priorityVal: 2,
        priority: 'High',
        ownerName: 'Bob',
        ownerId: 'user-2',
        startDate: '2026-02-01',
        targetDate: '2026-12-31',
        targetDateResolution: null,
        parentInitiativeId: 'init-root',
      },
    ]);

    const { result } = await renderHook(() => useLinearData(undefined, { kind: 'initiative', value: 'init-root' }));
    await act(async () => {
      await Promise.resolve();
      result.current.toggleExpanded('init:init-sub');
    });

    // proj-ops is at depth 0, proj-sub is at depth 1 under init-sub -> blocked
    act(() => {
      result.current.reorderTask('proj-ops', 'proj-sub', true);
    });
    expect(toastMocks.toast).toHaveBeenCalledWith('Rows can only be reordered within the same level');
  });

  it('resolves local task edits after visiting another project that held it as external (and vice versa)', async () => {
    mockLinear.fetchProjectDirectory.mockResolvedValue([
      {
        id: 'proj-a',
        name: 'Project A',
        description: '',
        url: '',
        startDate: '2026-03-01',
        startDateResolution: null,
        targetDate: '2026-06-30',
        targetDateResolution: null,
        status: 'Planned',
        statusId: 'ps-1',
        statusType: 'unstarted',
        priorityVal: 0,
        priority: 'None',
        leadName: 'Bob',
        leadId: 'user-2',
        initiativeIds: [],
        milestones: [],
      },
      {
        id: 'proj-b',
        name: 'Project B',
        description: '',
        url: '',
        startDate: '2026-03-01',
        startDateResolution: null,
        targetDate: '2026-06-30',
        targetDateResolution: null,
        status: 'Planned',
        statusId: 'ps-1',
        statusType: 'unstarted',
        priorityVal: 0,
        priority: 'None',
        leadName: 'Bob',
        leadId: 'user-2',
        initiativeIds: [],
        milestones: [],
      },
    ]);

    const taskBLocal = makeTask({
      id: 'B-1',
      uuid: 'u-b-1',
      due: '2026-03-10',
      projectId: 'proj-b',
      blockedBy: ['A-1'],
    });
    const taskBExt = makeTask({
      id: 'B-1',
      uuid: 'u-b-1',
      due: '2026-03-10',
      projectId: 'proj-b',
      blockedBy: ['A-1'],
      isExternal: true,
    });
    mockLinear.fetchIssues.mockImplementation((pid: string) => {
      if (pid === 'proj-a') {
        return Promise.resolve({
          tasks: [makeTask({ id: 'A-1', uuid: 'u-a-1', due: '2026-03-05', projectId: 'proj-a', blocks: ['B-1'] })],
          unscheduledTasks: [],
          externalTasks: [taskBExt],
          externalUnscheduledTasks: [],
          projectName: 'Project A',
          milestones: [],
          externalProjects: [{ id: 'proj-b', name: 'Project B', startDate: null, targetDate: null, milestones: [] }],
        });
      }
      return Promise.resolve({
        tasks: [taskBLocal],
        unscheduledTasks: [],
        externalTasks: [],
        externalUnscheduledTasks: [],
        projectName: 'Project B',
        milestones: [],
        externalProjects: [],
      });
    });

    const { result } = await renderHook(() => useLinearData(undefined, 'proj-a'));
    // Switch to proj-b (where B-1 is local)
    await act(async () => {
      await Promise.resolve();
      result.current.selectProject('proj-b');
    });

    // externalProjects must reflect proj-b only (empty), not stale proj-a externalProjects
    expect(result.current.externalProjects).toEqual([]);

    // Editing B-1 in proj-b must succeed as a local edit (not blocked by proj-a's externalTasks cache)
    mockLinear.updateIssueDueDate.mockResolvedValueOnce(undefined);
    let ok = false;
    await act(async () => {
      ok = await result.current.reschedule('u-b-1', '2026-03-15');
    });
    expect(ok).toBe(true);
    expect(mockLinear.updateIssueDueDate).toHaveBeenCalledWith('u-b-1', '2026-03-15');

    // Switch back to proj-a (where B-1 is external) -> editing B-1 without unlock must be blocked
    await act(async () => {
      await Promise.resolve();
      result.current.selectProject('proj-a');
    });
    mockLinear.updateIssueDueDate.mockClear();
    await act(async () => {
      ok = await result.current.reschedule('u-b-1', '2026-03-20');
    });
    expect(ok).toBe(false);
    expect(mockLinear.updateIssueDueDate).not.toHaveBeenCalled();
  });

  it('clears projectStartDate and projectTargetDate when cleared in Linear and guards non-silent revalidation against optimistic edits', async () => {
    mockLinear.fetchProjectDirectory.mockResolvedValue([
      {
        id: 'proj-ops',
        name: 'Ops MVP',
        description: '',
        url: '',
        startDate: '2026-03-01',
        startDateResolution: 'month',
        targetDate: '2026-09-30',
        targetDateResolution: 'quarter',
        status: 'Planned',
        statusId: 'ps-1',
        statusType: 'unstarted',
        priorityVal: 0,
        priority: 'None',
        leadName: 'Bob',
        leadId: 'user-2',
        initiativeIds: [],
        milestones: [],
      },
    ]);
    mockLinear.fetchIssues.mockResolvedValueOnce({
      tasks: [makeTask({ id: 'OPS-1', uuid: 'u-ops-1', due: '2026-03-10', projectId: 'proj-ops' })],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Ops MVP',
      projectStartDate: '2026-03-01',
      projectTargetDate: '2026-09-30',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData(undefined, 'proj-ops'));
    expect(result.current.projectStartDate).toBe('2026-03-01');
    expect(result.current.projectTargetDate).toBe('2026-09-30');

    // Manual refresh returns null dates -> clears cached dates
    mockLinear.fetchIssues.mockResolvedValueOnce({
      tasks: [makeTask({ id: 'OPS-1', uuid: 'u-ops-1', due: '2026-03-10', projectId: 'proj-ops' })],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Ops MVP',
      projectStartDate: null,
      projectTargetDate: null,
      milestones: [],
    });
    await act(async () => {
      result.current.refresh();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(result.current.projectStartDate).toBeNull();
    expect(result.current.projectTargetDate).toBeNull();

    // Background revalidation in flight when user edits -> optimistic edit is preserved
    let resolveReval!: (v: unknown) => void;
    mockLinear.fetchIssues.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveReval = resolve;
        }),
    );
    act(() => {
      result.current.selectProject('proj-ops');
    });
    mockLinear.updateIssueDueDate.mockResolvedValueOnce(undefined);
    await act(async () => {
      await result.current.reschedule('u-ops-1', '2026-04-01');
    });
    await act(async () => {
      resolveReval({
        tasks: [makeTask({ id: 'OPS-1', uuid: 'u-ops-1', due: '2026-03-10', projectId: 'proj-ops' })],
        unscheduledTasks: [],
        externalTasks: [],
        externalUnscheduledTasks: [],
        projectName: 'Ops MVP',
        milestones: [],
      });
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-ops-1')?.due).toBe('2026-04-01');
  });

  it('joins silentRefresh onto an in-flight user load without discarding it or toggling loadingProjectIds/workflowStates', async () => {
    let resolveFetch!: (v: unknown) => void;
    mockLinear.fetchIssues.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const { result } = await renderHook(() => useLinearData(undefined, { kind: 'initiative', value: 'init-root' }));
    mockLinear.fetchWorkflowStates.mockClear();

    // User expands proj-ops -> starts fetch
    act(() => {
      result.current.toggleExpanded('proj:proj-ops');
    });
    expect(result.current.rows.find((r) => r.rowKey === 'proj:proj-ops')?.isLoadingChildren).toBe(true);

    // Silent poll triggers while user fetch is still in flight -> joins instead of issuing a second fetchIssues
    await act(async () => {
      await Promise.resolve();
      visibilityListener?.();
    });
    expect(mockLinear.fetchIssues).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFetch({
        tasks: [makeTask({ id: 'OPS-1', uuid: 'u-ops-1', projectId: 'proj-ops' })],
        unscheduledTasks: [],
        externalTasks: [],
        externalUnscheduledTasks: [],
        projectName: 'Ops MVP',
        milestones: [],
      });
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(result.current.rows.find((r) => r.rowKey === 'proj:proj-ops')?.isLoadingChildren).toBe(false);
    expect(result.current.rows.some((r) => r.id === 'OPS-1')).toBe(true);
    expect(mockLinear.fetchWorkflowStates).toHaveBeenCalledTimes(1);

    // Subsequent silent poll does NOT flip isLoadingChildren or re-fetch cached workflowStates
    mockLinear.fetchWorkflowStates.mockClear();
    let resolvePoll!: (v: unknown) => void;
    mockLinear.fetchIssues.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePoll = resolve;
        }),
    );
    await act(async () => {
      await Promise.resolve();
      visibilityListener?.();
    });
    expect(result.current.rows.find((r) => r.rowKey === 'proj:proj-ops')?.isLoadingChildren).toBe(false);
    await act(async () => {
      resolvePoll({
        tasks: [makeTask({ id: 'OPS-1', uuid: 'u-ops-1', projectId: 'proj-ops' })],
        unscheduledTasks: [],
        externalTasks: [],
        externalUnscheduledTasks: [],
        projectName: 'Ops MVP',
        milestones: [],
      });
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(mockLinear.fetchWorkflowStates).not.toHaveBeenCalled();
  });

  it('supports multi-parent project rowKey reordering, orphan sub-issue reordering, and drop-on-sub-issue in initiative scope', async () => {
    mockLinear.fetchInitiatives.mockResolvedValue([
      {
        id: 'init-alpha',
        slugId: 'I-1',
        name: 'Alpha',
        description: '',
        content: '',
        url: '',
        status: 'Active',
        statusType: 'started',
        health: null,
        priorityVal: 0,
        priority: 'None',
        ownerName: 'Alice',
        ownerId: 'user-1',
        startDate: '2026-01-01',
        targetDate: '2026-12-31',
        targetDateResolution: null,
        parentInitiativeId: null,
      },
      {
        id: 'init-beta',
        slugId: 'I-2',
        name: 'Beta',
        description: '',
        content: '',
        url: '',
        status: 'Active',
        statusType: 'started',
        health: null,
        priorityVal: 0,
        priority: 'None',
        ownerName: 'Alice',
        ownerId: 'user-1',
        startDate: '2026-01-01',
        targetDate: '2026-12-31',
        targetDateResolution: null,
        parentInitiativeId: null,
      },
    ]);
    mockLinear.fetchProjectDirectory.mockResolvedValue([
      {
        id: 'proj-shared',
        name: 'Shared Proj',
        description: '',
        url: '',
        startDate: '2026-02-01',
        startDateResolution: null,
        targetDate: '2026-08-01',
        targetDateResolution: null,
        status: 'Planned',
        statusId: 'ps-1',
        statusType: 'unstarted',
        priorityVal: 0,
        priority: 'None',
        leadName: 'Bob',
        leadId: 'user-2',
        initiativeIds: ['init-alpha', 'init-beta'],
        milestones: [],
      },
      {
        id: 'proj-beta',
        name: 'Beta Only',
        description: '',
        url: '',
        startDate: '2026-02-01',
        startDateResolution: null,
        targetDate: '2026-08-01',
        targetDateResolution: null,
        status: 'Planned',
        statusId: 'ps-1',
        statusType: 'unstarted',
        priorityVal: 0,
        priority: 'None',
        leadName: 'Bob',
        leadId: 'user-2',
        initiativeIds: ['init-beta'],
        milestones: [],
      },
    ]);
    mockLinear.fetchIssues.mockResolvedValue({
      tasks: [
        makeTask({ id: 'B-1', uuid: 'u-b1', projectId: 'proj-beta' }),
        makeTask({ id: 'B-2', uuid: 'u-b2', projectId: 'proj-beta', totalChildren: 1 }),
        makeTask({ id: 'B-2a', uuid: 'u-b2a', projectId: 'proj-beta', parentId: 'B-2' }),
        makeTask({ id: 'B-3', uuid: 'u-b3', projectId: 'proj-beta', parentId: 'MISSING-PARENT' }),
      ],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Beta Only',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData(undefined, { kind: 'workspace', value: '' }));
    await act(async () => {
      await Promise.resolve();
      result.current.toggleExpanded('init:init-alpha');
      result.current.toggleExpanded('init:init-beta');
      result.current.toggleExpanded('init:init-beta/proj:proj-beta');
    });
    // Expand B-2 so B-2a is visible
    await act(async () => {
      await Promise.resolve();
      result.current.toggleExpanded('init:init-beta/proj:proj-beta/B-2');
    });

    // Multi-parent project reorder inside init-beta using rowKeys succeeds
    act(() => {
      result.current.reorderTask('init:init-beta/proj:proj-shared', 'init:init-beta/proj:proj-beta', true);
    });
    expect(toastMocks.toast).not.toHaveBeenCalledWith('Rows can only be reordered within the same level');

    // Orphan sub-issue B-3 (parent MISSING-PARENT) reorders next to top-level B-1
    act(() => {
      result.current.reorderTask('init:init-beta/proj:proj-beta/B-3', 'init:init-beta/proj:proj-beta/B-1', false);
    });
    expect(result.current.rows.filter((r) => r.kind === 'issue').map((r) => r.id)).toEqual([
      'B-3',
      'B-1',
      'B-2',
      'B-2a',
    ]);

    // Dropping B-1 onto B-2's nested sub-issue B-2a resolves up to sibling B-2
    act(() => {
      result.current.reorderTask('init:init-beta/proj:proj-beta/B-1', 'init:init-beta/proj:proj-beta/B-2a', true);
    });
    expect(result.current.rows.filter((r) => r.kind === 'issue').map((r) => r.id)).toEqual([
      'B-3',
      'B-2',
      'B-2a',
      'B-1',
    ]);
  });

  it('cancels multi-chunk loadAllScopeProjects across scope switch', async () => {
    const nineProjects = Array.from({ length: 9 }, (_, i) => ({
      id: `p-${i + 1}`,
      name: `Proj ${i + 1}`,
      description: '',
      url: '',
      startDate: '2026-03-01',
      startDateResolution: null,
      targetDate: '2026-06-30',
      targetDateResolution: null,
      status: 'Planned',
      statusId: 'ps-1',
      statusType: 'unstarted' as const,
      priorityVal: 0,
      priority: 'None' as const,
      leadName: 'Bob',
      leadId: 'user-2',
      initiativeIds: ['init-root'],
      milestones: [],
    }));
    mockLinear.fetchProjectDirectory.mockResolvedValue(nineProjects);

    let resolveP1!: () => void;
    mockLinear.fetchIssues.mockImplementation((pid: string) => {
      if (pid === 'p-1') {
        return new Promise((resolve) => {
          resolveP1 = () => {
            resolve({
              tasks: [],
              unscheduledTasks: [],
              externalTasks: [],
              externalUnscheduledTasks: [],
              projectName: pid,
              milestones: [],
            });
          };
        });
      }
      return Promise.resolve({
        tasks: [],
        unscheduledTasks: [],
        externalTasks: [],
        externalUnscheduledTasks: [],
        projectName: pid,
        milestones: [],
      });
    });

    const { result } = await renderHook(() => useLinearData(undefined, { kind: 'initiative', value: 'init-root' }));

    let batchPromise!: Promise<void>;
    act(() => {
      batchPromise = result.current.loadAllScopeProjects();
    });
    // Only chunk 1 (4 projects) started
    expect(mockLinear.fetchIssues).toHaveBeenCalledTimes(4);

    // Switch scope mid-chunk-1 -> chunk 2 (remaining 5 projects) must NEVER be fetched
    await act(async () => {
      result.current.selectScope({ kind: 'workspace', id: '' });
      resolveP1();
      await batchPromise;
    });
    expect(mockLinear.fetchIssues).toHaveBeenCalledTimes(4);
  });

  it('retries a discarded milestone batch after an overlapping mutation settles', async () => {
    let resolveMs!: (
      v: Map<
        string,
        {
          startDate: string | null;
          targetDate: string | null;
          milestones: Array<{ id: string; name: string; targetDate: string | null }>;
        }
      >,
    ) => void;
    mockLinear.fetchProjectMilestonesBatch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveMs = resolve;
        }),
    );

    const { result } = await renderHook(() => useLinearData(undefined, { kind: 'initiative', value: 'init-root' }));

    // Trigger a mutation while the initial milestone batch is in flight -> batch is discarded on resolve
    await act(async () => {
      await result.current.renameProject('proj-ops', 'Ops MVP Renamed');
    });
    const batchMap = new Map([
      [
        'proj-ops',
        {
          startDate: '2026-03-01',
          targetDate: '2026-09-30',
          milestones: [{ id: 'ms-1', name: 'Beta', targetDate: '2026-06-01' }],
        },
      ],
    ]);
    await act(async () => {
      resolveMs(batchMap);
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(result.current.projectsById.get('proj-ops')?.milestones).toEqual([]);

    // Next selectScope must retry fetchProjectMilestonesBatch because the discarded ID was cleared
    mockLinear.fetchProjectMilestonesBatch.mockResolvedValueOnce(batchMap);
    await act(async () => {
      result.current.selectScope({ kind: 'initiative', id: 'init-root' });
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(mockLinear.fetchProjectMilestonesBatch).toHaveBeenCalledTimes(2);
    expect(result.current.projectsById.get('proj-ops')?.milestones.map((m) => m.name)).toEqual(['Beta']);
  });

  it('commits first load of an uncached project even while an unrelated mutation is pending, and protects cached projects from stale joined/refresh fetches', async () => {
    mockLinear.fetchProjectDirectory.mockResolvedValue([
      {
        id: 'proj-a',
        name: 'Project A',
        description: '',
        url: '',
        startDate: '2026-03-01',
        startDateResolution: null,
        targetDate: '2026-06-30',
        targetDateResolution: null,
        status: 'Planned',
        statusId: 'ps-1',
        statusType: 'unstarted',
        priorityVal: 0,
        priority: 'None',
        leadName: 'Bob',
        leadId: 'user-2',
        initiativeIds: [],
        milestones: [],
      },
      {
        id: 'proj-b',
        name: 'Project B',
        description: '',
        url: '',
        startDate: '2026-03-01',
        startDateResolution: null,
        targetDate: '2026-06-30',
        targetDateResolution: null,
        status: 'Planned',
        statusId: 'ps-1',
        statusType: 'unstarted',
        priorityVal: 0,
        priority: 'None',
        leadName: 'Bob',
        leadId: 'user-2',
        initiativeIds: [],
        milestones: [],
      },
    ]);

    let resolveProjBFetch!: (v: unknown) => void;
    mockLinear.fetchIssues.mockImplementation(async (pid: string) => {
      if (pid === 'proj-a') {
        return {
          tasks: [makeTask({ id: 'A-1', uuid: 'u-a-1', due: '2026-03-05', projectId: 'proj-a' })],
          unscheduledTasks: [],
          externalTasks: [],
          externalUnscheduledTasks: [],
          projectName: 'Project A',
          milestones: [],
        };
      }
      return new Promise((resolve) => {
        resolveProjBFetch = resolve;
      });
    });

    const { result } = await renderHook(() => useLinearData(undefined, 'proj-a'));

    // Start mutation in proj-a, switch to uncached proj-b while proj-a persist is still pending
    let resolveMutation!: () => void;
    mockLinear.updateIssueDueDate.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveMutation = resolve;
        }),
    );
    let mutPromise!: Promise<boolean>;
    act(() => {
      mutPromise = result.current.reschedule('u-a-1', '2026-03-20');
    });
    act(() => {
      result.current.selectProject('proj-b');
    });

    // proj-b's first fetch resolves BEFORE proj-a's persist finishes -> proj-b MUST still populate its tasks
    await act(async () => {
      resolveProjBFetch({
        tasks: [makeTask({ id: 'B-1', uuid: 'u-b-1', due: '2026-03-10', projectId: 'proj-b' })],
        unscheduledTasks: [],
        externalTasks: [],
        externalUnscheduledTasks: [],
        projectName: 'Project B',
        milestones: [],
      });
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(result.current.tasks.map((t) => t.id)).toEqual(['B-1']);
    await act(async () => {
      resolveMutation();
      await mutPromise;
    });

    // Now test fetch-level startEpoch & startedWithPending on cached proj-a:
    // Switch back to proj-a so it's active (cached) and let its revalidation settle
    await act(async () => {
      result.current.selectProject('proj-a');
      await new Promise((r) => setTimeout(r, 0));
    });
    // Trigger silent poll in flight
    let resolvePollA!: (v: unknown) => void;
    mockLinear.fetchIssues.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePollA = resolve;
        }),
    );
    await act(async () => {
      await Promise.resolve();
      visibilityListener?.();
    });
    // Edit u-a-1 while poll is in flight
    mockLinear.updateIssueDueDate.mockResolvedValueOnce(undefined);
    await act(async () => {
      await result.current.reschedule('u-a-1', '2026-04-12');
    });
    // Non-silent selectProject('proj-a') joins the in-flight poll
    act(() => {
      result.current.selectProject('proj-a');
    });
    await act(async () => {
      resolvePollA({
        tasks: [makeTask({ id: 'A-1', uuid: 'u-a-1', due: '2026-03-05', projectId: 'proj-a' })],
        unscheduledTasks: [],
        externalTasks: [],
        externalUnscheduledTasks: [],
        projectName: 'Project A',
        milestones: [],
      });
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-a-1')?.due).toBe('2026-04-12');

    // Also test Refresh started while persist is pending -> stale fetch does not overwrite optimistic edit
    let resolvePersist2!: () => void;
    mockLinear.updateIssueDueDate.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolvePersist2 = resolve;
        }),
    );
    let resolveRefreshA!: (v: unknown) => void;
    mockLinear.fetchIssues.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRefreshA = resolve;
        }),
    );
    let mut2!: Promise<boolean>;
    act(() => {
      mut2 = result.current.reschedule('u-a-1', '2026-05-01');
    });
    act(() => {
      result.current.refresh();
    });
    await act(async () => {
      resolvePersist2();
      await mut2;
    });
    await act(async () => {
      resolveRefreshA({
        tasks: [makeTask({ id: 'A-1', uuid: 'u-a-1', due: '2026-04-12', projectId: 'proj-a' })],
        unscheduledTasks: [],
        externalTasks: [],
        externalUnscheduledTasks: [],
        projectName: 'Project A',
        milestones: [],
      });
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-a-1')?.due).toBe('2026-05-01');
  });

  it('isolates removeRelation/undo externalTasks from unrelated caches, rolls back failed undo after scope switch, and recovers deep link on Refresh after initial directory error', async () => {
    mockLinear.fetchProjectDirectory.mockResolvedValue([
      {
        id: 'proj-a',
        name: 'Project A',
        description: '',
        url: '',
        startDate: '2026-03-01',
        startDateResolution: null,
        targetDate: '2026-06-30',
        targetDateResolution: null,
        status: 'Planned',
        statusId: 'ps-1',
        statusType: 'unstarted',
        priorityVal: 0,
        priority: 'None',
        leadName: 'Bob',
        leadId: 'user-2',
        initiativeIds: ['init-root'],
        milestones: [],
      },
      {
        id: 'proj-unrelated',
        name: 'Unrelated',
        description: '',
        url: '',
        startDate: '2026-03-01',
        startDateResolution: null,
        targetDate: '2026-06-30',
        targetDateResolution: null,
        status: 'Planned',
        statusId: 'ps-1',
        statusType: 'unstarted',
        priorityVal: 0,
        priority: 'None',
        leadName: 'Bob',
        leadId: 'user-2',
        initiativeIds: ['init-root'],
        milestones: [],
      },
    ]);

    const taskBExt = makeTask({
      id: 'B-1',
      uuid: 'u-b-1',
      due: '2026-03-10',
      projectId: 'proj-b',
      blockedBy: ['A-1'],
      isExternal: true,
    });
    let projUnrelatedCalls = 0;
    mockLinear.fetchIssues.mockImplementation(async (pid: string) => {
      if (pid === 'proj-a') {
        return {
          tasks: [makeTask({ id: 'A-1', uuid: 'u-a-1', due: '2026-03-05', projectId: 'proj-a', blocks: ['B-1'] })],
          unscheduledTasks: [],
          externalTasks: [taskBExt],
          externalUnscheduledTasks: [],
          projectName: 'Project A',
          milestones: [],
        };
      }
      projUnrelatedCalls++;
      if (projUnrelatedCalls === 1) {
        return {
          tasks: [makeTask({ id: 'U-1', uuid: 'u-u-1', due: '2026-03-05', projectId: 'proj-unrelated' })],
          unscheduledTasks: [],
          externalTasks: [],
          externalUnscheduledTasks: [],
          projectName: 'Unrelated',
          milestones: [],
        };
      }
      // Freeze subsequent background re-fetches for proj-unrelated so cache isolation is verified directly
      return new Promise(() => {});
    });

    const { result } = await renderHook(() => useLinearData(undefined, 'proj-unrelated'));
    // Switch to proj-a, remove A-1 -> B-1 relation, then undo -> proj-unrelated must NOT get B-1 in externalTasks
    await act(async () => {
      await Promise.resolve();
      result.current.selectProject('proj-a');
    });
    await act(async () => {
      await result.current.removeRelation('A-1', 'B-1');
    });
    expect(result.current.externalTasks).toEqual([]);
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.externalTasks.map((t) => t.id)).toEqual(['B-1']);
    await act(async () => {
      await Promise.resolve();
      result.current.selectProject('proj-unrelated');
    });
    expect(result.current.externalTasks).toEqual([]);

    // Failed undo after scope switch still rolls back shared cache
    await act(async () => {
      await Promise.resolve();
      result.current.selectScope({ kind: 'initiative', id: 'init-root' });
    });
    await act(async () => {
      await result.current.renameProject('proj-a', 'Project A v2');
    });
    let rejectUndo!: (e: Error) => void;
    mockLinear.updateProjectTitle.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectUndo = reject;
        }),
    );
    let undoPromise!: Promise<boolean>;
    await act(async () => {
      undoPromise = result.current.undo();
      await Promise.resolve();
    });
    expect(result.current.projectsById.get('proj-a')?.name).toBe('Project A');
    await act(async () => {
      result.current.selectScope({ kind: 'workspace', id: '' });
      rejectUndo(new Error('Undo failed'));
      const ok = await undoPromise;
      expect(ok).toBe(false);
    });
    expect(result.current.projectsById.get('proj-a')?.name).toBe('Project A v2');

    // Initial directory error recovery on Refresh restores requested deep link
    mockLinear.fetchInitiatives.mockRejectedValueOnce(new Error('503 Down'));
    mockLinear.fetchProjectDirectory.mockRejectedValueOnce(new Error('503 Down'));
    mockLinear.fetchProjects.mockRejectedValueOnce(new Error('503 Down'));
    const { result: recoveryResult } = await renderHook(() =>
      useLinearData(undefined, { kind: 'initiative', value: 'init-root' }),
    );
    expect(recoveryResult.current.error).toContain('503 Down');
    expect(recoveryResult.current.activeScope).toEqual({ kind: 'project', id: '' });

    await act(async () => {
      recoveryResult.current.refresh();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(recoveryResult.current.error).toBe('');
    expect(recoveryResult.current.activeScope).toEqual({ kind: 'initiative', id: 'init-root' });
  });

  it('guards resolved scope against late initial loadDirectory (first-wins)', async () => {
    // First-wins guard: user selectScope before slow initial loadDirectory resolves is NOT overwritten
    let resolveSlowInits!: (v: unknown) => void;
    mockLinear.fetchInitiatives.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSlowInits = resolve;
        }),
    );
    mockLinear.fetchProjectDirectory.mockResolvedValueOnce([
      {
        id: 'proj-a',
        name: 'Project A',
        description: '',
        url: '',
        startDate: '2026-03-01',
        startDateResolution: null,
        targetDate: '2026-06-30',
        targetDateResolution: null,
        status: 'Planned',
        statusId: 'ps-1',
        statusType: 'unstarted',
        priorityVal: 0,
        priority: 'None',
        leadName: 'Bob',
        leadId: 'u-2',
        initiativeIds: [],
        milestones: [],
      },
    ]);
    const { result: raceResult } = await renderHook(() =>
      useLinearData(undefined, { kind: 'project', value: 'proj-a' }),
    );
    act(() => {
      raceResult.current.selectScope({ kind: 'workspace', id: '' });
    });
    await act(async () => {
      resolveSlowInits([
        {
          id: 'init-root',
          slugId: 'I-7',
          name: 'Root Init',
          description: '',
          content: '',
          url: '',
          status: 'Active',
          statusType: 'started',
          health: null,
          priorityVal: 1,
          priority: 'Urgent',
          ownerName: 'Alice',
          ownerId: 'u-1',
          startDate: null,
          targetDate: '2027-01-01',
          targetDateResolution: null,
          parentInitiativeId: null,
        },
      ]);
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(raceResult.current.activeScope).toEqual({ kind: 'workspace', id: '' });

    // Concurrent directory applies (initial load vs Refresh) also honor first-wins guard
    mockLinear.fetchInitiatives.mockReset();
    mockLinear.fetchProjectDirectory.mockReset();
    mockLinear.fetchIssues.mockReset();
    mockLinear.fetchProjectMilestonesBatch.mockResolvedValue(new Map());
    mockLinear.fetchIssues.mockResolvedValue({
      tasks: [],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project A',
      milestones: [],
    });

    let resolveFirstApply!: (v: unknown) => void;
    let resolveSecondApply!: (v: unknown) => void;
    mockLinear.fetchInitiatives
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirstApply = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecondApply = resolve;
          }),
      );
    mockLinear.fetchProjectDirectory.mockResolvedValue([
      {
        id: 'proj-a',
        name: 'Project A',
        description: '',
        url: '',
        startDate: '2026-03-01',
        startDateResolution: null,
        targetDate: '2026-06-30',
        targetDateResolution: null,
        status: 'Planned',
        statusId: 'ps-1',
        statusType: 'unstarted',
        priorityVal: 0,
        priority: 'None',
        leadName: 'Bob',
        leadId: 'u-2',
        initiativeIds: ['init-first'],
        milestones: [],
      },
    ]);

    const { result: concurrentResult } = await renderHook(() =>
      useLinearData(undefined, { kind: 'initiative', value: 'init-first' }),
    );
    act(() => {
      concurrentResult.current.refresh();
    });
    // Resolve the second (Refresh) load first with init-first; when the slower initial load resolves later
    // with a directory that lacks init-first (so resolveActiveScope would pick proj-a), first-wins keeps init-first.
    await act(async () => {
      resolveSecondApply([
        {
          id: 'init-first',
          slugId: 'I-1',
          name: 'First Init',
          description: '',
          content: '',
          url: '',
          status: 'Active',
          statusType: 'started',
          health: null,
          priorityVal: 1,
          priority: 'Urgent',
          ownerName: 'Alice',
          ownerId: 'u-1',
          startDate: null,
          targetDate: '2027-01-01',
          targetDateResolution: null,
          parentInitiativeId: null,
        },
      ]);
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(concurrentResult.current.activeScope).toEqual({ kind: 'initiative', id: 'init-first' });

    await act(async () => {
      resolveFirstApply([
        {
          id: 'init-other',
          slugId: 'I-99',
          name: 'Other Init',
          description: '',
          content: '',
          url: '',
          status: 'Active',
          statusType: 'started',
          health: null,
          priorityVal: 1,
          priority: 'Urgent',
          ownerName: 'Alice',
          ownerId: 'u-1',
          startDate: null,
          targetDate: '2027-01-01',
          targetDateResolution: null,
          parentInitiativeId: null,
        },
      ]);
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(concurrentResult.current.activeScope).toEqual({ kind: 'initiative', id: 'init-first' });
  });

  it('keeps loading=true across overlapping spinnerCountRef requests, guards loadDirectory with mutationEpoch, preserves hidden siblings in customOrder, and switches dayWidth per scope kind', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: vi.fn((k: string) => store.get(k) ?? null),
      setItem: vi.fn((k: string, v: string) => void store.set(k, v)),
      removeItem: vi.fn((k: string) => void store.delete(k)),
    });

    mockLinear.fetchInitiatives.mockResolvedValue([
      {
        id: 'init-root',
        slugId: 'I-7',
        name: 'Root Init',
        description: '',
        content: '',
        url: '',
        status: 'Active',
        statusType: 'started',
        health: null,
        priorityVal: 1,
        priority: 'Urgent',
        ownerName: 'Alice',
        ownerId: 'u-1',
        startDate: null,
        targetDate: '2027-01-01',
        targetDateResolution: null,
        parentInitiativeId: null,
      },
    ]);
    mockLinear.fetchProjectDirectory.mockResolvedValue([
      {
        id: 'proj-1',
        name: 'Project Alpha',
        description: '',
        url: '',
        startDate: '2026-03-01',
        startDateResolution: null,
        targetDate: '2026-06-30',
        targetDateResolution: null,
        status: 'Planned',
        statusId: 'ps-1',
        statusType: 'unstarted',
        priorityVal: 0,
        priority: 'None',
        leadName: 'Bob',
        leadId: 'u-2',
        initiativeIds: ['init-root'],
        milestones: [],
      },
    ]);
    mockLinear.fetchIssues.mockResolvedValue({
      tasks: [
        makeTask({ id: 'ENG-1', uuid: 'u-1', title: 'Visible First', projectId: 'proj-1' }),
        makeTask({ id: 'ENG-2', uuid: 'u-2', title: 'Hidden Middle', projectId: 'proj-1' }),
        makeTask({ id: 'ENG-3', uuid: 'u-3', title: 'Visible Third', projectId: 'proj-1' }),
      ],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData(undefined, 'proj-1'));

    // 1. dayWidth per scope kind
    act(() => {
      result.current.setDayWidth(42);
    });
    expect(result.current.dayWidth).toBe(42);
    await act(async () => {
      await Promise.resolve();
      result.current.selectScope({ kind: 'initiative', id: 'init-root' });
    });
    expect(result.current.dayWidth).toBe(2.5);
    act(() => {
      result.current.setDayWidth(1.5);
    });
    expect(result.current.dayWidth).toBe(1.5);
    await act(async () => {
      await Promise.resolve();
      result.current.selectScope({ kind: 'project', id: 'proj-1' });
    });
    expect(result.current.dayWidth).toBe(42);
    await act(async () => {
      await Promise.resolve();
      result.current.selectScope({ kind: 'initiative', id: 'init-root' });
    });
    expect(result.current.dayWidth).toBe(1.5);

    // 2. Hidden-sibling applyCustomOrder preservation
    await act(async () => {
      await Promise.resolve();
      result.current.selectScope({ kind: 'project', id: 'proj-1' });
    });
    act(() => {
      result.current.setFilters({
        assignee: '',
        status: '',
        search: 'Visible',
        dateFrom: '',
        dateTo: '',
        showCompleted: true,
      });
    });
    act(() => {
      result.current.reorderTask('u-3', 'u-1', false);
    });
    act(() => {
      result.current.setFilters({
        assignee: '',
        status: '',
        search: '',
        dateFrom: '',
        dateTo: '',
        showCompleted: true,
      });
    });
    expect(result.current.rows.map((r) => r.id)).toEqual(['ENG-3', 'ENG-1', 'ENG-2']);
    expect(result.current.displayTasks.map((t) => t.id)).toEqual(['ENG-3', 'ENG-1', 'ENG-2']);

    // 3. loadDirectory mutation-epoch guard (silent refresh resolved after renameProject must not revert name)
    await act(async () => {
      await Promise.resolve();
      result.current.selectScope({ kind: 'initiative', id: 'init-root' });
    });
    let resolveSilentDir!: (v: unknown) => void;
    mockLinear.fetchProjectDirectory.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSilentDir = resolve;
        }),
    );
    await act(async () => {
      await Promise.resolve();
      visibilityListener?.();
    });
    mockLinear.updateProjectTitle.mockResolvedValueOnce(undefined);
    await act(async () => {
      await result.current.renameProject('proj-1', 'Renamed Alpha');
    });
    await act(async () => {
      resolveSilentDir([
        {
          id: 'proj-1',
          name: 'Stale Server Alpha',
          description: '',
          url: '',
          startDate: '2026-03-01',
          startDateResolution: null,
          targetDate: '2026-06-30',
          targetDateResolution: null,
          status: 'Planned',
          statusId: 'ps-1',
          statusType: 'unstarted',
          priorityVal: 0,
          priority: 'None',
          leadName: 'Bob',
          leadId: 'u-2',
          initiativeIds: ['init-root'],
          milestones: [],
        },
      ]);
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(result.current.projectsById.get('proj-1')?.name).toBe('Renamed Alpha');

    // 4. spinnerCountRef concurrent overlap: loading stays true until both overlapping spinner calls settle
    let resolveRefreshDir!: (v: unknown) => void;
    mockLinear.fetchProjectDirectory.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRefreshDir = resolve;
        }),
    );
    let resolveIssuesFetch!: (v: unknown) => void;
    mockLinear.fetchIssues.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveIssuesFetch = resolve;
        }),
    );

    act(() => {
      result.current.refresh();
    });
    expect(result.current.loading).toBe(true);

    // Trigger a second spinner-tracked project load via selectScope on a project scope with uncached proj-2
    await act(async () => {
      await Promise.resolve();
      result.current.selectScope({ kind: 'project', id: 'proj-2' });
    });
    expect(result.current.loading).toBe(true);

    // Resolve first spinner-tracked refresh; loading must stay true while proj-2 fetchIssues is still pending
    await act(async () => {
      resolveRefreshDir([]);
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(result.current.loading).toBe(true);

    // Now resolve proj-2 fetchIssues; loading transitions to false
    await act(async () => {
      resolveIssuesFetch({
        tasks: [],
        unscheduledTasks: [],
        externalTasks: [],
        externalUnscheduledTasks: [],
        projectName: 'Project 2',
        milestones: [],
      });
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(result.current.loading).toBe(false);
  });

  it('updateMilestoneDate returns Promise<boolean>, enforces allowExternalEdits on external project milestones, and updates externalProjects when unlocked', async () => {
    mockLinear.fetchInitiatives.mockResolvedValue([]);
    mockLinear.fetchProjectDirectory.mockResolvedValue([
      {
        id: 'proj-local',
        name: 'Local Project',
        description: '',
        url: '',
        startDate: '2026-03-01',
        startDateResolution: null,
        targetDate: '2026-06-30',
        targetDateResolution: null,
        status: 'Planned',
        statusId: 'ps-1',
        statusType: 'unstarted',
        priorityVal: 0,
        priority: 'None',
        leadName: 'Bob',
        leadId: 'u-2',
        initiativeIds: [],
        milestones: [{ id: 'ms-local', name: 'Local MS', targetDate: '2026-05-01' }],
      },
    ]);
    mockLinear.fetchIssues.mockResolvedValue({
      tasks: [makeTask({ id: 'LOC-1', uuid: 'u-loc-1', projectId: 'proj-local' })],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Local Project',
      milestones: [{ id: 'ms-local', name: 'Local MS', targetDate: '2026-05-01' }],
      externalProjects: [
        {
          id: 'proj-ext',
          name: 'External Project',
          startDate: null,
          targetDate: null,
          milestones: [{ id: 'ms-ext', name: 'External MS', targetDate: '2026-05-15' }],
        },
      ],
    });
    mockLinear.updateMilestoneTargetDate.mockResolvedValue(undefined);

    const { result } = await renderHook(() => useLinearData(undefined, 'proj-local'));

    // Locked external milestone: returns false without calling API
    let ok = true;
    await act(async () => {
      ok = await result.current.updateMilestoneDate('ms-ext', '2026-05-20');
    });
    expect(ok).toBe(false);
    expect(mockLinear.updateMilestoneTargetDate).not.toHaveBeenCalled();
    expect(result.current.externalProjects[0]?.milestones[0]?.targetDate).toBe('2026-05-15');

    // Unlock external edits -> succeeds and returns true
    act(() => {
      result.current.setAllowExternalEdits(true);
    });
    await act(async () => {
      ok = await result.current.updateMilestoneDate('ms-ext', '2026-05-20');
    });
    expect(ok).toBe(true);
    expect(mockLinear.updateMilestoneTargetDate).toHaveBeenCalledWith('ms-ext', '2026-05-20');
    expect(result.current.externalProjects[0]?.milestones[0]?.targetDate).toBe('2026-05-20');

    // API rejection -> returns false and rolls back local milestone date
    mockLinear.updateMilestoneTargetDate.mockRejectedValueOnce(new Error('Linear 500'));
    await act(async () => {
      ok = await result.current.updateMilestoneDate('ms-local', '2026-05-10');
    });
    expect(ok).toBe(false);
    expect(result.current.milestones.find((m) => m.id === 'ms-local')?.targetDate).toBe('2026-05-01');
  });

  it('setTaskMilestone updates issue milestoneId optimistically with project validation, undo, and unscheduled startDate edits (IT-286)', async () => {
    mockLinear.fetchInitiatives.mockResolvedValue([]);
    mockLinear.fetchProjectDirectory.mockResolvedValue([
      {
        id: 'proj-local',
        name: 'Local Project',
        description: '',
        url: '',
        startDate: '2026-03-01',
        startDateResolution: null,
        targetDate: '2026-06-30',
        targetDateResolution: null,
        status: 'Planned',
        statusId: 'ps-1',
        statusType: 'unstarted',
        priorityVal: 0,
        priority: 'None',
        leadName: 'Bob',
        leadId: 'user-2',
        initiativeIds: [],
        milestones: [{ id: 'ms-local', name: 'Local MS', targetDate: null }],
      },
    ]);
    mockLinear.fetchIssues.mockResolvedValue({
      tasks: [
        makeTask({ id: 'LOC-1', uuid: 'u-loc-1', projectId: 'proj-local', due: '2026-05-10', milestoneId: null }),
      ],
      unscheduledTasks: [
        makeTask({
          id: 'LOC-U1',
          uuid: 'u-loc-u1',
          projectId: 'proj-local',
          due: '2026-01-01',
          startDate: null,
          isUnscheduled: true,
          milestoneId: null,
        }),
      ],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Local Project',
      milestones: [{ id: 'ms-local', name: 'Local MS', targetDate: null }],
    });
    mockLinear.updateIssueMilestone.mockResolvedValue(undefined);
    mockLinear.updateIssueStartDate.mockResolvedValue(undefined);

    const { result } = await renderHook(() => useLinearData(undefined, 'proj-local'));

    // Rejects milestone belonging to another project
    let ok = true;
    await act(async () => {
      ok = await result.current.setTaskMilestone('u-loc-1', 'ms-wrong-proj');
    });
    expect(ok).toBe(false);
    expect(mockLinear.updateIssueMilestone).not.toHaveBeenCalled();

    // Assigns valid milestone optimistically and updates row.milestoneId
    await act(async () => {
      ok = await result.current.setTaskMilestone('u-loc-1', 'ms-local');
    });
    expect(ok).toBe(true);
    expect(mockLinear.updateIssueMilestone).toHaveBeenCalledWith('u-loc-1', 'ms-local');
    expect(result.current.tasks.find((t) => t.uuid === 'u-loc-1')?.milestoneId).toBe('ms-local');
    expect(result.current.rows.find((r) => r.uuid === 'u-loc-1')?.milestoneId).toBe('ms-local');

    // Undo reverts milestoneId to null locally and in Linear
    await act(async () => {
      await result.current.undo();
    });
    expect(mockLinear.updateIssueMilestone).toHaveBeenCalledWith('u-loc-1', null);
    expect(result.current.tasks.find((t) => t.uuid === 'u-loc-1')?.milestoneId).toBeNull();

    // Setting startDate on an unscheduled task with a legacy placeholder due date succeeds even if start > placeholder due
    await act(async () => {
      ok = await result.current.rescheduleStart('u-loc-u1', '2026-07-01');
    });
    expect(ok).toBe(true);
    expect(mockLinear.updateIssueStartDate).toHaveBeenCalledWith('u-loc-u1', '2026-07-01');
    const unschedRow = result.current.rows.find((r) => r.uuid === 'u-loc-u1');
    expect(unschedRow?.startDate).toBe('2026-07-01');
    expect(unschedRow?.due).toBe('');
    expect(unschedRow?.isUnscheduled).toBe(true);
  });
});

describe('IT-196 useLinearData hardening', () => {
  beforeEach(() => {
    setupDom();
    toastMocks.clear();
    vi.clearAllMocks();

    mockLinear.fetchProjects.mockResolvedValue([{ id: 'proj-1', name: 'Project Alpha' }]);
    mockLinear.fetchInitiatives.mockResolvedValue([]);
    mockLinear.fetchProjectDirectory.mockResolvedValue([]);
    mockLinear.fetchProjectRelations.mockResolvedValue([]);
    mockLinear.fetchProjectStatuses.mockResolvedValue([]);
    mockLinear.fetchProjectMilestonesBatch.mockResolvedValue(new Map());
    mockLinear.fetchEntityExternalLinks.mockResolvedValue({ url: null, externalLinks: [] });
    mockLinear.fetchWorkflowStates.mockResolvedValue(mockWorkflowStates);
    mockLinear.fetchAssignableUsers.mockResolvedValue([]);
    mockLinear.updateIssueDueDate.mockResolvedValue(undefined);
    mockLinear.writeIssueScheduleImmediate.mockResolvedValue(undefined);
    mockLinear.updateProjectSchedule.mockResolvedValue(undefined);
    mockLinear.updateInitiativeSchedule.mockResolvedValue(undefined);
    mockLinear.updateMilestoneTargetDate.mockResolvedValue(undefined);
  });

  afterEach(async () => {
    await cleanupHooks();
    teardownDom();
    vi.unstubAllGlobals();
  });

  it('surfaces non-blocking warning toasts from fetchIssues on non-silent loads only', async () => {
    mockLinear.fetchIssues.mockResolvedValueOnce({
      tasks: [makeTask({ id: 'ENG-1', uuid: 'u-1', title: 'Task 1' })],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
      warnings: ['Some issue dependencies and sub-issue progress could not be loaded.'],
    });

    await renderHook(() => useLinearData());
    expect(toastMocks.toast).toHaveBeenCalledWith(
      'Some issue dependencies and sub-issue progress could not be loaded.',
      'info',
    );

    toastMocks.toast.mockClear();
    mockLinear.fetchIssues.mockResolvedValueOnce({
      tasks: [makeTask({ id: 'ENG-1', uuid: 'u-1', title: 'Task 1' })],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
      warnings: ['Some issue dependencies and sub-issue progress could not be loaded.'],
    });

    await act(async () => {
      visibilityListener?.();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(toastMocks.toast).not.toHaveBeenCalled();
  });

  it('preserves pre-debounce base snapshot across rapid edits (DebounceCancelled) for undo and rollback', async () => {
    mockLinear.fetchInitiatives.mockResolvedValue([
      {
        id: 'init-1',
        slugId: 'I-1',
        name: 'Init 1',
        description: '',
        content: '',
        url: '',
        status: 'Active',
        statusType: 'started',
        health: null,
        priorityVal: 1,
        priority: 'Urgent',
        ownerName: 'Alice',
        ownerId: 'u-1',
        startDate: '2026-01-01',
        targetDate: '2026-12-31',
        targetDateResolution: null,
        parentInitiativeId: null,
      },
    ]);
    mockLinear.fetchProjectDirectory.mockResolvedValue([
      {
        id: 'proj-1',
        name: 'Project Alpha',
        description: '',
        url: '',
        startDate: '2026-03-01',
        startDateResolution: null,
        targetDate: '2026-06-30',
        targetDateResolution: null,
        status: 'Planned',
        statusId: 'ps-1',
        statusType: 'unstarted',
        priorityVal: 0,
        priority: 'None',
        leadName: 'Bob',
        leadId: 'u-2',
        initiativeIds: ['init-1'],
        milestones: [{ id: 'm-1', name: 'M1', targetDate: '2026-04-15' }],
      },
    ]);
    mockLinear.fetchIssues.mockResolvedValue({
      tasks: [makeTask({ id: 'ENG-1', uuid: 'u-1', title: 'Task 1', due: '2026-03-05', startDate: '2026-03-01' })],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [{ id: 'm-1', name: 'M1', targetDate: '2026-04-15' }],
    });

    const { result } = await renderHook(() => useLinearData(undefined, 'proj-1'));

    // 1. Issue reschedule: Call 1 cancelled with DebounceCancelled, Call 2 succeeds -> Undo restores original '2026-03-05'
    let rejectFirstDue!: (e: unknown) => void;
    mockLinear.updateIssueDueDate
      .mockImplementationOnce(
        () =>
          new Promise<void>((_res, rej) => {
            rejectFirstDue = rej;
          }),
      )
      .mockResolvedValueOnce(undefined);

    let p1!: Promise<boolean>;
    let p2!: Promise<boolean>;
    await act(async () => {
      p1 = result.current.reschedule('u-1', '2026-03-08');
      await Promise.resolve();
    });
    expect(result.current.tasks[0]?.due).toBe('2026-03-08');

    await act(async () => {
      p2 = result.current.reschedule('u-1', '2026-03-12');
      rejectFirstDue(new DebounceCancelled());
      expect(await p1).toBe(false);
      expect(await p2).toBe(true);
    });
    expect(result.current.tasks[0]?.due).toBe('2026-03-12');

    mockLinear.updateIssueDueDate.mockResolvedValueOnce(undefined);
    await act(async () => {
      expect(await result.current.undo()).toBe(true);
    });
    expect(result.current.tasks[0]?.due).toBe('2026-03-05');
    expect(mockLinear.updateIssueDueDate).toHaveBeenLastCalledWith('u-1', '2026-03-05');

    // 2. Issue reschedule: Call 1 cancelled, Call 2 FAILS -> rollback restores original '2026-03-05', NOT '2026-03-08'
    let rejectFirstFail!: (e: unknown) => void;
    mockLinear.updateIssueDueDate
      .mockImplementationOnce(
        () =>
          new Promise<void>((_res, rej) => {
            rejectFirstFail = rej;
          }),
      )
      .mockRejectedValueOnce(new Error('500 Server Error'));

    await act(async () => {
      p1 = result.current.reschedule('u-1', '2026-03-09');
      await Promise.resolve();
    });
    await act(async () => {
      p2 = result.current.reschedule('u-1', '2026-03-15');
      rejectFirstFail(new DebounceCancelled());
      expect(await p1).toBe(false);
      expect(await p2).toBe(false);
    });
    expect(result.current.tasks[0]?.due).toBe('2026-03-05');

    // 3. Project rescheduleNode: rapid edit + DebounceCancelled preserves '2026-06-30' for Undo
    let rejectProj1!: (e: unknown) => void;
    mockLinear.updateProjectSchedule
      .mockImplementationOnce(
        () =>
          new Promise<void>((_res, rej) => {
            rejectProj1 = rej;
          }),
      )
      .mockResolvedValueOnce(undefined);

    await act(async () => {
      p1 = result.current.rescheduleNode({ kind: 'project', uuid: 'proj-1' }, '2026-07-05');
      await Promise.resolve();
    });
    await act(async () => {
      p2 = result.current.rescheduleNode({ kind: 'project', uuid: 'proj-1' }, '2026-07-15');
      rejectProj1(new DebounceCancelled());
      expect(await p1).toBe(false);
      expect(await p2).toBe(true);
    });
    mockLinear.updateProjectSchedule.mockResolvedValueOnce(undefined);
    await act(async () => {
      expect(await result.current.undo()).toBe(true);
    });
    expect(result.current.projectsById.get('proj-1')?.targetDate).toBe('2026-06-30');

    // 4. Milestone drag: rapid edit + DebounceCancelled preserves '2026-04-15' for rollback
    let rejectMs1!: (e: unknown) => void;
    mockLinear.updateMilestoneTargetDate
      .mockImplementationOnce(
        () =>
          new Promise<void>((_res, rej) => {
            rejectMs1 = rej;
          }),
      )
      .mockRejectedValueOnce(new Error('500 Down'));

    let msP1!: Promise<boolean>;
    let msP2!: Promise<boolean>;
    await act(async () => {
      msP1 = result.current.updateMilestoneDate('m-1', '2026-04-20');
      await Promise.resolve();
    });
    await act(async () => {
      msP2 = result.current.updateMilestoneDate('m-1', '2026-04-25');
      rejectMs1(new DebounceCancelled());
      await msP1;
      await msP2;
    });
    expect(result.current.projectsById.get('proj-1')?.milestones[0]?.targetDate).toBe('2026-04-15');
  });

  it('computes assignees and statuses from unfiltered tree/tasks in Initiative and Workspace views', async () => {
    mockLinear.fetchInitiatives.mockResolvedValue([
      {
        id: 'init-root',
        slugId: 'I-1',
        name: 'Root Init',
        description: '',
        content: '',
        url: '',
        status: 'Active',
        statusType: 'started',
        health: null,
        priorityVal: 1,
        priority: 'Urgent',
        ownerName: 'Alice',
        ownerId: 'u-1',
        startDate: '2026-01-01',
        targetDate: '2026-12-31',
        targetDateResolution: null,
        parentInitiativeId: null,
      },
    ]);
    mockLinear.fetchProjectDirectory.mockResolvedValue([
      {
        id: 'proj-a',
        name: 'Project A',
        description: '',
        url: '',
        startDate: '2026-03-01',
        startDateResolution: null,
        targetDate: '2026-06-30',
        targetDateResolution: null,
        status: 'In Progress',
        statusId: 'ps-1',
        statusType: 'started',
        priorityVal: 0,
        priority: 'None',
        leadName: 'Bob',
        leadId: 'u-2',
        initiativeIds: ['init-root'],
        milestones: [],
      },
      {
        id: 'proj-b',
        name: 'Project B',
        description: '',
        url: '',
        startDate: '2026-03-01',
        startDateResolution: null,
        targetDate: '2026-06-30',
        targetDateResolution: null,
        status: 'Planned',
        statusId: 'ps-2',
        statusType: 'unstarted',
        priorityVal: 0,
        priority: 'None',
        leadName: 'Charlie',
        leadId: 'u-3',
        initiativeIds: ['init-root'],
        milestones: [],
      },
    ]);

    const { result } = await renderHook(() => useLinearData(undefined, { kind: 'initiative', value: 'init-root' }));

    expect(result.current.assignees).toEqual(['Bob', 'Charlie']);
    expect(result.current.statuses).toEqual(['In Progress', 'Planned']);

    act(() => {
      result.current.setFilters({
        assignee: 'Bob',
        status: '',
        search: '',
        dateFrom: '',
        dateTo: '',
        showCompleted: true,
      });
    });

    expect(result.current.rows.map((r) => r.title)).toEqual(['Project A']);
    // Unfiltered options remain intact!
    expect(result.current.assignees).toEqual(['Bob', 'Charlie']);
    expect(result.current.statuses).toEqual(['In Progress', 'Planned']);
  });

  it('refreshes milestones for unexpanded direct projects during silentRefresh', async () => {
    mockLinear.fetchInitiatives.mockResolvedValue([
      {
        id: 'init-root',
        slugId: 'I-1',
        name: 'Root Init',
        description: '',
        content: '',
        url: '',
        status: 'Active',
        statusType: 'started',
        health: null,
        priorityVal: 1,
        priority: 'Urgent',
        ownerName: 'Alice',
        ownerId: 'u-1',
        startDate: '2026-01-01',
        targetDate: '2026-12-31',
        targetDateResolution: null,
        parentInitiativeId: null,
      },
    ]);
    mockLinear.fetchProjectDirectory.mockResolvedValue([
      {
        id: 'proj-direct',
        name: 'Direct Project',
        description: '',
        url: '',
        startDate: '2026-03-01',
        startDateResolution: null,
        targetDate: '2026-06-30',
        targetDateResolution: null,
        status: 'Planned',
        statusId: 'ps-1',
        statusType: 'unstarted',
        priorityVal: 0,
        priority: 'None',
        leadName: 'Bob',
        leadId: 'u-2',
        initiativeIds: ['init-root'],
        milestones: [],
      },
    ]);
    mockLinear.fetchProjectMilestonesBatch.mockResolvedValueOnce(
      new Map([
        [
          'proj-direct',
          {
            startDate: '2026-03-01',
            targetDate: '2026-06-30',
            milestones: [{ id: 'ms-1', name: 'Initial MS', targetDate: '2026-05-01' }],
          },
        ],
      ]),
    );

    const { result } = await renderHook(() => useLinearData(undefined, { kind: 'initiative', value: 'init-root' }));
    expect(result.current.projectsById.get('proj-direct')?.milestones.map((m) => m.name)).toEqual(['Initial MS']);

    // Silent refresh updates milestone even though proj-direct is NOT expanded
    mockLinear.fetchProjectMilestonesBatch.mockResolvedValueOnce(
      new Map([
        [
          'proj-direct',
          {
            startDate: '2026-03-01',
            targetDate: '2026-06-30',
            milestones: [{ id: 'ms-1', name: 'Updated MS', targetDate: '2026-05-15' }],
          },
        ],
      ]),
    );
    await act(async () => {
      visibilityListener?.();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(mockLinear.fetchProjectMilestonesBatch).toHaveBeenCalledTimes(2);
    expect(result.current.projectsById.get('proj-direct')?.milestones.map((m) => m.name)).toEqual(['Updated MS']);
  });

  it('auto-refreshes on visibility change while in None scope', async () => {
    mockLinear.fetchInitiatives.mockResolvedValue([
      {
        id: 'init-root',
        slugId: 'I-7',
        name: 'Root Init',
        description: '',
        content: '',
        url: '',
        status: 'Active',
        statusType: 'started',
        health: null,
        priorityVal: 1,
        priority: 'Urgent',
        ownerName: 'Alice',
        ownerId: 'u-1',
        startDate: null,
        targetDate: '2027-01-01',
        targetDateResolution: null,
        parentInitiativeId: null,
      },
    ]);
    mockLinear.fetchProjectDirectory.mockResolvedValue([
      {
        id: 'proj-solo',
        name: 'Solo Project',
        description: '',
        url: '',
        startDate: '2026-03-01',
        startDateResolution: null,
        targetDate: '2026-06-30',
        targetDateResolution: null,
        status: 'Planned',
        statusId: 'ps-1',
        statusType: 'unstarted',
        priorityVal: 0,
        priority: 'None',
        leadName: 'Bob',
        leadId: 'u-2',
        initiativeIds: [],
        milestones: [],
      },
    ]);

    const { result } = await renderHook(() => useLinearData(undefined, { kind: 'none', value: '' }));
    expect(result.current.activeScope).toEqual({ kind: 'none', id: '' });

    const callsBefore = mockLinear.fetchProjectDirectory.mock.calls.length;
    await act(async () => {
      visibilityListener?.();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(mockLinear.fetchProjectDirectory.mock.calls.length).toBeGreaterThan(callsBefore);
  });

  it('calls buildWorkspaceTreeRows only once when filters/search change while preserving project leads, initiative owners, and collapsed-project semantics', async () => {
    mockLinear.fetchInitiatives.mockResolvedValue([
      {
        id: 'init-root',
        slugId: 'I-1',
        name: 'Root Init',
        description: '',
        content: '',
        url: '',
        status: 'Active',
        statusType: 'started',
        health: null,
        priorityVal: 1,
        priority: 'Urgent',
        ownerName: 'Alice',
        ownerId: 'u-1',
        startDate: '2026-01-01',
        targetDate: '2026-12-31',
        targetDateResolution: null,
        parentInitiativeId: null,
      },
      {
        id: 'init-sub',
        slugId: 'I-2',
        name: 'Sub Init',
        description: '',
        content: '',
        url: '',
        status: 'Planned',
        statusType: 'unstarted',
        health: null,
        priorityVal: 2,
        priority: 'High',
        ownerName: 'Dana',
        ownerId: 'u-4',
        startDate: '2026-02-01',
        targetDate: '2026-11-30',
        targetDateResolution: null,
        parentInitiativeId: 'init-root',
      },
    ]);
    mockLinear.fetchProjectDirectory.mockResolvedValue([
      {
        id: 'proj-a',
        name: 'Project A',
        description: '',
        url: '',
        startDate: '2026-03-01',
        startDateResolution: null,
        targetDate: '2026-06-30',
        targetDateResolution: null,
        status: 'In Progress',
        statusId: 'ps-1',
        statusType: 'started',
        priorityVal: 0,
        priority: 'None',
        leadName: 'Bob',
        leadId: 'u-2',
        initiativeIds: ['init-root'],
        milestones: [],
      },
      {
        id: 'proj-collapsed',
        name: 'Project Collapsed',
        description: '',
        url: '',
        startDate: '2026-03-01',
        startDateResolution: null,
        targetDate: '2026-06-30',
        targetDateResolution: null,
        status: 'Planned',
        statusId: 'ps-2',
        statusType: 'unstarted',
        priorityVal: 0,
        priority: 'None',
        leadName: 'Charlie',
        leadId: 'u-3',
        initiativeIds: ['init-sub'],
        milestones: [],
      },
    ]);
    mockLinear.fetchIssues.mockResolvedValue({
      tasks: [makeTask({ id: 'COL-1', uuid: 'u-col-1', assignee: 'HiddenTaskAssignee', projectId: 'proj-collapsed' })],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Collapsed',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData(undefined, { kind: 'initiative', value: 'init-root' }));

    // Initial unfiltered options include sub-initiative owner (Dana) and project leads (Bob),
    // while collapsed init-sub hides proj-collapsed (Charlie) and its tasks (HiddenTaskAssignee).
    expect(result.current.assignees).toEqual(['Bob', 'Dana']);
    expect(result.current.statuses).toEqual(['In Progress', 'Planned']);

    // Changing search runs buildWorkspaceTreeRows exactly once (not twice for unfilteredTreeRows)
    buildWorkspaceTreeRowsSpy.mockClear();
    await act(async () => {
      result.current.setFilters({
        assignee: '',
        status: '',
        search: 'Project',
        dateFrom: '',
        dateTo: '',
        showCompleted: true,
      });
      await Promise.resolve();
    });
    expect(buildWorkspaceTreeRowsSpy).toHaveBeenCalledTimes(1);

    // Subsequent keystroke also runs buildWorkspaceTreeRows exactly once
    buildWorkspaceTreeRowsSpy.mockClear();
    await act(async () => {
      result.current.setFilters({
        assignee: '',
        status: '',
        search: 'Project A',
        dateFrom: '',
        dateTo: '',
        showCompleted: true,
      });
      await Promise.resolve();
    });
    expect(buildWorkspaceTreeRowsSpy).toHaveBeenCalledTimes(1);
    expect(result.current.rows.map((r) => r.title)).toEqual(['Project A']);
    expect(result.current.assignees).toEqual(['Bob', 'Dana']);

    // Clearing filters reuses the memoized unfiltered tree without calling buildWorkspaceTreeRows again
    buildWorkspaceTreeRowsSpy.mockClear();
    await act(async () => {
      result.current.setFilters({
        assignee: '',
        status: '',
        search: '',
        dateFrom: '',
        dateTo: '',
        showCompleted: true,
      });
      await Promise.resolve();
    });
    expect(buildWorkspaceTreeRowsSpy).toHaveBeenCalledTimes(0);

    // Switching to assignee filter runs buildWorkspaceTreeRows exactly once
    buildWorkspaceTreeRowsSpy.mockClear();
    await act(async () => {
      result.current.setFilters({
        assignee: 'Bob',
        status: '',
        search: '',
        dateFrom: '',
        dateTo: '',
        showCompleted: true,
      });
      await Promise.resolve();
    });
    expect(buildWorkspaceTreeRowsSpy).toHaveBeenCalledTimes(1);
    expect(result.current.assignees).toEqual(['Bob', 'Dana']);
    expect(result.current.statuses).toEqual(['In Progress', 'Planned']);
  });

  it('uses latest onAuthError ref in addProjectLinkToLinear without stale closure (B4)', async () => {
    const firstOnAuthError = vi.fn();
    const secondOnAuthError = vi.fn();
    mockLinear.createEntityExternalLink.mockRejectedValueOnce(new LinearAuthExpired());

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    let latestHook!: ReturnType<typeof useLinearData>;
    function Harness({ onAuthError }: { onAuthError: () => void }) {
      latestHook = useLinearData(onAuthError, { kind: 'initiative', value: 'init-root' });
      return null;
    }

    await act(async () => {
      await Promise.resolve();
      root.render(createElement(Harness, { onAuthError: firstOnAuthError }));
    });
    const initialAddProjectLink = latestHook.addProjectLinkToLinear;

    await act(async () => {
      await Promise.resolve();
      root.render(createElement(Harness, { onAuthError: secondOnAuthError }));
    });
    expect(latestHook.addProjectLinkToLinear).toBe(initialAddProjectLink);

    await act(async () => {
      await initialAddProjectLink();
    });

    expect(firstOnAuthError).not.toHaveBeenCalled();
    expect(secondOnAuthError).toHaveBeenCalledTimes(1);
    expect(toastMocks.toastError).toHaveBeenCalledWith('Linear session expired. Reconnecting...');

    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('exposes deferredFilters aligned with filteredTasks and rows (IT-250)', async () => {
    const task1 = makeTask({ id: 'ENG-1', uuid: 'u-1', title: 'Alpha task' });
    const task2 = makeTask({ id: 'ENG-2', uuid: 'u-2', title: 'Beta task' });
    mockLinear.fetchIssues.mockResolvedValue({
      projectName: 'Project Alpha',
      projectStartDate: null,
      projectTargetDate: null,
      tasks: [task1, task2],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      milestones: [],
      externalProjects: [],
    });

    const { result } = await renderHook(() => useLinearData());
    expect(result.current.deferredFilters).toEqual(result.current.filters);

    await act(async () => {
      result.current.setFilters({
        assignee: '',
        status: '',
        search: 'Alpha',
        dateFrom: '',
        dateTo: '',
        showCompleted: true,
      });
      await Promise.resolve();
    });

    expect(result.current.filters.search).toBe('Alpha');
    expect(result.current.deferredFilters).toEqual(result.current.filters);
    expect(result.current.filteredTasks.map((t) => t.id)).toEqual(['ENG-1']);
    expect(result.current.rows.map((r) => r.id)).toEqual(['ENG-1']);
  });

  it('forwards LinearAuthExpired from loadDirectory to onAuthError regardless of message wording', async () => {
    const onAuthError = vi.fn();
    mockLinear.fetchInitiatives.mockRejectedValueOnce(new LinearAuthExpired('OAuth grant revoked'));

    await renderHook(() => useLinearData(onAuthError, { kind: 'workspace', value: '' }));

    expect(onAuthError).toHaveBeenCalledTimes(1);
    expect(toastMocks.toastError).toHaveBeenCalledWith('Linear session expired. Reconnecting...');
  });

  it('reorders inline unscheduled issues inside an expanded project in initiative scope (IT-286)', async () => {
    const init = makeInitiative({ id: 'init-1', name: 'Program' });
    const proj = makeProject({ id: 'proj-1', name: 'Core', initiativeIds: ['init-1'], targetDate: null });
    mockLinear.fetchInitiatives.mockResolvedValue([init]);
    mockLinear.fetchProjectDirectory.mockResolvedValue([proj]);

    const t1 = makeTask({ id: 'ENG-1', uuid: 'u-1', title: 'Scheduled', projectId: 'proj-1', due: '2026-06-10' });
    const tU = makeTask({
      id: 'ENG-2',
      uuid: 'u-2',
      title: 'Unscheduled',
      projectId: 'proj-1',
      due: '',
      startDate: null,
      isUnscheduled: true,
    });
    mockLinear.fetchIssues.mockResolvedValue({
      projectName: 'Core',
      projectStartDate: null,
      projectTargetDate: null,
      tasks: [t1],
      unscheduledTasks: [tU],
      externalTasks: [],
      externalUnscheduledTasks: [],
      milestones: [],
      externalProjects: [],
    });

    const { result } = await renderHook(() => useLinearData(undefined, { kind: 'initiative', value: 'init-1' }));

    await act(async () => {
      result.current.toggleExpanded('proj:proj-1');
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.rows.map((r) => r.id)).toEqual([proj.slugId?.toUpperCase() || 'PROJ', 'ENG-1', 'ENG-2']);

    await act(async () => {
      result.current.reorderTask('proj:proj-1/ENG-2', 'proj:proj-1/ENG-1', false);
      await Promise.resolve();
    });

    expect(result.current.rows.map((r) => r.id)).toEqual([proj.slugId?.toUpperCase() || 'PROJ', 'ENG-2', 'ENG-1']);
    expect(toastMocks.toast).not.toHaveBeenCalled();
  });

  it('expandAll and collapseAll expand/collapse __milestones__ + parent issues in Project scope (IT-291)', async () => {
    mockLinear.fetchIssues.mockResolvedValue({
      tasks: [
        makeTask({ id: 'ENG-1', uuid: 'u-1', title: 'Parent', projectId: 'proj-1' }),
        makeTask({ id: 'ENG-2', uuid: 'u-2', title: 'Child', parentId: 'ENG-1', projectId: 'proj-1' }),
        makeTask({ id: 'ENG-3', uuid: 'u-3', title: 'Flat', projectId: 'proj-1' }),
      ],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [{ id: 'm-1', name: 'Beta', targetDate: '2026-04-01' }],
    });

    const { result } = await renderHook(() => useLinearData(undefined, 'proj-1'));
    expect(result.current.expandableRowCount).toBe(2); // __milestones__ + ENG-1
    expect(result.current.allExpanded).toBe(false);
    expect(result.current.rows.map((r) => r.id)).toEqual(['ENG-1', 'ENG-3']);

    act(() => {
      result.current.expandAll();
    });
    expect(result.current.allExpanded).toBe(true);
    expect(result.current.expandedRowKeys.has('__milestones__')).toBe(true);
    expect(result.current.expandedRowKeys.has('ENG-1')).toBe(true);
    expect(result.current.rows.map((r) => r.id)).toEqual(['ENG-1', 'ENG-2', 'ENG-3']);

    act(() => {
      result.current.collapseAll();
    });
    expect(result.current.allExpanded).toBe(false);
    expect(result.current.expandedRowKeys.size).toBe(0);
    expect(result.current.rows.map((r) => r.id)).toEqual(['ENG-1', 'ENG-3']);
  });

  it('expandAll in Initiative scope loads unloaded projects, auto-expands newly loaded parent issues, and guards against scope switch & manual collapse (IT-291)', async () => {
    const initRoot = makeInitiative({ id: 'init-root', name: 'Root' });
    const initSub = makeInitiative({ id: 'init-sub', name: 'Sub', parentInitiativeId: 'init-root' });
    const projA = makeProject({ id: 'proj-a', name: 'Project A', initiativeIds: ['init-sub'] });
    const projB = makeProject({ id: 'proj-b', name: 'Project B', initiativeIds: ['init-root'] });

    mockLinear.fetchInitiatives.mockResolvedValue([initRoot, initSub]);
    mockLinear.fetchProjectDirectory.mockResolvedValue([projA, projB]);

    let resolveProjA!: (v: unknown) => void;
    let resolveProjB!: (v: unknown) => void;
    mockLinear.fetchIssues.mockImplementation((pid: string) => {
      if (pid === 'proj-a') {
        return new Promise((resolve) => {
          resolveProjA = resolve;
        });
      }
      return new Promise((resolve) => {
        resolveProjB = resolve;
      });
    });

    const { result } = await renderHook(() => useLinearData(undefined, { kind: 'initiative', value: 'init-root' }));
    expect(result.current.unloadedProjectIds.sort()).toEqual(['proj-a', 'proj-b']);
    expect(result.current.allExpanded).toBe(false);

    // 1. Trigger expandAll -> expands known initiatives/projects immediately & starts loadingAllProjects
    act(() => {
      result.current.expandAll();
    });
    expect(result.current.loadingAllProjects).toBe(true);
    expect(result.current.expandedRowKeys.has('init:init-sub')).toBe(true);
    expect(result.current.expandedRowKeys.has('init:init-sub/proj:proj-a')).toBe(true);
    expect(result.current.expandedRowKeys.has('proj:proj-b')).toBe(true);

    // Resolve unloaded projects (proj-a has parent A-1 -> A-2; proj-b has parent B-1 -> B-2)
    await act(async () => {
      resolveProjA({
        tasks: [
          makeTask({ id: 'A-1', uuid: 'u-a1', title: 'A Parent', projectId: 'proj-a' }),
          makeTask({ id: 'A-2', uuid: 'u-a2', title: 'A Child', parentId: 'A-1', projectId: 'proj-a' }),
        ],
        unscheduledTasks: [],
        externalTasks: [],
        externalUnscheduledTasks: [],
        projectName: 'Project A',
        milestones: [],
      });
      resolveProjB({
        tasks: [
          makeTask({ id: 'B-1', uuid: 'u-b1', title: 'B Parent', projectId: 'proj-b' }),
          makeTask({ id: 'B-2', uuid: 'u-b2', title: 'B Child', parentId: 'B-1', projectId: 'proj-b' }),
        ],
        unscheduledTasks: [],
        externalTasks: [],
        externalUnscheduledTasks: [],
        projectName: 'Project B',
        milestones: [],
      });
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(result.current.loadingAllProjects).toBe(false);
    expect(result.current.allExpanded).toBe(true);
    expect(result.current.expandedRowKeys.has('init:init-sub/proj:proj-a/A-1')).toBe(true);
    expect(result.current.expandedRowKeys.has('proj:proj-b/B-1')).toBe(true);
    expect(result.current.rows.some((r) => r.id === 'A-2')).toBe(true);
    expect(result.current.rows.some((r) => r.id === 'B-2')).toBe(true);

    // Collapse all clears everything
    act(() => {
      result.current.collapseAll();
    });
    expect(result.current.expandedRowKeys.size).toBe(0);
    expect(result.current.allExpanded).toBe(false);

    // 2. Scope switch mid-load cancels expandAllPendingRef so old scope results don't auto-expand in new scope
    const projC = makeProject({ id: 'proj-c', name: 'Project C', initiativeIds: [] });
    mockLinear.fetchProjectDirectory.mockResolvedValue([projA, projB, projC]);
    let resolveProjC!: (v: unknown) => void;
    mockLinear.fetchIssues.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveProjC = resolve;
        }),
    );

    await act(async () => {
      result.current.refresh();
      await new Promise((r) => setTimeout(r, 0));
    });
    act(() => {
      result.current.selectScope({ kind: 'none', id: '' });
    });
    act(() => {
      result.current.expandAll();
    });
    expect(result.current.loadingAllProjects).toBe(true);

    // Switch to workspace scope mid-load, then resolve proj-c
    act(() => {
      result.current.selectScope({ kind: 'workspace', id: '' });
    });
    await act(async () => {
      resolveProjC({
        tasks: [
          makeTask({ id: 'C-1', uuid: 'u-c1', title: 'C Parent', projectId: 'proj-c' }),
          makeTask({ id: 'C-2', uuid: 'u-c2', title: 'C Child', parentId: 'C-1', projectId: 'proj-c' }),
        ],
        unscheduledTasks: [],
        externalTasks: [],
        externalUnscheduledTasks: [],
        projectName: 'Project C',
        milestones: [],
      });
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(result.current.expandedRowKeys.size).toBe(0);

    // 3. Manual collapseAll mid-load cancels expandAllPendingRef
    const projD = makeProject({ id: 'proj-d', name: 'Project D', initiativeIds: [] });
    mockLinear.fetchProjectDirectory.mockResolvedValue([projD]);
    let resolveProjD!: (v: unknown) => void;
    mockLinear.fetchIssues.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveProjD = resolve;
        }),
    );
    await act(async () => {
      result.current.refresh();
      await new Promise((r) => setTimeout(r, 0));
    });
    act(() => {
      result.current.selectScope({ kind: 'none', id: '' });
    });
    act(() => {
      result.current.expandAll();
    });
    act(() => {
      result.current.collapseAll();
    });
    await act(async () => {
      resolveProjD({
        tasks: [
          makeTask({ id: 'D-1', uuid: 'u-d1', title: 'D Parent', projectId: 'proj-d' }),
          makeTask({ id: 'D-2', uuid: 'u-d2', title: 'D Child', parentId: 'D-1', projectId: 'proj-d' }),
        ],
        unscheduledTasks: [],
        externalTasks: [],
        externalUnscheduledTasks: [],
        projectName: 'Project D',
        milestones: [],
      });
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(result.current.expandedRowKeys.size).toBe(0);
  });

  it('toggleSort cycles asc -> desc -> clear, persists per scope, reconciles hidden columns, and guards reorderTask while preserving customOrder (IT-288)', async () => {
    const t1 = makeTask({ id: 'ENG-1', uuid: 'u-1', title: 'Alpha', due: '2026-03-20', projectId: 'proj-1' });
    const t2 = makeTask({ id: 'ENG-2', uuid: 'u-2', title: 'Beta', due: '2026-03-05', projectId: 'proj-1' });
    const t3 = makeTask({ id: 'ENG-3', uuid: 'u-3', title: 'Gamma', due: '2026-03-10', projectId: 'proj-1' });
    mockLinear.fetchIssues.mockResolvedValue({
      tasks: [t1, t2, t3],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const { result, unmount } = await renderHook(() => useLinearData(undefined, 'proj-1'));
    expect(result.current.sortRules).toEqual([]);
    expect(result.current.rows.map((r) => r.id)).toEqual(['ENG-1', 'ENG-2', 'ENG-3']);

    // Create a customOrder first while unsorted
    act(() => {
      result.current.reorderTask('ENG-3', 'ENG-1', false);
    });
    expect(result.current.rows.map((r) => r.id)).toEqual(['ENG-3', 'ENG-1', 'ENG-2']);

    // Cycle due: none -> asc -> desc -> none
    act(() => {
      result.current.toggleSort('due');
    });
    expect(result.current.sortRules).toEqual([{ key: 'due', direction: 'asc' }]);
    expect(result.current.rows.map((r) => r.id)).toEqual(['ENG-2', 'ENG-3', 'ENG-1']);
    expect(JSON.parse(localStorage.getItem('linear_sort_proj-1') ?? 'null')).toEqual([
      { key: 'due', direction: 'asc' },
    ]);

    // Guard reorderTask while sorted and preserve customOrder
    act(() => {
      result.current.reorderTask('ENG-1', 'ENG-2', false);
    });
    expect(toastMocks.toast).toHaveBeenCalledWith('Clear active sort to reorder rows manually', 'info');
    expect(result.current.rows.map((r) => r.id)).toEqual(['ENG-2', 'ENG-3', 'ENG-1']);

    act(() => {
      result.current.toggleSort('due');
    });
    expect(result.current.sortRules).toEqual([{ key: 'due', direction: 'desc' }]);
    expect(result.current.rows.map((r) => r.id)).toEqual(['ENG-1', 'ENG-3', 'ENG-2']);

    // Switching column resets to asc on the new column
    act(() => {
      result.current.toggleSort('task');
    });
    expect(result.current.sortRules).toEqual([{ key: 'task', direction: 'asc' }]);
    expect(result.current.rows.map((r) => r.id)).toEqual(['ENG-1', 'ENG-2', 'ENG-3']);

    // Reconcile clears sort when sorted column is hidden; clearSort clears directly
    act(() => {
      result.current.toggleSort('due');
      result.current.reconcileSortColumns(['id', 'task']);
    });
    expect(result.current.sortRules).toEqual([]);
    expect(localStorage.getItem('linear_sort_proj-1')).toBeNull();
    // Preserved customOrder is restored once sort clears
    expect(result.current.rows.map((r) => r.id)).toEqual(['ENG-3', 'ENG-1', 'ENG-2']);

    // Re-apply sort, unmount, and verify persistence reloads on fresh hook mount
    act(() => {
      result.current.toggleSort('due');
    });
    expect(JSON.parse(localStorage.getItem('linear_sort_proj-1') ?? 'null')).toEqual([
      { key: 'due', direction: 'asc' },
    ]);
    await unmount();

    const remounted = await renderHook(() => useLinearData(undefined, 'proj-1'));
    expect(remounted.result.current.sortRules).toEqual([{ key: 'due', direction: 'asc' }]);
    expect(remounted.result.current.rows.map((r) => r.id)).toEqual(['ENG-2', 'ENG-3', 'ENG-1']);

    act(() => {
      remounted.result.current.clearSort();
    });
    expect(remounted.result.current.sortRules).toEqual([]);
    expect(localStorage.getItem('linear_sort_proj-1')).toBeNull();
  });

  it('supports additive Shift+Click sort cycling, setSortRules validation/deduping, and partial column-hide reconciliation (IT-296)', async () => {
    const t1 = makeTask({
      id: 'ENG-1',
      uuid: 'u-1',
      title: 'Alpha',
      priorityVal: 2,
      due: '2026-03-20',
      projectId: 'proj-1',
    });
    const t2 = makeTask({
      id: 'ENG-2',
      uuid: 'u-2',
      title: 'Beta',
      priorityVal: 2,
      due: '2026-03-05',
      projectId: 'proj-1',
    });
    const t3 = makeTask({
      id: 'ENG-3',
      uuid: 'u-3',
      title: 'Gamma',
      priorityVal: 1,
      due: '2026-03-30',
      projectId: 'proj-1',
    });
    mockLinear.fetchIssues.mockResolvedValue({
      tasks: [t1, t2, t3],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData(undefined, 'proj-1'));

    // Additive toggleSort appends new rule as asc
    act(() => {
      result.current.toggleSort('priority', false);
      result.current.toggleSort('due', true);
    });
    expect(result.current.sortRules).toEqual([
      { key: 'priority', direction: 'asc' },
      { key: 'due', direction: 'asc' },
    ]);
    expect(result.current.rows.map((r) => r.id)).toEqual(['ENG-3', 'ENG-2', 'ENG-1']);

    // Additive toggleSort on existing asc rule flips it to desc in place
    act(() => {
      result.current.toggleSort('due', true);
    });
    expect(result.current.sortRules).toEqual([
      { key: 'priority', direction: 'asc' },
      { key: 'due', direction: 'desc' },
    ]);
    expect(result.current.rows.map((r) => r.id)).toEqual(['ENG-3', 'ENG-1', 'ENG-2']);

    // Additive toggleSort on existing asc rule flips it to desc in place, and a second Shift+Click removes it
    act(() => {
      result.current.toggleSort('priority', true);
    });
    expect(result.current.sortRules).toEqual([
      { key: 'priority', direction: 'desc' },
      { key: 'due', direction: 'desc' },
    ]);
    act(() => {
      result.current.toggleSort('priority', true);
    });
    expect(result.current.sortRules).toEqual([{ key: 'due', direction: 'desc' }]);

    // Plain click when other columns are sorted replaces with single asc rule
    act(() => {
      result.current.toggleSort('priority', true);
      result.current.toggleSort('due', false);
    });
    expect(result.current.sortRules).toEqual([{ key: 'due', direction: 'asc' }]);

    // setSortRules validates, dedupes keys, and persists per-scope
    act(() => {
      result.current.setSortRules([
        { key: 'priority', direction: 'asc' },
        { key: 'due', direction: 'desc' },
        { key: 'priority', direction: 'desc' },
      ]);
    });
    expect(result.current.sortRules).toEqual([
      { key: 'priority', direction: 'asc' },
      { key: 'due', direction: 'desc' },
    ]);
    expect(JSON.parse(localStorage.getItem('linear_sort_proj-1') ?? 'null')).toEqual([
      { key: 'priority', direction: 'asc' },
      { key: 'due', direction: 'desc' },
    ]);

    // Partial column hide preserves remaining visible sort rules in order
    act(() => {
      result.current.reconcileSortColumns(['id', 'task', 'due']);
    });
    expect(result.current.sortRules).toEqual([{ key: 'due', direction: 'desc' }]);
    expect(JSON.parse(localStorage.getItem('linear_sort_proj-1') ?? 'null')).toEqual([
      { key: 'due', direction: 'desc' },
    ]);
  });
});

describe('IT-292 initialLoading & silentRefresh loading lifecycle', () => {
  beforeEach(() => {
    setupDom();
    toastMocks.clear();
    vi.clearAllMocks();

    mockLinear.fetchInitiatives.mockReset();
    mockLinear.fetchProjectDirectory.mockReset();
    mockLinear.fetchProjectMilestonesBatch.mockReset();
    mockLinear.fetchIssues.mockReset();

    mockLinear.fetchProjects.mockResolvedValue([{ id: 'proj-1', name: 'Project Alpha' }]);
    mockLinear.fetchProjectRelations.mockResolvedValue([]);
    mockLinear.fetchProjectStatuses.mockResolvedValue([]);
    mockLinear.fetchProjectMilestonesBatch.mockResolvedValue(new Map());
    mockLinear.fetchEntityExternalLinks.mockResolvedValue({ url: null, externalLinks: [] });
    mockLinear.fetchWorkflowStates.mockResolvedValue(mockWorkflowStates);
    mockLinear.fetchAssignableUsers.mockResolvedValue([]);
  });

  afterEach(async () => {
    await cleanupHooks();
    teardownDom();
    vi.unstubAllGlobals();
  });

  it.each([
    { label: 'workspace', requested: { kind: 'workspace' as const, value: '' } },
    { label: 'initiative', requested: { kind: 'initiative' as const, value: 'init-1' } },
    { label: 'none', requested: { kind: 'none' as const, value: '' } },
    { label: 'project', requested: { kind: 'project' as const, value: 'proj-1' } },
  ])('keeps loading=true from first paint until directory and initial $label scope settle', async ({ requested }) => {
    let resolveInits!: (v: unknown) => void;
    let resolveDir!: (v: unknown) => void;
    let resolveMilestones!: (v: Map<string, unknown>) => void;
    let resolveIssues!: (v: unknown) => void;

    mockLinear.fetchInitiatives.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveInits = resolve;
        }),
    );
    mockLinear.fetchProjectDirectory.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveDir = resolve;
        }),
    );
    if (requested.kind === 'project') {
      mockLinear.fetchIssues.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveIssues = resolve;
          }),
      );
    } else {
      mockLinear.fetchProjectMilestonesBatch.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveMilestones = resolve;
          }),
      );
    }

    const renderLoadingSnapshots: boolean[] = [];
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    let latest!: ReturnType<typeof useLinearData>;
    function Harness() {
      const state = useLinearData(undefined, requested);
      latest = state;
      renderLoadingSnapshots.push(state.loading);
      return null;
    }

    try {
      await act(async () => {
        root.render(createElement(Harness));
        await Promise.resolve();
      });

      // First paint and pending directory load must expose loading=true immediately
      expect(renderLoadingSnapshots[0]).toBe(true);
      expect(latest.loading).toBe(true);

      await act(async () => {
        resolveInits([
          {
            id: 'init-1',
            slugId: 'I-1',
            name: 'Init 1',
            description: '',
            content: '',
            url: '',
            status: 'Active',
            statusType: 'started',
            health: null,
            priorityVal: 1,
            priority: 'Urgent',
            ownerName: 'Alice',
            ownerId: 'u-1',
            startDate: null,
            targetDate: '2027-01-01',
            targetDateResolution: null,
            parentInitiativeId: null,
          },
        ]);
        resolveDir([
          {
            id: 'proj-1',
            name: 'Project Alpha',
            description: '',
            url: '',
            startDate: '2026-03-01',
            startDateResolution: null,
            targetDate: '2026-06-30',
            targetDateResolution: null,
            status: 'Planned',
            statusId: 'ps-1',
            statusType: 'unstarted',
            priorityVal: 0,
            priority: 'None',
            leadName: 'Bob',
            leadId: 'u-2',
            initiativeIds: requested.kind === 'initiative' ? ['init-1'] : [],
            milestones: [],
          },
        ]);
        await new Promise((r) => setTimeout(r, 0));
      });

      // Directory resolved, but initial scope request (issues for project, milestones batch for non-project) is still pending
      expect(latest.loading).toBe(true);

      if (requested.kind === 'project') {
        await act(async () => {
          resolveIssues({
            tasks: [makeTask({ id: 'ENG-1', uuid: 'u-1', projectId: 'proj-1' })],
            unscheduledTasks: [],
            externalTasks: [],
            externalUnscheduledTasks: [],
            projectName: 'Project Alpha',
            milestones: [],
          });
          await new Promise((r) => setTimeout(r, 0));
        });
      } else {
        await act(async () => {
          resolveMilestones(new Map());
          await new Promise((r) => setTimeout(r, 0));
        });
      }

      expect(latest.loading).toBe(false);

      // Background silentRefresh via visibilitychange must keep loading=false
      let resolveRefreshDir!: (v: unknown) => void;
      let resolveRefreshIssues!: (v: unknown) => void;
      if (requested.kind === 'project') {
        mockLinear.fetchIssues.mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveRefreshIssues = resolve;
            }),
        );
      } else {
        mockLinear.fetchInitiatives.mockResolvedValue([]);
        mockLinear.fetchProjectDirectory.mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveRefreshDir = resolve;
            }),
        );
      }

      await act(async () => {
        visibilityListener?.();
        await Promise.resolve();
      });
      expect(latest.loading).toBe(false);

      await act(async () => {
        if (requested.kind === 'project') {
          resolveRefreshIssues({
            tasks: [makeTask({ id: 'ENG-1', uuid: 'u-1', projectId: 'proj-1' })],
            unscheduledTasks: [],
            externalTasks: [],
            externalUnscheduledTasks: [],
            projectName: 'Project Alpha',
            milestones: [],
          });
        } else {
          resolveRefreshDir([]);
        }
        await new Promise((r) => setTimeout(r, 0));
      });
      expect(latest.loading).toBe(false);
    } finally {
      await act(async () => {
        await Promise.resolve();
        root.unmount();
      });
      container.remove();
    }
  });

  it('clears initialLoading cleanly on empty workspace and on initial auth/directory failure without infinite loading', async () => {
    // 1. Empty workspace (0 initiatives, 0 projects)
    mockLinear.fetchInitiatives.mockResolvedValueOnce([]);
    mockLinear.fetchProjectDirectory.mockResolvedValueOnce([]);
    mockLinear.fetchProjectStatuses.mockResolvedValueOnce([]);
    mockLinear.fetchProjects.mockResolvedValueOnce([]);

    const { result: emptyResult } = await renderHook(() => useLinearData(undefined, { kind: 'workspace', value: '' }));
    expect(emptyResult.current.loading).toBe(false);
    expect(emptyResult.current.error).toBe('');
    expect(emptyResult.current.rows).toEqual([]);

    // 2. LinearAuthExpired on initial loadDirectory clears loading and calls onAuthError
    const onAuthError = vi.fn();
    mockLinear.fetchInitiatives.mockRejectedValueOnce(new LinearAuthExpired('Token expired'));
    mockLinear.fetchProjectDirectory.mockResolvedValueOnce([]);
    mockLinear.fetchProjectStatuses.mockResolvedValueOnce([]);

    const { result: authResult } = await renderHook(() => useLinearData(onAuthError, { kind: 'workspace', value: '' }));
    expect(authResult.current.loading).toBe(false);
    expect(onAuthError).toHaveBeenCalledTimes(1);

    // 3. Generic directory error clears loading and exposes error
    mockLinear.fetchInitiatives.mockResolvedValueOnce([]);
    mockLinear.fetchProjectDirectory.mockRejectedValueOnce(new Error('Network down'));
    mockLinear.fetchProjects.mockRejectedValueOnce(new Error('Network down'));
    mockLinear.fetchProjectStatuses.mockResolvedValueOnce([]);

    const { result: errResult } = await renderHook(() => useLinearData(undefined, { kind: 'workspace', value: '' }));
    expect(errResult.current.loading).toBe(false);
    expect(errResult.current.error).toContain('Network down');
  });

  it('keeps loading=false during 30s interval silentRefresh while showing loading=true on uncached project switch', async () => {
    vi.useFakeTimers();
    try {
      mockLinear.fetchInitiatives.mockResolvedValue([]);
      mockLinear.fetchProjectDirectory.mockResolvedValue([
        {
          id: 'proj-1',
          name: 'Project Alpha',
          description: '',
          url: '',
          startDate: '2026-03-01',
          startDateResolution: null,
          targetDate: '2026-06-30',
          targetDateResolution: null,
          status: 'Planned',
          statusId: 'ps-1',
          statusType: 'unstarted',
          priorityVal: 0,
          priority: 'None',
          leadName: 'Bob',
          leadId: 'u-2',
          initiativeIds: [],
          milestones: [],
        },
        {
          id: 'proj-2',
          name: 'Project Beta',
          description: '',
          url: '',
          startDate: '2026-03-01',
          startDateResolution: null,
          targetDate: '2026-06-30',
          targetDateResolution: null,
          status: 'Planned',
          statusId: 'ps-1',
          statusType: 'unstarted',
          priorityVal: 0,
          priority: 'None',
          leadName: 'Bob',
          leadId: 'u-2',
          initiativeIds: [],
          milestones: [],
        },
      ]);
      mockLinear.fetchProjectMilestonesBatch.mockResolvedValue(new Map());
      mockLinear.fetchIssues.mockResolvedValue({
        tasks: [makeTask({ id: 'ENG-1', uuid: 'u-1', projectId: 'proj-1' })],
        unscheduledTasks: [],
        externalTasks: [],
        externalUnscheduledTasks: [],
        projectName: 'Project Alpha',
        milestones: [],
      });

      const { result } = await renderHook(() => useLinearData(undefined, { kind: 'project', value: 'proj-1' }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(result.current.loading).toBe(false);

      // 30s poll fires silentRefresh -> loading stays false while fetch is in flight
      let resolvePoll!: (v: unknown) => void;
      mockLinear.fetchIssues.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolvePoll = resolve;
          }),
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(mockLinear.fetchIssues).toHaveBeenCalledTimes(2);
      expect(result.current.loading).toBe(false);

      await act(async () => {
        resolvePoll({
          tasks: [makeTask({ id: 'ENG-1', uuid: 'u-1', projectId: 'proj-1' })],
          unscheduledTasks: [],
          externalTasks: [],
          externalUnscheduledTasks: [],
          projectName: 'Project Alpha',
          milestones: [],
        });
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(result.current.loading).toBe(false);

      // Uncached project switch sets loading=true until fetch resolves
      let resolveProj2!: (v: unknown) => void;
      mockLinear.fetchIssues.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveProj2 = resolve;
          }),
      );
      act(() => {
        result.current.selectScope({ kind: 'project', id: 'proj-2' });
      });
      expect(result.current.loading).toBe(true);

      await act(async () => {
        resolveProj2({
          tasks: [],
          unscheduledTasks: [],
          externalTasks: [],
          externalUnscheduledTasks: [],
          projectName: 'Project Beta',
          milestones: [],
        });
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(result.current.loading).toBe(false);

      // Switching back to cached proj-1 renders immediately with loading=false
      act(() => {
        result.current.selectScope({ kind: 'project', id: 'proj-1' });
      });
      expect(result.current.loading).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('loads and prunes projectRelations against projectsById, degrades gracefully on failure, preserves on silent refresh, and propagates LinearAuthExpired (IT-225)', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const makeDirProj = (id: string, name: string) => ({
      id,
      name,
      description: '',
      url: '',
      startDate: '2026-03-01',
      startDateResolution: null,
      targetDate: '2026-06-30',
      targetDateResolution: null,
      status: 'Planned',
      statusId: 'ps-1',
      statusType: 'unstarted' as const,
      priorityVal: 0,
      priority: 'None' as const,
      leadName: 'Bob',
      leadId: 'u-2',
      initiativeIds: [],
      milestones: [],
    });

    mockLinear.fetchInitiatives.mockResolvedValue([]);
    mockLinear.fetchProjectDirectory.mockResolvedValue([makeDirProj('proj-a', 'Alpha'), makeDirProj('proj-b', 'Beta')]);
    mockLinear.fetchProjectRelations.mockResolvedValue([
      {
        id: 'rel-valid',
        projectId: 'proj-a',
        relatedProjectId: 'proj-b',
        anchorType: 'end',
        relatedAnchorType: 'start',
        projectMilestoneId: null,
        relatedProjectMilestoneId: null,
      },
      {
        id: 'rel-dangling-source',
        projectId: 'proj-missing',
        relatedProjectId: 'proj-b',
        anchorType: 'end',
        relatedAnchorType: 'start',
        projectMilestoneId: null,
        relatedProjectMilestoneId: null,
      },
      {
        id: 'rel-dangling-target',
        projectId: 'proj-a',
        relatedProjectId: 'proj-archived',
        anchorType: 'end',
        relatedAnchorType: 'start',
        projectMilestoneId: null,
        relatedProjectMilestoneId: null,
      },
    ]);

    const { result } = await renderHook(() => useLinearData(undefined, { kind: 'workspace', value: '' }));
    expect(result.current.projectRelations).toEqual([
      {
        id: 'rel-valid',
        projectId: 'proj-a',
        relatedProjectId: 'proj-b',
        anchorType: 'end',
        relatedAnchorType: 'start',
        projectMilestoneId: null,
        relatedProjectMilestoneId: null,
      },
    ]);

    // Silent refresh failure preserves existing projectRelations and warns
    mockLinear.fetchProjectRelations.mockRejectedValueOnce(new Error('Schema field missing'));
    await act(async () => {
      visibilityListener?.();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(warnSpy).toHaveBeenCalled();
    expect(result.current.projectRelations).toHaveLength(1);
    expect(result.current.error).toBe('');

    // Non-silent refresh failure degrades gracefully to [] and warns
    warnSpy.mockClear();
    mockLinear.fetchProjectRelations.mockRejectedValueOnce(new Error('503 Upstream'));
    await act(async () => {
      result.current.refresh();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(warnSpy).toHaveBeenCalled();
    expect(result.current.projectRelations).toEqual([]);
    expect(result.current.error).toBe('');

    // LinearAuthExpired from fetchProjectRelations propagates to onAuthError
    const onAuthError = vi.fn();
    mockLinear.fetchProjectRelations.mockRejectedValueOnce(new LinearAuthExpired('Token expired'));
    await renderHook(() => useLinearData(onAuthError, { kind: 'workspace', value: '' }));
    expect(onAuthError).toHaveBeenCalledTimes(1);

    warnSpy.mockRestore();
  });
});

describe('useLinearData IT-285 cascade schedule wiring', () => {
  beforeEach(() => {
    setupDom();
    toastMocks.clear();
    vi.clearAllMocks();

    mockLinear.fetchProjects.mockResolvedValue([{ id: 'proj-1', name: 'Project Alpha' }]);
    mockLinear.fetchInitiatives.mockResolvedValue([]);
    mockLinear.fetchProjectDirectory.mockResolvedValue([]);
    mockLinear.fetchProjectStatuses.mockResolvedValue([]);
    mockLinear.fetchProjectMilestonesBatch.mockResolvedValue(new Map());
    mockLinear.fetchEntityExternalLinks.mockResolvedValue({ url: null, externalLinks: [] });
    mockLinear.fetchWorkflowStates.mockResolvedValue(mockWorkflowStates);
    mockLinear.fetchAssignableUsers.mockResolvedValue([]);
    mockLinear.updateIssueDueDate.mockResolvedValue(undefined);
    mockLinear.updateIssueStartDate.mockResolvedValue(undefined);
    mockLinear.updateIssueSchedule.mockResolvedValue(undefined);
    mockLinear.writeIssueScheduleImmediate.mockResolvedValue(undefined);
    mockLinear.createIssueRelation.mockResolvedValue(undefined);
    mockLinear.removeIssueRelation.mockResolvedValue(undefined);
  });

  afterEach(async () => {
    await cleanupHooks();
    teardownDom();
    vi.unstubAllGlobals();
  });

  it('cascades push-out and pull-in locally on reschedule, rescheduleRange, and rescheduleStart with daysOff, and reverts on undo/failure', async () => {
    const holiday = {
      id: 'h-1',
      label: 'Thu Holiday',
      startDate: '2026-03-05',
      endDate: '2026-03-05',
      assigneeName: null,
    };

    mockLinear.fetchIssues.mockResolvedValue({
      tasks: [
        makeTask({
          id: 'ENG-1',
          uuid: 'u-1',
          startDate: '2026-03-02',
          due: '2026-03-03',
          blocks: ['ENG-2'],
        }),
        makeTask({
          id: 'ENG-2',
          uuid: 'u-2',
          startDate: '2026-03-04',
          due: '2026-03-06', // Wed Mar 4 + Fri Mar 6 = 2 workdays (Thu Mar 5 is holiday)
          blockedBy: ['ENG-1'],
          blocks: ['ENG-3'],
        }),
        makeTask({
          id: 'ENG-3',
          uuid: 'u-3',
          startDate: '2026-03-09',
          due: '2026-03-09', // 1 workday
          blockedBy: ['ENG-2'],
        }),
      ],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData(undefined, undefined, [holiday]));

    // 1. Push-out via reschedule: ENG-1 moves to due Wed Mar 4 -> ENG-2 skips Thu Mar 5 holiday (Fri Mar 6 - Mon Mar 9), ENG-3 -> Tue Mar 10
    await act(async () => {
      await result.current.reschedule('u-1', '2026-03-04');
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-1')).toMatchObject({
      startDate: '2026-03-02',
      due: '2026-03-04',
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')).toMatchObject({
      startDate: '2026-03-06',
      due: '2026-03-09',
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-3')).toMatchObject({
      startDate: '2026-03-10',
      due: '2026-03-10',
    });
    expect(mockLinear.updateIssueDueDate).toHaveBeenCalledTimes(1);

    // Undo restores root AND downstream cascaded tasks
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-1')).toMatchObject({
      startDate: '2026-03-02',
      due: '2026-03-03',
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')).toMatchObject({
      startDate: '2026-03-04',
      due: '2026-03-06',
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-3')).toMatchObject({
      startDate: '2026-03-09',
      due: '2026-03-09',
    });

    // 2. Pull-in via rescheduleRange: ENG-1 moves earlier to Mon Mar 2 - Mon Mar 2 -> ENG-2 pulls to Tue Mar 3 - Wed Mar 4, ENG-3 -> Fri Mar 6 (skipping Thu Mar 5 holiday)
    await act(async () => {
      await result.current.rescheduleRange('u-1', '2026-03-02', '2026-03-02');
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')).toMatchObject({
      startDate: '2026-03-03',
      due: '2026-03-04',
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-3')).toMatchObject({
      startDate: '2026-03-06',
      due: '2026-03-06',
    });

    // 3. Failure on root persist rolls back root AND downstream tasks
    mockLinear.updateIssueDueDate.mockRejectedValueOnce(new Error('Network error'));
    let ok = true;
    await act(async () => {
      ok = await result.current.reschedule('u-1', '2026-03-04');
    });
    expect(ok).toBe(false);
    expect(result.current.tasks.find((t) => t.id === 'ENG-1')).toMatchObject({
      startDate: '2026-03-02',
      due: '2026-03-02',
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')).toMatchObject({
      startDate: '2026-03-03',
      due: '2026-03-04',
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-3')).toMatchObject({
      startDate: '2026-03-06',
      due: '2026-03-06',
    });

    // 4. rescheduleStart does not alter due or falsely pull in downstream tasks
    await act(async () => {
      await result.current.rescheduleStart('u-2', '2026-03-04');
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')).toMatchObject({
      startDate: '2026-03-04',
      due: '2026-03-04',
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-3')).toMatchObject({
      startDate: '2026-03-06',
      due: '2026-03-06',
    });
  });

  it('cascades on createRelation and createRelationsByIdentifiers (including partial failure and undo)', async () => {
    mockLinear.fetchIssues.mockResolvedValue({
      tasks: [
        makeTask({ id: 'ENG-1', uuid: 'u-1', startDate: '2026-03-02', due: '2026-03-06' }),
        makeTask({ id: 'ENG-2', uuid: 'u-2', startDate: '2026-03-04', due: '2026-03-05', blocks: ['ENG-3'] }),
        makeTask({ id: 'ENG-3', uuid: 'u-3', startDate: '2026-03-06', due: '2026-03-09', blockedBy: ['ENG-2'] }),
      ],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData());

    // createRelation ENG-1 -> ENG-2 pushes ENG-2 and ENG-3 forward
    await act(async () => {
      await result.current.createRelation('ENG-1', 'ENG-2');
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')).toMatchObject({
      startDate: '2026-03-09',
      due: '2026-03-10',
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-3')).toMatchObject({
      startDate: '2026-03-11',
      due: '2026-03-12',
    });

    // Undo reverts both the relation and the cascaded dates
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-1')?.blocks).toEqual([]);
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')).toMatchObject({
      startDate: '2026-03-04',
      due: '2026-03-05',
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-3')).toMatchObject({
      startDate: '2026-03-06',
      due: '2026-03-09',
    });

    // createRelationsByIdentifiers: ENG-2 blockedBy ENG-1 (succeeds) and MISSING-X (lookup fails), or EXT-FAIL (persist fails)
    const extFail = makeTask({
      id: 'EXT-FAIL',
      uuid: 'u-ext-fail',
      isExternal: true,
      projectId: 'proj-ext',
      projectName: 'Ext',
      startDate: '2026-03-02',
      due: '2026-03-13',
    });
    mockLinear.fetchIssueByIdentifier.mockResolvedValueOnce({
      task: extFail,
      projectSummary: { id: 'proj-ext', name: 'Ext', startDate: null, targetDate: null, milestones: [] },
    });
    mockLinear.createIssueRelation.mockImplementation((srcUuid: string) =>
      srcUuid === 'u-ext-fail' ? Promise.reject(new Error('500')) : Promise.resolve(undefined),
    );

    await act(async () => {
      await result.current.createRelationsByIdentifiers('ENG-2', 'blockedBy', ['ENG-1', 'EXT-FAIL']);
    });

    // EXT-FAIL failed, so ENG-2 is constrained only by ENG-1 (due Mar 6 -> Mon Mar 9), NOT EXT-FAIL (due Mar 13)!
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')).toMatchObject({
      startDate: '2026-03-09',
      due: '2026-03-10',
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-3')).toMatchObject({
      startDate: '2026-03-11',
      due: '2026-03-12',
    });

    // Undo restores ENG-2 and ENG-3
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')).toMatchObject({
      startDate: '2026-03-04',
      due: '2026-03-05',
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-3')).toMatchObject({
      startDate: '2026-03-06',
      due: '2026-03-09',
    });
  });

  it('reverts downstream tasks cleanly when DebounceCancelled precedes a failing reschedule', async () => {
    mockLinear.fetchIssues.mockResolvedValue({
      tasks: [
        makeTask({ id: 'ENG-1', uuid: 'u-1', startDate: '2026-03-02', due: '2026-03-03', blocks: ['ENG-2'] }),
        makeTask({ id: 'ENG-2', uuid: 'u-2', startDate: '2026-03-04', due: '2026-03-05', blockedBy: ['ENG-1'] }),
      ],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData());

    let rejectFirst!: (e: unknown) => void;
    mockLinear.updateIssueDueDate
      .mockImplementationOnce(
        () =>
          new Promise<void>((_res, rej) => {
            rejectFirst = rej;
          }),
      )
      .mockRejectedValueOnce(new Error('Server Error'));

    let p1!: Promise<boolean>;
    let p2!: Promise<boolean>;
    await act(async () => {
      p1 = result.current.reschedule('u-1', '2026-03-06');
      await Promise.resolve();
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')).toMatchObject({
      startDate: '2026-03-09',
      due: '2026-03-10',
    });

    await act(async () => {
      p2 = result.current.reschedule('u-1', '2026-03-10');
      rejectFirst(new DebounceCancelled());
      expect(await p1).toBe(false);
      expect(await p2).toBe(false);
    });

    expect(result.current.tasks.find((t) => t.id === 'ENG-1')).toMatchObject({
      startDate: '2026-03-02',
      due: '2026-03-03',
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')).toMatchObject({
      startDate: '2026-03-04',
      due: '2026-03-05',
    });
  });

  it('prunes stale downstream originals when a second debounced edit shrinks the cascade and preserves concurrent edits on undo', async () => {
    mockLinear.fetchIssues.mockResolvedValue({
      tasks: [
        makeTask({ id: 'ENG-1', uuid: 'u-1', startDate: '2026-03-02', due: '2026-03-03', blocks: ['ENG-2'] }),
        makeTask({
          id: 'ENG-2',
          uuid: 'u-2',
          startDate: '2026-03-04',
          due: '2026-03-05',
          blockedBy: ['ENG-1'],
          blocks: ['ENG-3'],
        }),
        makeTask({ id: 'ENG-3', uuid: 'u-3', startDate: '2026-03-11', due: '2026-03-12', blockedBy: ['ENG-2'] }),
      ],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData());

    let rejectFirst!: (e: unknown) => void;
    mockLinear.updateIssueDueDate
      .mockImplementationOnce(
        () =>
          new Promise<void>((_res, rej) => {
            rejectFirst = rej;
          }),
      )
      .mockResolvedValue(undefined);

    let p1!: Promise<boolean>;
    let p2!: Promise<boolean>;
    // Call 1 cascades both ENG-2 and ENG-3 (ENG-1 due Mar 10 -> ENG-2 Mar 11-12, ENG-3 Mar 13-16)
    await act(async () => {
      p1 = result.current.reschedule('u-1', '2026-03-10');
      await Promise.resolve();
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-3')).toMatchObject({
      startDate: '2026-03-13',
      due: '2026-03-16',
    });

    // Call 2 shrinks cascade to ENG-2 only (ENG-1 due Mar 5 -> ENG-2 Mar 6-9, ENG-3 restored to Mar 11-12)
    await act(async () => {
      p2 = result.current.reschedule('u-1', '2026-03-05');
      rejectFirst(new DebounceCancelled());
      expect(await p1).toBe(false);
      expect(await p2).toBe(true);
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-3')).toMatchObject({
      startDate: '2026-03-11',
      due: '2026-03-12',
    });

    // User subsequently edits ENG-3 directly; undoing Call 2 via toast action (and rolling back undo on error) must NOT overwrite ENG-3
    const call2Toast = [...toastMocks.toasts].reverse().find((t) => t.action?.label === 'Undo');
    expect(call2Toast?.action?.onClick).toBeDefined();

    await act(async () => {
      await result.current.reschedule('u-3', '2026-03-20');
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-3')).toMatchObject({
      startDate: '2026-03-11',
      due: '2026-03-20',
    });

    // Fail undo persist once so both revertCollection AND rollbackRevert execute
    mockLinear.updateIssueDueDate.mockRejectedValueOnce(new Error('Undo failed'));
    await act(async () => {
      call2Toast?.action?.onClick?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-1')).toMatchObject({
      startDate: '2026-03-02',
      due: '2026-03-05',
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')).toMatchObject({
      startDate: '2026-03-06',
      due: '2026-03-09',
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-3')).toMatchObject({
      startDate: '2026-03-11',
      due: '2026-03-20',
    });

    // Concurrent status change during a pending debounce group must not be overwritten by stale snapshot in cascadeInputTasks
    let rejectThird!: (e: unknown) => void;
    mockLinear.updateIssueDueDate
      .mockImplementationOnce(
        () =>
          new Promise<void>((_res, rej) => {
            rejectThird = rej;
          }),
      )
      .mockResolvedValueOnce(undefined);
    mockLinear.updateIssueState.mockResolvedValue(undefined);

    let p3!: Promise<boolean>;
    let p4!: Promise<boolean>;
    await act(async () => {
      p3 = result.current.reschedule('u-1', '2026-03-10');
      await Promise.resolve();
    });
    await act(async () => {
      const doneState = mockWorkflowStates[2];
      if (!doneState) throw new Error('Expected Done workflow state');
      await result.current.setTaskStatus('u-2', doneState); // Done
    });
    await act(async () => {
      p4 = result.current.reschedule('u-1', '2026-03-11');
      rejectThird(new DebounceCancelled());
      expect(await p3).toBe(false);
      expect(await p4).toBe(true);
    });
    const eng2After = result.current.tasks.find((t) => t.id === 'ENG-2');
    expect(eng2After?.status).toBe('Done');
    // ENG-2 was reverted to pre-p3 Mar 6-9 because it became Done before p4 planned (not left at p3's Mar 11-12)
    expect(eng2After).toMatchObject({ startDate: '2026-03-06', due: '2026-03-09' });
  });
});

describe('useLinearData IT-295 cascade batch persistence, rollback, and atomic undo', () => {
  beforeEach(() => {
    setupDom();
    toastMocks.clear();
    vi.clearAllMocks();

    mockLinear.fetchProjects.mockResolvedValue([{ id: 'proj-1', name: 'Project Alpha' }]);
    mockLinear.fetchInitiatives.mockResolvedValue([]);
    mockLinear.fetchProjectDirectory.mockResolvedValue([]);
    mockLinear.fetchProjectStatuses.mockResolvedValue([]);
    mockLinear.fetchProjectMilestonesBatch.mockResolvedValue(new Map());
    mockLinear.fetchEntityExternalLinks.mockResolvedValue({ url: null, externalLinks: [] });
    mockLinear.fetchWorkflowStates.mockResolvedValue(mockWorkflowStates);
    mockLinear.fetchAssignableUsers.mockResolvedValue([]);
    mockLinear.updateIssueDueDate.mockResolvedValue(undefined);
    mockLinear.updateIssueStartDate.mockResolvedValue(undefined);
    mockLinear.updateIssueSchedule.mockResolvedValue(undefined);
    mockLinear.writeIssueScheduleImmediate.mockResolvedValue(undefined);
    mockLinear.createIssueRelation.mockResolvedValue(undefined);
    mockLinear.removeIssueRelation.mockResolvedValue(undefined);
  });

  afterEach(async () => {
    await cleanupHooks();
    teardownDom();
    vi.unstubAllGlobals();
  });

  it('persists downstream cascade updates to Linear, announces cascade count in toast, and restores root + downstream in one atomic undo', async () => {
    mockLinear.fetchIssues.mockResolvedValue({
      tasks: [
        makeTask({ id: 'ENG-1', uuid: 'u-1', startDate: '2026-03-02', due: '2026-03-03', blocks: ['ENG-2'] }),
        makeTask({
          id: 'ENG-2',
          uuid: 'u-2',
          startDate: '2026-03-04',
          due: '2026-03-05',
          blockedBy: ['ENG-1'],
          blocks: ['ENG-3'],
        }),
        makeTask({ id: 'ENG-3', uuid: 'u-3', startDate: '2026-03-06', due: '2026-03-06', blockedBy: ['ENG-2'] }),
      ],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData());

    await act(async () => {
      const ok = await result.current.reschedule('u-1', '2026-03-05');
      expect(ok).toBe(true);
    });

    expect(mockLinear.updateIssueDueDate).toHaveBeenCalledWith('u-1', '2026-03-05');
    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledTimes(2);
    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledWith('u-2', {
      startDate: '2026-03-06',
      dueDate: '2026-03-09',
    });
    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledWith('u-3', {
      startDate: '2026-03-10',
      dueDate: '2026-03-10',
    });

    const successToast = toastMocks.toasts.find((t) => t.type === 'success');
    expect(successToast?.message).toBe('Updated ENG-1 (+2 cascaded)');

    mockLinear.updateIssueDueDate.mockClear();
    mockLinear.writeIssueScheduleImmediate.mockClear();

    await act(async () => {
      const undone = await result.current.undo();
      expect(undone).toBe(true);
    });

    expect(mockLinear.updateIssueDueDate).toHaveBeenCalledWith('u-1', '2026-03-03');
    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledTimes(2);
    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledWith('u-2', {
      startDate: '2026-03-04',
      dueDate: '2026-03-05',
    });
    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledWith('u-3', {
      startDate: '2026-03-06',
      dueDate: '2026-03-06',
    });
  });

  it('batches >4 downstream schedule writes in chunks of 4 on both forward persist and undo', async () => {
    const chain: Task[] = [
      makeTask({ id: 'ENG-1', uuid: 'u-1', startDate: '2026-03-02', due: '2026-03-02', blocks: ['ENG-2'] }),
      makeTask({
        id: 'ENG-2',
        uuid: 'u-2',
        startDate: '2026-03-03',
        due: '2026-03-03',
        blockedBy: ['ENG-1'],
        blocks: ['ENG-3'],
      }),
      makeTask({
        id: 'ENG-3',
        uuid: 'u-3',
        startDate: '2026-03-04',
        due: '2026-03-04',
        blockedBy: ['ENG-2'],
        blocks: ['ENG-4'],
      }),
      makeTask({
        id: 'ENG-4',
        uuid: 'u-4',
        startDate: '2026-03-05',
        due: '2026-03-05',
        blockedBy: ['ENG-3'],
        blocks: ['ENG-5'],
      }),
      makeTask({
        id: 'ENG-5',
        uuid: 'u-5',
        startDate: '2026-03-06',
        due: '2026-03-06',
        blockedBy: ['ENG-4'],
        blocks: ['ENG-6'],
      }),
      makeTask({
        id: 'ENG-6',
        uuid: 'u-6',
        startDate: '2026-03-09',
        due: '2026-03-09',
        blockedBy: ['ENG-5'],
        blocks: ['ENG-7'],
      }),
      makeTask({ id: 'ENG-7', uuid: 'u-7', startDate: '2026-03-10', due: '2026-03-10', blockedBy: ['ENG-6'] }),
    ];

    mockLinear.fetchIssues.mockResolvedValue({
      tasks: chain,
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData());

    const resolvers = new Map<string, () => void>();
    mockLinear.writeIssueScheduleImmediate.mockImplementation(
      (uuid: string) =>
        new Promise<void>((resolve) => {
          resolvers.set(uuid, resolve);
        }),
    );

    let forwardPromise!: Promise<boolean>;
    await act(async () => {
      forwardPromise = result.current.reschedule('u-1', '2026-03-03');
      await Promise.resolve();
      await Promise.resolve();
    });

    // Chunk 0 (first 4 downstream tasks) is in flight; chunk 1 (u-6, u-7) has not started yet
    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledTimes(4);
    expect([...resolvers.keys()]).toEqual(['u-2', 'u-3', 'u-4', 'u-5']);

    await act(async () => {
      for (const id of ['u-2', 'u-3', 'u-4', 'u-5']) resolvers.get(id)?.();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledTimes(6);
    expect(resolvers.has('u-6')).toBe(true);
    expect(resolvers.has('u-7')).toBe(true);

    await act(async () => {
      resolvers.get('u-6')?.();
      resolvers.get('u-7')?.();
      expect(await forwardPromise).toBe(true);
    });

    // Undo also chunks downstream restores in batches of 4
    resolvers.clear();
    mockLinear.writeIssueScheduleImmediate.mockClear();
    let undoPromise!: Promise<boolean>;
    await act(async () => {
      undoPromise = result.current.undo();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledTimes(4);
    await act(async () => {
      for (const id of ['u-2', 'u-3', 'u-4', 'u-5']) resolvers.get(id)?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledTimes(6);
    await act(async () => {
      resolvers.get('u-6')?.();
      resolvers.get('u-7')?.();
      expect(await undoPromise).toBe(true);
    });
  });

  it('rolls back all local edits and compensates root + succeeded downstream writes when a downstream persist fails', async () => {
    mockLinear.fetchIssues.mockResolvedValue({
      tasks: [
        makeTask({
          id: 'ENG-1',
          uuid: 'u-1',
          startDate: '2026-03-02',
          due: '2026-03-03',
          blocks: ['ENG-2', 'ENG-3', 'ENG-4'],
        }),
        makeTask({ id: 'ENG-2', uuid: 'u-2', startDate: '2026-03-04', due: '2026-03-05', blockedBy: ['ENG-1'] }),
        makeTask({
          id: 'ENG-3',
          uuid: 'u-3',
          startDate: null,
          due: '2026-03-04',
          isDueImplicit: true,
          blockedBy: ['ENG-1'],
        }),
        makeTask({ id: 'ENG-4', uuid: 'u-4', startDate: '2026-03-04', due: '2026-03-05', blockedBy: ['ENG-1'] }),
      ],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData());

    const immediateCalls: Array<{ uuid: string; patch: { startDate?: string | null; dueDate?: string | null } }> = [];
    mockLinear.writeIssueScheduleImmediate.mockImplementation(
      (uuid: string, patch: { startDate?: string | null; dueDate?: string | null }) => {
        immediateCalls.push({ uuid, patch });
        if (uuid === 'u-3' && patch.dueDate === '2026-03-06') {
          return Promise.reject(new Error('Downstream 500'));
        }
        return Promise.resolve();
      },
    );

    let ok = true;
    await act(async () => {
      ok = await result.current.reschedule('u-1', '2026-03-05');
    });

    expect(ok).toBe(false);
    // All local tasks restored to pre-cascade dates
    expect(result.current.tasks.find((t) => t.id === 'ENG-1')).toMatchObject({
      startDate: '2026-03-02',
      due: '2026-03-03',
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')).toMatchObject({
      startDate: '2026-03-04',
      due: '2026-03-05',
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-3')).toMatchObject({
      startDate: null,
      due: '2026-03-04',
      isDueImplicit: true,
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-4')).toMatchObject({
      startDate: '2026-03-04',
      due: '2026-03-05',
    });

    // Forward calls (u-2, u-3 failed, u-4) + compensating calls (root u-1, u-2, u-4; NOT u-3)
    expect(immediateCalls.slice(3)).toEqual([
      { uuid: 'u-1', patch: { startDate: '2026-03-02', dueDate: '2026-03-03' } },
      { uuid: 'u-2', patch: { startDate: '2026-03-04', dueDate: '2026-03-05' } },
      { uuid: 'u-4', patch: { startDate: '2026-03-04', dueDate: '2026-03-05' } },
    ]);
    expect(toastMocks.toastError).toHaveBeenCalledWith(
      'Failed to update due date: Downstream 500',
      expect.any(Function),
    );
    expect(await result.current.undo()).toBe(false);
  });

  it('aborts remaining chunks immediately on LinearAuthExpired without issuing compensating writes', async () => {
    const onAuthError = vi.fn();
    const chain: Task[] = [
      makeTask({ id: 'ENG-1', uuid: 'u-1', startDate: '2026-03-02', due: '2026-03-02', blocks: ['ENG-2'] }),
      makeTask({
        id: 'ENG-2',
        uuid: 'u-2',
        startDate: '2026-03-03',
        due: '2026-03-03',
        blockedBy: ['ENG-1'],
        blocks: ['ENG-3'],
      }),
      makeTask({
        id: 'ENG-3',
        uuid: 'u-3',
        startDate: '2026-03-04',
        due: '2026-03-04',
        blockedBy: ['ENG-2'],
        blocks: ['ENG-4'],
      }),
      makeTask({
        id: 'ENG-4',
        uuid: 'u-4',
        startDate: '2026-03-05',
        due: '2026-03-05',
        blockedBy: ['ENG-3'],
        blocks: ['ENG-5'],
      }),
      makeTask({
        id: 'ENG-5',
        uuid: 'u-5',
        startDate: '2026-03-06',
        due: '2026-03-06',
        blockedBy: ['ENG-4'],
        blocks: ['ENG-6'],
      }),
      makeTask({ id: 'ENG-6', uuid: 'u-6', startDate: '2026-03-09', due: '2026-03-09', blockedBy: ['ENG-5'] }),
    ];

    mockLinear.fetchIssues.mockResolvedValue({
      tasks: chain,
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData(onAuthError));

    mockLinear.writeIssueScheduleImmediate.mockImplementation((uuid: string) =>
      uuid === 'u-3' ? Promise.reject(new LinearAuthExpired()) : Promise.resolve(),
    );

    let ok = true;
    await act(async () => {
      ok = await result.current.reschedule('u-1', '2026-03-03');
    });

    expect(ok).toBe(false);
    // Only chunk 0 (u-2, u-3, u-4, u-5) was attempted; chunk 1 (u-6) and compensating writes never fired
    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledTimes(4);
    expect(mockLinear.writeIssueScheduleImmediate).not.toHaveBeenCalledWith('u-6', expect.anything());
    expect(onAuthError).toHaveBeenCalledTimes(1);
    expect(result.current.tasks.find((t) => t.id === 'ENG-1')?.due).toBe('2026-03-02');
    expect(result.current.tasks.find((t) => t.id === 'ENG-6')?.due).toBe('2026-03-09');
  });

  it('skips downstream writes when DebounceCancelled supersedes the root edit', async () => {
    mockLinear.fetchIssues.mockResolvedValue({
      tasks: [
        makeTask({ id: 'ENG-1', uuid: 'u-1', startDate: '2026-03-02', due: '2026-03-03', blocks: ['ENG-2'] }),
        makeTask({ id: 'ENG-2', uuid: 'u-2', startDate: '2026-03-04', due: '2026-03-05', blockedBy: ['ENG-1'] }),
      ],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData());

    let rejectFirst!: (e: unknown) => void;
    mockLinear.updateIssueDueDate
      .mockImplementationOnce(
        () =>
          new Promise<void>((_res, rej) => {
            rejectFirst = rej;
          }),
      )
      .mockResolvedValueOnce(undefined);

    let p1!: Promise<boolean>;
    let p2!: Promise<boolean>;
    await act(async () => {
      p1 = result.current.reschedule('u-1', '2026-03-06');
      await Promise.resolve();
    });
    expect(mockLinear.writeIssueScheduleImmediate).not.toHaveBeenCalled();

    await act(async () => {
      p2 = result.current.reschedule('u-1', '2026-03-10');
      rejectFirst(new DebounceCancelled());
      expect(await p1).toBe(false);
      expect(await p2).toBe(true);
    });

    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledTimes(1);
    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledWith('u-2', {
      startDate: '2026-03-11',
      dueDate: '2026-03-12',
    });
  });

  it('compensates root + succeeded downstream writes and rolls back local state if downstream undo fails', async () => {
    mockLinear.fetchIssues.mockResolvedValue({
      tasks: [
        makeTask({ id: 'ENG-1', uuid: 'u-1', startDate: '2026-03-02', due: '2026-03-03', blocks: ['ENG-2', 'ENG-3'] }),
        makeTask({ id: 'ENG-2', uuid: 'u-2', startDate: '2026-03-04', due: '2026-03-05', blockedBy: ['ENG-1'] }),
        makeTask({ id: 'ENG-3', uuid: 'u-3', startDate: '2026-03-04', due: '2026-03-05', blockedBy: ['ENG-1'] }),
      ],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData());

    await act(async () => {
      expect(await result.current.reschedule('u-1', '2026-03-05')).toBe(true);
    });
    mockLinear.writeIssueScheduleImmediate.mockClear();

    const undoImmediateCalls: Array<{ uuid: string; patch: { startDate?: string | null; dueDate?: string | null } }> =
      [];
    mockLinear.writeIssueScheduleImmediate.mockImplementation(
      (uuid: string, patch: { startDate?: string | null; dueDate?: string | null }) => {
        undoImmediateCalls.push({ uuid, patch });
        if (uuid === 'u-3' && patch.dueDate === '2026-03-05') {
          return Promise.reject(new Error('Undo downstream 500'));
        }
        return Promise.resolve();
      },
    );

    await act(async () => {
      expect(await result.current.undo()).toBe(false);
    });

    // Local state rolled back to forward cascaded dates
    expect(result.current.tasks.find((t) => t.id === 'ENG-1')?.due).toBe('2026-03-05');
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')).toMatchObject({
      startDate: '2026-03-06',
      due: '2026-03-09',
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-3')).toMatchObject({
      startDate: '2026-03-06',
      due: '2026-03-09',
    });

    // Root and u-2 compensated back to forward dates after u-3 undo failed
    expect(undoImmediateCalls.slice(2)).toEqual([
      { uuid: 'u-1', patch: { startDate: '2026-03-02', dueDate: '2026-03-05' } },
      { uuid: 'u-2', patch: { startDate: '2026-03-06', dueDate: '2026-03-09' } },
    ]);
    expect(toastMocks.toastError).toHaveBeenCalledWith('Failed to undo ENG-1 due date: Undo downstream 500');
  });

  it('persists, rolls back, and atomically undoes createRelation and createRelationsByIdentifiers cascades', async () => {
    mockLinear.fetchIssues.mockResolvedValue({
      tasks: [
        makeTask({ id: 'ENG-1', uuid: 'u-1', startDate: '2026-03-02', due: '2026-03-06' }),
        makeTask({ id: 'ENG-2', uuid: 'u-2', startDate: '2026-03-04', due: '2026-03-05', blocks: ['ENG-3'] }),
        makeTask({ id: 'ENG-3', uuid: 'u-3', startDate: '2026-03-06', due: '2026-03-09', blockedBy: ['ENG-2'] }),
      ],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData());

    // 1. createRelation persists downstream cascade updates and atomically undoes relation + dates
    await act(async () => {
      await result.current.createRelation('ENG-1', 'ENG-2');
    });
    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledWith('u-2', {
      startDate: '2026-03-09',
      dueDate: '2026-03-10',
    });
    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledWith('u-3', {
      startDate: '2026-03-11',
      dueDate: '2026-03-12',
    });

    mockLinear.writeIssueScheduleImmediate.mockClear();
    await act(async () => {
      expect(await result.current.undo()).toBe(true);
    });
    expect(mockLinear.removeIssueRelation).toHaveBeenCalledWith('u-1', 'u-2');
    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledWith('u-2', {
      startDate: '2026-03-04',
      dueDate: '2026-03-05',
    });
    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledWith('u-3', {
      startDate: '2026-03-06',
      dueDate: '2026-03-09',
    });

    // 2. Downstream failure in createRelation rolls back relation (removeIssueRelation) + succeeded downstream task + local state
    mockLinear.removeIssueRelation.mockClear();
    mockLinear.writeIssueScheduleImmediate.mockImplementation((uuid: string, patch: { dueDate?: string | null }) => {
      if (uuid === 'u-3' && patch.dueDate === '2026-03-12') return Promise.reject(new Error('Cascade write failed'));
      return Promise.resolve();
    });

    await act(async () => {
      await result.current.createRelation('ENG-1', 'ENG-2');
    });
    expect(mockLinear.removeIssueRelation).toHaveBeenCalledWith('u-1', 'u-2');
    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledWith('u-2', {
      startDate: '2026-03-04',
      dueDate: '2026-03-05',
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-1')?.blocks).toEqual([]);
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')).toMatchObject({
      startDate: '2026-03-04',
      due: '2026-03-05',
    });
    expect(toastMocks.toastError).toHaveBeenCalledWith('Failed to create relation: Cascade write failed', undefined);

    // 3. createRelationsByIdentifiers: partial relation failure persists only finalUpdates, and downstream failure rolls back relations + dates
    mockLinear.writeIssueScheduleImmediate.mockReset().mockResolvedValue(undefined);
    mockLinear.removeIssueRelation.mockClear();
    const extFail = makeTask({
      id: 'EXT-FAIL',
      uuid: 'u-ext-fail',
      isExternal: true,
      projectId: 'proj-ext',
      projectName: 'Ext',
      startDate: '2026-03-02',
      due: '2026-03-13',
    });
    mockLinear.fetchIssueByIdentifier.mockResolvedValue({
      task: extFail,
      projectSummary: { id: 'proj-ext', name: 'Ext', startDate: null, targetDate: null, milestones: [] },
    });
    mockLinear.createIssueRelation.mockImplementation((srcUuid: string) =>
      srcUuid === 'u-ext-fail' ? Promise.reject(new Error('500')) : Promise.resolve(undefined),
    );

    await act(async () => {
      const res = await result.current.createRelationsByIdentifiers('ENG-2', 'blockedBy', ['ENG-1', 'EXT-FAIL']);
      expect(res.added).toEqual(['ENG-1']);
    });
    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledTimes(2);
    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledWith('u-2', {
      startDate: '2026-03-09',
      dueDate: '2026-03-10',
    });
    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledWith('u-3', {
      startDate: '2026-03-11',
      dueDate: '2026-03-12',
    });

    mockLinear.writeIssueScheduleImmediate.mockClear();
    await act(async () => {
      expect(await result.current.undo()).toBe(true);
    });
    expect(mockLinear.removeIssueRelation).toHaveBeenCalledWith('u-1', 'u-2');
    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledWith('u-2', {
      startDate: '2026-03-04',
      dueDate: '2026-03-05',
    });
    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledWith('u-3', {
      startDate: '2026-03-06',
      dueDate: '2026-03-09',
    });

    // Downstream failure during createRelationsByIdentifiers rolls back succeeded relation and dates
    mockLinear.removeIssueRelation.mockClear();
    mockLinear.createIssueRelation.mockResolvedValue(undefined);
    mockLinear.writeIssueScheduleImmediate.mockImplementation((uuid: string, patch: { dueDate?: string | null }) => {
      if (uuid === 'u-3' && patch.dueDate === '2026-03-12') return Promise.reject(new Error('Batch cascade failed'));
      return Promise.resolve();
    });

    await act(async () => {
      const res = await result.current.createRelationsByIdentifiers('ENG-2', 'blockedBy', ['ENG-1']);
      expect(res.added).toEqual([]);
      expect(res.failed).toEqual([{ id: 'ENG-1', reason: 'Batch cascade failed' }]);
    });
    expect(mockLinear.removeIssueRelation).toHaveBeenCalledWith('u-1', 'u-2');
    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledWith('u-2', {
      startDate: '2026-03-04',
      dueDate: '2026-03-05',
    });
    expect(result.current.tasks.find((t) => t.id === 'ENG-1')?.blocks).toEqual([]);
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')).toMatchObject({
      startDate: '2026-03-04',
      due: '2026-03-05',
    });
    expect(toastMocks.toastError).toHaveBeenCalledWith('Failed to update cascaded schedules: Batch cascade failed');
  });

  it('supersedes out-of-order toast undo across cascaded downstream tasks in both directions', async () => {
    mockLinear.fetchIssues.mockResolvedValue({
      tasks: [
        makeTask({ id: 'ENG-1', uuid: 'u-1', startDate: '2026-03-02', due: '2026-03-03', blocks: ['ENG-2'] }),
        makeTask({ id: 'ENG-2', uuid: 'u-2', startDate: '2026-03-04', due: '2026-03-05', blockedBy: ['ENG-1'] }),
      ],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData());

    // 1. Edit ENG-1 (cascades ENG-2 to Mar 6-9) -> Toast 1
    await act(async () => {
      await result.current.reschedule('u-1', '2026-03-05');
    });
    const toast1Undo = [...toastMocks.toasts].reverse().find((t) => t.action?.label === 'Undo')?.action?.onClick;
    expect(toast1Undo).toBeDefined();

    // 2. Directly edit ENG-2 (to Mar 12) -> Toast 2; Toast 1 is superseded on u-2
    await act(async () => {
      await result.current.reschedule('u-2', '2026-03-12');
    });
    const toast2Undo = [...toastMocks.toasts].reverse().find((t) => t.action?.label === 'Undo')?.action?.onClick;

    mockLinear.writeIssueScheduleImmediate.mockClear();
    mockLinear.updateIssueDueDate.mockClear();
    await act(async () => {
      toast1Undo?.();
      await Promise.resolve();
    });
    expect(mockLinear.updateIssueDueDate).not.toHaveBeenCalled();
    expect(mockLinear.writeIssueScheduleImmediate).not.toHaveBeenCalled();
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')?.due).toBe('2026-03-12');

    // Undo Edit 2, then edit ENG-2 directly -> Toast 3, then edit ENG-1 (cascades ENG-2) -> Toast 4; Toast 3 is superseded
    await act(async () => {
      toast2Undo?.();
      await Promise.resolve();
    });
    await act(async () => {
      await result.current.reschedule('u-2', '2026-03-13');
    });
    const toast3Undo = [...toastMocks.toasts].reverse().find((t) => t.action?.label === 'Undo')?.action?.onClick;

    await act(async () => {
      await result.current.reschedule('u-1', '2026-03-16');
    });
    mockLinear.updateIssueDueDate.mockClear();
    mockLinear.writeIssueScheduleImmediate.mockClear();
    await act(async () => {
      toast3Undo?.();
      await Promise.resolve();
    });
    expect(mockLinear.updateIssueDueDate).not.toHaveBeenCalled();
    expect(mockLinear.writeIssueScheduleImmediate).not.toHaveBeenCalled();
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')).toMatchObject({
      startDate: '2026-03-17',
      due: '2026-03-24',
    });
  });

  it('reverts optimistic cascade dates and skips undo toast on partial LinearAuthExpired in createRelationsByIdentifiers', async () => {
    const onAuthError = vi.fn();
    mockLinear.fetchIssues.mockResolvedValue({
      tasks: [
        makeTask({ id: 'ENG-1', uuid: 'u-1', startDate: '2026-03-02', due: '2026-03-06' }),
        makeTask({ id: 'ENG-2', uuid: 'u-2', startDate: '2026-03-03', due: '2026-03-04' }),
        makeTask({ id: 'ENG-3', uuid: 'u-3', startDate: '2026-03-02', due: '2026-03-06' }),
      ],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData(onAuthError));

    mockLinear.createIssueRelation.mockImplementation((srcUuid: string) =>
      srcUuid === 'u-3' ? Promise.reject(new LinearAuthExpired()) : Promise.resolve(undefined),
    );

    toastMocks.clear();
    await act(async () => {
      await result.current.createRelationsByIdentifiers('ENG-2', 'blockedBy', ['ENG-1', 'ENG-3']);
    });

    expect(onAuthError).toHaveBeenCalledTimes(1);
    expect(mockLinear.writeIssueScheduleImmediate).not.toHaveBeenCalled();
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')).toMatchObject({
      startDate: '2026-03-03',
      due: '2026-03-04',
    });
    expect(toastMocks.toasts.some((t) => t.type === 'success')).toBe(false);
    expect(await result.current.undo()).toBe(false);
  });

  it('continues multi-chunk compensation past non-auth errors and short-circuits on compensateExtra LinearAuthExpired', async () => {
    const onAuthError = vi.fn();
    const downstream = Array.from({ length: 6 }, (_, i) =>
      makeTask({
        id: `ENG-${i + 2}`,
        uuid: `u-${i + 2}`,
        startDate: '2026-03-03',
        due: '2026-03-03',
        blockedBy: ['ENG-1'],
      }),
    );
    mockLinear.fetchIssues.mockResolvedValue({
      tasks: [
        makeTask({
          id: 'ENG-1',
          uuid: 'u-1',
          startDate: '2026-03-02',
          due: '2026-03-02',
          blocks: downstream.map((t) => t.id),
        }),
        ...downstream,
      ],
      unscheduledTasks: [],
      externalTasks: [],
      externalUnscheduledTasks: [],
      projectName: 'Project Alpha',
      milestones: [],
    });

    const { result } = await renderHook(() => useLinearData(onAuthError));

    // Chunk 0 (u-2..u-5) succeeds; u-6 fails in chunk 1; during compensation u-2 fails (non-auth) -> u-3..u-5 still compensated
    mockLinear.writeIssueScheduleImmediate.mockImplementation((uuid: string, patch: { dueDate?: string | null }) => {
      if (uuid === 'u-6' && patch.dueDate === '2026-03-04') return Promise.reject(new Error('Chunk 1 fail'));
      if (uuid === 'u-2' && patch.dueDate === '2026-03-03') return Promise.reject(new Error('Comp fail on u-2'));
      return Promise.resolve();
    });

    await act(async () => {
      expect(await result.current.reschedule('u-1', '2026-03-03')).toBe(false);
    });

    // u-5 (in chunk 1 of compensation after u-2 failed in chunk 0 of compensation) must still be compensated!
    expect(mockLinear.writeIssueScheduleImmediate).toHaveBeenCalledWith('u-5', {
      startDate: '2026-03-03',
      dueDate: '2026-03-03',
    });

    // If compensateExtra (root u-1) throws LinearAuthExpired, downstream compensation does NOT run
    mockLinear.writeIssueScheduleImmediate.mockClear();
    mockLinear.writeIssueScheduleImmediate.mockImplementation((uuid: string, patch: { dueDate?: string | null }) => {
      if (uuid === 'u-6' && patch.dueDate === '2026-03-04') return Promise.reject(new Error('Chunk 1 fail'));
      if (uuid === 'u-1' && patch.dueDate === '2026-03-02') return Promise.reject(new LinearAuthExpired());
      return Promise.resolve();
    });

    await act(async () => {
      expect(await result.current.reschedule('u-1', '2026-03-03')).toBe(false);
    });

    expect(onAuthError).toHaveBeenCalledTimes(1);
    expect(mockLinear.writeIssueScheduleImmediate).not.toHaveBeenCalledWith('u-2', {
      startDate: '2026-03-03',
      dueDate: '2026-03-03',
    });
  });
});
