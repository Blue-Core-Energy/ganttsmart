// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  makeInitiative as buildInitiative,
  makeMilestone,
  makeProject as buildProject,
  makeTask as buildTask,
} from '@/test/factories';
import type { InitiativeNode, ProjectNode, Task } from '@/types';
import DetailPanel from './DetailPanel';
import {
  openDetailPanel,
  setDetailPanelInitiativeMap,
  setDetailPanelProjectMap,
  setDetailPanelScopeSelectHandler,
  setDetailPanelTaskMap,
} from './detailPanelStore';
import { registerMilestonePanelHandlers } from './milestonePanelStore';

const makeTask = (overrides: Partial<Task> = {}): Task =>
  buildTask({
    id: 'ENG-101',
    uuid: 'task-uuid-101',
    title: 'Implement detail panel',
    description: '**Bold** description text',
    due: '2026-06-15',
    startDate: '2026-06-01',
    status: 'In Progress',
    statusType: 'started',
    assignee: 'Alice Smith',
    assigneeId: 'user-1',
    url: 'https://linear.app/team/issue/ENG-101',
    ...overrides,
  });

const makeProject = (overrides: Partial<ProjectNode> = {}): ProjectNode =>
  buildProject({
    slugId: '5114378da6de',
    name: 'Platform Overhaul',
    description: 'Core **infrastructure** upgrade',
    url: 'https://linear.app/team/project/platform-overhaul',
    startDate: '2026-04-01',
    startDateResolution: 'quarter',
    targetDate: '2026-09-30',
    targetDateResolution: 'quarter',
    statusId: 'status-started',
    leadName: 'Bob Jones',
    initiativeIds: ['init-1'],
    milestones: [
      makeMilestone({
        name: 'Alpha Release',
        targetDate: '2026-06-30',
        description: 'First internal milestone',
      }),
    ],
    ...overrides,
  });

const makeInitiative = (overrides: Partial<InitiativeNode> = {}): InitiativeNode =>
  buildInitiative({
    slugId: 'init-q3',
    name: 'Global Reliability',
    description: 'Fallback description',
    content: 'Drive uptime to 99.99%.\n\n**GanttSmart Schedule**\nstart: 2026-05-01',
    url: 'https://linear.app/team/initiative/global-reliability',
    priorityVal: 1,
    priority: 'Urgent',
    ownerName: 'Carol Lee',
    ownerId: 'user-3',
    startDate: '2026-05-01',
    targetDate: '2026-12-31',
    targetDateResolution: 'year',
    ...overrides,
  });

