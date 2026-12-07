import type { Backend } from '../types';
import { apiFetch } from './api';
import { daysOff } from './daysOff';
import { useGcpAuth } from './useGcpAuth';

export const LINEAR_REQUEST_TIMEOUT_MS = 30_000;

function composeTimeoutSignal(callerSignal?: AbortSignal): { signal: AbortSignal; cleanup: () => void } {
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
  let timeoutSignal: AbortSignal;

  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    timeoutSignal = AbortSignal.timeout(LINEAR_REQUEST_TIMEOUT_MS);
  } else {
    const controller = new AbortController();
    fallbackTimer = setTimeout(() => {
      controller.abort(new DOMException('The operation timed out.', 'TimeoutError'));
    }, LINEAR_REQUEST_TIMEOUT_MS);
    timeoutSignal = controller.signal;
  }

  const clearFallback = () => {
    if (fallbackTimer !== undefined) {
      clearTimeout(fallbackTimer);
      fallbackTimer = undefined;
    }
  };

  if (!callerSignal) {
    return { signal: timeoutSignal, cleanup: clearFallback };
  }

  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
    return {
      signal: AbortSignal.any([callerSignal, timeoutSignal]),
      cleanup: clearFallback,
    };
  }

  const controller = new AbortController();
  if (callerSignal.aborted) {
    controller.abort(callerSignal.reason);
    clearFallback();
    return { signal: controller.signal, cleanup: () => {} };
  }
  if (timeoutSignal.aborted) {
    controller.abort(timeoutSignal.reason);
    clearFallback();
    return { signal: controller.signal, cleanup: () => {} };
  }

  const onCallerAbort = () => {
    controller.abort(callerSignal.reason);
  };
  const onTimeoutAbort = () => {
    controller.abort(timeoutSignal.reason);
  };
  callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  timeoutSignal.addEventListener('abort', onTimeoutAbort, { once: true });

  return {
    signal: controller.signal,
    cleanup: () => {
      callerSignal.removeEventListener('abort', onCallerAbort);
      timeoutSignal.removeEventListener('abort', onTimeoutAbort);
      clearFallback();
    },
  };
}

export const backend: Backend = {
  kind: 'gcp',
  useAuth: useGcpAuth,
  // The server holds the Linear token and relays the request; the token argument is unused.
  async linearRequest(_token, body, options) {
    const { signal, cleanup } = composeTimeoutSignal(options?.signal);
    try {
      return await apiFetch('/api/linear/graphql', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      });
    } finally {
      cleanup();
    }
  },
  daysOff,
};
