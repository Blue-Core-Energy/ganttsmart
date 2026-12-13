import { lazy, memo, Suspense, useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  ArrowUpDown,
  CalendarX,
  ChevronDown,
  CircleCheckBig,
  CircleQuestionMark,
  ExternalLink,
  Link,
  MessageSquarePlus,
  RefreshCw,
  Route,
  X,
} from 'lucide-react';
import type { ThemePreference } from '@/hooks/useTheme';
import type { ActiveScope, InitiativeNode, ProjectNode } from '@/types';
import { Avatar } from '@/utils/avatar';
import { DEFAULT_VISIBLE_COLUMNS, getColumnLabel, type ColumnKey } from '@/utils/scheduleColumns';
import type { SortRule } from '@/utils/tasks';
import { isSafeUrl } from '@/utils/url';
import AnchoredPopover from './AnchoredPopover';
import ErrorBoundary from './ErrorBoundary';
import FolderBreadcrumb from './FolderBreadcrumb';
import InfoTooltip from './InfoTooltip';
import Logo from './Logo';
import ThemeToggle from './ThemeToggle';
import { toastError, toastReload, toastSuccess } from './toastStore';

const FeedbackDialog = lazy(() => import('./FeedbackDialog'));
const Legend = lazy(() => import('./Legend'));
const SortBuilderPopover = lazy(() => import('./SortBuilderPopover'));

interface Props {
  projectName: string;
  loading: boolean;
  lastSynced: string;
  onRefresh: () => void;
  onDisconnectLinear: () => unknown;
  onSignOut: () => unknown;
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
  activeScope: ActiveScope;
  initiatives: InitiativeNode[];
  projectNodes: ProjectNode[];
  preferredInitiativePath?: string[];
  onSelectScope: (scope: ActiveScope, initiativePath?: string[]) => void;
  userName?: string;
  linearProjectUrl?: string | null;
  isLinkedInLinear?: boolean;
  linkingToLinear?: boolean;
  onAddToLinear?: () => unknown;
  /** Opens the Days Off manager; the menu entry is hidden when omitted */
  onOpenDaysOff?: () => void;
  daysOffCount?: number;
  showCriticalPath?: boolean;
  onToggleCriticalPath?: () => void;
  sortRules?: readonly SortRule[];
  visibleColumns?: readonly ColumnKey[];
  isProjectScope?: boolean;
  onSortRulesChange?: (rules: SortRule[]) => void;
  onClearSort?: () => void;
}

const iconBtn =
  'flex items-center justify-center w-8 h-8 rounded-md text-text-secondary hover:bg-bg-hover hover:text-text-primary transition-colors cursor-pointer';

const ghostBtn =
  'flex items-center gap-1.5 px-2.5 h-8 rounded-md text-xs font-medium text-text-secondary hover:bg-bg-hover hover:text-text-primary transition-colors cursor-pointer whitespace-nowrap shrink-0';

function ExternalLinkIcon({ className = 'shrink-0' }: { className?: string }) {
  return <ExternalLink size={12} strokeWidth={1.5} className={className} aria-hidden="true" />;
}

function CheckCircleIcon() {
  return <CircleCheckBig size={13} strokeWidth={1.5} aria-hidden="true" />;
}

function ChevronDownIcon({ className }: { className?: string }) {
  return <ChevronDown size={12} strokeWidth={1.5} className={className} aria-hidden="true" />;
}

