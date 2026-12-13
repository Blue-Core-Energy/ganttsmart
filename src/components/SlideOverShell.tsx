import { useEffect, type ReactNode, type RefObject } from 'react';
import { X } from 'lucide-react';

const TABBABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]',
  '[contenteditable="true"]',
].join(',');

function getTabbableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR)).filter((el) => {
    if (el.hasAttribute('disabled') || el.closest('[hidden], [inert]')) return false;
    const ti = el.getAttribute('tabindex');
    if (ti !== null) {
      const parsed = Number.parseInt(ti, 10);
      if (Number.isNaN(parsed) || parsed < 0) return false;
    } else if (el.tabIndex < 0) {
      return false;
    }
    let cur: HTMLElement | null = el;
    while (cur) {
      const style = window.getComputedStyle(cur);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      if (cur === container) break;
      cur = cur.parentElement;
    }
    return true;
  });
}

interface SlideOverShellProps {
  open: boolean;
  visible: boolean;
  panelRef: RefObject<HTMLDivElement | null>;
  labelledBy: string;
  onClose: () => void;
  children: ReactNode;
}

export function SlideOverShell({ open, visible, panelRef, labelledBy, onClose, children }: SlideOverShellProps) {
  // Move focus into the panel when opened
  useEffect(() => {
    if (!open) return;
    if (!panelRef.current?.contains(document.activeElement)) {
      panelRef.current?.focus();
    }
  }, [open, panelRef]);

  // Close on Escape and trap Tab inside the drawer while visible (ignoring portalled popovers)
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key === 'Tab' && visible && !e.altKey && !e.ctrlKey && !e.metaKey && panelRef.current) {
        const targetEl = e.target instanceof Element ? e.target : null;
        if (targetEl?.closest('[data-popover]')) return;
        const container = panelRef.current;
        const tabbables = getTabbableElements(container);
        if (tabbables.length === 0) {
          e.preventDefault();
          container.focus();
          return;
        }
        const first = tabbables[0];
        const last = tabbables[tabbables.length - 1];
        if (!first || !last) return;
        const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        if (!active || !container.contains(active)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        } else if (e.shiftKey && (active === first || active === container)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (active === last || active === container)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', handler, true);
    return () => {
      document.removeEventListener('keydown', handler, true);
    };
  }, [open, visible, onClose, panelRef]);

  // Close on click outside (ignoring portalled popovers such as SingleDatePicker)
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      const target = e.target as Node | null;
      const targetEl = target instanceof Element ? target : target?.parentElement;
      if (targetEl?.closest('[data-popover]')) return;
      if (panelRef.current && !panelRef.current.contains(target)) {
        onClose();
      }
    };
    const timer = setTimeout(() => {
      document.addEventListener('mousedown', handler);
    }, 50);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('mousedown', handler);
    };
  }, [open, onClose, panelRef]);

  if (!open) return null;

  return (
    <>
      <div
        role="presentation"
        className={`fixed inset-0 z-[150] transition-opacity duration-250 ${
          visible ? 'bg-black/20 backdrop-blur-[2px]' : 'opacity-0 pointer-events-none'
        }`}
        onClick={onClose}
      />

      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className={`fixed z-[151] right-0 top-0 bottom-0 w-[420px] max-w-[90vw] bg-bg-card border-l border-border-secondary shadow-2xl flex flex-col transition-transform duration-250 ease-out print:hidden outline-none ${
          visible ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        {children}
      </div>
    </>
  );
}

export function PanelCloseButton({ onClose }: { onClose: () => void }) {
  return (
    <button
      type="button"
      onClick={onClose}
      aria-label="Close"
      className="p-1.5 rounded-md hover:bg-bg-hover text-text-muted hover:text-text-primary transition-colors cursor-pointer"
    >
      <X size={16} strokeWidth={1.5} aria-hidden="true" />
    </button>
  );
}

export function MetadataRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-xs text-text-muted shrink-0">{label}</span>
      {children}
    </div>
  );
}

export function DescriptionSection({
  title = 'Description',
  emptyText = 'No description',
  text,
  children,
}: {
  title?: string;
  emptyText?: string;
  text: string;
  children?: ReactNode;
}) {
  return (
    <>
      <div className="mx-5 border-t border-border-primary" />
      <div className="px-5 py-4">
        <div className="text-[11px] font-medium text-text-muted mb-2.5">{title}</div>
        {children ? (
          children
        ) : text ? (
          <div className="text-sm text-text-secondary leading-relaxed whitespace-pre-wrap break-words">{text}</div>
        ) : (
          <p className="text-xs text-text-muted italic">{emptyText}</p>
        )}
      </div>
    </>
  );
}

export function ProgressCard({
  label,
  completed,
  total,
  percent,
}: {
  label: string;
  completed: number;
  total: number;
  percent: number;
}) {
  return (
    <div className="px-5 pb-4">
      <div className="p-3 rounded-lg bg-bg-primary border border-border-primary">
        <div className="flex items-center justify-between text-[11px] mb-2">
          <span className="text-text-muted font-medium">{label}</span>
          <span className="text-text-secondary font-semibold">
            {completed}/{total} ({percent}%)
          </span>
        </div>
        <div className="h-2 rounded-full bg-border-primary overflow-hidden">
          <div
            className="h-full rounded-full transition-colors"
            style={{
              width: `${percent}%`,
              background: percent === 100 ? 'var(--color-success)' : 'var(--color-accent)',
            }}
          />
        </div>
      </div>
    </div>
  );
}
