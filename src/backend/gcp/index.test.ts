import { afterEach, describe, expect, it, vi } from 'vitest';
import { backend, LINEAR_REQUEST_TIMEOUT_MS } from './index';
import { GCP_SIGN_OUT_URL } from './useGcpAuth';

describe('gcp backend', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('exposes the GCP backend implementation', () => {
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

    await backend.linearRequest({ query: '{ viewer { id } }' });

    expect(LINEAR_REQUEST_TIMEOUT_MS).toBe(30_000);
    expect(timeoutSpy).toHaveBeenCalledWith(30_000);
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.signal?.aborted).toBe(false);
  });

  it('composes caller signal with timeout signal via AbortSignal.any', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const caller = new AbortController();
    await backend.linearRequest({ query: '{ viewer { id } }' }, { signal: caller.signal });
    const signal1 = (fetchMock.mock.calls[0]?.[1] as RequestInit).signal;
    expect(signal1?.aborted).toBe(false);
    caller.abort();
    expect(signal1?.aborted).toBe(true);
  });
});
