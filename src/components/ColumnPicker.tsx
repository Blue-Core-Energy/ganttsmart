import { useCallback, useId, useRef } from 'react';
import { Columns3 } from 'lucide-react';
import AnchoredPopover from '@/components/AnchoredPopover';
import InfoTooltip from '@/components/InfoTooltip';
import { COLUMN_DEFS, DEFAULT_VISIBLE_COLUMNS, type ColumnKey } from '@/utils/scheduleColumns';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  visible: ColumnKey[];
  onChange: (next: ColumnKey[]) => void;
}

/**
 * Chooses which schedule columns are shown. Opened by right-clicking any column
 * header, or from the button this renders in the first header cell — right-click
 * alone would be out of reach for keyboard users.
 */
export default function ColumnPicker({ open, onOpenChange, visible, onChange }: Props) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  const close = useCallback(
    (opts?: { returnFocus?: boolean }) => {
      onOpenChange(false);
      if (opts?.returnFocus) triggerRef.current?.focus();
    },
    [onOpenChange],
  );

  const toggle = (key: ColumnKey) => {
    onChange(visible.includes(key) ? visible.filter((k) => k !== key) : [...visible, key]);
  };

  const optionalVisibleCount = COLUMN_DEFS.filter((d) => !d.required && visible.includes(d.key)).length;

  return (
    <span className="inline-flex shrink-0">
      <InfoTooltip
        content="Show or hide optional schedule columns. You can also right-click any column header."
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
            className={`inline-flex items-center justify-center w-6 h-6 -my-0.5 rounded transition-colors cursor-pointer print:hidden hover:bg-bg-hover hover:text-text-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
              open ? 'text-accent' : 'text-text-muted/70'
            }`}
          >
            <Columns3 size={12} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
          </button>
        )}
      </InfoTooltip>

      {open && (
        <AnchoredPopover
          anchorRef={triggerRef}
          open={open}
          onClose={(returnFocus) => {
            close(returnFocus !== undefined ? { returnFocus } : undefined);
          }}
          gap={6}
          closeOnScroll={false}
          onPlaced={(el) => {
            const first = el.querySelector<HTMLInputElement>('input[type="checkbox"]:not(:disabled)');
            first?.focus();
          }}
          id={menuId}
          role="group"
          aria-label="Columns"
          className="z-50 w-[196px] bg-bg-card border border-border-secondary rounded-lg shadow-xl py-1 normal-case tracking-normal print:hidden"
        >
          {COLUMN_DEFS.map((def) => {
            const checked = visible.includes(def.key);
            // The task column alone is unreadable, so the last optional column holds
            // rather than silently snapping the whole set back to the defaults
            const isLastOptional = checked && !def.required && optionalVisibleCount === 1;
            const locked = def.required || isLastOptional;
            return (
              <label
                key={def.key}
                className={`flex items-center gap-2.5 px-3 py-1.5 text-xs font-medium text-text-primary ${
                  locked ? 'opacity-50' : 'cursor-pointer hover:bg-bg-hover'
                }`}
                title={
                  def.required
                    ? 'The issue column is always shown'
                    : isLastOptional
                      ? 'Keep at least one column besides Issue'
                      : undefined
                }
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={locked}
                  onChange={() => {
                    toggle(def.key);
                  }}
                  className="w-3.5 h-3.5 accent-accent cursor-pointer disabled:cursor-default"
                />
                <span className="truncate">{def.pickerLabel ?? def.label}</span>
              </label>
            );
          })}
          <div className="border-t border-border-primary mt-1 pt-1 px-3 pb-1">
            <button
              type="button"
              onClick={() => {
                onChange([...DEFAULT_VISIBLE_COLUMNS]);
              }}
              className="inline-flex items-center min-h-6 text-[11px] text-text-muted hover:text-text-primary cursor-pointer underline underline-offset-2 decoration-dotted"
            >
              Reset to defaults
            </button>
          </div>
        </AnchoredPopover>
      )}
    </span>
  );
}
