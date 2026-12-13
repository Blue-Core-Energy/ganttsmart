import { useEffect, useRef } from 'react';
import { Check, Columns3 } from 'lucide-react';
import type { ColumnKey, FreezeUpToSetting } from '@/utils/scheduleColumns';

interface Props {
  columnKey: ColumnKey;
  columnLabel: string;
  freezeUpTo: FreezeUpToSetting;
  exceedsLimit: boolean;
  onSelectFreeze: (value: FreezeUpToSetting) => void;
  onAutosizeColumn: () => void;
  onAutosizeAllColumns: () => void;
  onOpenColumnPicker: () => void;
  onClose: (restoreFocus?: boolean) => void;
}

const ITEM_SEL = '[role="menuitemcheckbox"]:not(:disabled), [role="menuitem"]:not(:disabled)';
const BASE_CLS =
  'w-full flex items-center gap-2 px-2.5 py-1.5 text-xs rounded-[5px] text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';
const ENABLED_CLS = `${BASE_CLS} text-text-primary hover:bg-bg-hover cursor-pointer`;
const DISABLED_CLS = `${BASE_CLS} text-text-muted opacity-50 cursor-not-allowed`;

export default function ColumnContextMenu({
  columnKey,
  columnLabel,
  freezeUpTo,
  exceedsLimit,
  onSelectFreeze,
  onAutosizeColumn,
  onAutosizeAllColumns,
  onOpenColumnPicker,
  onClose,
}: Props) {
  const sepRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    sepRef.current?.parentElement?.querySelector<HTMLButtonElement>(ITEM_SEL)?.focus();
  }, [columnKey]);

  const freezeItems: Array<[string, string, FreezeUpToSetting, boolean]> = [
    ['up-to', `Freeze up to \u201C${columnLabel}\u201D`, columnKey, exceedsLimit],
    ['none', 'Unfreeze columns', 'none', false],
    ['auto', 'Reset freeze to auto', null, false],
  ];

  return (
    <>
      {freezeItems.map(([key, label, value, disabled]) => {
        const checked = freezeUpTo === value;
        const hint = disabled ? 'Exceeds 65% viewport width' : undefined;
        return (
          <button
            key={key}
            type="button"
            role="menuitemcheckbox"
            aria-checked={checked}
            disabled={disabled}
            title={hint}
            onClick={(e) => {
              onSelectFreeze(value);
              onClose(e.detail === 0);
            }}
            className={disabled ? DISABLED_CLS : ENABLED_CLS}
          >
            <span className="w-3.5 h-3.5 flex items-center justify-center shrink-0 text-accent" aria-hidden="true">
              {checked && <Check size={12} strokeWidth={1.5} aria-hidden="true" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate">{label}</span>
              {hint && (
                <span className="block text-[11px] font-normal text-text-muted leading-snug mt-0.5">{hint}</span>
              )}
            </span>
          </button>
        );
      })}

      <div ref={sepRef} role="separator" className="border-t border-border-primary my-1" />

      <button
        type="button"
        role="menuitem"
        data-autosize-column={columnKey}
        onClick={(e) => {
          onAutosizeColumn();
          onClose(e.detail === 0);
        }}
        className={ENABLED_CLS}
      >
        <span className="w-3.5 h-3.5 flex items-center justify-center shrink-0 text-text-muted" aria-hidden="true">
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M5 5L2 8l3 3M11 5l3 3-3 3M2 8h12" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
        <span className="truncate flex-1">{`Autosize \u201C${columnLabel}\u201D`}</span>
      </button>

      <button
        type="button"
        role="menuitem"
        data-autosize-all-columns="true"
        onClick={(e) => {
          onAutosizeAllColumns();
          onClose(e.detail === 0);
        }}
        className={ENABLED_CLS}
      >
        <span className="w-3.5 h-3.5 flex items-center justify-center shrink-0 text-text-muted" aria-hidden="true">
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path
              d="M1 3v10M15 3v10M5.5 6L3.5 8l2 2M10.5 6l2 2-2 2M3.5 8h9"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <span className="truncate flex-1">Autosize all columns</span>
      </button>

      <div role="separator" className="border-t border-border-primary my-1" />

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose(false);
          onOpenColumnPicker();
        }}
        className={ENABLED_CLS}
      >
        <span className="w-3.5 h-3.5 flex items-center justify-center shrink-0 text-text-muted" aria-hidden="true">
          <Columns3 size={12} strokeWidth={1.5} aria-hidden="true" />
        </span>
        <span className="truncate flex-1">Choose columns…</span>
      </button>
    </>
  );
}
