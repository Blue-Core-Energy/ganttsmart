import { lazy, Suspense, useRef, useState } from 'react';
import { ArrowUpDown, Check, Link, Lock, LockOpen, X } from 'lucide-react';
import type { Filters } from '@/types';
import { DEFAULT_VISIBLE_COLUMNS, getColumnLabel, type ColumnKey } from '@/utils/scheduleColumns';
import type { SortRule } from '@/utils/tasks';
import InfoTooltip from './InfoTooltip';

const SortBuilderPopover = lazy(() => import('./SortBuilderPopover'));

interface Props {
  filters: Filters;
  onFiltersChange: (f: Filters) => void;
  externalCount?: number;
  showExternal?: boolean;
  onShowExternalChange?: (show: boolean) => void;
  allowExternalEdits?: boolean;
  onAllowExternalEditsChange?: (allow: boolean) => void;
  statusColumnHidden?: boolean;
  unloadedProjectCount?: number;
  loadingAllProjects?: boolean;
  onLoadAllProjects?: () => unknown;
  sortRules?: readonly SortRule[];
  visibleColumns?: readonly ColumnKey[];
  isProjectScope?: boolean;
  onSortRulesChange?: (rules: SortRule[]) => void;
  onClearSort?: () => void;
}

function LockIcon({ unlocked }: { unlocked?: boolean }) {
  return unlocked ? (
    <LockOpen size={11} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
  ) : (
    <Lock size={11} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
  );
}

