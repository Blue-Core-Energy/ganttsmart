import { useCallback, useState, type RefObject } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import AnchoredPopover from '@/components/AnchoredPopover';
import {
  COLUMN_DEFS,
  DEFAULT_VISIBLE_COLUMNS,
  getColumnDef,
  isValidColumnKey,
  type ColumnKey,
} from '@/utils/scheduleColumns';

const COL_REORDER_MIME = 'application/x-gantt-column';

export interface ColumnPickerPopoverProps {
  anchorRef: RefObject<HTMLButtonElement | null>;
  menuId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  visible: ColumnKey[];
  onChange: (next: ColumnKey[]) => void;
}

function moveVisibleColumn(visibleOrdered: ColumnKey[], fromIdx: number, toIdx: number): ColumnKey[] {
  if (
    fromIdx === toIdx ||
    fromIdx < 0 ||
    toIdx < 0 ||
    fromIdx >= visibleOrdered.length ||
    toIdx >= visibleOrdered.length
  ) {
    return visibleOrdered;
  }
  const next = [...visibleOrdered];
  const [moved] = next.splice(fromIdx, 1);
  if (!moved) return visibleOrdered;
  next.splice(toIdx, 0, moved);
  return next;
}

export default function ColumnPickerPopover({
  anchorRef,
  menuId,
  open,
  onOpenChange,
  visible,
  onChange,
}: ColumnPickerPopoverProps) {
  const [draggingKey, setDraggingKey] = useState<ColumnKey | null>(null);
  const [dropTarget, setDropTarget] = useState<{ key: ColumnKey; position: 'above' | 'below' } | null>(null);

  const visibleOrdered = visible.filter((k) => isValidColumnKey(k));
  const hiddenOrdered = COLUMN_DEFS.map((d) => d.key).filter((k) => !visibleOrdered.includes(k));
  const orderedKeys = [...visibleOrdered, ...hiddenOrdered];
  const optionalVisibleCount = COLUMN_DEFS.filter((d) => !d.required && visibleOrdered.includes(d.key)).length;

  const close = useCallback(
    (opts?: { returnFocus?: boolean }) => {
      onOpenChange(false);
      setDraggingKey(null);
      setDropTarget(null);
      if (opts?.returnFocus) anchorRef.current?.focus();
    },
    [anchorRef, onOpenChange],
  );

  const toggle = (key: ColumnKey) => {
    onChange(visibleOrdered.includes(key) ? visibleOrdered.filter((k) => k !== key) : [...visibleOrdered, key]);
  };

  const stepMove = (
    visibleIdx: number,
    delta: -1 | 1,
    rowEl: Element | null,
    focusEdgeSource: 'up' | 'down' | null,
  ) => {
    const nextIdx = visibleIdx + delta;
    if (nextIdx < 0 || nextIdx >= visibleOrdered.length) return;
    onChange(moveVisibleColumn(visibleOrdered, visibleIdx, nextIdx));
    if (focusEdgeSource === 'up' && nextIdx === 0) {
      requestAnimationFrame(() => {
        rowEl?.querySelector<HTMLButtonElement>('[data-column-move="down"]')?.focus();
      });
    } else if (focusEdgeSource === 'down' && nextIdx === visibleOrdered.length - 1) {
      requestAnimationFrame(() => {
        rowEl?.querySelector<HTMLButtonElement>('[data-column-move="up"]')?.focus();
      });
    }
  };

  if (!open) return null;

  return (
    <AnchoredPopover
      anchorRef={anchorRef}
      anchorKey={visibleOrdered[0]}
      returnFocusRef={anchorRef}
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
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDropTarget(null);
        }
      }}
      id={menuId}
      role="group"
      aria-label="Columns"
      style={{ width: 248 }}
      className="z-50 bg-bg-card border border-border-secondary rounded-lg shadow-xl py-1 normal-case tracking-normal print:hidden"
    >
      {orderedKeys.map((key) => {
        const def = getColumnDef(key);
        const visibleIdx = visibleOrdered.indexOf(key);
        const checked = visibleIdx >= 0;
        // The task column alone is unreadable, so the last optional column holds
        // rather than silently snapping the whole set back to the defaults
        const isLastOptional = checked && !def.required && optionalVisibleCount === 1;
        const locked = def.required || isLastOptional;
        const labelText = def.pickerLabel ?? def.label;
        const canMoveUp = checked && visibleIdx > 0;
        const canMoveDown = checked && visibleIdx < visibleOrdered.length - 1;
        const dropPos = dropTarget?.key === key ? dropTarget.position : null;

        const handleAltArrow = (e: React.KeyboardEvent<HTMLElement>) => {
          if (!checked || !e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
          e.preventDefault();
          e.stopPropagation();
          const delta: -1 | 1 = e.key === 'ArrowUp' ? -1 : 1;
          const moveDir = e.currentTarget.dataset['columnMove'];
          const focusEdgeSource = moveDir === 'up' || moveDir === 'down' ? moveDir : null;
          stepMove(visibleIdx, delta, e.currentTarget.closest('[data-column-picker-row]'), focusEdgeSource);
        };

        return (
          <div
            key={key}
            data-column-picker-row={key}
            draggable={checked}
            onDragStart={(e) => {
              if (!checked) {
                e.preventDefault();
                return;
              }
              e.dataTransfer.setData(COL_REORDER_MIME, key);
              e.dataTransfer.setData('text/plain', key);
              e.dataTransfer.effectAllowed = 'move';
              setDraggingKey(key);
            }}
            onDragOver={(e) => {
              if (!checked || !draggingKey || draggingKey === key) {
                setDropTarget(null);
                return;
              }
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              const rect = e.currentTarget.getBoundingClientRect();
              const position = e.clientY - rect.top < rect.height / 2 ? 'above' : 'below';
              setDropTarget((prev) => (prev?.key === key && prev.position === position ? prev : { key, position }));
            }}
            onDrop={(e) => {
              if (!checked) return;
              e.preventDefault();
              const rawKey = e.dataTransfer.getData(COL_REORDER_MIME) || e.dataTransfer.getData('text/plain');
              const sourceKey = isValidColumnKey(rawKey) ? rawKey : draggingKey;
              const fromIdx = sourceKey ? visibleOrdered.indexOf(sourceKey) : -1;
              if (fromIdx >= 0 && fromIdx !== visibleIdx) {
                const rect = e.currentTarget.getBoundingClientRect();
                const position = e.clientY - rect.top < rect.height / 2 ? 'above' : 'below';
                let targetIdx = position === 'above' ? visibleIdx : visibleIdx + 1;
                if (fromIdx < targetIdx) targetIdx -= 1;
                onChange(moveVisibleColumn(visibleOrdered, fromIdx, targetIdx));
              }
              setDraggingKey(null);
              setDropTarget(null);
            }}
            onDragEnd={() => {
              setDraggingKey(null);
              setDropTarget(null);
            }}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-text-primary transition-colors ${
              draggingKey === key ? 'opacity-40' : ''
            } hover:bg-bg-hover ${
              dropPos === 'above'
                ? 'shadow-[inset_0_2px_0_var(--color-accent)]'
                : dropPos === 'below'
                  ? 'shadow-[inset_0_-2px_0_var(--color-accent)]'
                  : ''
            }`}
          >
            <label
              className={`flex items-center gap-2.5 min-w-0 flex-1 ${locked ? 'opacity-50' : 'cursor-pointer'}`}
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
                onKeyDown={handleAltArrow}
                onChange={() => {
                  toggle(key);
                }}
                className="w-3.5 h-3.5 accent-accent cursor-pointer disabled:cursor-default shrink-0"
              />
              <span className="truncate">{labelText}</span>
            </label>

            {checked && (
              <span className="ml-auto inline-flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  data-column-move="up"
                  aria-label={`Move ${labelText} up`}
                  title="Move column left (Alt+↑)"
                  disabled={!canMoveUp}
                  onKeyDown={handleAltArrow}
                  onClick={(e) => {
                    e.stopPropagation();
                    stepMove(visibleIdx, -1, e.currentTarget.closest('[data-column-picker-row]'), 'up');
                  }}
                  className="inline-flex items-center justify-center w-6 h-6 rounded text-text-muted hover:text-text-primary hover:bg-bg-card disabled:opacity-30 disabled:cursor-default disabled:hover:bg-transparent cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <ArrowUp size={11} strokeWidth={1.5} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  data-column-move="down"
                  aria-label={`Move ${labelText} down`}
                  title="Move column right (Alt+↓)"
                  disabled={!canMoveDown}
                  onKeyDown={handleAltArrow}
                  onClick={(e) => {
                    e.stopPropagation();
                    stepMove(visibleIdx, 1, e.currentTarget.closest('[data-column-picker-row]'), 'down');
                  }}
                  className="inline-flex items-center justify-center w-6 h-6 rounded text-text-muted hover:text-text-primary hover:bg-bg-card disabled:opacity-30 disabled:cursor-default disabled:hover:bg-transparent cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <ArrowDown size={11} strokeWidth={1.5} aria-hidden="true" />
                </button>
                <span
                  data-column-drag-handle={key}
                  className="inline-flex items-center justify-center w-4 h-6 text-text-muted opacity-60 hover:opacity-100 cursor-grab active:cursor-grabbing"
                  title="Drag to reorder (Alt+↑/↓)"
                  aria-hidden="true"
                >
                  <svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor">
                    <circle cx="3" cy="2.5" r="1.2" />
                    <circle cx="7" cy="2.5" r="1.2" />
                    <circle cx="3" cy="7" r="1.2" />
                    <circle cx="7" cy="7" r="1.2" />
                    <circle cx="3" cy="11.5" r="1.2" />
                    <circle cx="7" cy="11.5" r="1.2" />
                  </svg>
                </span>
              </span>
            )}
          </div>
        );
      })}
      <div className="border-t border-border-primary mt-1 pt-1 px-3 pb-1">
        <button
          type="button"
          onClick={() => {
            onChange([...DEFAULT_VISIBLE_COLUMNS]);
          }}
          className="inline-flex items-center h-6 text-[11px] text-text-muted hover:text-text-primary cursor-pointer underline underline-offset-2 decoration-dotted"
        >
          Reset to defaults
        </button>
      </div>
    </AnchoredPopover>
  );
}
