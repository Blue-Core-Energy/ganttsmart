import { useId, type RefObject } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, X } from 'lucide-react';
import AnchoredPopover from '@/components/AnchoredPopover';
import { getColumnLabel, type ColumnKey } from '@/utils/scheduleColumns';
import type { SortRule } from '@/utils/tasks';

interface Props {
  anchorRef: RefObject<Element | null>;
  onClose: (restoreFocus?: boolean) => void;
  sortRules: readonly SortRule[];
  visibleColumns: readonly ColumnKey[];
  isProjectScope?: boolean;
  align?: 'start' | 'end';
  onChange: (rules: SortRule[]) => void;
}

const FOCUS =
  'cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';
const ICON_BTN = `w-6 h-6 inline-flex items-center justify-center rounded text-text-muted hover:text-text-primary hover:bg-bg-hover disabled:opacity-30 disabled:cursor-not-allowed shrink-0 ${FOCUS}`;
const CTRL = 'rounded border border-border-primary bg-bg-primary text-text-primary';

export default function SortBuilderPopover({
  anchorRef,
  onClose,
  sortRules,
  visibleColumns,
  isProjectScope = true,
  align = 'end',
  onChange,
}: Props) {
  const dialogId = useId();
  const used = new Set(sortRules.map((r) => r.key));
  const nextUnused = visibleColumns.find((k) => !used.has(k));

  const changeColumn = (index: number, nextKey: ColumnKey) => {
    const cur = sortRules[index];
    if (!cur || cur.key === nextKey) return;
    const otherIdx = sortRules.findIndex((r) => r.key === nextKey);
    const other = otherIdx >= 0 ? sortRules[otherIdx] : undefined;
    onChange(
      sortRules.map((r, i) =>
        i === index
          ? { key: nextKey, direction: cur.direction }
          : i === otherIdx && other
            ? { key: cur.key, direction: other.direction }
            : r,
      ),
    );
  };

  const move = (i: number, d: -1 | 1) => {
    const a = sortRules[i];
    const b = sortRules[i + d];
    if (!a || !b) return;
    const next = [...sortRules];
    next[i] = b;
    next[i + d] = a;
    onChange(next);
  };

  return (
    <AnchoredPopover
      anchorRef={anchorRef}
      anchorKey={sortRules.length}
      open={true}
      onClose={onClose}
      gap={6}
      align={align}
      onPlaced={(el) => {
        el.querySelector<HTMLElement>('select, button:not([disabled])')?.focus();
      }}
      id={dialogId}
      role="dialog"
      aria-label="Sort schedule"
      data-popover="sort-builder"
      style={{ width: 290, zIndex: 250 }}
      className="bg-bg-card border border-border-secondary rounded-lg shadow-xl p-3 flex flex-col gap-2.5 print:hidden"
    >
      <div className="flex items-center justify-between pb-1.5 border-b border-border-primary/60">
        <span className="text-xs font-semibold text-text-primary">Sort by</span>
        <span className="text-[11px] text-text-muted">Shift+click headers</span>
      </div>

      {sortRules.length === 0 ? (
        <p className="text-xs text-text-muted py-1">No sort active — using custom order.</p>
      ) : (
        <div className="flex flex-col gap-1.5">
          {sortRules.map((rule, index) => {
            const options = visibleColumns.includes(rule.key) ? visibleColumns : [rule.key, ...visibleColumns];
            const lvl = index + 1;
            const isAsc = rule.direction === 'asc';
            return (
              <div
                key={rule.key}
                data-sort-rule={rule.key}
                data-sort-rule-index={index}
                className="flex items-center gap-1"
              >
                <span className="w-4 text-[11px] font-mono tabular-nums text-text-muted text-right shrink-0">
                  {lvl}.
                </span>
                <select
                  aria-label={`Sort level ${lvl} column`}
                  value={rule.key}
                  onChange={(e) => {
                    changeColumn(index, e.target.value as ColumnKey);
                  }}
                  className={`flex-1 min-w-0 h-6 px-1.5 text-[11.5px] font-medium cursor-pointer ${CTRL} ${FOCUS}`}
                >
                  {options.map((k) => (
                    <option key={k} value={k}>
                      {getColumnLabel(k, isProjectScope)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  data-sort-rule-dir={rule.key}
                  aria-label={`Level ${lvl} direction: ${isAsc ? 'Ascending' : 'Descending'}`}
                  onClick={() => {
                    onChange(
                      sortRules.map((r, i) => (i === index ? { key: r.key, direction: isAsc ? 'desc' : 'asc' } : r)),
                    );
                  }}
                  className={`h-6 px-1.5 hover:bg-bg-hover text-[11px] font-medium inline-flex items-center gap-1 shrink-0 ${CTRL} ${FOCUS}`}
                >
                  {isAsc ? (
                    <ArrowUp size={11} strokeWidth={1.5} aria-hidden="true" />
                  ) : (
                    <ArrowDown size={11} strokeWidth={1.5} aria-hidden="true" />
                  )}
                  <span>{isAsc ? 'Asc' : 'Desc'}</span>
                </button>
                <button
                  type="button"
                  disabled={index === 0}
                  aria-label={`Move level ${lvl} up`}
                  title="Move up"
                  onClick={() => {
                    move(index, -1);
                  }}
                  className={ICON_BTN}
                >
                  <ChevronUp size={12} strokeWidth={1.5} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  disabled={index === sortRules.length - 1}
                  aria-label={`Move level ${lvl} down`}
                  title="Move down"
                  onClick={() => {
                    move(index, 1);
                  }}
                  className={ICON_BTN}
                >
                  <ChevronDown size={12} strokeWidth={1.5} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={`Remove level ${lvl}`}
                  title="Remove"
                  onClick={() => {
                    onChange(sortRules.filter((_, i) => i !== index));
                  }}
                  className={ICON_BTN}
                >
                  <X size={12} strokeWidth={1.5} aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      <div className="flex items-center justify-between pt-2 border-t border-border-primary/60 gap-2">
        <button
          type="button"
          disabled={!nextUnused}
          onClick={() => {
            if (nextUnused) onChange([...sortRules, { key: nextUnused, direction: 'asc' }]);
          }}
          className={`h-7 px-2 hover:bg-bg-hover text-[11px] font-medium disabled:opacity-40 disabled:cursor-not-allowed ${CTRL} ${FOCUS}`}
        >
          + Add sort level
        </button>
        <button
          type="button"
          disabled={sortRules.length === 0}
          onClick={() => {
            onChange([]);
            onClose(true);
          }}
          className={`h-7 px-2 rounded text-[11px] font-medium text-text-muted hover:text-text-primary hover:bg-bg-hover disabled:opacity-40 disabled:cursor-not-allowed ${FOCUS}`}
        >
          Clear sort
        </button>
      </div>
    </AnchoredPopover>
  );
}
