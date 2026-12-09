// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDragGesture, type DragGestureOptions } from './useDragGesture';

describe('useDragGesture', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let startDrag: ((options: DragGestureOptions) => void) | null = null;

  function Harness() {
    startDrag = useDragGesture();
    return null;
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    document.body.style.cursor = 'auto';
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root.render(createElement(Harness));
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    document.body.style.cursor = '';
    startDrag = null;
    vi.unstubAllGlobals();
  });

  it('tracks mousemove, cleans up before onEnd on mouseup, and restores cursor', () => {
    const order: string[] = [];
    const onMove = vi.fn(() => order.push('move'));
    const onCleanup = vi.fn(() => order.push('cleanup'));
    const onEnd = vi.fn(() => order.push('end'));
    const onCancel = vi.fn();

    startDrag?.({ cursor: 'col-resize', onMove, onEnd, onCancel, onCleanup });
    expect(document.body.style.cursor).toBe('col-resize');

    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 50 }));
    expect(onMove).toHaveBeenCalledTimes(1);

    document.dispatchEvent(new MouseEvent('mouseup', { clientX: 80 }));
    expect(order).toEqual(['move', 'cleanup', 'end']);
    expect(onCancel).not.toHaveBeenCalled();
    expect(document.body.style.cursor).toBe('auto');

    // Subsequent moves are ignored after cleanup
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 120 }));
    expect(onMove).toHaveBeenCalledTimes(1);
  });

  it('handles Escape in capture phase, stops propagation, runs cleanup + onCancel without onEnd', () => {
    const onMove = vi.fn();
    const onEnd = vi.fn();
    const onCancel = vi.fn();
    const onCleanup = vi.fn();
    const bubbleListener = vi.fn();
    window.addEventListener('keydown', bubbleListener);

    startDrag?.({ cursor: 'grabbing', onMove, onEnd, onCancel, onCleanup });
    expect(document.body.style.cursor).toBe('grabbing');

    const escEvent = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true });
    window.dispatchEvent(escEvent);

    expect(escEvent.defaultPrevented).toBe(true);
    expect(bubbleListener).not.toHaveBeenCalled();
    expect(onCleanup).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onEnd).not.toHaveBeenCalled();
    expect(document.body.style.cursor).toBe('auto');

    window.removeEventListener('keydown', bubbleListener);
  });

  it('cleans up prior gesture on restart and active gesture on unmount', () => {
    const firstCleanup = vi.fn();
    const secondCleanup = vi.fn();

    startDrag?.({ cursor: 'col-resize', onMove: vi.fn(), onEnd: vi.fn(), onCleanup: firstCleanup });
    startDrag?.({ cursor: 'crosshair', onMove: vi.fn(), onEnd: vi.fn(), onCleanup: secondCleanup });

    expect(firstCleanup).toHaveBeenCalledTimes(1);
    expect(document.body.style.cursor).toBe('crosshair');

    act(() => {
      root.unmount();
    });
    expect(secondCleanup).toHaveBeenCalledTimes(1);
    expect(document.body.style.cursor).toBe('auto');
  });

  it('clears active cleanup ref before invoking onCleanup to prevent re-entrant double-cleanup', () => {
    const firstCleanup = vi.fn(() => {
      // Calling startDrag inside onCleanup must not re-invoke firstCleanup
      startDrag?.({ cursor: 'crosshair', onMove: vi.fn(), onEnd: vi.fn() });
    });

    startDrag?.({ cursor: 'col-resize', onMove: vi.fn(), onEnd: vi.fn(), onCleanup: firstCleanup });
    document.dispatchEvent(new MouseEvent('mouseup'));

    expect(firstCleanup).toHaveBeenCalledTimes(1);
    expect(document.body.style.cursor).toBe('crosshair');
  });
});
