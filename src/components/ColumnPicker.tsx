import { lazy, Suspense, useId, useRef, type RefObject } from 'react';
import { Columns3 } from 'lucide-react';
import InfoTooltip from '@/components/InfoTooltip';
import type { ColumnKey } from '@/utils/scheduleColumns';

const LazyColumnPickerPopover = lazy(() => import('./ColumnPickerPopover'));

interface TriggerProps {
  triggerRef: RefObject<HTMLButtonElement | null>;
  menuId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  visible: ColumnKey[];
  onChange: (next: ColumnKey[]) => void;
}

export function ColumnPickerTrigger({ triggerRef, menuId, open, onOpenChange }: TriggerProps) {
  return (
    <span className="inline-flex shrink-0">
      <InfoTooltip
        content="Show, hide, or reorder schedule columns. You can also right-click any column header."
        disabled={open}
        align="start"
      >
        {({ ref: tipRef, ...tipProps }) => (
          <button
            ref={(el) => {
              triggerRef.current = el;
              tipRef(el);
            }}
            type="button"
            onClick={() => {
              onOpenChange(!open);
            }}
            aria-expanded={open}
            aria-controls={open ? menuId : undefined}
            aria-label="Choose columns"
            data-export-hide
            {...tipProps}
            className={`inline-flex items-center justify-center w-6 h-6 -m-0.5 rounded transition-colors cursor-pointer print:hidden hover:bg-bg-hover hover:text-text-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
              open ? 'text-accent' : 'text-text-muted/70'
            }`}
          >
            <Columns3 size={12} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
          </button>
        )}
      </InfoTooltip>
    </span>
  );
}

/**
 * Chooses and reorders which schedule columns are shown. Opened by right-clicking any column
 * header, or from the button this renders in the first header cell — right-click
 * alone would be out of reach for keyboard users.
 */
export default function ColumnPicker({ open, onOpenChange, visible, onChange }: Props) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  return (
    <>
      <ColumnPickerTrigger triggerRef={triggerRef} menuId={menuId} open={open} onOpenChange={onOpenChange} />
      {open && (
        <Suspense fallback={null}>
          <LazyColumnPickerPopover
            anchorRef={triggerRef}
            menuId={menuId}
            open={open}
            onOpenChange={onOpenChange}
            visible={visible}
            onChange={onChange}
          />
        </Suspense>
      )}
    </>
  );
}