export default function FilterBar({
  filters,
  onFiltersChange,
  externalCount = 0,
  showExternal = true,
  onShowExternalChange,
  allowExternalEdits = false,
  onAllowExternalEditsChange,
  statusColumnHidden = false,
  unloadedProjectCount,
  loadingAllProjects = false,
  onLoadAllProjects,
  sortRules = [],
  visibleColumns = DEFAULT_VISIBLE_COLUMNS,
  isProjectScope = true,
  onSortRulesChange,
  onClearSort,
}: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const chipRowRef = useRef<HTMLDivElement>(null);
  const sortTriggerRef = useRef<HTMLButtonElement>(null);
  const [sortBuilderOpen, setSortBuilderOpen] = useState(false);

  const hasSearch = !!filters.search;
  const hasAssignee = !!filters.assignee;
  const hasStatus = !!filters.status;
  const hasDateRange = !!filters.dateFrom || !!filters.dateTo;
  const hasHiddenCompleted = !filters.showCompleted;
  const anyActiveChip = hasSearch || hasAssignee || hasStatus || hasDateRange || hasHiddenCompleted;
  const showLoadAllProjects =
    Boolean(filters.search.trim() || filters.assignee || filters.status) &&
    (unloadedProjectCount ?? 0) > 0 &&
    Boolean(onLoadAllProjects);
  const showCrossProject = Boolean(onShowExternalChange && externalCount > 0);
  const hasSortControl = Boolean(onSortRulesChange);
  const hasMainRow = hasSortControl || showLoadAllProjects || statusColumnHidden || showCrossProject;
  const hasContent = hasMainRow || anyActiveChip;

  const hasSort = sortRules.length > 0;
  const sortChipLabel = hasSort
    ? `Sorted: ${sortRules.map((r) => `${getColumnLabel(r.key, isProjectScope)} ${r.direction === 'asc' ? '↑' : '↓'}`).join(', ')}`
    : 'Sort';

  const clearSort = () => {
    setSortBuilderOpen(false);
    if (onClearSort) onClearSort();
    else onSortRulesChange?.([]);
    sortTriggerRef.current?.focus();
  };

  const clearAll = () => {
    onFiltersChange({
      ...filters,
      search: '',
      assignee: '',
      status: '',
      dateFrom: '',
      dateTo: '',
      showCompleted: true,
    });
  };

  return (
    <div
      ref={rootRef}
      data-testid="filter-bar"
      className={`shrink-0 bg-bg-header print:hidden relative z-20 ${hasContent ? 'border-b border-border-primary' : ''}`}
    >
      {/* Main controls row (rendered only when secondary controls or unloaded-project prompt are needed) */}
      {hasMainRow && (
        <div className="min-h-10 py-1.5 flex flex-wrap items-center gap-2 px-4">
          {/* Inline prompt to load remaining projects when filtering/searching in Initiative or Workspace view */}
          {showLoadAllProjects && (
            <button
              type="button"
              data-testid="load-all-projects-btn"
              disabled={loadingAllProjects}
              onClick={onLoadAllProjects}
              className="h-7 px-2.5 rounded-[5px] text-[11px] font-medium border border-accent/40 bg-accent/10 text-accent hover:bg-accent/20 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-wait inline-flex items-center gap-1.5 shrink-0"
            >
              {loadingAllProjects
                ? 'Loading projects…'
                : `Load all ${unloadedProjectCount ?? 0} projects to search issues`}
            </button>
          )}

          {/* If Status column is hidden, provide compact Completed toggle */}
          {statusColumnHidden && (
            <>
              {showLoadAllProjects && <div className="w-px h-5 bg-border-primary shrink-0" />}
              <button
                type="button"
                onClick={() => {
                  onFiltersChange({ ...filters, showCompleted: !filters.showCompleted });
                }}
                aria-pressed={filters.showCompleted}
                title={filters.showCompleted ? 'Hide completed tasks' : 'Show completed tasks'}
                className={`h-7 px-2.5 rounded-[5px] text-[11px] font-medium cursor-pointer transition-colors border select-none active:scale-95 inline-flex items-center gap-1.5 shrink-0 ${
                  filters.showCompleted
                    ? 'border-low/60 text-low bg-low/10'
                    : 'bg-bg-card border-border-primary text-text-muted hover:border-border-secondary hover:text-text-secondary'
                }`}
              >
                <Check size={12} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
                Completed
              </button>
            </>
          )}

          {/* Cross-project dependencies visibility + write mode */}
          {showCrossProject && (
            <>
              {(showLoadAllProjects || statusColumnHidden) && <div className="w-px h-5 bg-border-primary shrink-0" />}
              <InfoTooltip content="Shows or hides linked issues from other projects as read-only rows with cross-project dependency arrows.">
                {(tipProps) => (
                  <button
                    type="button"
                    onClick={() => {
                      onShowExternalChange?.(!showExternal);
                    }}
                    aria-pressed={showExternal}
                    {...tipProps}
                    className={`h-7 px-2.5 rounded-[5px] text-[11px] font-medium cursor-pointer transition-colors border select-none active:scale-95 inline-flex items-center gap-1.5 shrink-0 ${
                      showExternal
                        ? 'border-accent/60 text-accent bg-accent/10'
                        : 'bg-bg-card border-border-primary text-text-muted hover:border-border-secondary hover:text-text-secondary'
                    }`}
                  >
                    <Link size={12} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
                    Cross-project
                    <span className="font-mono text-[10px] opacity-80">{externalCount}</span>
                  </button>
                )}
              </InfoTooltip>
              {showExternal && onAllowExternalEditsChange && (
                <InfoTooltip content="Unlocks cross-project issues for dragging and inline editing directly in Linear, or locks them back to read-only.">
                  {(tipProps) => (
                    <button
                      type="button"
                      onClick={() => {
                        onAllowExternalEditsChange(!allowExternalEdits);
                      }}
                      aria-pressed={allowExternalEdits}
                      {...tipProps}
                      className={`h-7 px-2.5 rounded-[5px] text-[11px] font-medium cursor-pointer transition-colors border select-none active:scale-95 inline-flex items-center gap-1.5 shrink-0 ${
                        allowExternalEdits
                          ? 'border-medium/60 text-medium bg-medium/10'
                          : 'bg-bg-card border-border-primary text-text-muted hover:border-border-secondary hover:text-text-secondary'
                      }`}
                    >
                      <LockIcon unlocked={allowExternalEdits} />
                      {allowExternalEdits ? 'Editing external' : 'Edit external'}
                    </button>
                  )}
                </InfoTooltip>
              )}
            </>
          )}

          {/* Multi-column Sort chip & Sort Builder trigger */}
          {hasSortControl && onSortRulesChange && (
            <>
              {(showLoadAllProjects || statusColumnHidden || showCrossProject) && (
                <div className="w-px h-5 bg-border-primary shrink-0" />
              )}
              <span
                className={`inline-flex shrink-0 ${
                  hasSort ? 'items-center h-7 rounded-[5px] border border-accent/40 bg-accent/10 text-accent-text' : ''
                }`}
              >
                <button
                  ref={sortTriggerRef}
                  type="button"
                  data-testid="sort-builder-trigger"
                  aria-haspopup="dialog"
                  aria-expanded={sortBuilderOpen}
                  onClick={() => {
                    setSortBuilderOpen((o) => !o);
                  }}
                  className={`inline-flex items-center gap-1.5 text-[11px] font-medium cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    hasSort
                      ? 'h-full px-2 rounded-l-[4px] hover:bg-accent/20'
                      : 'h-7 px-2.5 rounded-[5px] border select-none bg-bg-card border-border-primary text-text-muted hover:border-border-secondary hover:text-text-secondary'
                  }`}
                >
                  <ArrowUpDown size={12} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
                  <span className="truncate" style={hasSort ? { maxWidth: 240 } : undefined}>
                    {sortChipLabel}
                  </span>
                </button>
                {hasSort && (
                  <button
                    type="button"
                    data-testid="clear-sort-chip"
                    aria-label="Clear sort"
                    title="Clear sort"
                    onClick={clearSort}
                    className="h-full w-6 inline-flex items-center justify-center rounded-r-[4px] border-l border-accent/30 hover:bg-accent/20 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <X size={11} strokeWidth={1.5} aria-hidden="true" />
                  </button>
                )}
              </span>
              {sortBuilderOpen && (
                <Suspense fallback={null}>
                  <SortBuilderPopover
                    anchorRef={sortTriggerRef}
                    onClose={(restoreFocus) => {
                      setSortBuilderOpen(false);
                      if (restoreFocus) sortTriggerRef.current?.focus();
                    }}
                    sortRules={sortRules}
                    visibleColumns={visibleColumns}
                    isProjectScope={isProjectScope}
                    onChange={onSortRulesChange}
                  />
                </Suspense>
              )}
            </>
          )}
        </div>
      )}

      {/* Active filter chips row */}
      {anyActiveChip && (
        <div
          ref={chipRowRef}
          className={`flex items-center gap-1.5 px-4 py-1.5 bg-bg-primary/40 flex-wrap ${
            hasMainRow ? 'border-t border-border-primary/50' : ''
          }`}
        >
          <span className="text-[11px] uppercase tracking-wider text-text-muted font-semibold mr-1">Filters</span>
          {hasSearch && (
            <ActiveChip
              label={`"${filters.search}"`}
              clearLabel="Clear search filter"
              onClear={() => {
                onFiltersChange({ ...filters, search: '' });
              }}
            />
          )}
          {hasAssignee && (
            <ActiveChip
              label={filters.assignee}
              clearLabel="Clear assignee filter"
              onClear={() => {
                onFiltersChange({ ...filters, assignee: '' });
              }}
            />
          )}
          {hasStatus && (
            <ActiveChip
              label={filters.status}
              clearLabel="Clear status filter"
              onClear={() => {
                onFiltersChange({ ...filters, status: '' });
              }}
            />
          )}
          {hasDateRange && (
            <ActiveChip
              label={`${filters.dateFrom || '…'} → ${filters.dateTo || '…'}`}
              clearLabel="Clear date range filter"
              onClear={() => {
                onFiltersChange({ ...filters, dateFrom: '', dateTo: '' });
              }}
            />
          )}
          {hasHiddenCompleted && (
            <ActiveChip
              label="Completed hidden"
              clearLabel="Clear completed tasks filter"
              onClear={() => {
                onFiltersChange({ ...filters, showCompleted: true });
              }}
            />
          )}
          <button
            type="button"
            onClick={clearAll}
            className="ml-1 inline-flex items-center h-6 px-1 text-[11px] text-text-muted hover:text-text-primary cursor-pointer underline underline-offset-2 decoration-dotted"
          >
            Clear all
          </button>
        </div>
      )}
    </div>
  );
}

function ActiveChip({ label, clearLabel, onClear }: { label: string; clearLabel: string; onClear: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 h-6 pl-2 pr-1 rounded-[5px] bg-accent/10 border border-accent/30 text-[11px] font-medium text-accent">
      <span className="truncate max-w-[180px]">{label}</span>
      <button
        type="button"
        onClick={onClear}
        className="flex items-center justify-center w-6 h-6 -mr-1 rounded hover:bg-accent/20 cursor-pointer"
        aria-label={clearLabel}
        title={clearLabel}
      >
        <X size={11} strokeWidth={1.5} aria-hidden="true" />
      </button>
    </span>
  );
}
