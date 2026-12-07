import { afterEach, describe, expect, it, vi } from 'vitest';
import { backend, LINEAR_REQUEST_TIMEOUT_MS } from './index';
import { GCP_SIGN_OUT_URL } from './useGcpAuth';

describe('gcp backend', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('exposes the GCP backend implementation', () => {
    expect(backend.kind).toBe('gcp');
    expect(typeof backend.useAuth).toBe('function');
    expect(typeof backend.linearRequest).toBe('function');
    expect(typeof backend.daysOff.list).toBe('function');
  });

  it('uses the IAP CLEAR_LOGIN_COOKIE URL for sign-out', () => {
    expect(GCP_SIGN_OUT_URL).toBe('/?gcp-iap-mode=CLEAR_LOGIN_COOKIE');
  });

  it('attaches a 30s timeout AbortSignal to linearRequest', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');

    await backend.linearRequest('tok', { query: '{ viewer { id } }' });

    expect(LINEAR_REQUEST_TIMEOUT_MS).toBe(30_000);
    expect(timeoutSpy).toHaveBeenCalledWith(30_000);
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.signal?.aborted).toBe(false);
  });

  it('composes caller signal with timeout signal via AbortSignal.any and fallback', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    // 1. Native AbortSignal.any path
    const caller = new AbortController();
    await backend.linearRequest('tok', { query: '{ viewer { id } }' }, { signal: caller.signal });
    const signal1 = (fetchMock.mock.calls[0]?.[1] as RequestInit).signal;
    expect(signal1?.aborted).toBe(false);
    caller.abort();
    expect(signal1?.aborted).toBe(true);

    // 2. Fallback path when AbortSignal.any is unavailable
    fetchMock.mockClear();
    const origAnyDesc = Object.getOwnPropertyDescriptor(AbortSignal, 'any');
    Object.defineProperty(AbortSignal, 'any', { value: undefined, configurable: true });
    try {
      const caller2 = new AbortController();
      fetchMock.mockImplementationOnce((_url, init) => {
        expect(init?.signal?.aborted).toBe(false);
        caller2.abort(new DOMException('Cancelled', 'AbortError'));
        expect(init?.signal?.aborted).toBe(true);
        return Promise.resolve(new Response('{}', { status: 200 }));
      });
      await backend.linearRequest('tok', { query: '{ viewer { id } }' }, { signal: caller2.signal });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      if (origAnyDesc) {
        Object.defineProperty(AbortSignal, 'any', origAnyDesc);
      }
    }
  });
});
