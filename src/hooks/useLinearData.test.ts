import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DebounceCancelled } from '@/api/linear';
import { useLinearData } from './useLinearData';
import type { Task, WorkflowState } from '@/types';

const mockLinear = vi.hoisted(() => ({
  fetchProjects: vi.fn(),
  fetchInitiatives: vi.fn(),
  fetchProjectDirectory: vi.fn(),
  fetchProjectStatuses: vi.fn(),
  fetchProjectMilestonesBatch: vi.fn(),
  fetchIssues: vi.fn(),
  fetchWorkflowStates: vi.fn(),
  fetchAssignableUsers: vi.fn(),
  fetchProjectExternalLinks: vi.fn(),
  createProjectExternalLink: vi.fn(),
  fetchEntityExternalLinks: vi.fn(),
  createEntityExternalLink: vi.fn(),
  updateIssueDueDate: vi.fn(),
  updateIssueStartDate: vi.fn(),
  updateIssueSchedule: vi.fn(),
  updateMilestoneTargetDate: vi.fn(),
  updateIssueState: vi.fn(),
  updateIssueAssignee: vi.fn(),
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
    fetchProjects: mockLinear.fetchProjects,
    fetchInitiatives: mockLinear.fetchInitiatives,
    fetchProjectDirectory: mockLinear.fetchProjectDirectory,
    fetchProjectStatuses: mockLinear.fetchProjectStatuses,
    fetchProjectMilestonesBatch: mockLinear.fetchProjectMilestonesBatch,
    fetchIssues: mockLinear.fetchIssues,
    fetchWorkflowStates: mockLinear.fetchWorkflowStates,
    fetchAssignableUsers: mockLinear.fetchAssignableUsers,
    fetchProjectExternalLinks: mockLinear.fetchProjectExternalLinks,
    createProjectExternalLink: mockLinear.createProjectExternalLink,
    fetchEntityExternalLinks: mockLinear.fetchEntityExternalLinks,
    createEntityExternalLink: mockLinear.createEntityExternalLink,
    updateIssueDueDate: mockLinear.updateIssueDueDate,
    updateIssueStartDate: mockLinear.updateIssueStartDate,
    updateIssueSchedule: mockLinear.updateIssueSchedule,
    updateMilestoneTargetDate: mockLinear.updateMilestoneTargetDate,
    updateIssueState: mockLinear.updateIssueState,
    updateIssueAssignee: mockLinear.updateIssueAssignee,
    updateIssueTitle: mockLinear.updateIssueTitle,
    updateProjectSchedule: mockLinear.updateProjectSchedule,
    updateProjectTitle: mockLinear.updateProjectTitle,
    updateProjectLead: mockLinear.updateProjectLead,
    updateProjectStatus: mockLinear.updateProjectStatus,
    updateInitiativeSchedule: mockLinear.updateInitiativeSchedule,
    updateInitiativeTitle: mockLinear.updateInitiativeTitle,
    updateInitiativeOwner: mockLinear.updateInitiativeOwner,
    updateInitiativeStatus: mockLinear.updateInitiativeStatus,
    createIssueRelation: mockLinear.createIssueRelation,
    removeIssueRelation: mockLinear.removeIssueRelation,
    fetchIssueByIdentifier: mockLinear.fetchIssueByIdentifier,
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

interface MockElement {
  tagName: string;
  nodeType: number;
  style: Record<string, string>;
  setAttribute: (k: string, v: string) => void;
  removeAttribute: (k: string) => void;
  getAttribute: (k: string) => string | null;
  childNodes: unknown[];
  appendChild: <T>(child: T) => T;
  removeChild: <T>(child: T) => T;
  addEventListener: () => void;
  removeEventListener: () => void;
  ownerDocument: unknown;
  parentNode?: unknown;
}

let keydownListener: ((e: unknown) => void) | null = null;
let visibilityListener: (() => void) | null = null;

function setupDom() {
  keydownListener = null;
  visibilityListener = null;
  const windowStub = {
    location: { origin: 'http://localhost:3000', href: 'http://localhost:3000/', search: '' },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    HTMLIFrameElement: class HTMLIFrameElement {
      tagName = 'IFRAME';
    },
  };

  const documentStub = {
    visibilityState: 'visible',
    createElement: (tag: string): MockElement => {
      const el: MockElement = {
        tagName: tag.toUpperCase(),
        nodeType: 1,
        style: {},
        setAttribute: () => {},
        removeAttribute: () => {},
        getAttribute: () => null,
        childNodes: [],
        appendChild: <T>(child: T): T => {
          el.childNodes.push(child);
          return child;
        },
        removeChild: <T>(child: T): T => {
          const i = el.childNodes.indexOf(child);
          if (i >= 0) el.childNodes.splice(i, 1);
          return child;
        },
        addEventListener: () => {},
        removeEventListener: () => {},
        ownerDocument: documentStub,
      };
      return el;
    },
    createTextNode: (text: string) => ({ nodeType: 3, nodeValue: text }),
    addEventListener: vi.fn((event: string, handler: (e: unknown) => void) => {
      if (event === 'keydown') keydownListener = handler;
      if (event === 'visibilitychange') visibilityListener = handler as () => void;
    }),
    removeEventListener: vi.fn((event: string) => {
      if (event === 'keydown') keydownListener = null;
      if (event === 'visibilitychange') visibilityListener = null;
    }),
    defaultView: windowStub,
  };

  vi.stubGlobal('window', windowStub);
  vi.stubGlobal('document', documentStub);
  vi.stubGlobal('localStorage', {
    getItem: vi.fn(() => null),
    setItem: vi.fn(),
    removeItem: vi.fn(),
  });
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
}

function makeTask(overrides: Partial<Task>): Task {
  return {
    id: 'ENG-1',
    uuid: 'u-1',
    title: 'Task 1',
    description: '',
    due: '2026-03-05',
    startDate: '2026-03-01',
    assignee: 'Alice',
    assigneeId: 'user-1',
    status: 'Todo',
    statusType: 'unstarted',
    priorityVal: 3,
    priority: 'Normal',
    url: 'https://linear.app/issue/ENG-1',
    teamId: 'team-1',
    blocks: [],
    blockedBy: [],
    progress: 0,
    totalChildren: 0,
    completedChildren: 0,
    ...overrides,
  };
}

const mockWorkflowStates: WorkflowState[] = [
  { id: 'st-todo', name: 'Todo', type: 'unstarted', position: 0 },
  { id: 'st-in-progress', name: 'In Progress', type: 'started', position: 1 },
  { id: 'st-done', name: 'Done', type: 'completed', position: 2 },
];

const activeUnmounts: Array<() => Promise<void>> = [];

async function renderHook<T>(hook: () => T): Promise<{ result: { current: T }; unmount: () => Promise<void> }> {
  const result = { current: undefined as unknown as T };
  const container = document.createElement('div');
  const root = createRoot(container);

  function Component() {
    result.current = hook();
    return null;
  }

  await act(async () => {
    await Promise.resolve();
    root.render(createElement(Component));
  });

  const unmount = async () => {
    await act(async () => {
      await Promise.resolve();
      root.unmount();
    });
  };
  activeUnmounts.push(unmount);

  return {
    result,
    unmount,
  };
}

async function renderHookWithProp<P, T>(
  hook: (prop: P) => T,
  initialProp: P,
): Promise<{
  result: { current: T };
  rerender: (nextProp: P) => Promise<void>;
  unmount: () => Promise<void>;
}> {
  const result = { current: undefined as unknown as T };
  const container = document.createElement('div');
  const root = createRoot(container);

  function Component({ prop }: { prop: P }) {
    result.current = hook(prop);
    return null;
  }

  await act(async () => {
    await Promise.resolve();
    root.render(createElement(Component, { prop: initialProp }));
  });

  const rerender = async (nextProp: P) => {
    await act(async () => {
      await Promise.resolve();
      root.render(createElement(Component, { prop: nextProp }));
    });
  };

  const unmount = async () => {
    await act(async () => {
      await Promise.resolve();
      root.unmount();
    });
  };
  activeUnmounts.push(unmount);

  return {
    result,
    rerender,
    unmount,
  };
}

describe('useLinearData unified mutations and undo', () => {
  beforeEach(() => {
    setupDom();
    toastMocks.clear();
    vi.clearAllMocks();

    mockLinear.fetchProjects.mockResolvedValue([{ id: 'proj-1', name: 'Project Alpha' }]);
    mockLinear.fetchInitiatives.mockResolvedValue([]);
    mockLinear.fetchProjectDirectory.mockResolvedValue([]);
    mockLinear.fetchProjectStatuses.mockResolvedValue([]);
    mockLinear.fetchProjectMilestonesBatch.mockResolvedValue(new Map());
    mockLinear.fetchProjectExternalLinks.mockResolvedValue({ url: null, externalLinks: [] });
    mockLinear.fetchEntityExternalLinks.mockResolvedValue({ url: null, externalLinks: [] });
    mockLinear.fetchWorkflowStates.mockResolvedValue(mockWorkflowStates);
    mockLinear.fetchAssignableUsers.mockResolvedValue([
      { id: 'user-1', name: 'Alice', displayName: 'Alice A' },
      { id: 'user-2', name: 'Bob', displayName: 'Bob B' },
    ]);
    mockLinear.updateIssueDueDate.mockResolvedValue(undefined);
    mockLinear.updateIssueStartDate.mockResolvedValue(undefined);
    mockLinear.updateIssueSchedule.mockResolvedValue(undefined);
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
    for (const u of activeUnmounts) await u();
    activeUnmounts.length = 0;
    vi.unstubAllGlobals();
  });

  it('persists Ctrl+Z revert back to Linear and reports toastSuccess', async () => {
    const { result } = await renderHook(() => useLinearData('token-123'));

    // Reschedule Task 1
    let success = false;
    await act(async () => {
      success = await result.current.reschedule('u-1', '2026-03-10');
    });
    expect(success).toBe(true);
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.due).toBe('2026-03-10');
    expect(mockLinear.updateIssueDueDate).toHaveBeenCalledWith('token-123', 'u-1', '2026-03-10');

    // Press Ctrl+Z via undo()
    let undone = false;
    await act(async () => {
      undone = await result.current.undo();
    });
    expect(undone).toBe(true);
    // Task 1 reverted locally
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.due).toBe('2026-03-05');
    // Linear revert was persisted
    expect(mockLinear.updateIssueDueDate).toHaveBeenCalledWith('token-123', 'u-1', '2026-03-05');
    // Toast success announced
    expect(toastMocks.toastSuccess).toHaveBeenCalledWith('Undone: ENG-1 due date');
  });

  it('handles Ctrl+Z persist failure cleanly with rollback to forward state and toastError', async () => {
    const { result } = await renderHook(() => useLinearData('token-123'));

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
    const { result } = await renderHook(() => useLinearData('token-123'));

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
    expect(mockLinear.updateIssueDueDate).toHaveBeenCalledWith('token-123', 'u-1', '2026-03-05');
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
    const { result } = await renderHook(() => useLinearData('token-123'));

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
    expect(mockLinear.updateIssueDueDate).toHaveBeenCalledWith('token-123', 'u-1', '2026-03-05');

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
    const { result } = await renderHook(() => useLinearData('token-123'));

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
    expect(mockLinear.updateIssueDueDate).toHaveBeenCalledWith('token-123', 'u-1', '2026-03-05');
  });

  it('handles uppercase Z (Caps Lock) for Ctrl+Z and ignores defaultPrevented, SELECT, contentEditable, and open dialogs', async () => {
    const { result } = await renderHook(() => useLinearData('token-123'));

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
    const docWithDialog = document as unknown as { querySelector?: (sel: string) => unknown };
    docWithDialog.querySelector = (sel: string) => (sel === '[role="dialog"]' ? {} : null);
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
    docWithDialog.querySelector = () => null;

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
    expect(mockLinear.updateIssueDueDate).toHaveBeenCalledWith('token-123', 'u-1', '2026-03-05');
  });

  it('preserves concurrent edits on other rows during field-level failure rollback', async () => {
    const { result } = await renderHook(() => useLinearData('token-123'));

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
    const { result } = await renderHook(() => useLinearData('token-123'));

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
    const { result } = await renderHook(() => useLinearData('token-123'));

    await act(async () => {
      await result.current.createRelation('ENG-1', 'ENG-2');
    });

    expect(mockLinear.createIssueRelation).toHaveBeenCalledWith('token-123', 'u-1', 'u-2');
    expect(result.current.tasks.find((t) => t.id === 'ENG-1')?.blocks).toContain('ENG-2');
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')?.blockedBy).toContain('ENG-1');

    // Undo via Ctrl+Z persists removeIssueRelation
    await act(async () => {
      await result.current.undo();
    });

    expect(mockLinear.removeIssueRelation).toHaveBeenCalledWith('token-123', 'u-1', 'u-2');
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

    const { result } = await renderHook(() => useLinearData('token-123'));

    await act(async () => {
      await result.current.removeRelation('ENG-1', 'ENG-2');
    });

    expect(mockLinear.removeIssueRelation).toHaveBeenCalledWith('token-123', 'u-1', 'u-2');
    expect(result.current.tasks.find((t) => t.id === 'ENG-1')?.blocks).toEqual([]);
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')?.blockedBy).toEqual([]);

    // Undo via Ctrl+Z persists createIssueRelation
    await act(async () => {
      await result.current.undo();
    });

    expect(mockLinear.createIssueRelation).toHaveBeenCalledWith('token-123', 'u-1', 'u-2');
    expect(result.current.tasks.find((t) => t.id === 'ENG-1')?.blocks).toContain('ENG-2');
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')?.blockedBy).toContain('ENG-1');
  });

  it('promotes unscheduled task and demotes it on undo or rollback', async () => {
    const { result } = await renderHook(() => useLinearData('token-123'));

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
    const { result } = await renderHook(() => useLinearData('token-123'));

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
    const { result } = await renderHook(() => useLinearData('token-123'));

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
    const { result } = await renderHook(() => useLinearData('token-123'));

    await act(async () => {
      await result.current.updateMilestoneDate('m-1', '2026-03-25');
    });

    expect(result.current.milestones.find((m) => m.id === 'm-1')?.targetDate).toBe('2026-03-25');
    expect(mockLinear.updateMilestoneTargetDate).toHaveBeenCalledWith('token-123', 'm-1', '2026-03-25');

    // Undo via Ctrl+Z
    await act(async () => {
      await result.current.undo();
    });

    expect(result.current.milestones.find((m) => m.id === 'm-1')?.targetDate).toBe('2026-03-20');
    expect(mockLinear.updateMilestoneTargetDate).toHaveBeenCalledWith('token-123', 'm-1', '2026-03-20');
  });

  it('persists null back to Linear when undoing scheduling of a previously undated milestone', async () => {
    const { result } = await renderHook(() => useLinearData('token-123'));

    await act(async () => {
      await result.current.updateMilestoneDate('m-undated', '2026-04-01');
    });

    expect(result.current.milestones.find((m) => m.id === 'm-undated')?.targetDate).toBe('2026-04-01');
    expect(mockLinear.updateMilestoneTargetDate).toHaveBeenCalledWith('token-123', 'm-undated', '2026-04-01');

    await act(async () => {
      await result.current.undo();
    });

    expect(result.current.milestones.find((m) => m.id === 'm-undated')?.targetDate).toBeNull();
    expect(mockLinear.updateMilestoneTargetDate).toHaveBeenCalledWith('token-123', 'm-undated', null);
  });

  it('supports rescheduleStart and rescheduleRange undo persistence to Linear', async () => {
    const { result } = await renderHook(() => useLinearData('token-123'));

    // Reschedule start
    await act(async () => {
      await result.current.rescheduleStart('u-1', '2026-03-03');
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.startDate).toBe('2026-03-03');
    expect(mockLinear.updateIssueStartDate).toHaveBeenCalledWith('token-123', 'u-1', '2026-03-03');

    // Undo start
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.startDate).toBe('2026-03-01');
    expect(mockLinear.updateIssueStartDate).toHaveBeenCalledWith('token-123', 'u-1', '2026-03-01');

    // Reschedule range
    await act(async () => {
      await result.current.rescheduleRange('u-1', '2026-03-12', '2026-03-04');
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.due).toBe('2026-03-12');
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.startDate).toBe('2026-03-04');
    expect(mockLinear.updateIssueSchedule).toHaveBeenCalledWith('token-123', 'u-1', {
      dueDate: '2026-03-12',
      startDate: '2026-03-04',
    });

    // Undo range
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.due).toBe('2026-03-05');
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.startDate).toBe('2026-03-01');
    expect(mockLinear.updateIssueSchedule).toHaveBeenCalledWith('token-123', 'u-1', {
      dueDate: '2026-03-05',
      startDate: '2026-03-01',
    });
  });

  it('supports setTaskStatus and renameTask undo persistence to Linear', async () => {
    const { result } = await renderHook(() => useLinearData('token-123'));

    // Status change
    const doneState = mockWorkflowStates.find((s) => s.id === 'st-done');
    expect(doneState).toBeDefined();
    if (!doneState) return;
    await act(async () => {
      await result.current.setTaskStatus('u-1', doneState);
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.status).toBe('Done');
    expect(mockLinear.updateIssueState).toHaveBeenCalledWith('token-123', 'u-1', 'st-done');

    // Undo status
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.status).toBe('Todo');
    expect(mockLinear.updateIssueState).toHaveBeenCalledWith('token-123', 'u-1', 'st-todo');

    // Rename task
    await act(async () => {
      await result.current.renameTask('u-1', 'Refactored Task 1');
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.title).toBe('Refactored Task 1');
    expect(mockLinear.updateIssueTitle).toHaveBeenCalledWith('token-123', 'u-1', 'Refactored Task 1');

    // Undo rename
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.tasks.find((t) => t.uuid === 'u-1')?.title).toBe('Task 1');
    expect(mockLinear.updateIssueTitle).toHaveBeenCalledWith('token-123', 'u-1', 'Task 1');
  });

  it('clears undo stack on project switch', async () => {
    mockLinear.fetchProjects.mockResolvedValue([
      { id: 'proj-1', name: 'Project Alpha' },
      { id: 'proj-2', name: 'Project Beta' },
    ]);
    const { result } = await renderHook(() => useLinearData('token-123'));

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
    const { result } = await renderHook(() => useLinearData('token-123'));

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

    const { result } = await renderHook(() => useLinearData('token-123'));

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
    expect(mockLinear.updateIssueSchedule).toHaveBeenCalledWith('token-123', 'u-1', {
      dueDate: '2026-03-02',
      startDate: '2026-03-02',
    });
  });

  it('preserves concurrent edits on other rows during true in-flight deferred-promise failure', async () => {
    const { result } = await renderHook(() => useLinearData('token-123'));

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
    const { result } = await renderHook(() => useLinearData('token-123'));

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
    const { result } = await renderHook(() => useLinearData('token-123'));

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
    const { result } = await renderHook(() => useLinearData('token-123'));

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
    expect(mockLinear.updateIssueDueDate).toHaveBeenCalledWith('token-123', 'u-3', null);
  });

  it('handles out-of-order toast Undo stack coordination by ignoring superseded edit', async () => {
    const { result } = await renderHook(() => useLinearData('token-123'));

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
    expect(mockLinear.updateIssueDueDate).toHaveBeenCalledWith('token-123', 'u-1', '2026-03-10');
  });

  it('forwards authentication expired error to onAuthError', async () => {
    const onAuthError = vi.fn();
    const { result } = await renderHook(() => useLinearData('token-123', onAuthError));

    mockLinear.updateIssueDueDate.mockRejectedValueOnce(new Error('Linear authentication expired'));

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
    const { result } = await renderHook(() => useLinearData('token-123'));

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
    const { result } = await renderHook(() => useLinearData('token-123'));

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

    const { result } = await renderHook(() => useLinearData('token-123'));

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

    const { result } = await renderHook(() => useLinearData('token-123'));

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

    const { result } = await renderHook(() => useLinearData('token-123'));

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

    const { result } = await renderHook(() => useLinearData('token-123'));

    await act(async () => {
      await result.current.createRelation('CTRL-1', 'ENG-1');
    });

    expect(result.current.externalTasks.find((t) => t.id === 'CTRL-1')?.blocks).toContain('ENG-1');

    // Undo should remove the edge and prune CTRL-1 because it has no remaining local links
    await act(async () => {
      await result.current.undo();
    });

    expect(mockLinear.removeIssueRelation).toHaveBeenCalledWith('token-123', 'u-ext-1', 'u-1');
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

    const { result } = await renderHook(() => useLinearData('token-123'));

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

    const { result } = await renderHook(() => useLinearData('token-123'));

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

    const { result } = await renderHook(() => useLinearData('token-123'));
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

    mockLinear.fetchIssueByIdentifier.mockImplementation((_token: string, id: string) => {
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

    mockLinear.createIssueRelation.mockImplementation((_token: string, sourceUuid: string, targetUuid: string) => {
      if (sourceUuid === 'u-ext-fail' || targetUuid === 'u-ext-fail') {
        return Promise.reject(new Error('Linear API 500'));
      }
      return Promise.resolve(undefined);
    });

    const { result } = await renderHook(() => useLinearData('token-123'));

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
    expect(mockLinear.fetchIssueByIdentifier).not.toHaveBeenCalledWith('token-123', 'ENG-2', expect.anything());
    expect(mockLinear.fetchIssueByIdentifier).not.toHaveBeenCalledWith('token-123', 'ENG-1', expect.anything());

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
    expect(mockLinear.removeIssueRelation).toHaveBeenCalledWith('token-123', 'u-2', 'u-1');
    expect(mockLinear.removeIssueRelation).toHaveBeenCalledWith('token-123', 'u-ext-1', 'u-1');
    expect(mockLinear.removeIssueRelation).toHaveBeenCalledWith('token-123', 'u-ext-2', 'u-1');
    expect(result.current.tasks.find((t) => t.id === 'ENG-1')?.blockedBy).toEqual([]);
    expect(result.current.tasks.find((t) => t.id === 'ENG-2')?.blocks).toEqual([]);
    expect(result.current.externalTasks).toEqual([]);
    expect(result.current.externalUnscheduledTasks).toEqual([]);
  });

  it('createRelationsByIdentifiers handles authentication expired in lookup and persist via onAuthError', async () => {
    const onAuthError = vi.fn();
    mockLinear.fetchIssueByIdentifier.mockRejectedValueOnce(new Error('Linear authentication expired'));

    const { result } = await renderHook(() => useLinearData('token-123', onAuthError));

    await act(async () => {
      await result.current.createRelationsByIdentifiers('ENG-1', 'blocks', ['EXT-1']);
    });

    expect(onAuthError).toHaveBeenCalledTimes(1);
    expect(toastMocks.toastError).toHaveBeenCalledWith('Linear session expired. Reconnecting...');

    // Also test authentication expired during createIssueRelation
    onAuthError.mockClear();
    toastMocks.clear();
    mockLinear.createIssueRelation.mockRejectedValueOnce(new Error('Linear authentication expired'));

    let res2!: { added: string[]; failed: Array<{ id: string; reason: string }> };
    await act(async () => {
      res2 = await result.current.createRelationsByIdentifiers('ENG-1', 'blocks', ['ENG-2']);
    });

    expect(onAuthError).toHaveBeenCalledTimes(1);
    expect(toastMocks.toastError).toHaveBeenCalledWith('Linear session expired. Reconnecting...');
    expect(res2.added).toEqual([]);
    expect(res2.failed).toEqual([{ id: 'ENG-2', reason: 'Linear authentication expired' }]);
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

    mockLinear.fetchIssueByIdentifier.mockImplementation((_token: string, id: string) => {
      if (id === 'EXT-1') {
        return Promise.resolve({ task: extTask, projectSummary: null });
      }
      return Promise.reject(new Error(`Issue ${id} not found`));
    });

    const { result } = await renderHook(() => useLinearData('token-123'));

    // 25 identifiers: only first 20 processed; ENG-1 is a cycle when ENG-2 blocks ENG-1
    const manyIds = ['ENG-1', 'EXT-1', ...Array.from({ length: 23 }, (_, i) => `EXTRA-${String(i + 1)}`)];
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
    for (const u of activeUnmounts) await u();
    activeUnmounts.length = 0;
    vi.unstubAllGlobals();
  });

  it('opens an initiative with collapsed children (zero upfront issue fetches) and lazy-loads issues on project expand', async () => {
    const { result } = await renderHook(() =>
      useLinearData('token-123', undefined, { kind: 'initiative', value: 'init-root' }),
    );

    expect(result.current.activeScope).toEqual({ kind: 'initiative', id: 'init-root' });
    expect(mockLinear.fetchIssues).not.toHaveBeenCalled();
    expect(result.current.rows.map((r) => [r.kind, r.rowKey, r.isExpanded])).toEqual([
      ['project', 'proj:proj-ops', false],
    ]);
    expect(result.current.unscheduledRows.map((r) => [r.kind, r.rowKey])).toEqual([['initiative', 'init:init-sub']]);

    await act(async () => {
      await Promise.resolve();
      result.current.toggleExpanded('proj:proj-ops');
    });

    expect(mockLinear.fetchIssues).toHaveBeenCalledWith('token-123', 'proj-ops');
    expect(result.current.rows.map((r) => r.rowKey)).toEqual(['proj:proj-ops', 'proj:proj-ops/OPS-1']);
  });

  it('edits project and initiative schedules, clears date resolution, and restores prior resolution on Undo', async () => {
    const { result } = await renderHook(() =>
      useLinearData('token-123', undefined, { kind: 'initiative', value: 'init-root' }),
    );

    const projRow = result.current.rows.find((r) => r.kind === 'project');
    expect(projRow).toBeDefined();
    if (!projRow) return;
    await act(async () => {
      await result.current.rescheduleNode(projRow, '2026-11-15');
    });

    expect(mockLinear.updateProjectSchedule).toHaveBeenCalledWith('token-123', 'proj-ops', {
      targetDate: '2026-11-15',
      targetDateResolution: null,
    });
    expect(result.current.projectsById.get('proj-ops')?.targetDate).toBe('2026-11-15');
    expect(result.current.projectsById.get('proj-ops')?.targetDateResolution).toBeNull();

    await act(async () => {
      await result.current.undo();
    });

    expect(mockLinear.updateProjectSchedule).toHaveBeenCalledWith('token-123', 'proj-ops', {
      targetDate: '2026-09-30',
      targetDateResolution: 'quarter',
    });
    expect(result.current.projectsById.get('proj-ops')?.targetDateResolution).toBe('quarter');

    // Also test initiative rename & undo
    await act(async () => {
      await result.current.renameInitiative('init-sub', 'Ops Software v2');
    });
    expect(mockLinear.updateInitiativeTitle).toHaveBeenCalledWith('token-123', 'init-sub', 'Ops Software v2');
    expect(result.current.initiativesById.get('init-sub')?.name).toBe('Ops Software v2');

    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.initiativesById.get('init-sub')?.name).toBe('Ops Software');
  });

  it('supports rescheduleNodeStart, rescheduleNodeRange, validation, and initiative rescheduleNode with Undo', async () => {
    const { result } = await renderHook(() =>
      useLinearData('token-123', undefined, { kind: 'initiative', value: 'init-root' }),
    );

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
    expect(mockLinear.updateProjectSchedule).toHaveBeenCalledWith('token-123', 'proj-ops', {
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
    expect(mockLinear.updateProjectSchedule).toHaveBeenCalledWith('token-123', 'proj-ops', {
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
    expect(mockLinear.updateInitiativeSchedule).toHaveBeenCalledWith('token-123', 'init-root', {
      targetDate: '2029-06-30',
      targetDateResolution: null,
    });
    await act(async () => {
      await result.current.undo();
    });
    expect(mockLinear.updateInitiativeSchedule).toHaveBeenCalledWith('token-123', 'init-root', {
      targetDate: '2028-12-31',
      targetDateResolution: 'year',
    });

    await act(async () => {
      ok = await result.current.rescheduleNodeStart(initNode, '2026-01-01');
    });
    expect(ok).toBe(true);
    expect(mockLinear.updateInitiativeSchedule).toHaveBeenCalledWith('token-123', 'init-root', {
      startDate: '2026-01-01',
    });

    await act(async () => {
      ok = await result.current.rescheduleNodeRange(initNode, '2029-01-31', '2026-02-01');
    });
    expect(ok).toBe(true);
    expect(mockLinear.updateInitiativeSchedule).toHaveBeenCalledWith('token-123', 'init-root', {
      startDate: '2026-02-01',
      targetDate: '2029-01-31',
      targetDateResolution: null,
    });
  });

  it('mutates project and initiative status, lead/owner, and name with Undo', async () => {
    const { result } = await renderHook(() =>
      useLinearData('token-123', undefined, { kind: 'initiative', value: 'init-root' }),
    );

    // Project status
    await act(async () => {
      await result.current.setProjectStatus('proj-ops', {
        id: 'ps-2',
        name: 'In Progress',
        type: 'started',
        position: 1,
      });
    });
    expect(mockLinear.updateProjectStatus).toHaveBeenCalledWith('token-123', 'proj-ops', 'ps-2');
    expect(result.current.projectsById.get('proj-ops')?.status).toBe('In Progress');
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.projectsById.get('proj-ops')?.status).toBe('Planned');

    // Project lead
    await act(async () => {
      await result.current.setProjectLead('proj-ops', { id: 'user-1', name: 'Alice', displayName: 'Alice' });
    });
    expect(mockLinear.updateProjectLead).toHaveBeenCalledWith('token-123', 'proj-ops', 'user-1');
    expect(result.current.projectsById.get('proj-ops')?.leadName).toBe('Alice');
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.projectsById.get('proj-ops')?.leadId).toBe('user-2');

    // Rename project
    await act(async () => {
      await result.current.renameProject('proj-ops', 'Ops MVP v2');
    });
    expect(mockLinear.updateProjectTitle).toHaveBeenCalledWith('token-123', 'proj-ops', 'Ops MVP v2');
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.projectsById.get('proj-ops')?.name).toBe('Ops MVP');

    // Initiative status & owner
    await act(async () => {
      await result.current.setInitiativeStatus('init-sub', 'Completed');
    });
    expect(mockLinear.updateInitiativeStatus).toHaveBeenCalledWith('token-123', 'init-sub', 'Completed');
    expect(result.current.initiativesById.get('init-sub')?.statusType).toBe('completed');
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.initiativesById.get('init-sub')?.status).toBe('Planned');

    await act(async () => {
      await result.current.setInitiativeOwner('init-sub', { id: 'user-1', name: 'Alice', displayName: 'Alice' });
    });
    expect(mockLinear.updateInitiativeOwner).toHaveBeenCalledWith('token-123', 'init-sub', 'user-1');
    expect(result.current.initiativesById.get('init-sub')?.ownerName).toBe('Alice');
    await act(async () => {
      await result.current.undo();
    });
    expect(result.current.initiativesById.get('init-sub')?.ownerId).toBe('user-2');
  });

  it('batches loadAllScopeProjects, short-circuits on auth expiry, and stops on scope switch', async () => {
    const manyProjects = Array.from({ length: 6 }, (_, i) => ({
      id: `proj-${String(i + 1)}`,
      name: `Project ${String(i + 1)}`,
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
    const { result } = await renderHook(() =>
      useLinearData('token-123', onAuthError, { kind: 'initiative', value: 'init-root' }),
    );
    expect(result.current.unloadedProjectIds).toHaveLength(6);

    // Chunk 1 succeeds (4 projects), chunk 2 project fails with auth expired -> stops & calls onAuthError once
    let calls = 0;
    mockLinear.fetchIssues.mockImplementation((_token: string, pid: string) => {
      calls++;
      if (calls === 5) return Promise.reject(new Error('Linear authentication expired'));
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
    const { result } = await renderHook(() =>
      useLinearData('token-123', undefined, { kind: 'initiative', value: 'init-root' }),
    );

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
    const { result } = await renderHook(() =>
      useLinearData('token-123', undefined, { kind: 'initiative', value: 'init-root' }),
    );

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

    const { result } = await renderHook(() =>
      useLinearData('token-123', undefined, { kind: 'initiative', value: 'init-root' }),
    );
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
    mockLinear.fetchIssues.mockImplementation((_token: string, pid: string) => {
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

    const { result } = await renderHook(() => useLinearData('token-123', undefined, 'proj-a'));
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
    expect(mockLinear.updateIssueDueDate).toHaveBeenCalledWith('token-123', 'u-b-1', '2026-03-15');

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

    const { result } = await renderHook(() => useLinearData('token-123', undefined, 'proj-ops'));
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

    const { result } = await renderHook(() =>
      useLinearData('token-123', undefined, { kind: 'initiative', value: 'init-root' }),
    );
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

    const { result } = await renderHook(() => useLinearData('token-123', undefined, { kind: 'workspace', value: '' }));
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
      id: `p-${String(i + 1)}`,
      name: `Proj ${String(i + 1)}`,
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
    mockLinear.fetchIssues.mockImplementation((_t, pid: string) => {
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

    const { result } = await renderHook(() =>
      useLinearData('token-123', undefined, { kind: 'initiative', value: 'init-root' }),
    );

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

    const { result } = await renderHook(() =>
      useLinearData('token-123', undefined, { kind: 'initiative', value: 'init-root' }),
    );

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
    mockLinear.fetchIssues.mockImplementation(async (_t, pid: string) => {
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

    const { result } = await renderHook(() => useLinearData('token-123', undefined, 'proj-a'));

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
    mockLinear.fetchIssues.mockImplementation(async (_t, pid: string) => {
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

    const { result } = await renderHook(() => useLinearData('token-123', undefined, 'proj-unrelated'));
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
      useLinearData('token-123', undefined, { kind: 'initiative', value: 'init-root' }),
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

  it('recovers unresolved initial load when linearToken rotates (capped at 3 retries) and guards resolved scope', async () => {
    mockLinear.fetchInitiatives.mockRejectedValue(new Error('401 authentication expired'));
    mockLinear.fetchProjectDirectory.mockRejectedValue(new Error('401 authentication expired'));

    const { result, rerender } = await renderHookWithProp<string, ReturnType<typeof useLinearData>>(
      (token: string) => useLinearData(token, undefined, { kind: 'initiative', value: 'init-root' }),
      'tok-0',
    );
    expect(result.current.activeScope).toEqual({ kind: 'project', id: '' });
    expect(mockLinear.fetchInitiatives).toHaveBeenCalledTimes(1);

    // Retry 1 fails; retry 2 succeeds (leaving retry budget unused to verify isUnresolvedInitial guard)
    await rerender('tok-1');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(mockLinear.fetchInitiatives).toHaveBeenCalledTimes(2);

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
        initiativeIds: ['init-root'],
        milestones: [],
      },
    ]);

    await rerender('tok-2');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(mockLinear.fetchInitiatives).toHaveBeenCalledTimes(3);
    expect(result.current.activeScope).toEqual({ kind: 'initiative', id: 'init-root' });
    expect(result.current.error).toBe('');

    // Once resolved, subsequent token rotations do not re-trigger initial load even with retry budget left
    await rerender('tok-3');
    await rerender('tok-4');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(mockLinear.fetchInitiatives).toHaveBeenCalledTimes(3);

    // Retry cap: when directory keeps failing, stop after 3 token-driven retries (1 initial + 3 retries = 4 calls)
    mockLinear.fetchInitiatives.mockRejectedValue(new Error('503 Down'));
    mockLinear.fetchProjectDirectory.mockRejectedValue(new Error('503 Down'));
    mockLinear.fetchProjects.mockRejectedValue(new Error('503 Down'));
    const { rerender: rerenderCapped } = await renderHookWithProp<string, ReturnType<typeof useLinearData>>(
      (token: string) => useLinearData(token),
      'cap-0',
    );
    expect(mockLinear.fetchInitiatives).toHaveBeenCalledTimes(4);
    await rerenderCapped('cap-1');
    await rerenderCapped('cap-2');
    await rerenderCapped('cap-3');
    await rerenderCapped('cap-4');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(mockLinear.fetchInitiatives).toHaveBeenCalledTimes(7); // 4 + 3 retries max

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
      useLinearData('tok-race', undefined, { kind: 'project', value: 'proj-a' }),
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
      useLinearData('tok-concurrent', undefined, { kind: 'initiative', value: 'init-first' }),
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

    const { result } = await renderHook(() => useLinearData('tok-main', undefined, 'proj-1'));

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

    const { result } = await renderHook(() => useLinearData('token-123', undefined, 'proj-local'));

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
    expect(mockLinear.updateMilestoneTargetDate).toHaveBeenCalledWith('token-123', 'ms-ext', '2026-05-20');
    expect(result.current.externalProjects[0]?.milestones[0]?.targetDate).toBe('2026-05-20');

    // API rejection -> returns false and rolls back local milestone date
    mockLinear.updateMilestoneTargetDate.mockRejectedValueOnce(new Error('Linear 500'));
    await act(async () => {
      ok = await result.current.updateMilestoneDate('ms-local', '2026-05-10');
    });
    expect(ok).toBe(false);
    expect(result.current.milestones.find((m) => m.id === 'ms-local')?.targetDate).toBe('2026-05-01');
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
    mockLinear.fetchProjectStatuses.mockResolvedValue([]);
    mockLinear.fetchProjectMilestonesBatch.mockResolvedValue(new Map());
    mockLinear.fetchProjectExternalLinks.mockResolvedValue({ url: null, externalLinks: [] });
    mockLinear.fetchEntityExternalLinks.mockResolvedValue({ url: null, externalLinks: [] });
    mockLinear.fetchWorkflowStates.mockResolvedValue(mockWorkflowStates);
    mockLinear.fetchAssignableUsers.mockResolvedValue([]);
    mockLinear.updateIssueDueDate.mockResolvedValue(undefined);
    mockLinear.updateProjectSchedule.mockResolvedValue(undefined);
    mockLinear.updateInitiativeSchedule.mockResolvedValue(undefined);
    mockLinear.updateMilestoneTargetDate.mockResolvedValue(undefined);
  });

  afterEach(async () => {
    for (const u of activeUnmounts) await u();
    activeUnmounts.length = 0;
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

    await renderHook(() => useLinearData('token-123'));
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

    const { result } = await renderHook(() => useLinearData('token-123', undefined, 'proj-1'));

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
    expect(mockLinear.updateIssueDueDate).toHaveBeenLastCalledWith('token-123', 'u-1', '2026-03-05');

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

    const { result } = await renderHook(() =>
      useLinearData('token-123', undefined, { kind: 'initiative', value: 'init-root' }),
    );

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

    const { result } = await renderHook(() =>
      useLinearData('token-123', undefined, { kind: 'initiative', value: 'init-root' }),
    );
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

  it('guards concurrent initial loadDirectory runs when token rotates mid-flight and ignores stale directory overwrites', async () => {
    let resolveInits!: (v: unknown) => void;
    let rejectInits!: (e: Error) => void;
    mockLinear.fetchInitiatives.mockImplementationOnce(
      () =>
        new Promise((res, rej) => {
          resolveInits = res;
          rejectInits = rej;
        }),
    );
    mockLinear.fetchProjectDirectory.mockResolvedValue([]);

    const { rerender } = await renderHookWithProp<string, ReturnType<typeof useLinearData>>(
      (tok) => useLinearData(tok, undefined, { kind: 'initiative', value: 'init-root' }),
      'tok-0',
    );
    expect(mockLinear.fetchInitiatives).toHaveBeenCalledTimes(1);

    // Token rotates while initial loadDirectory is STILL in flight -> must NOT launch a concurrent loadDirectory
    await rerender('tok-1');
    expect(mockLinear.fetchInitiatives).toHaveBeenCalledTimes(1);

    // Resolve initial load -> succeeds, no retry needed
    await act(async () => {
      resolveInits([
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
          startDate: null,
          targetDate: '2027-01-01',
          targetDateResolution: null,
          parentInitiativeId: null,
        },
      ]);
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(mockLinear.fetchInitiatives).toHaveBeenCalledTimes(1);

    // If initial load fails after token rotated mid-flight, it triggers one recovery refresh on settle
    mockLinear.fetchInitiatives.mockReset();
    mockLinear.fetchProjectDirectory.mockReset();
    mockLinear.fetchProjects.mockReset();
    mockLinear.fetchProjects.mockResolvedValue([]);
    mockLinear.fetchInitiatives.mockImplementationOnce(
      () =>
        new Promise((res, rej) => {
          resolveInits = res;
          rejectInits = rej;
        }),
    );
    mockLinear.fetchProjectDirectory.mockRejectedValueOnce(new Error('401 authentication expired'));

    const { result: retryRes, rerender: rerenderRetry } = await renderHookWithProp<
      string,
      ReturnType<typeof useLinearData>
    >((tok) => useLinearData(tok, undefined, { kind: 'initiative', value: 'init-root' }), 'bad-tok');
    await rerenderRetry('good-tok');
    expect(mockLinear.fetchInitiatives).toHaveBeenCalledTimes(1);

    mockLinear.fetchInitiatives.mockResolvedValueOnce([
      {
        id: 'init-root',
        slugId: 'I-1',
        name: 'Recovered Init',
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
    mockLinear.fetchProjectDirectory.mockResolvedValueOnce([]);
    await act(async () => {
      rejectInits(new Error('401 authentication expired'));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(mockLinear.fetchInitiatives).toHaveBeenCalledTimes(2);
    expect(retryRes.current.activeScope).toEqual({ kind: 'initiative', id: 'init-root' });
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

    const { result } = await renderHook(() => useLinearData('tok-none', undefined, { kind: 'none', value: '' }));
    expect(result.current.activeScope).toEqual({ kind: 'none', id: '' });

    const callsBefore = mockLinear.fetchProjectDirectory.mock.calls.length;
    await act(async () => {
      visibilityListener?.();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(mockLinear.fetchProjectDirectory.mock.calls.length).toBeGreaterThan(callsBefore);
  });
});
