import type { Backend } from '../types';
import { apiFetch } from './api';
import { daysOff } from './daysOff';
import { useGcpAuth } from './useGcpAuth';

export const backend: Backend = {
  kind: 'gcp',
  useAuth: useGcpAuth,
  // The server holds the Linear token and relays the request; the token argument is unused.
  linearRequest(_token, body) {
    return apiFetch('/api/linear/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  },
  daysOff,
};
