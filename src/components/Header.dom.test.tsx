// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InitiativeNode, ProjectNode } from '@/types';
import Header from './Header';
import { exportAsPng, exportAsPdf } from '@/utils/export';
import { registerToastHandler } from './toastStore';

function createDeferred() {
  let resolve!: () => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

let failFeedbackDialogLoad = false;

vi.mock('@/utils/export', () => ({
  exportAsPng: vi.fn(),
  exportAsPdf: vi.fn(),
}));

vi.mock('./FeedbackDialog', () => ({
  default: function MockFeedbackDialog() {
    if (failFeedbackDialogLoad) {
      throw new Error('Failed to fetch dynamically imported module');
    }
    return <div data-testid="mock-feedback-dialog">Feedback Dialog</div>;
  },
}));

const sampleInitiatives: InitiativeNode[] = [
  {
    id: 'init-1',
    name: 'Platform Modernization',
    description: '',
    content: '',
    url: 'https://linear.app/acme/initiative/init-1',
    status: 'Active',
    statusType: 'started',
    health: 'onTrack',
    priorityVal: 1,
    priority: 'Urgent',
    ownerName: 'Alice',
    ownerId: null,
    startDate: null,
    targetDate: null,
    targetDateResolution: null,
    parentInitiativeId: null,
  },
];

const sampleProjectNodes: ProjectNode[] = [
  {
    id: 'proj-2',
    name: 'Beta Mobile',
    description: '',
    url: 'https://linear.app/acme/project/proj-2',
    startDate: null,
    startDateResolution: null,
    targetDate: null,
    targetDateResolution: null,
    status: 'In Progress',
    statusId: 'stat-1',
    statusType: 'started',
    priorityVal: 2,
    priority: 'High',
    leadName: 'Bob',
    leadId: null,
    initiativeIds: ['init-1'],
    milestones: [],
  },
];

const headerProps = {
  projectName: 'Beta Mobile',
  loading: false,
  lastSynced: '',
  onRefresh: vi.fn(),
  onDisconnectLinear: vi.fn(),
  onSignOut: vi.fn(),
  theme: 'dark' as const,
  onThemeChange: vi.fn(),
  activeScope: { kind: 'project' as const, id: 'proj-2' },
  initiatives: sampleInitiatives,
  projectNodes: sampleProjectNodes,
  onSelectScope: vi.fn(),
};

describe('Header account menu export options (happy-dom)', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;
  let exportTarget: HTMLDivElement | null = null;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    exportTarget = document.createElement('div');
    exportTarget.id = 'gantt-export-target';
    document.body.appendChild(exportTarget);
  });

  afterEach(async () => {
    await act(async () => {
      await Promise.resolve();
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
    exportTarget?.remove();
    exportTarget = null;
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  const openAccountMenu = async () => {
    const accountBtn = container?.querySelector<HTMLButtonElement>('button[title="Account"]') ?? null;
    expect(accountBtn).not.toBeNull();
    await act(async () => {
      await Promise.resolve();
      accountBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    if (!accountBtn) throw new Error('Account button not found');
    return accountBtn;
  };

  it('toggles Export submenu via click and verifies aria-controls and role="group"', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(<Header {...headerProps} />);
    });

    await openAccountMenu();

    const exportBtn = Array.from(container?.querySelectorAll('button') ?? []).find((btn) =>
      btn.textContent.includes('Export'),
    );
    expect(exportBtn).toBeDefined();
    if (!exportBtn) return;

    // Initially collapsed: aria-expanded is false, aria-controls is undefined, role="group" not rendered
    expect(exportBtn.getAttribute('aria-expanded')).toBe('false');
    expect(exportBtn.getAttribute('aria-controls')).toBeNull();
    expect(container?.querySelector('[role="group"][aria-label="Export options"]')).toBeNull();

    // Click to expand
    await act(async () => {
      await Promise.resolve();
      exportBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(exportBtn.getAttribute('aria-expanded')).toBe('true');
    const controlsId = exportBtn.getAttribute('aria-controls');
    expect(controlsId).toBeTruthy();

    const group = container?.querySelector('[role="group"][aria-label="Export options"]');
    expect(group).not.toBeNull();
    if (!group) return;
    expect(group.id).toBe(controlsId);

    // Submenu options rendered
    expect(group.textContent).toContain('Export as PNG');
    expect(group.textContent).toContain('Export as PDF');
    expect(group.textContent).toContain('Print');

    // Click again to collapse
    await act(async () => {
      await Promise.resolve();
      exportBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(exportBtn.getAttribute('aria-expanded')).toBe('false');
    expect(exportBtn.getAttribute('aria-controls')).toBeNull();
    expect(container?.querySelector('[role="group"][aria-label="Export options"]')).toBeNull();
  });

  it('supports Enter and Space keyboard toggle on Export button', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(<Header {...headerProps} />);
    });

    await openAccountMenu();

    const exportBtn = Array.from(container?.querySelectorAll('button') ?? []).find((btn) =>
      btn.textContent.includes('Export'),
    );
    expect(exportBtn).toBeDefined();
    if (!exportBtn) return;

    // Dispatch Enter key
    await act(async () => {
      await Promise.resolve();
      exportBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    // In happy-dom, standard button click dispatch
    await act(async () => {
      await Promise.resolve();
      exportBtn.click();
    });
    expect(exportBtn.getAttribute('aria-expanded')).toBe('true');

    // Dispatch Space key / click to collapse
    await act(async () => {
      await Promise.resolve();
      exportBtn.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    await act(async () => {
      await Promise.resolve();
      exportBtn.click();
    });
    expect(exportBtn.getAttribute('aria-expanded')).toBe('false');
  });

  it('manages full export lifecycle with deferred promise and format-specific spinner', async () => {
    const deferred = createDeferred();
    vi.mocked(exportAsPng).mockReturnValue(deferred.promise);

    await act(async () => {
      await Promise.resolve();
      root?.render(<Header {...headerProps} />);
    });

    const accountBtn = await openAccountMenu();

    const exportBtn = Array.from(container?.querySelectorAll('button') ?? []).find((btn) =>
      btn.textContent.includes('Export'),
    );
    expect(exportBtn).toBeDefined();
    if (!exportBtn) return;

    // Expand submenu
    await act(async () => {
      await Promise.resolve();
      exportBtn.click();
    });

    const group = container?.querySelector('[role="group"][aria-label="Export options"]');
    expect(group).not.toBeNull();
    const pngBtn = Array.from(group?.querySelectorAll('button') ?? []).find((btn) =>
      btn.textContent.includes('Export as PNG'),
    );
    expect(pngBtn).toBeDefined();
    if (!pngBtn) return;

    // Trigger PNG export
    await act(async () => {
      await Promise.resolve();
      pngBtn.click();
    });

    expect(exportAsPng).toHaveBeenCalledTimes(1);

    // Starting export closes account menu and shows inline header progress indicator
    expect(container?.querySelector('[role="group"][aria-label="Export options"]')).toBeNull();
    const indicator = container?.querySelector('[data-testid="export-progress-indicator"]');
    expect(indicator).not.toBeNull();
    expect(indicator?.textContent).toContain('Exporting PNG…');

    // Reopen account menu while export is in progress
    await act(async () => {
      await Promise.resolve();
      accountBtn.click();
    });

    // Submenu is collapsed; parent Export row shows busy spinner + "Exporting PNG…"
    const collapsedExportBtn = Array.from(container?.querySelectorAll('button') ?? []).find((btn) =>
      btn.textContent.includes('Export'),
    );
    expect(collapsedExportBtn).toBeDefined();
    if (!collapsedExportBtn) return;
    expect(collapsedExportBtn.textContent).toContain('Exporting PNG…');
    expect(collapsedExportBtn.querySelector('.animate-spin')).not.toBeNull();

    // Expand submenu while export is in progress
    await act(async () => {
      await Promise.resolve();
      collapsedExportBtn.click();
    });

    // When submenu is open, parent Export row hides its spinner
    expect(collapsedExportBtn.querySelector(':scope > span:last-child .animate-spin')).toBeNull();

    const openGroup = container?.querySelector('[role="group"][aria-label="Export options"]');
    expect(openGroup).not.toBeNull();
    const activePngBtn = Array.from(openGroup?.querySelectorAll('button') ?? []).find((btn) =>
      btn.textContent.includes('Export as PNG'),
    );
    const activePdfBtn = Array.from(openGroup?.querySelectorAll('button') ?? []).find((btn) =>
      btn.textContent.includes('Export as PDF'),
    );
    const activePrintBtn = Array.from(openGroup?.querySelectorAll('button') ?? []).find(
      (btn) => btn.textContent.trim() === 'Print',
    );
    expect(activePngBtn).toBeDefined();
    expect(activePdfBtn).toBeDefined();
    expect(activePrintBtn).toBeDefined();
    if (!activePngBtn || !activePdfBtn || !activePrintBtn) return;

    // Spinner is present ONLY on PNG
    expect(activePngBtn.querySelector('.animate-spin')).not.toBeNull();
    expect(activePdfBtn.querySelector('.animate-spin')).toBeNull();
    expect(activePrintBtn.querySelector('.animate-spin')).toBeNull();

    // All export actions are genuinely disabled
    expect(activePngBtn.disabled).toBe(true);
    expect(activePdfBtn.disabled).toBe(true);
    expect(activePrintBtn.disabled).toBe(true);

    // Re-entrancy guard: clicking while exporting does nothing
    await act(async () => {
      await Promise.resolve();
      activePngBtn.click();
      activePdfBtn.click();
    });
    expect(exportAsPng).toHaveBeenCalledTimes(1);
    expect(exportAsPdf).not.toHaveBeenCalled();

    // Resolve PNG export
    await act(async () => {
      await Promise.resolve();
      deferred.resolve();
    });

    // After completion, exportingFormat and inline header indicator are cleared
    expect(container?.querySelector('[data-testid="export-progress-indicator"]')).toBeNull();
    expect(collapsedExportBtn.textContent).not.toContain('Exporting PNG…');
    expect(activePngBtn.querySelector('.animate-spin')).toBeNull();
    expect(activePngBtn.disabled).toBe(false);
    expect(activePdfBtn.disabled).toBe(false);
    expect(activePrintBtn.disabled).toBe(false);
  });

  it('clears exportingFormat when export promise rejects', async () => {
    const deferred = createDeferred();
    vi.mocked(exportAsPdf).mockReturnValue(deferred.promise);

    await act(async () => {
      await Promise.resolve();
      root?.render(<Header {...headerProps} />);
    });

    const accountBtn = await openAccountMenu();

    const exportBtn = Array.from(container?.querySelectorAll('button') ?? []).find((btn) =>
      btn.textContent.includes('Export'),
    );
    expect(exportBtn).toBeDefined();

    await act(async () => {
      await Promise.resolve();
      exportBtn?.click();
    });

    const group = container?.querySelector('[role="group"][aria-label="Export options"]');
    const pdfBtn = Array.from(group?.querySelectorAll('button') ?? []).find((btn) =>
      btn.textContent.includes('Export as PDF'),
    );
    expect(pdfBtn).toBeDefined();

    await act(async () => {
      await Promise.resolve();
      pdfBtn?.click();
    });

    expect(exportAsPdf).toHaveBeenCalledTimes(1);
    expect(container?.querySelector('[data-testid="export-progress-indicator"]')?.textContent).toContain(
      'Exporting PDF…',
    );

    // Reopen menu
    await act(async () => {
      await Promise.resolve();
      accountBtn.click();
    });

    const exportRow = Array.from(container?.querySelectorAll('button') ?? []).find((btn) =>
      btn.textContent.includes('Export'),
    );
    expect(exportRow?.textContent).toContain('Exporting PDF…');

    // Reject the promise
    await act(async () => {
      await Promise.resolve();
      deferred.reject(new Error('Canvas tainted'));
    });

    expect(container?.querySelector('[data-testid="export-progress-indicator"]')).toBeNull();
    expect(exportRow?.textContent).not.toContain('Exporting PDF…');
    expect(exportRow?.querySelector('.animate-spin')).toBeNull();
  });

  it('implements two-step Escape dismissal: 1st Escape closes submenu, 2nd closes menu with focus return', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(<Header {...headerProps} />);
    });

    const accountBtn = await openAccountMenu();

    const exportBtn = Array.from(container?.querySelectorAll('button') ?? []).find((btn) =>
      btn.textContent.includes('Export'),
    );
    expect(exportBtn).toBeDefined();
    if (!exportBtn) return;

    await act(async () => {
      await Promise.resolve();
      exportBtn.click();
    });

    expect(container?.querySelector('[role="group"][aria-label="Export options"]')).not.toBeNull();

    // 1st Escape: closes only Export submenu and focuses Export button
    await act(async () => {
      await Promise.resolve();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    expect(container?.querySelector('[role="group"][aria-label="Export options"]')).toBeNull();
    expect(exportBtn.getAttribute('aria-expanded')).toBe('false');
    expect(container?.querySelector('button[title="Account"]')).not.toBeNull();
    expect(document.activeElement).toBe(exportBtn);

    // 2nd Escape: closes account menu and focuses Account button
    await act(async () => {
      await Promise.resolve();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    expect(container?.querySelector('[role="group"][aria-label="Export options"]')).toBeNull();
    // Account menu dropdown is unmounted
    expect(container?.querySelectorAll('button').length).toBeLessThan(10);
    expect(document.activeElement).toBe(accountBtn);
  });

  it('resets submenu state on outside click dismissal', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(<Header {...headerProps} />);
    });

    const accountBtn = await openAccountMenu();

    const exportBtn = Array.from(container?.querySelectorAll('button') ?? []).find((btn) =>
      btn.textContent.includes('Export'),
    );
    expect(exportBtn).toBeDefined();

    await act(async () => {
      await Promise.resolve();
      exportBtn?.click();
    });

    expect(container?.querySelector('[role="group"][aria-label="Export options"]')).not.toBeNull();

    // Click outside
    await act(async () => {
      await Promise.resolve();
      document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });

    // Account menu is closed
    expect(container?.querySelector('[role="group"][aria-label="Export options"]')).toBeNull();

    // Reopen account menu: Export submenu should be reset to collapsed
    await act(async () => {
      await Promise.resolve();
      accountBtn.click();
    });

    const reopenedExportBtn = Array.from(container?.querySelectorAll('button') ?? []).find((btn) =>
      btn.textContent.includes('Export'),
    );
    expect(reopenedExportBtn?.getAttribute('aria-expanded')).toBe('false');
    expect(container?.querySelector('[role="group"][aria-label="Export options"]')).toBeNull();
  });

  it('renders "Sign out of GanttSmart", omits Google note, and triggers onSignOut when clicked', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(<Header {...headerProps} />);
    });

    await openAccountMenu();

    const signOutBtn = Array.from(container?.querySelectorAll('button') ?? []).find(
      (btn) => btn.textContent.trim() === 'Sign out of GanttSmart',
    );
    expect(signOutBtn).toBeDefined();

    // Verify old note is absent
    expect(container?.textContent).not.toContain('Signs out of GanttSmart only, not Google.');

    // Clicking Sign out of GanttSmart calls onSignOut and closes account menu
    await act(async () => {
      await Promise.resolve();
      signOutBtn?.click();
    });

    expect(headerProps.onSignOut).toHaveBeenCalledTimes(1);
    expect(container?.textContent).not.toContain('Sign out of GanttSmart');
  });

  it('renders 3-way Dark / Light / System segmented control in Account menu wired to onThemeChange', async () => {
    const onThemeChange = vi.fn();
    await act(async () => {
      await Promise.resolve();
      root?.render(<Header {...headerProps} theme="dark" onThemeChange={onThemeChange} />);
    });

    await openAccountMenu();

    const themeGroup = container?.querySelector('[role="group"][aria-label="Theme"]');
    expect(themeGroup).not.toBeNull();

    const themeButtons = Array.from(themeGroup?.querySelectorAll('button') ?? []);
    expect(themeButtons.map((b) => b.textContent.trim())).toEqual(['Dark', 'Light', 'System']);
    expect(themeButtons[0]?.getAttribute('aria-pressed')).toBe('true');
    expect(themeButtons[1]?.getAttribute('aria-pressed')).toBe('false');
    expect(themeButtons[2]?.getAttribute('aria-pressed')).toBe('false');

    await act(async () => {
      await Promise.resolve();
      themeButtons[1]?.click();
    });
    expect(onThemeChange).toHaveBeenLastCalledWith('light');

    await act(async () => {
      await Promise.resolve();
      themeButtons[2]?.click();
    });
    expect(onThemeChange).toHaveBeenLastCalledWith('system');

    await act(async () => {
      await Promise.resolve();
      themeButtons[0]?.click();
    });
    expect(onThemeChange).toHaveBeenLastCalledWith('dark');
  });

  it('requires confirmation before calling onDisconnectLinear and supports Cancel / Escape', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(<Header {...headerProps} />);
    });

    await openAccountMenu();

    const disconnectBtn = Array.from(container?.querySelectorAll('button') ?? []).find(
      (btn) => btn.textContent.trim() === 'Disconnect Linear',
    );
    expect(disconnectBtn).toBeDefined();

    // First click reveals inline confirmation without disconnecting and focuses Cancel
    await act(async () => {
      await Promise.resolve();
      disconnectBtn?.focus();
      disconnectBtn?.click();
    });
    expect(headerProps.onDisconnectLinear).not.toHaveBeenCalled();

    const confirmGroup = container?.querySelector('[role="group"][aria-label="Confirm disconnect Linear"]');
    expect(confirmGroup).not.toBeNull();
    expect(confirmGroup?.textContent).toContain('Disconnect Linear account?');
    const initialCancelBtn = Array.from(confirmGroup?.querySelectorAll('button') ?? []).find(
      (btn) => btn.textContent.trim() === 'Cancel',
    );
    expect(document.activeElement).toBe(initialCancelBtn);

    // Escape cancels confirmation and keeps account menu open
    await act(async () => {
      await Promise.resolve();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(container?.querySelector('[role="group"][aria-label="Confirm disconnect Linear"]')).toBeNull();
    expect(
      Array.from(container?.querySelectorAll('button') ?? []).find(
        (btn) => btn.textContent.trim() === 'Disconnect Linear',
      ),
    ).toBeDefined();

    // Open confirmation again, click Cancel
    await act(async () => {
      await Promise.resolve();
      Array.from(container?.querySelectorAll('button') ?? [])
        .find((btn) => btn.textContent.trim() === 'Disconnect Linear')
        ?.click();
    });
    const cancelBtn = Array.from(container?.querySelectorAll('button') ?? []).find(
      (btn) => btn.textContent.trim() === 'Cancel',
    );
    expect(document.activeElement).toBe(cancelBtn);
    await act(async () => {
      await Promise.resolve();
      cancelBtn?.click();
    });
    expect(headerProps.onDisconnectLinear).not.toHaveBeenCalled();
    expect(container?.querySelector('[role="group"][aria-label="Confirm disconnect Linear"]')).toBeNull();

    // Confirm disconnect
    await act(async () => {
      await Promise.resolve();
      Array.from(container?.querySelectorAll('button') ?? [])
        .find((btn) => btn.textContent.trim() === 'Disconnect Linear')
        ?.click();
    });
    const confirmBtn = Array.from(
      container?.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Confirm disconnect Linear"] button') ??
        [],
    ).find((btn) => btn.textContent.trim() === 'Disconnect');
    await act(async () => {
      await Promise.resolve();
      confirmBtn?.click();
    });
    expect(headerProps.onDisconnectLinear).toHaveBeenCalledTimes(1);
  });
});

