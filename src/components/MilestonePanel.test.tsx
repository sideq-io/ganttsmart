// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Milestone, Task } from '@/types';
import MilestonePanel from './MilestonePanel';
import { registerDetailPanelHandlers } from './detailPanelStore';
import {
  closeMilestonePanel,
  openMilestonePanel,
  registerMilestonePanelHandlers,
  setMilestoneDateHandler,
  setMilestonePanelExternalEditState,
  setMilestonePanelMilestoneMap,
  setMilestonePanelTasks,
} from './milestonePanelStore';

function makeMilestone(overrides: Partial<Milestone> = {}): Milestone {
  return {
    id: 'ms-1',
    name: 'Beta Release',
    targetDate: '2026-06-15',
    description: 'Core **milestone** goals',
    ...overrides,
  };
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'ENG-1',
    uuid: 'u-1',
    title: 'Ship API',
    description: '',
    due: '2026-06-10',
    startDate: '2026-06-01',
    priorityVal: 2,
    priority: 'High',
    status: 'In Progress',
    statusType: 'started',
    assignee: 'Alice',
    url: 'https://linear.app/team/issue/ENG-1',
    teamId: 'team-1',
    blocks: [],
    blockedBy: [],
    progress: 0,
    totalChildren: 0,
    completedChildren: 0,
    milestoneId: 'ms-1',
    ...overrides,
  };
}

