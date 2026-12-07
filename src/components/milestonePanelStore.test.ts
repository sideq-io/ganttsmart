import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Milestone, Task } from '@/types';
import {
  cancelPendingMilestoneToDetailTimer,
  closeMilestonePanel,
  getMilestonePanelEntry,
  getMilestonePanelExternalEditState,
  getMilestonePanelIssues,
  mountMilestonePanelHost,
  openMilestonePanel,
  registerMilestoneDetailTimerCancel,
  registerMilestonePanelHandlers,
  resetMilestonePanelHost,
  setMilestonePanelExternalEditState,
  setMilestonePanelHostErrorHandler,
  setMilestonePanelMilestoneMap,
  setMilestonePanelTasks,
  subscribeMilestonePanelContext,
} from './milestonePanelStore';

function makeMilestone(id: string): Milestone {
  return {
    id,
    name: `Milestone ${id}`,
    targetDate: '2026-07-01',
    description: `Description for ${id}`,
  };
}

function makeTask(id: string): Task {
  return {
    id,
    uuid: `uuid-${id}`,
    title: `Task ${id}`,
    description: '',
    due: '2026-06-20',
    startDate: '2026-06-05',
    priorityVal: 2,
    priority: 'High',
    status: 'In Progress',
    statusType: 'started',
    assignee: 'Alice',
    url: `https://linear.app/team/issue/${id}`,
    teamId: 'team-1',
    blocks: [],
    blockedBy: [],
    progress: 0,
    totalChildren: 0,
    completedChildren: 0,
  };
}