export default memo(function Header({
  projectName,
  loading,
  lastSynced,
  onRefresh,
  onDisconnectLinear,
  onSignOut,
  theme,
  onThemeChange,
  activeScope,
  initiatives,
  projectNodes,
  preferredInitiativePath,
  onSelectScope,
  userName,
  linearProjectUrl,
  isLinkedInLinear,
  linkingToLinear,
  onAddToLinear,
  onOpenDaysOff,
  daysOffCount = 0,
  showCriticalPath = false,
  onToggleCriticalPath,
  sortRules = [],
  visibleColumns = DEFAULT_VISIBLE_COLUMNS,
  isProjectScope = true,
  onSortRulesChange,
  onClearSort,
}: Props) {
  const [showAccountMenu, setShowAccountMenu] = useState(false);
  const [showExportSubmenu, setShowExportSubmenu] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [showFeedbackDialog, setShowFeedbackDialog] = useState(false);
  const [showLegend, setShowLegend] = useState(false);
  const [sortBuilderOpen, setSortBuilderOpen] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<'png' | 'pdf' | null>(null);
  const accountRef = useRef<HTMLDivElement>(null);
  const accountBtnRef = useRef<HTMLButtonElement>(null);
  const exportBtnRef = useRef<HTMLButtonElement>(null);
  const disconnectBtnRef = useRef<HTMLButtonElement>(null);
  const cancelDisconnectBtnRef = useRef<HTMLButtonElement>(null);
  const legendBtnRef = useRef<HTMLButtonElement>(null);
  const sortTriggerRef = useRef<HTMLButtonElement>(null);
  const exportSubmenuId = useId();
  const legendPanelId = useId();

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

  const closeAccountMenu = useCallback((opts?: { returnFocus?: boolean }) => {
    setShowAccountMenu(false);
    setShowExportSubmenu(false);
    setConfirmDisconnect(false);
    if (opts?.returnFocus) {
      accountBtnRef.current?.focus();
    }
  }, []);

  // Close menus on outside click or Escape
  useEffect(() => {
    if (!showAccountMenu) return;
    const onMouseDown = (e: MouseEvent) => {
      if (accountRef.current && !accountRef.current.contains(e.target as Node)) {
        closeAccountMenu();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        requestAnimationFrame(() => {
          if (accountRef.current && !accountRef.current.contains(document.activeElement)) {
            closeAccountMenu();
          }
        });
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (showExportSubmenu) {
          setShowExportSubmenu(false);
          exportBtnRef.current?.focus();
        } else if (confirmDisconnect) {
          setConfirmDisconnect(false);
          requestAnimationFrame(() => disconnectBtnRef.current?.focus());
        } else {
          closeAccountMenu({ returnFocus: true });
        }
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [showAccountMenu, showExportSubmenu, confirmDisconnect, closeAccountMenu]);

  useEffect(() => {
    if (confirmDisconnect) {
      cancelDisconnectBtnRef.current?.focus();
    }
  }, [confirmDisconnect]);

  const handleExport = async (format: 'png' | 'pdf') => {
    if (exportingFormat !== null) return;
    closeAccountMenu();
    setExportingFormat(format);
    try {
      const el = document.getElementById('gantt-export-target');
      if (!el) {
        toastError('Nothing to export — load a project first.');
        return;
      }
      const { exportAsPng, exportAsPdf } = await import('@/utils/export');
      if (format === 'png') await exportAsPng(el);
      else await exportAsPdf(el);
      toastSuccess(`Exported as ${format.toUpperCase()}`);
    } catch (e) {
      toastError(`Export failed: ${(e as Error).message}`);
    } finally {
      setExportingFormat(null);
    }
  };

  const canLinkToLinear = Boolean(
    onAddToLinear && (activeScope.kind === 'initiative' || activeScope.kind === 'project') && Boolean(activeScope.id),
  );
  const linearEntityLabel = activeScope.kind === 'initiative' ? 'initiative' : 'project';

  return (
    <header className="h-[52px] relative shrink-0 border-b border-border-primary bg-bg-header flex items-center px-4 gap-3 print:hidden">
      {/* Left: brand + breadcrumb */}
      <div className="flex items-center gap-2 min-w-0">
        <Logo />
        <span className="text-sm font-semibold text-text-primary tracking-tight whitespace-nowrap">GanttSmart</span>
        <span className="text-text-muted text-sm">/</span>
        <FolderBreadcrumb
          activeScope={activeScope}
          initiatives={initiatives}
          projects={projectNodes}
          preferredInitiativePath={preferredInitiativePath}
          onSelectScope={onSelectScope}
          placeholder={projectName || 'Select scope'}
        />
      </div>

      {/* Spacer */}
      <div className="flex-1" />

      {/* Right: actions */}
      <div className="flex items-center gap-1 shrink-0">
        {lastSynced && (
          <span className="hidden xl:inline text-[11px] text-text-muted mr-1 whitespace-nowrap shrink-0">
            Synced <span className="font-mono tabular-nums">{lastSynced}</span>
          </span>
        )}

        {/* Refresh */}
        <button type="button" onClick={onRefresh} className={ghostBtn} title="Refresh (R)">
          {loading ? (
            <span className="inline-block w-3.5 h-3.5 border-2 border-text-muted border-t-accent rounded-full animate-spin" />
          ) : (
            <RefreshCw size={14} strokeWidth={1.5} aria-hidden="true" />
          )}
          <span>Sync</span>
        </button>

        {/* Divider */}
        <div className="w-px h-5 bg-border-primary mx-1" />

        {/* Feedback */}
        <button
          type="button"
          onClick={() => {
            setShowLegend(false);
            setSortBuilderOpen(false);
            closeAccountMenu();
            setShowFeedbackDialog(true);
          }}
          className={ghostBtn}
          aria-label="Feedback"
          title="Feedback"
        >
          <MessageSquarePlus size={14} strokeWidth={1.5} aria-hidden="true" />
          <span>Feedback</span>
        </button>

        {showFeedbackDialog && (
          <ErrorBoundary
            fallback={null}
            onError={() => {
              setShowFeedbackDialog(false);
              toastReload('Failed to load feedback dialog — reload to get the latest version.');
            }}
          >
            <Suspense fallback={null}>
              <FeedbackDialog
                initialType="feature"
                projectName={projectName}
                onClose={() => {
                  setShowFeedbackDialog(false);
                }}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {/* Multi-column Sort trigger & active summary chip */}
        {onSortRulesChange && (
          <>
            <span
              data-export-hide
              className={`inline-flex items-center shrink-0 ${
                hasSort ? 'h-8 rounded-md border border-accent/40 bg-accent/10 text-accent-text' : ''
              }`}
            >
              <button
                ref={sortTriggerRef}
                type="button"
                data-testid="sort-builder-trigger"
                aria-haspopup="dialog"
                aria-expanded={sortBuilderOpen}
                title={hasSort ? sortChipLabel : 'Sort schedule'}
                onClick={() => {
                  const next = !sortBuilderOpen;
                  if (next) {
                    setShowLegend(false);
                    closeAccountMenu();
                  }
                  setSortBuilderOpen(next);
                }}
                className={
                  hasSort
                    ? 'inline-flex items-center gap-1.5 h-full px-2.5 rounded-l-[4px] text-xs font-medium hover:bg-accent/20 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent whitespace-nowrap'
                    : `${ghostBtn} border border-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`
                }
              >
                <ArrowUpDown size={14} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
                <span className={hasSort ? 'truncate' : ''} style={hasSort ? { maxWidth: 200 } : undefined}>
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
                  <X size={12} strokeWidth={1.5} aria-hidden="true" />
                </button>
              )}
            </span>
            {sortBuilderOpen && (
              <ErrorBoundary
                fallback={null}
                onError={() => {
                  setSortBuilderOpen(false);
                }}
              >
                <Suspense fallback={null}>
                  <SortBuilderPopover
                    anchorRef={sortTriggerRef}
                    align="end"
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
              </ErrorBoundary>
            )}
          </>
        )}

        {/* Critical Path toggle */}
        <button
          type="button"
          aria-pressed={showCriticalPath}
          data-testid="critical-path-toggle"
          data-export-hide
          onClick={() => {
            onToggleCriticalPath?.();
          }}
          title={showCriticalPath ? 'Hide critical path' : 'Highlight critical path'}
          style={
            showCriticalPath
              ? {
                  backgroundColor: 'color-mix(in srgb, var(--color-critical) 15%, transparent)',
                  borderColor: 'color-mix(in srgb, var(--color-critical) 45%, transparent)',
                }
              : undefined
          }
          className={
            showCriticalPath
              ? 'flex items-center gap-1.5 px-2.5 h-8 rounded-md text-xs font-medium text-critical border critical-toggle-active transition-colors cursor-pointer whitespace-nowrap shrink-0'
              : `${ghostBtn} border border-transparent`
          }
        >
          <Route size={14} strokeWidth={1.5} aria-hidden="true" />
          <span className="text-xs font-medium whitespace-nowrap">Critical Path</span>
        </button>

        {/* Chart legend */}
        <button
          ref={legendBtnRef}
          type="button"
          data-testid="legend-button"
          data-export-hide
          onClick={() => {
            const next = !showLegend;
            if (next) {
              setSortBuilderOpen(false);
              closeAccountMenu();
            }
            setShowLegend(next);
          }}
          aria-expanded={showLegend}
          aria-haspopup="dialog"
          aria-controls={showLegend ? legendPanelId : undefined}
          aria-label="Legend"
          title="Show chart legend"
          className={showLegend ? `${ghostBtn} bg-bg-hover text-text-primary` : ghostBtn}
        >
          <CircleQuestionMark size={14} strokeWidth={1.5} aria-hidden="true" />
          <span>Legend</span>
        </button>

        {showLegend && (
          <AnchoredPopover
            anchorRef={legendBtnRef}
            open={showLegend}
            onClose={(restoreFocus) => {
              setShowLegend(false);
              if (restoreFocus) legendBtnRef.current?.focus();
            }}
            align="end"
            gap={6}
            viewportMargin={8}
            id={legendPanelId}
            role="dialog"
            aria-label="Chart legend"
            className="z-50 w-[230px] max-w-[calc(100vw-16px)] bg-bg-card border border-border-secondary rounded-lg shadow-xl p-3 print:hidden"
          >
            <ErrorBoundary
              fallback={null}
              onError={() => {
                setShowLegend(false);
              }}
            >
              <Suspense fallback={null}>
                <Legend />
              </Suspense>
            </ErrorBoundary>
          </AnchoredPopover>
        )}

        {exportingFormat && (
          <span
            role="status"
            aria-live="polite"
            data-testid="export-progress-indicator"
            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-bg-hover text-xs text-text-secondary whitespace-nowrap shrink-0"
          >
            <span
              className="inline-block w-3 h-3 border-2 border-text-muted border-t-accent rounded-full animate-spin shrink-0"
              aria-hidden="true"
            />
            <span>Exporting {exportingFormat.toUpperCase()}…</span>
          </span>
        )}

        {/* Account menu */}
        <div className="relative" ref={accountRef}>
          <button
            ref={accountBtnRef}
            type="button"
            onClick={() => {
              if (showAccountMenu) {
                closeAccountMenu();
              } else {
                setShowLegend(false);
                setSortBuilderOpen(false);
                setShowAccountMenu(true);
              }
            }}
            className={iconBtn}
            title="Account"
            aria-label="Account"
            aria-expanded={showAccountMenu}
          >
            <Avatar name={userName?.trim() || ''} size="sm" className="pointer-events-none" />
          </button>
          {showAccountMenu && (
            <div className="absolute top-full mt-1 right-0 bg-bg-card border border-border-secondary rounded-lg shadow-xl z-50 min-w-[220px] max-w-[calc(100vw-1rem)] p-1">
              {/* Linear project/initiative resource link */}
              {canLinkToLinear && onAddToLinear && (
                <>
                  {isLinkedInLinear ? (
                    linearProjectUrl && isSafeUrl(linearProjectUrl) ? (
                      <a
                        href={linearProjectUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          closeAccountMenu();
                        }}
                        className="w-full text-left px-2.5 py-1.5 text-xs text-low hover:bg-bg-hover rounded-[5px] transition-colors cursor-pointer flex items-center justify-between"
                        aria-label="Open in Linear"
                        title={`Linked in Linear — open ${linearEntityLabel} in Linear`}
                      >
                        <span className="flex items-center gap-2">
                          <CheckCircleIcon />
                          <span>Open in Linear</span>
                        </span>
                        <ExternalLinkIcon className="shrink-0" />
                      </a>
                    ) : (
                      <span
                        className="w-full text-left px-2.5 py-1.5 text-xs text-low rounded-[5px] flex items-center gap-2"
                        aria-label="Linked in Linear"
                        title={`Open in GanttSmart link is on this ${linearEntityLabel}'s Linear page`}
                      >
                        <CheckCircleIcon />
                        <span>Linked in Linear</span>
                      </span>
                    )
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        closeAccountMenu();
                        onAddToLinear();
                      }}
                      disabled={linkingToLinear || loading}
                      className="w-full text-left px-2.5 py-1.5 text-xs text-text-primary hover:bg-bg-hover rounded-[5px] transition-colors cursor-pointer flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                      aria-label={linkingToLinear ? 'Linking to Linear' : 'Add to Linear'}
                      title={`Add an 'Open in GanttSmart' link to this ${linearEntityLabel}'s Linear page`}
                    >
                      {linkingToLinear ? (
                        <span className="inline-block w-3.5 h-3.5 border-2 border-text-muted border-t-accent rounded-full animate-spin shrink-0" />
                      ) : (
                        <Link size={14} strokeWidth={1.5} aria-hidden="true" />
                      )}
                      <span>{linkingToLinear ? 'Linking…' : 'Add to Linear'}</span>
                    </button>
                  )}
                  <div className="border-t border-border-primary my-1" />
                </>
              )}

              {/* Days Off calendar manager */}
              {onOpenDaysOff && (
                <>
                  <InfoTooltip
                    content="Manage company closures and individual time off. Days off are shaded on the timeline and excluded from workday duration."
                    align="end"
                  >
                    {(tipProps) => (
                      <button
                        type="button"
                        onClick={() => {
                          closeAccountMenu();
                          onOpenDaysOff();
                        }}
                        className="w-full text-left px-2.5 py-1.5 text-xs text-text-primary hover:bg-bg-hover rounded-[5px] transition-colors cursor-pointer flex items-center justify-between"
                        {...tipProps}
                      >
                        <span className="flex items-center gap-2">
                          <CalendarX size={14} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
                          <span>Days Off</span>
                        </span>
                        {daysOffCount > 0 && (
                          <span className="font-mono tabular-nums text-[11px] text-text-muted">{daysOffCount}</span>
                        )}
                      </button>
                    )}
                  </InfoTooltip>
                  <div className="border-t border-border-primary my-1" />
                </>
              )}

              {/* Export */}
              <button
                ref={exportBtnRef}
                type="button"
                onClick={() => {
                  setShowExportSubmenu((v) => !v);
                }}
                aria-expanded={showExportSubmenu}
                aria-controls={showExportSubmenu ? exportSubmenuId : undefined}
                className="w-full text-left px-2.5 py-1.5 text-xs text-text-primary hover:bg-bg-hover rounded-[5px] transition-colors cursor-pointer flex items-center justify-between"
              >
                <span className="flex items-center gap-2">
                  <span>Export</span>
                  {exportingFormat && (
                    <span className="text-[11px] text-text-muted font-normal">
                      Exporting {exportingFormat.toUpperCase()}…
                    </span>
                  )}
                </span>
                <span className="flex items-center gap-1.5 text-text-muted">
                  {exportingFormat && !showExportSubmenu && (
                    <span
                      className="inline-block w-3 h-3 border-2 border-text-muted border-t-accent rounded-full animate-spin shrink-0"
                      aria-hidden="true"
                    />
                  )}
                  <ChevronDownIcon
                    className={`shrink-0 transition-transform ${showExportSubmenu ? 'rotate-180' : ''}`}
                  />
                </span>
              </button>
              {showExportSubmenu && (
                <div
                  id={exportSubmenuId}
                  role="group"
                  aria-label="Export options"
                  className="bg-bg-hover/30 border-y border-border-primary/50 py-0.5 rounded-[5px]"
                >
                  <button
                    type="button"
                    onClick={() => {
                      void handleExport('png');
                    }}
                    disabled={exportingFormat !== null}
                    className="w-full text-left pl-6 pr-2.5 py-1.5 text-xs text-text-primary hover:bg-bg-hover rounded-[5px] transition-colors cursor-pointer flex items-center justify-between disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <span>Export as PNG</span>
                    {exportingFormat === 'png' && (
                      <span
                        className="inline-block w-3 h-3 border-2 border-text-muted border-t-accent rounded-full animate-spin shrink-0"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void handleExport('pdf');
                    }}
                    disabled={exportingFormat !== null}
                    className="w-full text-left pl-6 pr-2.5 py-1.5 text-xs text-text-primary hover:bg-bg-hover rounded-[5px] transition-colors cursor-pointer flex items-center justify-between disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <span>Export as PDF</span>
                    {exportingFormat === 'pdf' && (
                      <span
                        className="inline-block w-3 h-3 border-2 border-text-muted border-t-accent rounded-full animate-spin shrink-0"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      closeAccountMenu();
                      window.print();
                    }}
                    disabled={exportingFormat !== null}
                    className="w-full text-left pl-6 pr-2.5 py-1.5 text-xs text-text-primary hover:bg-bg-hover rounded-[5px] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Print
                  </button>
                </div>
              )}

              <div className="border-t border-border-primary my-1" />

              {/* Theme */}
              <div className="px-2.5 py-1.5 flex flex-col gap-1.5">
                <span className="text-[11px] font-medium text-text-muted">Theme</span>
                <ThemeToggle theme={theme} onThemeChange={onThemeChange} />
              </div>

              <div className="border-t border-border-primary my-1" />

              {/* Account management */}
              {!confirmDisconnect ? (
                <button
                  ref={disconnectBtnRef}
                  type="button"
                  onClick={() => {
                    setConfirmDisconnect(true);
                  }}
                  className="w-full text-left px-2.5 py-1.5 text-xs text-text-primary hover:bg-bg-hover rounded-[5px] transition-colors cursor-pointer"
                >
                  Disconnect Linear
                </button>
              ) : (
                <div
                  role="group"
                  aria-label="Confirm disconnect Linear"
                  className="px-2.5 py-2 rounded-[5px] bg-bg-hover/40 border border-border-primary/60 flex flex-col gap-1.5"
                >
                  <span className="text-[11px] font-medium text-text-primary">Disconnect Linear account?</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        closeAccountMenu();
                        void onDisconnectLinear();
                      }}
                      className="flex-1 px-2 py-1 rounded bg-urgent text-white text-[11px] font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                    >
                      Disconnect
                    </button>
                    <button
                      ref={cancelDisconnectBtnRef}
                      type="button"
                      onClick={() => {
                        setConfirmDisconnect(false);
                        requestAnimationFrame(() => disconnectBtnRef.current?.focus());
                      }}
                      className="px-2 py-1 rounded text-[11px] font-medium text-text-secondary hover:text-text-primary hover:bg-bg-hover transition-colors cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
              <div className="border-t border-border-primary my-1" />
              <button
                type="button"
                onClick={() => {
                  closeAccountMenu();
                  onSignOut();
                }}
                className="w-full text-left px-2.5 py-1.5 text-xs text-urgent hover:bg-bg-hover rounded-[5px] transition-colors cursor-pointer"
              >
                Sign out of GanttSmart
              </button>
            </div>
          )}
        </div>
      </div>
      {loading && (
        <div
          aria-hidden="true"
          data-testid="header-loading-bar"
          className="absolute bottom-0 left-0 right-0 h-[2px] overflow-hidden pointer-events-none z-20 print:hidden"
        >
          <div className="h-full bg-accent header-progress-bar" />
        </div>
      )}
    </header>
  );
});
