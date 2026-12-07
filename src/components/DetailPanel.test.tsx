// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { InitiativeNode, ProjectNode, Task } from '@/types';
import DetailPanel from './DetailPanel';
import {
  openDetailPanel,
  setDetailPanelInitiativeMap,
  setDetailPanelProjectMap,
  setDetailPanelProjectSelectHandler,
  setDetailPanelScopeSelectHandler,
  setDetailPanelTaskMap,
} from './detailPanelStore';
import { registerMilestonePanelHandlers } from './milestonePanelStore';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'ENG-101',
    uuid: 'task-uuid-101',
    title: 'Implement detail panel',
    description: '**Bold** description text',
    due: '2026-06-15',
    startDate: '2026-06-01',
    priorityVal: 2,
    priority: 'High',
    status: 'In Progress',
    statusType: 'started',
    assignee: 'Alice Smith',
    assigneeId: 'user-1',
    url: 'https://linear.app/team/issue/ENG-101',
    teamId: 'team-1',
    blocks: [],
    blockedBy: [],
    progress: 0,
    totalChildren: 0,
    completedChildren: 0,
    ...overrides,
  };
}

function makeProject(overrides: Partial<ProjectNode> = {}): ProjectNode {
  return {
    id: 'proj-1',
    slugId: '5114378da6de',
    name: 'Platform Overhaul',
    description: 'Core **infrastructure** upgrade',
    url: 'https://linear.app/team/project/platform-overhaul',
    startDate: '2026-04-01',
    startDateResolution: 'quarter',
    targetDate: '2026-09-30',
    targetDateResolution: 'quarter',
    status: 'In Progress',
    statusId: 'status-started',
    statusType: 'started',
    priorityVal: 2,
    priority: 'High',
    leadName: 'Bob Jones',
    leadId: 'user-2',
    initiativeIds: ['init-1'],
    milestones: [
      {
        id: 'ms-1',
        name: 'Alpha Release',
        targetDate: '2026-06-30',
        description: 'First internal milestone',
      },
    ],
    ...overrides,
  };
}

function makeInitiative(overrides: Partial<InitiativeNode> = {}): InitiativeNode {
  return {
    id: 'init-1',
    slugId: 'init-q3',
    name: 'Global Reliability',
    description: 'Fallback description',
    content: 'Drive uptime to 99.99%.\n\n**GanttSmart Schedule**\nstart: 2026-05-01',
    url: 'https://linear.app/team/initiative/global-reliability',
    status: 'Active',
    statusType: 'started',
    health: 'onTrack',
    priorityVal: 1,
    priority: 'Urgent',
    ownerName: 'Carol Lee',
    ownerId: 'user-3',
    startDate: '2026-05-01',
    targetDate: '2026-12-31',
    targetDateResolution: 'year',
    parentInitiativeId: null,
    ...overrides,
  };
}

describe('DetailPanel', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    setDetailPanelTaskMap([]);
    setDetailPanelProjectMap([]);
    setDetailPanelInitiativeMap([]);
    setDetailPanelProjectSelectHandler(null);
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
    setDetailPanelProjectSelectHandler(null);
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
});