describe('milestonePanelStore', () => {
  const cleanups: Array<() => void> = [];

  const trackHost = () => {
    const unmount = mountMilestonePanelHost();
    cleanups.push(unmount);
    return unmount;
  };

  afterEach(() => {
    registerMilestonePanelHandlers(null, null);
    registerMilestoneDetailTimerCancel(null);
    setMilestonePanelHostErrorHandler(null);
    setMilestonePanelMilestoneMap([]);
    setMilestonePanelTasks(null);
    setMilestonePanelExternalEditState(false);
    resetMilestonePanelHost();
    closeMilestonePanel();
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  });

  it('does not buffer openMilestonePanel calls when no host is mounted', () => {
    openMilestonePanel(makeMilestone('ms-1'), [makeTask('ENG-1')]);

    const open = vi.fn();
    registerMilestonePanelHandlers(open, vi.fn());

    expect(open).not.toHaveBeenCalled();
  });

  it('buffers openMilestonePanel when a host is mounted and drains once upon handler registration', () => {
    trackHost();
    const milestone = makeMilestone('ms-2');
    const issues = [makeTask('ENG-2')];
    openMilestonePanel(milestone, issues);

    const open = vi.fn();
    const close = vi.fn();
    registerMilestonePanelHandlers(open, close);

    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(milestone, issues);

    const open2 = vi.fn();
    registerMilestonePanelHandlers(open2, close);
    expect(open2).not.toHaveBeenCalled();
  });

  it('defaults issues to an empty array when omitted during buffering', () => {
    trackHost();
    const milestone = makeMilestone('ms-default');
    openMilestonePanel(milestone);

    const open = vi.fn();
    registerMilestonePanelHandlers(open, vi.fn());

    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(milestone, []);
  });

  it('applies last-write-wins buffering across multiple queued openMilestonePanel calls', () => {
    trackHost();
    const first = makeMilestone('ms-10');
    const second = makeMilestone('ms-20');
    const secondIssues = [makeTask('ENG-20')];

    openMilestonePanel(first, [makeTask('ENG-10')]);
    openMilestonePanel(second, secondIssues);

    const open = vi.fn();
    registerMilestonePanelHandlers(open, vi.fn());

    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(second, secondIssues);
  });

  it('discards buffered open item when closeMilestonePanel is called before handlers register', () => {
    trackHost();
    openMilestonePanel(makeMilestone('ms-3'), [makeTask('ENG-3')]);
    closeMilestonePanel();

    const open = vi.fn();
    registerMilestonePanelHandlers(open, vi.fn());

    expect(open).not.toHaveBeenCalled();
  });

  it('discards buffered open item when the host unmounts before handlers register', () => {
    const unmount = trackHost();
    openMilestonePanel(makeMilestone('ms-4'), [makeTask('ENG-4')]);
    unmount();

    const open = vi.fn();
    registerMilestonePanelHandlers(open, vi.fn());

    expect(open).not.toHaveBeenCalled();
  });

  it('reference-counts multiple mounted hosts and keeps unmount callbacks idempotent', () => {
    const unmountA = trackHost();
    const unmountB = trackHost();
    const milestone = makeMilestone('ms-5');
    const issues = [makeTask('ENG-5')];
    openMilestonePanel(milestone, issues);

    // Calling unmountA twice must only decrement once, leaving host B active
    unmountA();
    unmountA();

    const openStillMounted = vi.fn();
    registerMilestonePanelHandlers(openStillMounted, vi.fn());
    expect(openStillMounted).toHaveBeenCalledTimes(1);
    expect(openStillMounted).toHaveBeenCalledWith(milestone, issues);

    // Reset handlers, queue again, then unmount final host B -> clears pending item
    registerMilestonePanelHandlers(null, null);
    openMilestonePanel(makeMilestone('ms-6'), []);
    unmountB();

    const openAfterAllUnmounted = vi.fn();
    registerMilestonePanelHandlers(openAfterAllUnmounted, vi.fn());
    expect(openAfterAllUnmounted).not.toHaveBeenCalled();
  });

  it('calls registered handlers directly even without a mounted host', () => {
    const open = vi.fn();
    const close = vi.fn();
    registerMilestonePanelHandlers(open, close);

    const milestone = makeMilestone('ms-direct');
    const issues = [makeTask('ENG-direct')];
    openMilestonePanel(milestone, issues);
    closeMilestonePanel();

    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(milestone, issues);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('resets hostCount and pending item on resetMilestonePanelHost({ failed: true }) and notifies on subsequent opens', () => {
    trackHost();
    const errorHandler = vi.fn();
    setMilestonePanelHostErrorHandler(errorHandler);

    openMilestonePanel(makeMilestone('ms-fail-1'), [makeTask('ENG-1')]);
    resetMilestonePanelHost({ failed: true });

    const open = vi.fn();
    registerMilestonePanelHandlers(open, vi.fn());
    expect(open).not.toHaveBeenCalled();

    resetMilestonePanelHost({ failed: true });
    openMilestonePanel(makeMilestone('ms-fail-2'), []);
    expect(errorHandler).toHaveBeenCalledTimes(1);
  });

  it('notifies context subscribers on live milestone, task, and external-edit updates and cancels detail timers', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeMilestonePanelContext(listener);
    const ms = makeMilestone('ms-live');
    const task = { ...makeTask('ENG-LIVE'), milestoneId: 'ms-live' };

    setMilestonePanelMilestoneMap([{ milestone: ms, isExternal: true }]);
    setMilestonePanelTasks([task]);
    setMilestonePanelExternalEditState(true);

    expect(listener).toHaveBeenCalledTimes(3);
    expect(getMilestonePanelEntry('ms-live')).toEqual({ milestone: ms, isExternal: true });
    expect(getMilestonePanelIssues('ms-live')).toEqual([task]);
    expect(getMilestonePanelExternalEditState()).toEqual({ allowExternalEdits: true });

    const cancelSpy = vi.fn();
    registerMilestoneDetailTimerCancel(cancelSpy);
    cancelPendingMilestoneToDetailTimer();
    expect(cancelSpy).toHaveBeenCalledTimes(1);

    unsubscribe();
  });
});
