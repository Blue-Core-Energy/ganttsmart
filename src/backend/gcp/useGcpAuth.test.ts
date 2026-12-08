// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupHooks, renderHook } from '@/test/factories';
import { apiFetch } from './api';
import { UNREACHABLE_MESSAGE } from './sessionError';
import { useGcpAuth } from './useGcpAuth';

const fetchMock = vi.fn<typeof fetch>();

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('useGcpAuth', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(async () => {
    await cleanupHooks();
    vi.unstubAllGlobals();
  });

  it('loads user and clears user when session-expired event fires mid-use', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { email: 'alice@example.com', linearConnected: true }));

    const { result, unmount } = await renderHook(() => useGcpAuth());

    // Flush initial /api/me load
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.loading).toBe(false);
    expect(result.current.user).toEqual({ id: 'alice@example.com', email: 'alice@example.com' });
    expect(result.current.linearConnected).toBe(true);
    expect(result.current.signedOutMessage).toBeNull();

    // Mid-use: an API request returns a 401 unauthorized (session expired)
    fetchMock.mockResolvedValueOnce(json(401, { error: 'session expired' }));

    await act(async () => {
      await expect(apiFetch('/api/days-off')).rejects.toThrow();
    });

    // The session-expired listener must have fired and cleared user and linearConnected
    expect(result.current.user).toBeNull();
    expect(result.current.linearConnected).toBe(false);
    expect(result.current.signedOutMessage).toBeNull();

    await unmount();
  });

  it('handles mid-use session expiry caused by an opaque redirect', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { email: 'bob@example.com', linearConnected: false }));

    const { result, unmount } = await renderHook(() => useGcpAuth());

    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.loading).toBe(false);
    expect(result.current.user).toEqual({ id: 'bob@example.com', email: 'bob@example.com' });

    // Mid-use: IAP responds with opaque redirect (redirect: manual)
    const redirectRes = new Response(null, { status: 200 });
    Object.defineProperty(redirectRes, 'type', { value: 'opaqueredirect' });
    fetchMock.mockResolvedValueOnce(redirectRes);

    await act(async () => {
      await expect(apiFetch('/api/days-off')).rejects.toThrow();
    });

    expect(result.current.user).toBeNull();
    expect(result.current.signedOutMessage).toBeNull();

    await unmount();
  });

  it('sets unreachable message on initial load network failure (TypeError)', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    const { result, unmount } = await renderHook(() => useGcpAuth());

    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.loading).toBe(false);
    expect(result.current.user).toBeNull();
    expect(result.current.signedOutMessage).toBe(UNREACHABLE_MESSAGE);

    await unmount();
  });

  it('sets unreachable message on initial load server 5xx failure', async () => {
    fetchMock.mockResolvedValueOnce(json(500, { error: 'internal error' }));

    const { result, unmount } = await renderHook(() => useGcpAuth());

    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.loading).toBe(false);
    expect(result.current.user).toBeNull();
    expect(result.current.signedOutMessage).toBe(UNREACHABLE_MESSAGE);

    await unmount();
  });

  it('leaves signedOutMessage null on initial load session expiry (401)', async () => {
    fetchMock.mockResolvedValueOnce(json(401, { error: 'unauthorized' }));

    const { result, unmount } = await renderHook(() => useGcpAuth());

    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.loading).toBe(false);
    expect(result.current.user).toBeNull();
    expect(result.current.signedOutMessage).toBeNull();

    await unmount();
  });

  it('reads and strips linear_error from URL, connects, refreshes, disconnects, and signs out', async () => {
    const replaceSpy = vi.spyOn(window.history, 'replaceState');
    window.history.replaceState({}, '', '/app?linear_error=access_denied&project=proj-1');
    fetchMock.mockResolvedValueOnce(json(200, { email: 'alice@example.com', linearConnected: false }));

    const { result, unmount } = await renderHook(() => useGcpAuth());
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.linearError).toBeTruthy();
    expect(replaceSpy).toHaveBeenCalled();
    expect(new URL(window.location.href).searchParams.has('linear_error')).toBe(false);
    expect(new URL(window.location.href).searchParams.get('project')).toBe('proj-1');

    // refreshLinearConnection re-fetches /api/me and updates linearConnected
    fetchMock.mockResolvedValueOnce(json(200, { email: 'alice@example.com', linearConnected: true }));
    let refreshed = false;
    await act(async () => {
      refreshed = await result.current.refreshLinearConnection();
    });
    expect(refreshed).toBe(true);
    expect(result.current.linearConnected).toBe(true);

    // disconnectLinear clears linearConnected on success
    fetchMock.mockResolvedValueOnce(json(200, { ok: true }));
    await act(async () => {
      await result.current.disconnectLinear();
    });
    expect(result.current.linearConnected).toBe(false);

    // connectLinear clears linearError and navigates to /api/linear/connect
    let assignedHref = '';
    vi.stubGlobal('location', {
      search: window.location.search,
      href: window.location.href,
      pathname: window.location.pathname,
      hash: window.location.hash,
      origin: window.location.origin,
    });
    Object.defineProperty(window.location, 'href', {
      get: () => assignedHref,
      set: (v: string) => {
        assignedHref = v;
      },
      configurable: true,
    });

    await act(async () => {
      await Promise.resolve();
      result.current.connectLinear();
    });
    expect(result.current.linearError).toBeNull();
    expect(assignedHref).toContain('/api/linear/authorize');

    await act(async () => {
      await result.current.signOut();
    });
    expect(assignedHref).toBe('/?gcp-iap-mode=CLEAR_LOGIN_COOKIE');

    await unmount();
    replaceSpy.mockRestore();
  });
});