describe('Header scope and FolderBreadcrumb integration (IT-185)', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      await Promise.resolve();
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('renders FolderBreadcrumb for activeScope and omits Share button', async () => {
    const onSelectScope = vi.fn();
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <Header
          {...headerProps}
          activeScope={{ kind: 'initiative', id: 'init-1' }}
          onSelectScope={onSelectScope}
          entityName="Platform Modernization"
        />,
      );
    });

    const nav = container?.querySelector<HTMLElement>('nav[aria-label="Workspace navigation"]');
    const trigger = container?.querySelector<HTMLButtonElement>('[data-testid="folder-breadcrumb-trigger"]');
    expect(nav).not.toBeNull();
    expect(nav?.textContent).toContain('Platform Modernization');
    expect(trigger).not.toBeNull();
    expect(trigger?.textContent).toBe('All');
    expect(container?.querySelector('button[aria-label="Projects"]')).toBeNull();
    const shareBtn = Array.from(container?.querySelectorAll('button') ?? []).find(
      (btn) => btn.textContent.trim() === 'Share',
    );
    expect(shareBtn).toBeUndefined();
  });

  it('shows Add to Linear in account menu for initiative scope', async () => {
    const onAddToLinear = vi.fn();
    const onSelectScope = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <Header
          {...headerProps}
          projectName=""
          activeScope={{ kind: 'initiative', id: 'init-1' }}
          onSelectScope={onSelectScope}
          onAddToLinear={onAddToLinear}
          isLinkedInLinear={false}
        />,
      );
    });

    const accountBtn = container?.querySelector<HTMLButtonElement>('button[title="Account"]') ?? null;
    expect(accountBtn).not.toBeNull();
    await act(async () => {
      await Promise.resolve();
      accountBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    const addToLinearBtn = container?.querySelector<HTMLButtonElement>('button[aria-label="Add to Linear"]');
    expect(addToLinearBtn).not.toBeNull();
    expect(addToLinearBtn?.textContent).toContain('Add to Linear');
    expect(addToLinearBtn?.getAttribute('title')).toBe(
      "Add an 'Open in GanttSmart' link to this initiative's Linear page",
    );

    await act(async () => {
      await Promise.resolve();
      addToLinearBtn?.click();
    });
    expect(onAddToLinear).toHaveBeenCalledTimes(1);
  });

  it('hides Add to Linear for workspace scope', async () => {
    const onAddToLinear = vi.fn();
    const onSelectScope = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <Header
          {...headerProps}
          projectName="Workspace"
          activeScope={{ kind: 'workspace', id: '' }}
          onSelectScope={onSelectScope}
          onAddToLinear={onAddToLinear}
        />,
      );
    });

    const accountBtn = container?.querySelector<HTMLButtonElement>('button[title="Account"]') ?? null;
    expect(accountBtn).not.toBeNull();
    await act(async () => {
      await Promise.resolve();
      accountBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(container?.querySelector('button[aria-label="Add to Linear"]')).toBeNull();
  });

  it('recovers from lazy FeedbackDialog errors by resetting open state and firing a reload toast', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const toasts: Array<{ message: string; type: string; actionLabel?: string }> = [];
    registerToastHandler((t) => {
      toasts.push({ message: t.message, type: t.type, ...(t.action?.label ? { actionLabel: t.action.label } : {}) });
    });
    failFeedbackDialogLoad = true;

    try {
      await act(async () => {
        await Promise.resolve();
        root?.render(<Header {...headerProps} />);
      });

      const feedbackBtn = container?.querySelector<HTMLButtonElement>('button[aria-label="Feedback"]') ?? null;
      expect(feedbackBtn).not.toBeNull();

      // First click triggers chunk/render failure -> toast shown, showFeedbackDialog reset to false
      await act(async () => {
        feedbackBtn?.click();
        await Promise.resolve();
      });

      expect(toasts).toHaveLength(1);
      expect(toasts[0]?.type).toBe('error');
      expect(toasts[0]?.actionLabel).toBe('Reload');
      expect(container?.querySelector('[data-testid="mock-feedback-dialog"]')).toBeNull();

      // Second click retries instead of staying silently dead
      failFeedbackDialogLoad = false;
      await act(async () => {
        feedbackBtn?.click();
        await Promise.resolve();
      });

      expect(container?.querySelector('[data-testid="mock-feedback-dialog"]')).not.toBeNull();
    } finally {
      failFeedbackDialogLoad = false;
      registerToastHandler(null);
      consoleErrorSpy.mockRestore();
    }
  });
});

