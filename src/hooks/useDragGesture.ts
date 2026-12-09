import { useCallback, useEffect, useRef } from 'react';

export interface DragGestureOptions {
  /** Optional `document.body.style.cursor` value while the drag is active; previous value is restored on cleanup */
  cursor?: string;
  onMove: (e: MouseEvent) => void;
  onEnd: (e: MouseEvent) => void;
  /** Called after cleanup when the user presses Escape (capture phase) */
  onCancel?: () => void;
  /** Runs during cleanup on mouseup, Escape, restart, and unmount */
  onCleanup?: () => void;
}

/**
 * Manages window/document mousemove, mouseup, and capture-phase Escape listeners
 * for pointer drag gestures, restoring cursor and cleaning up on unmount.
 */
export function useDragGesture(): (options: DragGestureOptions) => void {
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => cleanupRef.current?.(), []);

  return useCallback((options: DragGestureOptions) => {
    cleanupRef.current?.();

    const { cursor, onMove, onEnd, onCancel, onCleanup } = options;
    const prevCursor = cursor !== undefined ? document.body.style.cursor : null;
    if (cursor !== undefined) {
      document.body.style.cursor = cursor;
    }

    const cleanup = () => {
      cleanupRef.current = null;
      document.removeEventListener('mousemove', handleMove);
      document.removeEventListener('mouseup', handleUp);
      window.removeEventListener('keydown', handleKeyDown, true);
      if (prevCursor !== null) {
        document.body.style.cursor = prevCursor;
      }
      onCleanup?.();
    };

    const handleMove = (ev: MouseEvent) => {
      onMove(ev);
    };

    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        cleanup();
        onCancel?.();
      }
    };

    const handleUp = (ev: MouseEvent) => {
      cleanup();
      onEnd(ev);
    };

    cleanupRef.current = cleanup;
    document.addEventListener('mousemove', handleMove);
    document.addEventListener('mouseup', handleUp);
    window.addEventListener('keydown', handleKeyDown, true);
  }, []);
}
