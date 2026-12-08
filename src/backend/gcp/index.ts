import type { Backend } from '../types';
import { apiFetch } from './api';
import { daysOff } from './daysOff';
import { useGcpAuth } from './useGcpAuth';

export const LINEAR_REQUEST_TIMEOUT_MS = 30_000;

export const backend: Backend = {
  useAuth: useGcpAuth,
  async linearRequest(body, options) {
    const timeoutSignal = AbortSignal.timeout(LINEAR_REQUEST_TIMEOUT_MS);
    const signal = options?.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;
    return apiFetch('/api/linear/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  },
  daysOff,
};