describe('MilestonePanel', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeAll(async () => {
    await import('react-day-picker');
  });

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    setMilestoneDateHandler(null);
    setMilestonePanelMilestoneMap([]);
    setMilestonePanelTasks(null);
    setMilestonePanelExternalEditState(false);
    registerDetailPanelHandlers(null, null);

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      await Promise.resolve();
      root?.render(<MilestonePanel />);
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
    setMilestoneDateHandler(null);
    setMilestonePanelMilestoneMap([]);
    setMilestonePanelTasks(null);
    setMilestonePanelExternalEditState(false);
    registerDetailPanelHandlers(null, null);
    registerMilestonePanelHandlers(null, null);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('opens SingleDatePicker popover instead of native date input and ignores clicks inside [data-popover]', async () => {
    const updateDate = vi.fn().mockResolvedValue(true);
    setMilestoneDateHandler(updateDate);

    await act(async () => {
      await Promise.resolve();
      openMilestonePanel(makeMilestone({ targetDate: '2026-06-15' }), []);
      vi.advanceTimersByTime(60);
    });

    // No native date input
    expect(container?.querySelector('input[type="date"]')).toBeNull();

    // Open SingleDatePicker trigger
    const trigger = container?.querySelector<HTMLButtonElement>('button[data-due-cell="ms-1"]');
    expect(trigger).not.toBeNull();
    expect(trigger?.getAttribute('aria-label')).toBe('Edit target date for Beta Release');

    await act(async () => {
      trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    const popover = document.body.querySelector<HTMLElement>('[data-popover="due-date"]');
    expect(popover).not.toBeNull();
    expect(popover?.className).toContain('z-[200]');

    // Mousedown inside [data-popover] must NOT dismiss MilestonePanel
    await act(async () => {
      await Promise.resolve();
      popover?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      vi.advanceTimersByTime(50);
    });
    expect(container?.querySelector('[role="dialog"]')).not.toBeNull();

    // Pick a day from DayPicker (e.g. day 20)
    const day20Btn = Array.from(popover?.querySelectorAll('button') ?? []).find((b) => b.textContent.trim() === '20');
    expect(day20Btn).toBeDefined();

    await act(async () => {
      await Promise.resolve();
      day20Btn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(updateDate).toHaveBeenCalledWith('ms-1', '2026-06-20');
  });

  it('enforces allowExternalEdits lock inside MilestonePanel and unlocks live when toggled', async () => {
    const updateDate = vi.fn().mockResolvedValue(true);
    setMilestoneDateHandler(updateDate);
    setMilestonePanelMilestoneMap([{ milestone: makeMilestone({ id: 'ext-ms-1', name: 'Ext MS' }), isExternal: true }]);
    setMilestonePanelExternalEditState(false);

    await act(async () => {
      await Promise.resolve();
      openMilestonePanel(makeMilestone({ id: 'ext-ms-1', name: 'Ext MS' }), [], { isExternal: true });
      vi.advanceTimersByTime(60);
    });

    // Locked external milestone: no SingleDatePicker button, Read-only badge shown
    expect(container?.querySelector('button[data-due-cell="ext-ms-1"]')).toBeNull();
    expect(container?.textContent).toContain('Read-only');

    // Unlocking external edits live enables editing
    await act(async () => {
      await Promise.resolve();
      setMilestonePanelExternalEditState(true);
    });
    expect(container?.querySelector('button[data-due-cell="ext-ms-1"]')).not.toBeNull();
    expect(container?.textContent).not.toContain('Read-only');
  });

  it('waits for updateMilestoneDate confirmation, keeps state unchanged on false/reject, and guards mid-flight switches', async () => {
    let resolveFirst!: (val: boolean) => void;
    const updateDate = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce(false);
    setMilestoneDateHandler(updateDate);

    await act(async () => {
      await Promise.resolve();
      openMilestonePanel(makeMilestone({ id: 'ms-1', targetDate: '2026-06-15' }), []);
      vi.advanceTimersByTime(60);
    });

    // Trigger save on ms-1 -> remains Jun 15 while pending
    await act(async () => {
      await Promise.resolve();
      container?.querySelector<HTMLButtonElement>('button[data-due-cell="ms-1"]')?.click();
    });
    let popover = document.body.querySelector<HTMLElement>('[data-popover="due-date"]');
    expect(popover).not.toBeNull();
    const day22Btn = Array.from(popover?.querySelectorAll('button') ?? []).find((b) => b.textContent.trim() === '22');
    expect(day22Btn).toBeDefined();
    await act(async () => {
      await Promise.resolve();
      day22Btn?.click();
    });

    // Still showing Jun 15 while in-flight
    expect(container?.textContent).toContain('Jun 15');

    // Switch mid-flight to ms-2
    await act(async () => {
      await Promise.resolve();
      openMilestonePanel(makeMilestone({ id: 'ms-2', name: 'GA Release', targetDate: '2026-07-10' }), []);
      vi.advanceTimersByTime(60);
    });

    // Resolve ms-1 save after switch -> must NOT clobber ms-2
    await act(async () => {
      resolveFirst(true);
      await Promise.resolve();
    });
    expect(container?.textContent).toContain('GA Release');
    expect(container?.textContent).toContain('Jul 10');
    expect(container?.textContent).not.toContain('Jun 22');

    // Second save returns false -> panel state must stay Jul 10
    await act(async () => {
      await Promise.resolve();
      container?.querySelector<HTMLButtonElement>('button[data-due-cell="ms-2"]')?.click();
    });
    popover = document.body.querySelector<HTMLElement>('[data-popover="due-date"]');
    expect(popover).not.toBeNull();
    const day25Btn = Array.from(popover?.querySelectorAll('button') ?? []).find((b) => b.textContent.trim() === '25');
    expect(day25Btn).toBeDefined();
    await act(async () => {
      day25Btn?.click();
      await Promise.resolve();
    });
    expect(container?.textContent).toContain('Jul 10');
    expect(container?.textContent).not.toContain('Jul 25');
  });

  it('subscribes to live milestone and issue updates and shows "No due date" for undated local issues', async () => {
    const ms = makeMilestone({ id: 'ms-live', targetDate: '2026-06-15' });
    const undatedLocal = makeTask({
      id: 'ENG-U',
      uuid: 'u-unsched',
      due: '2026-12-07',
      isDueImplicit: true,
      isUnscheduled: true,
      milestoneId: 'ms-live',
    });
    const scheduled = makeTask({
      id: 'ENG-S',
      uuid: 'u-sched',
      due: '2026-06-12',
      status: 'Todo',
      statusType: 'unstarted',
      milestoneId: 'ms-live',
    });

    setMilestonePanelMilestoneMap([{ milestone: ms, isExternal: false }]);
    setMilestonePanelTasks([undatedLocal, scheduled]);

    await act(async () => {
      await Promise.resolve();
      openMilestonePanel(ms, [undatedLocal, scheduled]);
      vi.advanceTimersByTime(60);
    });

    expect(container?.textContent).toContain('No due date');
    expect(container?.textContent).toContain('0/2 (0%)');

    // Background poll / Undo updates milestone date and task completion
    await act(async () => {
      await Promise.resolve();
      setMilestonePanelMilestoneMap([{ milestone: { ...ms, targetDate: '2026-06-28' }, isExternal: false }]);
      setMilestonePanelTasks([undatedLocal, { ...scheduled, status: 'Done', statusType: 'completed' }]);
    });

    expect(container?.textContent).toContain('Jun 28');
    expect(container?.textContent).toContain('1/2 (50%)');
  });

  it('clears the 260ms close-before-detail timer when closed externally before firing', async () => {
    const openDetailSpy = vi.fn();
    registerDetailPanelHandlers(openDetailSpy, vi.fn());

    const task = makeTask({ id: 'ENG-JUMP' });
    await act(async () => {
      await Promise.resolve();
      openMilestonePanel(makeMilestone(), [task]);
      vi.advanceTimersByTime(60);
    });

    const issueBtn = Array.from(container?.querySelectorAll('button') ?? []).find((b) =>
      b.textContent.includes('ENG-JUMP'),
    );
    expect(issueBtn).toBeDefined();

    // Click issue -> schedules 260ms timer to open DetailPanel
    await act(async () => {
      await Promise.resolve();
      issueBtn?.click();
    });

    // Scope change closes MilestonePanel before 260ms elapses
    await act(async () => {
      await Promise.resolve();
      vi.advanceTimersByTime(100);
      closeMilestonePanel();
      vi.advanceTimersByTime(300);
    });

    expect(openDetailSpy).not.toHaveBeenCalled();
  });

  it('provides dialog semantics, close button aria-label, focus entry/return, Escape stopPropagation, and rAF cancel', async () => {
    const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame');
    const trigger = document.createElement('button');
    trigger.textContent = 'Open MS';
    document.body.appendChild(trigger);
    trigger.focus();

    const parentEscapeSpy = vi.fn();
    document.addEventListener('keydown', parentEscapeSpy);

    try {
      await act(async () => {
        await Promise.resolve();
        openMilestonePanel(makeMilestone({ id: 'ms-a11y' }), []);
      });

      const dialog = container?.querySelector<HTMLElement>('[role="dialog"]') ?? null;
      expect(dialog).not.toBeNull();
      expect(dialog?.getAttribute('aria-modal')).toBe('true');
      expect(dialog?.getAttribute('aria-labelledby')).toBe('milestone-panel-title');
      expect(container?.querySelector('button[aria-label="Close"]')).not.toBeNull();
      expect(document.activeElement).toBe(dialog);

      // Escape before rAF fires cancels rAF, stops propagation, and restores focus
      await act(async () => {
        await Promise.resolve();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });

      expect(cancelSpy).toHaveBeenCalled();
      expect(parentEscapeSpy).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(trigger);
    } finally {
      document.removeEventListener('keydown', parentEscapeSpy);
      trigger.remove();
      cancelSpy.mockRestore();
    }
  });
});