describe('DetailPanel', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeAll(async () => {
    await import('./DetailPanelExtras');
  });

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    setDetailPanelTaskMap([]);
    setDetailPanelProjectMap([]);
    setDetailPanelInitiativeMap([]);
    setDetailPanelScopeSelectHandler(null);
    registerMilestonePanelHandlers(null, null);

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      await Promise.resolve();
      root?.render(<DetailPanel />);
    });
  });

  afterEach(async () => {
    await act(async () => {
      await Promise.resolve();
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
    setDetailPanelTaskMap([]);
    setDetailPanelProjectMap([]);
    setDetailPanelInitiativeMap([]);
    setDetailPanelScopeSelectHandler(null);
    registerMilestonePanelHandlers(null, null);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('opens and renders an Issue via backwards-compatible openDetailPanel(task)', async () => {
    const task = makeTask();

    await act(async () => {
      await Promise.resolve();
      openDetailPanel(task);
    });

    expect(container?.textContent).toContain('ENG-101');
    expect(container?.textContent).toContain('Implement detail panel');
    expect(container?.textContent).toContain('Alice Smith');
    expect(container?.textContent).toContain('In Progress');
    expect(container?.textContent).toContain('Bold description text');
    expect(container?.querySelector('a[title="Open in Linear"]')?.getAttribute('href')).toBe(task.url);

    // Issue ID uses neutral mono tabular-nums text-text-muted
    const idEl = Array.from(container?.querySelectorAll('span') ?? []).find((s) => s.textContent.trim() === 'ENG-101');
    expect(idEl?.className).toContain('font-mono');
    expect(idEl?.className).toContain('tabular-nums');
    expect(idEl?.className).toContain('text-text-muted');
    expect(idEl?.getAttribute('style')).toBeNull();
  });

  it('supports cross-project navigation from an Issue using scope handler', async () => {
    const selectScope = vi.fn();
    setDetailPanelScopeSelectHandler(selectScope);

    const extTask = makeTask({
      id: 'EXT-9',
      isExternal: true,
      projectId: 'proj-ext',
      projectName: 'External Core',
    });

    await act(async () => {
      await Promise.resolve();
      openDetailPanel(extTask);
    });

    const btn = Array.from(container?.querySelectorAll('button') ?? []).find(
      (b) => b.textContent.trim() === 'Open External Core',
    );
    expect(btn).toBeDefined();

    await act(async () => {
      await Promise.resolve();
      btn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(selectScope).toHaveBeenCalledWith({ kind: 'project', id: 'proj-ext' });
  });

  it('opens and renders a Project, handles Open Project navigation, and opens Milestones', async () => {
    const selectScope = vi.fn();
    const openMilestone = vi.fn();
    setDetailPanelScopeSelectHandler(selectScope);
    registerMilestonePanelHandlers(openMilestone, vi.fn());

    const project = makeProject();

    await act(async () => {
      await Promise.resolve();
      setDetailPanelProjectMap([project]);
      openDetailPanel({ kind: 'project', data: project });
      vi.advanceTimersByTime(50);
    });

    expect(container?.textContent).toContain('5114378DA6DE');
    expect(container?.textContent).not.toContain('PROJECT');
    expect(container?.textContent).toContain('Platform Overhaul');
    expect(container?.textContent).toContain('Bob Jones');
    expect(container?.textContent).toContain('In Progress');
    expect(container?.textContent).toContain('(quarter)');
    expect(container?.textContent).toContain('Core infrastructure upgrade');
    expect(container?.textContent).toContain('Alpha Release');
    expect(container?.querySelector('a[title="Open in Linear"]')?.getAttribute('href')).toBe(project.url);

    // Click milestone to open MilestonePanel and close DetailPanel
    const milestoneBtn = Array.from(container?.querySelectorAll('button') ?? []).find((b) =>
      b.textContent.includes('Alpha Release'),
    );
    expect(milestoneBtn).toBeDefined();

    await act(async () => {
      await Promise.resolve();
      milestoneBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(openMilestone).toHaveBeenCalledTimes(1);
    expect(openMilestone).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'ms-1',
        name: 'Alpha Release',
        targetDate: '2026-06-30',
        effectiveTargetDate: '2026-06-30',
      }),
      [],
    );

    // Wait for close animation timeout and re-open project to test "Open Project"
    await act(async () => {
      await Promise.resolve();
      vi.advanceTimersByTime(300);
    });
    expect(container?.textContent).toBe('');

    await act(async () => {
      await Promise.resolve();
      openDetailPanel({ kind: 'project', data: project });
      vi.advanceTimersByTime(50);
    });

    const openProjectBtn = Array.from(container?.querySelectorAll('button') ?? []).find(
      (b) => b.textContent.trim() === 'Open Project',
    );
    expect(openProjectBtn).toBeDefined();

    await act(async () => {
      await Promise.resolve();
      openProjectBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(selectScope).toHaveBeenCalledWith({ kind: 'project', id: 'proj-1' });
  });

  it('falls back to PROJ badge when Project slugId is missing', async () => {
    const project = makeProject({ slugId: null });

    await act(async () => {
      await Promise.resolve();
      openDetailPanel({ kind: 'project', data: project });
      vi.advanceTimersByTime(50);
    });

    expect(container?.textContent).toContain('PROJ');
    expect(container?.textContent).not.toContain('PROJECT');
  });

  it('opens and renders an Initiative, strips GanttSmart Schedule block, renders health badge, and triggers Open Initiative', async () => {
    const selectScope = vi.fn();
    const initiative = makeInitiative();

    await act(async () => {
      await Promise.resolve();
      setDetailPanelScopeSelectHandler(selectScope);
      setDetailPanelInitiativeMap([initiative]);
      openDetailPanel({ kind: 'initiative', data: initiative });
      vi.advanceTimersByTime(50);
    });

    expect(container?.textContent).toContain('INIT-Q3');
    expect(container?.textContent).toContain('On track');
    expect(container?.textContent).toContain('Global Reliability');
    expect(container?.textContent).toContain('Carol Lee');
    expect(container?.textContent).toContain('Active');
    expect(container?.textContent).toContain('Urgent');
    expect(container?.textContent).toContain('(year)');
    expect(container?.textContent).toContain('Drive uptime to 99.99%.');
    expect(container?.textContent).not.toContain('GanttSmart Schedule');
    expect(container?.textContent).not.toContain('start: 2026-05-01');
    expect(container?.querySelector('a[title="Open in Linear"]')?.getAttribute('href')).toBe(initiative.url);

    const openInitBtn = Array.from(container?.querySelectorAll('button') ?? []).find(
      (b) => b.textContent.trim() === 'Open Initiative',
    );
    expect(openInitBtn).toBeDefined();

    await act(async () => {
      await Promise.resolve();
      openInitBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(selectScope).toHaveBeenCalledWith({ kind: 'initiative', id: 'init-1' });
  });

  it('falls back to Initiative description when content only contains GanttSmart Schedule block', async () => {
    const initiative = makeInitiative({
      slugId: null,
      health: 'atRisk',
      content: '**GanttSmart Schedule**\nstart: 2026-05-01',
      description: 'Fallback **overview** description',
    });

    await act(async () => {
      await Promise.resolve();
      openDetailPanel({ kind: 'initiative', data: initiative });
    });

    expect(container?.textContent).toContain('INIT');
    expect(container?.textContent).toContain('At risk');
    expect(container?.textContent).toContain('Fallback overview description');
    expect(container?.textContent).not.toContain('GanttSmart Schedule');
    expect(container?.innerHTML).toContain('bg-medium');
    expect(container?.innerHTML).not.toContain('amber-500');
    expect(container?.innerHTML).not.toContain('emerald-500');
    expect(container?.innerHTML).not.toContain('red-500');
  });

  it('renders Project Issue Progress and Initiative Child Rollup when child items are in store', async () => {
    const { setDetailPanelTaskMap, setDetailPanelProjectMap } = await import('./detailPanelStore');
    const proj = makeProject({ id: 'proj-1' });
    const init = makeInitiative({ id: 'init-1' });
    const subInit = makeInitiative({
      id: 'init-2',
      name: 'Sub Init',
      status: 'Completed',
      statusType: 'completed',
      parentInitiativeId: 'init-1',
    });

    await act(async () => {
      await Promise.resolve();
      setDetailPanelTaskMap([
        makeTask({ id: 'ENG-1', projectId: 'proj-1', status: 'Done', statusType: 'completed' }),
        makeTask({ id: 'ENG-2', uuid: 'u-2', projectId: 'proj-1', status: 'Todo', statusType: 'unstarted' }),
      ]);
      setDetailPanelProjectMap([proj]);
      setDetailPanelInitiativeMap([init, subInit]);
      openDetailPanel({ kind: 'project', data: proj });
      vi.advanceTimersByTime(50);
    });

    expect(container?.textContent).toContain('Issue Progress');
    expect(container?.textContent).toContain('1 of 2 completed (50%)');

    await act(async () => {
      await Promise.resolve();
      openDetailPanel({ kind: 'initiative', data: init });
      vi.advanceTimersByTime(50);
    });

    expect(container?.textContent).toContain('Child Rollup');
    expect(container?.textContent).toContain('1 of 2 completed (50%)');
  });

  it('shows "No due date" instead of today placeholder for local undated issues (isUnscheduled or empty due)', async () => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const localUnscheduled = makeTask({
      id: 'ENG-UNSCHED',
      due: todayStr,
      startDate: null,
      isDueImplicit: true,
      isUnscheduled: true,
    });

    await act(async () => {
      await Promise.resolve();
      openDetailPanel(localUnscheduled);
    });

    expect(container?.textContent).toContain('No due date');
    expect(container?.textContent).not.toContain('0d left');

    const emptyDueTask = makeTask({
      id: 'ENG-EMPTY',
      due: '',
      startDate: '2026-06-01',
    });

    await act(async () => {
      await Promise.resolve();
      openDetailPanel(emptyDueTask);
    });

    expect(container?.textContent).toContain('No due date');
    expect(container?.textContent).not.toContain('Invalid Date');
    expect(container?.textContent).not.toContain('NaNd');
  });

  it('provides dialog semantics, focus entry + return-focus on close, and stops Escape propagation', async () => {
    const triggerBtn = document.createElement('button');
    triggerBtn.textContent = 'Trigger';
    document.body.appendChild(triggerBtn);
    triggerBtn.focus();
    expect(document.activeElement).toBe(triggerBtn);

    const parentEscapeSpy = vi.fn();
    document.addEventListener('keydown', parentEscapeSpy);

    try {
      await act(async () => {
        await Promise.resolve();
        openDetailPanel(makeTask({ id: 'ENG-A11Y' }));
      });

      const dialog = container?.querySelector<HTMLElement>('[role="dialog"]') ?? null;
      expect(dialog).not.toBeNull();
      expect(dialog?.getAttribute('aria-modal')).toBe('true');
      expect(dialog?.getAttribute('aria-labelledby')).toBe('detail-panel-title');
      expect(document.activeElement).toBe(dialog);

      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });

      // Escape is stopped before bubbling to document bubble listeners (App.tsx)
      expect(parentEscapeSpy).not.toHaveBeenCalled();
      // Focus returns to the trigger button
      expect(document.activeElement).toBe(triggerBtn);

      await act(async () => {
        await Promise.resolve();
        vi.advanceTimersByTime(300);
      });
      expect(container?.querySelector('[role="dialog"]')).toBeNull();
    } finally {
      document.removeEventListener('keydown', parentEscapeSpy);
      triggerBtn.remove();
    }
  });

  it('traps Tab and Shift+Tab inside SlideOverShell when open', async () => {
    const outsideBtn = document.createElement('button');
    outsideBtn.textContent = 'Outside';
    document.body.appendChild(outsideBtn);

    try {
      await act(async () => {
        await Promise.resolve();
        openDetailPanel(makeTask({ id: 'ENG-TRAP' }));
        vi.advanceTimersByTime(50);
      });

      const dialog = container?.querySelector<HTMLElement>('[role="dialog"]') ?? null;
      const openInLinearLink = container?.querySelector<HTMLAnchorElement>('a[title="Open in Linear"]') ?? null;
      const closeBtn = container?.querySelector<HTMLButtonElement>('button[aria-label="Close"]') ?? null;
      expect(dialog).not.toBeNull();
      expect(openInLinearLink).not.toBeNull();
      expect(closeBtn).not.toBeNull();
      if (!openInLinearLink || !closeBtn) return;

      closeBtn.focus();
      expect(document.activeElement).toBe(closeBtn);

      // Tab from last element wraps to first tabbable element
      await act(async () => {
        await Promise.resolve();
        closeBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
      });
      expect(document.activeElement).toBe(openInLinearLink);

      // Shift+Tab from first element wraps to last tabbable element
      await act(async () => {
        await Promise.resolve();
        openInLinearLink.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }),
        );
      });
      expect(document.activeElement).toBe(closeBtn);
    } finally {
      outsideBtn.remove();
    }
  });

  it('cancels pending requestAnimationFrame on close and unmount', async () => {
    const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame');

    await act(async () => {
      await Promise.resolve();
      openDetailPanel(makeTask({ id: 'ENG-RAF' }));
    });
    expect(cancelSpy).not.toHaveBeenCalled();

    // Close before animation frame fires
    await act(async () => {
      await Promise.resolve();
      const closeBtn = container?.querySelector<HTMLButtonElement>('button[aria-label="Close"]') ?? null;
      closeBtn?.click();
    });
    expect(cancelSpy).toHaveBeenCalled();
    cancelSpy.mockRestore();
  });

  it('ignores outside mousedown inside [data-popover] and renders blockedBy/blocks DependencyChip actions', async () => {
    const removeRelation = vi.fn().mockResolvedValue(undefined);
    const selectScope = vi.fn();
    const { setRemoveRelationHandler } = await import('./detailPanelStore');
    setRemoveRelationHandler(removeRelation);
    setDetailPanelScopeSelectHandler(selectScope);

    const blocker = makeTask({
      id: 'EXT-1',
      uuid: 'u-ext-1',
      title: 'Upstream blocker',
      isExternal: true,
      projectId: 'proj-up',
      projectName: 'Upstream',
    });
    const blocked = makeTask({
      id: 'ENG-102',
      uuid: 'u-102',
      title: 'Downstream task',
    });
    const main = makeTask({
      id: 'ENG-101',
      blockedBy: ['EXT-1'],
      blocks: ['ENG-102'],
    });
    setDetailPanelTaskMap([main, blocker, blocked]);

    const popover = document.createElement('div');
    popover.setAttribute('data-popover', 'test');
    document.body.appendChild(popover);

    try {
      await act(async () => {
        await Promise.resolve();
        openDetailPanel(main);
        vi.advanceTimersByTime(60);
      });

      expect(container?.textContent).toContain('Blocked by EXT-1');
      expect(container?.textContent).toContain('Blocks ENG-102');
      expect(container?.querySelector('[data-priority-badge]')).not.toBeNull();

      // Mousedown inside [data-popover] must NOT dismiss DetailPanel
      await act(async () => {
        await Promise.resolve();
        popover.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        vi.advanceTimersByTime(50);
      });
      expect(container?.querySelector('[role="dialog"]')).not.toBeNull();

      // Remove blocks relation sends (main.id, blocked.id)
      const removeBlocksBtn = container?.querySelector<HTMLButtonElement>(
        'button[title="Remove dependency: ENG-101 → ENG-102"]',
      );
      expect(removeBlocksBtn).not.toBeNull();
      await act(async () => {
        await Promise.resolve();
        removeBlocksBtn?.click();
      });
      expect(removeRelation).toHaveBeenCalledWith('ENG-101', 'ENG-102');
    } finally {
      setRemoveRelationHandler(null);
      popover.remove();
    }
  });

  it('renders full issue metadata, clickable parent/sub-issues, formatted Markdown without comments, and sanitizes unsafe links (IT-294)', async () => {
    const parentTask = makeTask({ id: 'ENG-90', uuid: 'u-90', title: 'Primary Loop' });
    const childTask = makeTask({
      id: 'ENG-102',
      uuid: 'u-102',
      title: 'Cold-loop sweep',
      status: 'Done',
      statusType: 'completed',
    });
    const fullIssue = makeTask({
      id: 'ENG-101',
      title: 'Calibrate relief valve',
      description: [
        '## Checklist',
        '',
        '- Verify **cracking pressure** at `280 bar`',
        '- Read [safe link](https://linear.app/docs) and [xss](javascript:alert(1))',
        '',
        '**GanttSmart Schedule**',
        'start: 2026-06-01',
        'end: 2026-06-15',
      ].join('\n'),
      teamName: 'Engineering',
      teamKey: 'ENG',
      estimate: 5,
      labels: [
        { id: 'lbl-1', name: 'Safety', color: '#ef4444' },
        { id: 'lbl-bad', name: 'Untrusted', color: 'javascript:alert(1)' },
      ],
      cycle: { id: 'cyc-24', name: 'Cycle 24', number: 24, startsAt: '2026-06-01', endsAt: '2026-06-14' },
      milestoneId: 'ms-1',
      milestoneName: 'Ops Beta',
      milestoneTargetDate: '2026-06-18',
      parentId: 'ENG-90',
      parentTitle: 'Primary Loop',
      totalChildren: 1,
      completedChildren: 1,
      progress: 100,
      subIssues: [
        {
          id: 'u-102',
          identifier: 'ENG-102',
          title: 'Cold-loop sweep',
          status: 'Done',
          statusType: 'completed',
        },
      ],
      createdAt: '2026-06-01T10:00:00Z',
      updatedAt: '2026-06-10T15:00:00Z',
    });

    await act(async () => {
      await Promise.resolve();
      setDetailPanelTaskMap([parentTask, fullIssue, childTask]);
      openDetailPanel(fullIssue);
      vi.advanceTimersByTime(50);
    });

    expect(container?.textContent).toContain('Engineering');
    expect(container?.textContent).toContain('5 pts');
    expect(container?.textContent).toContain('Safety');
    expect(container?.textContent).toContain('Cycle 24');
    expect(container?.textContent).toContain('Ops Beta');
    expect(container?.textContent).toContain('ENG-90 · Primary Loop');
    expect(container?.textContent).toContain('ENG-102');
    expect(container?.textContent).toContain('Cold-loop sweep');
    expect(container?.textContent).toContain('Created Jun 1, 2026');
    expect(container?.textContent).toContain('Updated Jun 10, 2026');
    expect(container?.textContent).not.toContain('GanttSmart Schedule');
    expect(container?.textContent).not.toContain('Comments');

    // Formatted Markdown elements
    expect(container?.querySelector('strong')?.textContent).toBe('cracking pressure');
    expect(container?.querySelector('code')?.textContent).toBe('280 bar');
    expect(container?.querySelector('a[href="https://linear.app/docs"]')?.textContent).toBe('safe link');
    expect(container?.querySelector('a[href^="javascript:"]')).toBeNull();
    const untrustedDot = Array.from(container?.querySelectorAll('span') ?? []).find(
      (s) => s.children.length === 0 && s.textContent.trim() === 'Untrusted',
    )?.previousElementSibling as HTMLElement | null;
    expect(untrustedDot?.style.backgroundColor).toBe('#6b7280');

    // Clicking sub-issue switches DetailPanel to ENG-102
    const subBtn = Array.from(container?.querySelectorAll('button') ?? []).find((b) =>
      b.textContent.includes('Cold-loop sweep'),
    );
    await act(async () => {
      await Promise.resolve();
      subBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container?.querySelector('#detail-panel-title')?.textContent).toBe('Cold-loop sweep');
  });

  it('renders Project teams, clickable linked Initiatives, and Initiative parent/child hierarchy links (IT-294)', async () => {
    const parentInit = makeInitiative({ id: 'init-0', name: 'Top Strategy' });
    const childInit = makeInitiative({
      id: 'init-1',
      name: 'Global Reliability',
      parentInitiativeId: 'init-0',
      createdAt: '2026-01-05T00:00:00Z',
      updatedAt: '2026-02-06T00:00:00Z',
    });
    const proj = makeProject({
      id: 'proj-1',
      name: 'Platform Overhaul',
      teams: [{ id: 't-1', name: 'Core Systems', key: 'CORE' }],
      initiativeIds: ['init-1'],
      createdAt: '2026-03-01T00:00:00Z',
      updatedAt: '2026-03-15T00:00:00Z',
    });

    await act(async () => {
      await Promise.resolve();
      setDetailPanelInitiativeMap([parentInit, childInit]);
      setDetailPanelProjectMap([proj]);
      openDetailPanel({ kind: 'project', data: proj });
      vi.advanceTimersByTime(50);
    });

    expect(container?.textContent).toContain('Core Systems');
    expect(container?.textContent).toContain('Created Mar 1, 2026');
    expect(container?.textContent).toContain('Updated Mar 15, 2026');

    const initPill = Array.from(container?.querySelectorAll('button') ?? []).find(
      (b) => b.textContent.trim() === 'Global Reliability',
    );
    await act(async () => {
      await Promise.resolve();
      initPill?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(container?.querySelector('#detail-panel-title')?.textContent).toBe('Global Reliability');
    expect(container?.textContent).toContain('Top Strategy');
    expect(container?.textContent).toContain('Sub-initiatives & Projects (1)');
    expect(container?.textContent).toContain('Created Jan 5, 2026');
  });
});
