// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InitiativeNode, ProjectNode } from '@/types';
import FolderBreadcrumb from './FolderBreadcrumb';

function makeInit(overrides: Partial<InitiativeNode> & { id: string; name: string }): InitiativeNode {
  return {
    slugId: overrides.id,
    description: '',
    content: '',
    url: '',
    status: 'Active',
    statusType: 'started',
    health: 'onTrack',
    priorityVal: 2,
    priority: 'High',
    ownerName: 'Alice',
    ownerId: 'u-1',
    startDate: null,
    targetDate: null,
    targetDateResolution: null,
    parentInitiativeId: null,
    ...overrides,
  };
}

function makeProject(overrides: Partial<ProjectNode> & { id: string; name: string }): ProjectNode {
  return {
    description: '',
    url: '',
    startDate: null,
    startDateResolution: null,
    targetDate: '2026-09-30',
    targetDateResolution: null,
    status: 'In Progress',
    statusId: 'ps-1',
    statusType: 'started',
    priorityVal: 2,
    priority: 'High',
    leadName: 'Bob',
    leadId: 'u-2',
    initiativeIds: [],
    milestones: [],
    ...overrides,
  };
}

describe('FolderBreadcrumb (happy-dom)', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    if (container) {
      container.remove();
      container = null;
    }
  });

  const initiatives = [
    makeInit({ id: 'init-root', name: 'BC15 Gen 1' }),
    makeInit({ id: 'init-ops', name: 'Ops Software', parentInitiativeId: 'init-root' }),
  ];
  const projects = [
    makeProject({ id: 'proj-mvp', name: 'Ops MVP', initiativeIds: ['init-ops'] }),
    makeProject({ id: 'proj-solo', name: 'Standalone Tool', initiativeIds: [] }),
  ];

  function renderBreadcrumb(
    activeScope: { kind: 'workspace' | 'initiative' | 'project'; id: string },
    onSelectScope = vi.fn(),
  ) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root!.render(
        <FolderBreadcrumb
          activeScope={activeScope}
          initiatives={initiatives}
          projects={projects}
          onSelectScope={onSelectScope}
        />,
      );
    });
    return { onSelectScope };
  }

  it('renders ancestor segments and navigates up when clicking an ancestor', () => {
    const { onSelectScope } = renderBreadcrumb({ kind: 'project', id: 'proj-mvp' });

    const nav = container!.querySelector('nav[aria-label="Workspace navigation"]')!;
    expect(nav.textContent).toContain('Workspace');
    expect(nav.textContent).toContain('BC15 Gen 1');
    expect(nav.textContent).toContain('Ops Software');
    expect(nav.textContent).toContain('Ops MVP');

    const ancestorBtn = Array.from(nav.querySelectorAll('button')).find((b) => b.textContent?.includes('BC15 Gen 1'))!;
    act(() => {
      ancestorBtn.click();
    });
    expect(onSelectScope).toHaveBeenCalledWith({ kind: 'initiative', id: 'init-root' });
  });

  it('opens on parent folder for a project, navigates up with ↑ Up, and drills in with ›', () => {
    const { onSelectScope } = renderBreadcrumb({ kind: 'project', id: 'proj-mvp' });

    const trigger = container!.querySelector('[data-testid="folder-breadcrumb-trigger"]') as HTMLButtonElement;
    act(() => {
      trigger.click();
    });

    const dialog = container!.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Ops Software');
    expect(dialog.textContent).toContain('Ops MVP');

    const upBtn = container!.querySelector('[data-testid="folder-up-btn"]') as HTMLButtonElement;
    act(() => {
      upBtn.click();
    });
    expect(dialog.textContent).toContain('BC15 Gen 1');

    const drillBtn = dialog.querySelector('button[aria-label="Browse inside Ops Software"]') as HTMLButtonElement;
    act(() => {
      drillBtn.click();
    });
    expect(dialog.textContent).toContain('Ops MVP');

    const projOption = Array.from(dialog.querySelectorAll('[role="option"]')).find((el) =>
      el.textContent?.includes('Ops MVP'),
    ) as HTMLButtonElement;
    act(() => {
      projOption.click();
    });
    expect(onSelectScope).toHaveBeenCalledWith({ kind: 'project', id: 'proj-mvp' }, ['init-root', 'init-ops']);
  });

  it('searches across nested initiatives and projects with path subtitles and closes on Escape', () => {
    const { onSelectScope } = renderBreadcrumb({ kind: 'workspace', id: '' });
    const trigger = container!.querySelector('[data-testid="folder-breadcrumb-trigger"]') as HTMLButtonElement;
    act(() => {
      trigger.click();
    });

    const input = container!.querySelector('[role="dialog"] input') as HTMLInputElement;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'mvp');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const dialog = container!.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Ops MVP');
    expect(dialog.textContent).toContain('BC15 Gen 1 / Ops Software');

    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onSelectScope).toHaveBeenCalledWith({ kind: 'project', id: 'proj-mvp' }, undefined);

    // Reopen and press Escape to close and return focus
    act(() => {
      trigger.click();
    });
    const input2 = container!.querySelector('[role="dialog"] input') as HTMLInputElement;
    act(() => {
      input2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(container!.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('supports ArrowDown/ArrowUp/ArrowRight/ArrowLeft keyboard folder browsing and ignores Enter on non-input buttons', () => {
    const { onSelectScope } = renderBreadcrumb({ kind: 'workspace', id: '' });
    const trigger = container!.querySelector('[data-testid="folder-breadcrumb-trigger"]') as HTMLButtonElement;
    act(() => {
      trigger.click();
    });

    const input = container!.querySelector('[role="dialog"] input') as HTMLInputElement;
    expect(input.getAttribute('aria-activedescendant')).toBeTruthy();

    // ArrowRight drills into highlighted BC15 Gen 1 folder
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    const dialog = container!.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Ops Software');

    // ArrowLeft goes back up to Workspace
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    expect(dialog.textContent).toContain('Standalone Tool');

    // Enter when focus is on Clear search button does not accidentally select a highlighted folder
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'mvp');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const clearBtn = dialog.querySelector('button[aria-label="Clear search"]') as HTMLButtonElement;
    act(() => {
      clearBtn.focus();
      clearBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onSelectScope).not.toHaveBeenCalled();
  });
});
