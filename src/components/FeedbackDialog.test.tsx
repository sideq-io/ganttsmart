// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FeedbackDialog from './FeedbackDialog';

const { createFeedbackIssueMock } = vi.hoisted(() => ({
  createFeedbackIssueMock: vi.fn(),
}));

vi.mock('@/api/linear', () => ({
  createFeedbackIssue: createFeedbackIssueMock,
  FeedbackTargetNotFoundError: class FeedbackTargetNotFoundError extends Error {},
}));

describe('FeedbackDialog backdrop, unsaved text protection, and tabs accessibility', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    createFeedbackIssueMock.mockReset();
  });

  afterEach(async () => {
    await act(async () => {
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
    vi.unstubAllGlobals();
  });

  function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    setter?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  it('ignores text-selection drag-outs from inside the dialog onto the backdrop', async () => {
    const onClose = vi.fn();
    await act(async () => {
      root!.render(<FeedbackDialog initialType="feature" linearToken="tok" onClose={onClose} />);
    });

    const backdrop = container!.querySelector('[data-dialog-backdrop="feedback"]') as HTMLElement;
    const titleInput = container!.querySelector('#feedback-title') as HTMLInputElement;

    // Simulate mousedown inside the dialog input, dragging out, and releasing/clicking on backdrop
    await act(async () => {
      titleInput.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();

    // Direct mousedown + click on backdrop closes when form is clean
    await act(async () => {
      backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('confirms before discarding unsaved title or description text on Escape, backdrop click, close button, and Cancel', async () => {
    const onClose = vi.fn();
    await act(async () => {
      root!.render(<FeedbackDialog initialType="feature" linearToken="tok" onClose={onClose} />);
    });

    const titleInput = container!.querySelector('#feedback-title') as HTMLInputElement;
    await act(async () => {
      setInputValue(titleInput, 'Unsaved title');
    });

    // 1. Escape prompts confirmation instead of closing
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(container!.querySelector('[data-testid="feedback-discard-confirm"]')).not.toBeNull();

    // Clicking "Keep editing" dismisses confirmation
    const keepBtn = Array.from(container!.querySelectorAll('button')).find((b) => b.textContent === 'Keep editing')!;
    await act(async () => {
      keepBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container!.querySelector('[data-testid="feedback-discard-confirm"]')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    // 2. Backdrop click prompts confirmation
    const backdrop = container!.querySelector('[data-dialog-backdrop="feedback"]') as HTMLElement;
    await act(async () => {
      backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(container!.querySelector('[data-testid="feedback-discard-confirm"]')).not.toBeNull();

    // Pressing Escape on the confirmation prompt returns to editing without closing
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(container!.querySelector('[data-testid="feedback-discard-confirm"]')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    // 3. Close button prompts confirmation, then "Discard" closes
    const closeBtn = container!.querySelector('button[aria-label="Close feedback dialog"]') as HTMLButtonElement;
    await act(async () => {
      closeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(container!.querySelector('[data-testid="feedback-discard-confirm"]')).not.toBeNull();

    const discardBtn = Array.from(container!.querySelectorAll('button')).find((b) => b.textContent === 'Discard')!;
    await act(async () => {
      discardBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('also protects unsaved description fields when title is empty and closes without prompting after submit', async () => {
    const onClose = vi.fn();
    createFeedbackIssueMock.mockResolvedValue({
      id: 'issue-1',
      identifier: 'IT-999',
      title: 'Bug report title',
      url: 'https://linear.app/bluecoreenergy/issue/IT-999',
    });

    await act(async () => {
      root!.render(<FeedbackDialog initialType="bug" linearToken="tok" onClose={onClose} />);
    });

    const whatHappened = container!.querySelector('#feedback-happened') as HTMLTextAreaElement;
    await act(async () => {
      setInputValue(whatHappened, 'Something broke');
    });

    const cancelBtn = Array.from(container!.querySelectorAll('button')).find((b) => b.textContent === 'Cancel')!;
    await act(async () => {
      cancelBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(container!.querySelector('[data-testid="feedback-discard-confirm"]')).not.toBeNull();

    // Fill title and submit
    const titleInput = container!.querySelector('#feedback-title') as HTMLInputElement;
    await act(async () => {
      setInputValue(titleInput, 'Bug report title');
    });
    const form = container!.querySelector('form') as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container!.textContent).toContain('IT-999');

    // Escape after submission closes immediately without confirmation
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('wires aria-controls, role="tabpanel", and ArrowLeft/ArrowRight tab switching', async () => {
    await act(async () => {
      root!.render(<FeedbackDialog initialType="feature" linearToken="tok" projectName="Alpha" onClose={vi.fn()} />);
    });

    const tabs = Array.from(container!.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabs).toHaveLength(2);
    const [featureTab, bugTab] = tabs;

    const panel = container!.querySelector('[role="tabpanel"]') as HTMLElement;
    expect(panel).not.toBeNull();
    expect(featureTab.getAttribute('aria-controls')).toBe(panel.id);
    expect(bugTab.getAttribute('aria-controls')).toBe(panel.id);
    expect(panel.getAttribute('aria-labelledby')).toBe(featureTab.id);
    expect(featureTab.getAttribute('aria-selected')).toBe('true');
    expect(bugTab.getAttribute('aria-selected')).toBe('false');

    // Focus tab and press ArrowRight -> switches to Bug Report and keeps focus on Bug tab
    await act(async () => {
      featureTab.focus();
      featureTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });

    expect(bugTab.getAttribute('aria-selected')).toBe('true');
    expect(featureTab.getAttribute('aria-selected')).toBe('false');
    expect(panel.getAttribute('aria-labelledby')).toBe(bugTab.id);
    expect(document.activeElement).toBe(bugTab);
    expect(container!.textContent).toContain('Submit Bug Report');

    // Press ArrowLeft -> switches back to Feature Request and keeps focus on Feature tab
    await act(async () => {
      bugTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });

    expect(featureTab.getAttribute('aria-selected')).toBe('true');
    expect(panel.getAttribute('aria-labelledby')).toBe(featureTab.id);
    expect(document.activeElement).toBe(featureTab);
    expect(container!.textContent).toContain('Submit Feature Request');
  });
});