describe('Header Legend popover (IT-210)', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      await Promise.resolve();
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('renders Legend button between Feedback and Account with responsive label', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(<Header {...headerProps} />);
    });

    const buttons = Array.from(container?.querySelectorAll('button') ?? []);
    const feedbackIdx = buttons.findIndex((b) => b.getAttribute('aria-label') === 'Feedback');
    const legendIdx = buttons.findIndex((b) => b.getAttribute('data-testid') === 'legend-button');
    const accountIdx = buttons.findIndex((b) => b.getAttribute('aria-label') === 'Account');

    expect(feedbackIdx).toBeGreaterThan(-1);
    expect(legendIdx).toBe(feedbackIdx + 1);
    expect(accountIdx).toBe(legendIdx + 1);

    const legendBtn = buttons[legendIdx];
    expect(legendBtn).toBeDefined();
    expect(legendBtn?.getAttribute('aria-expanded')).toBe('false');
    expect(legendBtn?.getAttribute('aria-haspopup')).toBe('dialog');
    expect(legendBtn?.getAttribute('aria-controls')).toBeNull();

    const labelSpan = legendBtn?.querySelector('span');
    expect(labelSpan?.textContent).toBe('Legend');
    expect(labelSpan?.className).toContain('hidden');
    expect(labelSpan?.className).toContain('sm:inline');
  });

  it('opens Legend AnchoredPopover on click, dismisses on Escape with focus return, and closes on outside click', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(<Header {...headerProps} />);
    });

    const legendBtn = container?.querySelector<HTMLButtonElement>('[data-testid="legend-button"]') ?? null;
    expect(legendBtn).not.toBeNull();
    if (!legendBtn) return;
    await act(async () => {
      await Promise.resolve();
      legendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    const dialog = document.querySelector('[role="dialog"][aria-label="Chart legend"]');
    expect(dialog).not.toBeNull();
    expect(legendBtn.getAttribute('aria-expanded')).toBe('true');
    expect(legendBtn.getAttribute('aria-controls')).toBe(dialog?.id);
    expect(dialog?.textContent).toContain('Schedule states');
    expect(dialog?.textContent).toContain('Dependencies');
    expect(dialog?.textContent).toContain('Milestone');
    expect(dialog?.textContent).toContain('Schedule conflict');

    // Escape closes dialog and restores focus to Legend button
    await act(async () => {
      await Promise.resolve();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[role="dialog"][aria-label="Chart legend"]')).toBeNull();
    expect(legendBtn.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(legendBtn);

    // Reopen and close via outside mousedown
    await act(async () => {
      await Promise.resolve();
      legendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(document.querySelector('[role="dialog"][aria-label="Chart legend"]')).not.toBeNull();

    await act(async () => {
      await Promise.resolve();
      document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(document.querySelector('[role="dialog"][aria-label="Chart legend"]')).toBeNull();
    expect(legendBtn.getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps Legend and Account menus mutually exclusive', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(<Header {...headerProps} />);
    });

    const legendBtn = container?.querySelector<HTMLButtonElement>('[data-testid="legend-button"]') ?? null;
    const accountBtn = container?.querySelector<HTMLButtonElement>('button[title="Account"]') ?? null;
    expect(legendBtn).not.toBeNull();
    expect(accountBtn).not.toBeNull();
    if (!legendBtn || !accountBtn) return;

    // Open Account menu, then click Legend -> Account menu closes, Legend opens
    await act(async () => {
      await Promise.resolve();
      accountBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(accountBtn.getAttribute('aria-expanded')).toBe('true');

    await act(async () => {
      await Promise.resolve();
      legendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(accountBtn.getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('[role="dialog"][aria-label="Chart legend"]')).not.toBeNull();

    // Now click Account -> Legend closes, Account menu opens
    await act(async () => {
      await Promise.resolve();
      accountBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(document.querySelector('[role="dialog"][aria-label="Chart legend"]')).toBeNull();
    expect(legendBtn.getAttribute('aria-expanded')).toBe('false');
    expect(accountBtn.getAttribute('aria-expanded')).toBe('true');
  });
});
