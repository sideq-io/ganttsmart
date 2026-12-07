// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ErrorBoundary from './ErrorBoundary';

function ThrowingChild({ shouldThrow, message = 'Chunk failed' }: { shouldThrow: boolean; message?: string }) {
  if (shouldThrow) {
    throw new Error(message);
  }
  return <div data-testid="healthy-child">Loaded cleanly</div>;
}

describe('ErrorBoundary', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;
  let consoleErrorSpy: { mockRestore: () => void } | null = null;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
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
    consoleErrorSpy?.mockRestore();
    consoleErrorSpy = null;
    vi.unstubAllGlobals();
  });

  it('renders children normally when no error occurs', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <ErrorBoundary fallback={null}>
          <ThrowingChild shouldThrow={false} />
        </ErrorBoundary>,
      );
    });

    expect(container?.querySelector('[data-testid="healthy-child"]')?.textContent).toBe('Loaded cleanly');
  });

  it('renders empty output when fallback={null} and a child throws', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <ErrorBoundary fallback={null}>
          <ThrowingChild shouldThrow message="Lazy panel failed" />
        </ErrorBoundary>,
      );
    });

    expect(container?.innerHTML).toBe('');
    expect(container?.textContent).toBe('');
    expect(container?.textContent).not.toContain('Something went wrong');
  });

  it('renders the default error card when fallback is omitted', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <ErrorBoundary>
          <ThrowingChild shouldThrow message="Unexpected crash" />
        </ErrorBoundary>,
      );
    });

    expect(container?.textContent).toContain('Something went wrong');
    expect(container?.textContent).toContain('Unexpected crash');
    expect(container?.querySelector('button')?.textContent).toBe('Try Again');
  });

  it('renders a custom fallback element when provided', async () => {
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <ErrorBoundary fallback={<div data-testid="custom-fallback">Unavailable</div>}>
          <ThrowingChild shouldThrow />
        </ErrorBoundary>,
      );
    });

    expect(container?.querySelector('[data-testid="custom-fallback"]')?.textContent).toBe('Unavailable');
    expect(container?.textContent).not.toContain('Something went wrong');
  });

  it('recovers when Try Again is clicked and child stops throwing', async () => {
    let shouldThrow = true;
    function FlakyChild() {
      return <ThrowingChild shouldThrow={shouldThrow} />;
    }

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <ErrorBoundary>
          <FlakyChild />
        </ErrorBoundary>,
      );
    });

    expect(container?.textContent).toContain('Something went wrong');
    shouldThrow = false;

    const retryBtn = container?.querySelector('button');
    expect(retryBtn).not.toBeNull();
    await act(async () => {
      await Promise.resolve();
      retryBtn?.click();
    });

    expect(container?.querySelector('[data-testid="healthy-child"]')?.textContent).toBe('Loaded cleanly');
  });
});
