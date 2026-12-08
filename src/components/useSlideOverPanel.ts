import { useCallback, useEffect, useRef, useState } from 'react';

export function useSlideOverPanel<TPayload>() {
  const [payload, setPayload] = useState<TPayload | null>(null);
  const [visible, setVisible] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rafRef = useRef<number | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const isOpenRef = useRef(false);

  const cancelRaf = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const restoreFocus = useCallback(() => {
    const prev = previousFocusRef.current;
    previousFocusRef.current = null;
    if (!prev || !prev.isConnected) return;
    const active = document.activeElement;
    if (!active || active === document.body || panelRef.current?.contains(active)) {
      prev.focus();
    }
  }, []);

  const open = useCallback(
    (nextPayload: TPayload) => {
      clearCloseTimer();
      cancelRaf();
      if (!isOpenRef.current) {
        previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        isOpenRef.current = true;
      }
      setPayload(nextPayload);
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        setVisible(true);
      });
    },
    [cancelRaf, clearCloseTimer],
  );

  const close = useCallback(() => {
    cancelRaf();
    isOpenRef.current = false;
    setVisible(false);
    restoreFocus();
    clearCloseTimer();
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      setPayload(null);
    }, 250);
  }, [cancelRaf, clearCloseTimer, restoreFocus]);

  useEffect(() => {
    return () => {
      cancelRaf();
      clearCloseTimer();
      if (isOpenRef.current) {
        isOpenRef.current = false;
        restoreFocus();
      }
    };
  }, [cancelRaf, clearCloseTimer, restoreFocus]);

  return { payload, setPayload, visible, open, close, panelRef };
}
