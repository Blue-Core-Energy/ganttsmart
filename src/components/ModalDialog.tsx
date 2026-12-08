import { useEffect, useRef, type ReactNode, type RefObject } from 'react';

export interface ModalDialogProps {
  onClose: () => void;
  /** Optional Escape-specific handler (defaults to onClose) */
  onEscape?: () => void;
  /** Whether clicking directly on the backdrop dismisses the modal (default: true) */
  dismissOnBackdrop?: boolean;
  /** Value for `data-dialog-backdrop` attribute on the backdrop element */
  backdropName?: string;
  backdropClassName?: string;
  dialogClassName?: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  initialFocusRef?: RefObject<HTMLElement | null>;
  children: ReactNode;
}

const TABBABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]',
  '[contenteditable="true"]',
].join(',');

const openModalStack: HTMLElement[] = [];

function isTabbable(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled')) return false;
  if ('disabled' in el && (el as HTMLButtonElement).disabled) return false;
  if (el.closest('[hidden], [inert]')) return false;
  const tabIndexAttr = el.getAttribute('tabindex');
  if (tabIndexAttr !== null) {
    const parsed = Number.parseInt(tabIndexAttr, 10);
    if (Number.isNaN(parsed) || parsed < 0) return false;
  } else if (el.tabIndex < 0) {
    return false;
  }
  const style = window.getComputedStyle(el);
  return style.display !== 'none' && style.visibility !== 'hidden';
}

function getTabbableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR)).filter(isTabbable);
}

export default function ModalDialog({
  onClose,
  onEscape,
  dismissOnBackdrop = true,
  backdropName,
  backdropClassName = 'fixed inset-0 z-[200] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4',
  dialogClassName = 'bg-bg-card border border-border-secondary rounded-lg shadow-xl w-full max-w-lg max-h-[85vh] flex flex-col overflow-hidden outline-none',
  ariaLabel,
  ariaLabelledBy,
  initialFocusRef,
  children,
}: ModalDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const backdropMouseDownRef = useRef(false);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  const initialFocusRefHolder = useRef(initialFocusRef);
  initialFocusRefHolder.current = initialFocusRef;

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const initialTarget = initialFocusRefHolder.current?.current ?? dialogRef.current;
    initialTarget?.focus();

    return () => {
      if (previouslyFocused && previouslyFocused.isConnected && previouslyFocused !== document.body) {
        previouslyFocused.focus();
      }
    };
  }, []);

  useEffect(() => {
    const dialogEl = dialogRef.current;
    if (!dialogEl) return;

    openModalStack.push(dialogEl);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (openModalStack[openModalStack.length - 1] !== dialogEl) return;

      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        e.stopPropagation();
        (onEscapeRef.current ?? onCloseRef.current)();
        return;
      }

      if (e.key === 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey) {
        const tabbables = getTabbableElements(dialogEl);
        if (tabbables.length === 0) {
          e.preventDefault();
          dialogEl.focus();
          return;
        }
        const first = tabbables[0];
        const last = tabbables[tabbables.length - 1];
        if (!first || !last) return;

        const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        if (!active || !dialogEl.contains(active)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
          return;
        }

        if (e.shiftKey) {
          if (active === first || active === dialogEl) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last || active === dialogEl) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      const idx = openModalStack.lastIndexOf(dialogEl);
      if (idx !== -1) openModalStack.splice(idx, 1);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, []);

  return (
    <div
      role="presentation"
      data-dialog-backdrop={backdropName}
      className={backdropClassName}
      onMouseDown={(e) => {
        if (!dismissOnBackdrop) return;
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (!dismissOnBackdrop) return;
        const startedOnBackdrop = backdropMouseDownRef.current;
        backdropMouseDownRef.current = false;
        if (startedOnBackdrop && e.target === e.currentTarget) {
          onCloseRef.current();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        tabIndex={-1}
        className={dialogClassName}
      >
        {children}
      </div>
    </div>
  );
}
