import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  makeInitiative as buildInitiative,
  makeProject as buildProject,
  makeTask as buildTask,
} from '@/test/factories';
import {
  closeDetailPanel,
  mountDetailPanelHost,
  openDetailPanel,
  registerDetailPanelHandlers,
  resetDetailPanelHost,
  setDetailPanelHostErrorHandler,
} from './detailPanelStore';
import {
  closeMilestonePanel,
  mountMilestonePanelHost,
  openMilestonePanel,
  registerMilestonePanelHandlers,
} from './milestonePanelStore';

const makeTask = (id: string) =>
  buildTask({ id, due: '2026-06-15', startDate: '2026-06-01', status: 'In Progress', statusType: 'started' });

const makeProject = (id: string) =>
  buildProject({
    id,
    status: 'Planned',
    statusId: 'status-1',
    statusType: 'unstarted',
    priorityVal: 3,
    priority: 'Medium',
    leadId: null,
  });

const makeInitiative = (id: string) =>
  buildInitiative({ id, priorityVal: 1, priority: 'Urgent', ownerName: 'Carol', ownerId: null });

describe('detailPanelStore', () => {
  const cleanups: Array<() => void> = [];

  const trackHost = () => {
    const unmount = mountDetailPanelHost();
    cleanups.push(unmount);
    return unmount;
  };

  afterEach(() => {
    registerDetailPanelHandlers(null, null);
    registerMilestonePanelHandlers(null, null);
    setDetailPanelHostErrorHandler(null);
    resetDetailPanelHost();
    closeDetailPanel();
    closeMilestonePanel();
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  });

  it('does not buffer openDetailPanel calls when no host is mounted', () => {
    openDetailPanel(makeTask('ENG-1'));

    const open = vi.fn();
    const close = vi.fn();
    registerDetailPanelHandlers(open, close);

    expect(open).not.toHaveBeenCalled();
  });

  it('buffers openDetailPanel when a host is mounted and drains once upon handler registration', () => {
    trackHost();
    const task = makeTask('ENG-2');
    openDetailPanel(task);

    const open = vi.fn();
    const close = vi.fn();
    registerDetailPanelHandlers(open, close);

    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith({ kind: 'issue', data: task });

    // Pending queue was cleared on drain, so re-registering does not replay it
    const open2 = vi.fn();
    registerDetailPanelHandlers(open2, close);
    expect(open2).not.toHaveBeenCalled();
  });

  it('applies last-write-wins buffering across multiple queued openDetailPanel calls', () => {
    trackHost();
    const first = makeTask('ENG-10');
    const second = makeProject('proj-20');
    const third = makeInitiative('init-30');

    openDetailPanel({ kind: 'issue', data: first });
    openDetailPanel({ kind: 'project', data: second });
    openDetailPanel({ kind: 'initiative', data: third });

    const open = vi.fn();
    registerDetailPanelHandlers(open, vi.fn());

    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith({ kind: 'initiative', data: third });
  });

  it('discards buffered open item when closeDetailPanel is called before handlers register', () => {
    trackHost();
    openDetailPanel(makeTask('ENG-3'));
    closeDetailPanel();

    const open = vi.fn();
    registerDetailPanelHandlers(open, vi.fn());

    expect(open).not.toHaveBeenCalled();
  });

  it('discards buffered open item when the host unmounts before handlers register', () => {
    const unmount = trackHost();
    openDetailPanel(makeTask('ENG-4'));
    unmount();

    const open = vi.fn();
    registerDetailPanelHandlers(open, vi.fn());

    expect(open).not.toHaveBeenCalled();
  });

  it('reference-counts multiple mounted hosts and keeps unmount callbacks idempotent', () => {
    const unmountA = trackHost();
    const unmountB = trackHost();
    const task = makeTask('ENG-5');
    openDetailPanel(task);

    // Calling unmountA twice must only decrement once, leaving host B active
    unmountA();
    unmountA();

    const openStillMounted = vi.fn();
    registerDetailPanelHandlers(openStillMounted, vi.fn());
    expect(openStillMounted).toHaveBeenCalledTimes(1);
    expect(openStillMounted).toHaveBeenCalledWith({ kind: 'issue', data: task });

    // Reset handlers, queue again, then unmount the final host B -> clears pending item
    registerDetailPanelHandlers(null, null);
    openDetailPanel(makeTask('ENG-6'));
    unmountB();

    const openAfterAllUnmounted = vi.fn();
    registerDetailPanelHandlers(openAfterAllUnmounted, vi.fn());
    expect(openAfterAllUnmounted).not.toHaveBeenCalled();
  });

  it('calls registered handlers directly even without a mounted host', () => {
    const open = vi.fn();
    const close = vi.fn();
    registerDetailPanelHandlers(open, close);

    const project = makeProject('proj-direct');
    openDetailPanel({ kind: 'project', data: project });
    closeDetailPanel();

    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith({ kind: 'project', data: project });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('clears a pending DetailPanel open when MilestonePanel opens while loading and vice versa', () => {
    trackHost();
    cleanups.push(mountMilestonePanelHost());

    openDetailPanel(makeTask('ENG-7'));
    openMilestonePanel({ id: 'ms-1', name: 'Beta', targetDate: '2026-06-01' }, []);

    const openDetail = vi.fn();
    const openMilestone = vi.fn();
    registerDetailPanelHandlers(openDetail, vi.fn());
    registerMilestonePanelHandlers(openMilestone, vi.fn());
    expect(openDetail).not.toHaveBeenCalled();
    expect(openMilestone).toHaveBeenCalledTimes(1);

    registerDetailPanelHandlers(null, null);
    registerMilestonePanelHandlers(null, null);

    openMilestonePanel({ id: 'ms-2', name: 'GA', targetDate: '2026-07-01' }, []);
    openDetailPanel(makeTask('ENG-8'));

    const openDetail2 = vi.fn();
    const openMilestone2 = vi.fn();
    registerDetailPanelHandlers(openDetail2, vi.fn());
    registerMilestonePanelHandlers(openMilestone2, vi.fn());
    expect(openMilestone2).not.toHaveBeenCalled();
    expect(openDetail2).toHaveBeenCalledTimes(1);

    // One-loaded, one-loading: opening a loaded MilestonePanel clears any still-pending DetailPanel open
    registerDetailPanelHandlers(null, null);
    openDetailPanel(makeTask('ENG-9'));
    openMilestonePanel({ id: 'ms-3', name: 'Final', targetDate: '2026-08-01' }, []);
    expect(openMilestone2).toHaveBeenCalledTimes(1);

    const openDetail3 = vi.fn();
    registerDetailPanelHandlers(openDetail3, vi.fn());
    expect(openDetail3).not.toHaveBeenCalled();
  });

  it('resets hostCount and pending item on resetDetailPanelHost({ failed: true }) and notifies on subsequent opens', () => {
    trackHost();
    const errorHandler = vi.fn();
    setDetailPanelHostErrorHandler(errorHandler);

    openDetailPanel(makeTask('ENG-FAIL-1'));
    resetDetailPanelHost({ failed: true });

    // Buffered item was cleared so registering later does not replay it
    const open = vi.fn();
    registerDetailPanelHandlers(open, vi.fn());
    expect(open).not.toHaveBeenCalled();

    // Mark failed again and verify subsequent openDetailPanel invokes error handler instead of going silently dead
    resetDetailPanelHost({ failed: true });
    openDetailPanel(makeTask('ENG-FAIL-2'));
    expect(errorHandler).toHaveBeenCalledTimes(1);
  });
});
