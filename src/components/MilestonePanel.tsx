import { useCallback, useEffect, useRef, useState } from 'react';
import type { Milestone, Task } from '@/types';
import { formatDateShort, parseIsoLocal } from '@/utils/date';
import { stripMarkdown } from '@/utils/markdown';
import { isTaskDone } from '@/utils/tasks';
import SingleDatePicker from './SingleDatePicker';
import InfoTooltip from './InfoTooltip';
import { DescriptionSection, MetadataRow, PanelCloseButton, ProgressCard, SlideOverShell } from './SlideOverShell';
import { useSlideOverPanel } from './useSlideOverPanel';
import { openDetailPanel } from './detailPanelStore';
import {
  closeMilestonePanel,
  getMilestoneDateHandler,
  getMilestonePanelEntry,
  getMilestonePanelExternalEditState,
  getMilestonePanelIssues,
  registerMilestoneDetailTimerCancel,
  registerMilestonePanelHandlers,
  subscribeMilestonePanelContext,
  type OpenMilestonePanelOptions,
} from './milestonePanelStore';

interface MilestonePanelState {
  milestone: Milestone;
  issues: Task[];
  isExternal: boolean;
}

export default function MilestonePanel() {
  const {
    payload: state,
    setPayload: setState,
    visible,
    open,
    close,
    panelRef,
  } = useSlideOverPanel<MilestonePanelState>();
  const [savingMilestoneId, setSavingMilestoneId] = useState<string | null>(null);
  const [, setContextVersion] = useState(0);
  const detailOpenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearDetailOpenTimer = useCallback(() => {
    if (detailOpenTimerRef.current) {
      clearTimeout(detailOpenTimerRef.current);
      detailOpenTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    registerMilestoneDetailTimerCancel(clearDetailOpenTimer);
    registerMilestonePanelHandlers(
      (m: Milestone, list: Task[], options?: OpenMilestonePanelOptions) => {
        clearDetailOpenTimer();
        setSavingMilestoneId(null);
        open({ milestone: m, issues: list, isExternal: Boolean(options?.isExternal) });
      },
      () => {
        clearDetailOpenTimer();
        close();
      },
    );
    const unsubscribe = subscribeMilestonePanelContext(() => {
      setContextVersion((v) => v + 1);
    });
    return () => {
      clearDetailOpenTimer();
      unsubscribe();
      registerMilestoneDetailTimerCancel(null);
      registerMilestonePanelHandlers(null, null);
    };
  }, [clearDetailOpenTimer, open, close]);

  if (!state) return null;

  const { milestone, issues, isExternal: openIsExternal } = state;
  const liveEntry = getMilestonePanelEntry(milestone.id);
  const resolvedEffectiveTarget =
    liveEntry?.milestone.effectiveTargetDate ?? liveEntry?.milestone.targetDate ?? milestone.effectiveTargetDate;
  const resolvedIsImplicit =
    liveEntry?.milestone.isTargetImplicit ?? (liveEntry?.milestone.targetDate ? false : milestone.isTargetImplicit);
  const resolvedDerivedCount = liveEntry?.milestone.derivedIssueCount ?? milestone.derivedIssueCount;
  const currentMilestone: Milestone = liveEntry
    ? {
        ...milestone,
        ...liveEntry.milestone,
        ...(resolvedEffectiveTarget !== undefined ? { effectiveTargetDate: resolvedEffectiveTarget } : {}),
        ...(resolvedIsImplicit !== undefined ? { isTargetImplicit: resolvedIsImplicit } : {}),
        ...(resolvedDerivedCount !== undefined ? { derivedIssueCount: resolvedDerivedCount } : {}),
      }
    : milestone;

  const currentIssues = getMilestonePanelIssues(currentMilestone.id) ?? issues;
  const { allowExternalEdits } = getMilestonePanelExternalEditState();
  const isExternal = liveEntry?.isExternal ?? openIsExternal;
  const isLockedExternal = isExternal && !allowExternalEdits;
  const dateHandler = getMilestoneDateHandler();
  const canEditDate = Boolean(dateHandler) && !isLockedExternal;
  const saving = savingMilestoneId === currentMilestone.id;

  const resolvedDateStr = currentMilestone.targetDate ?? currentMilestone.effectiveTargetDate ?? null;
  const targetDate = resolvedDateStr ? parseIsoLocal(resolvedDateStr) : null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const daysLeft = targetDate ? Math.round((targetDate.getTime() - today.getTime()) / 86400000) : null;
  const overdue = daysLeft !== null && daysLeft < 0;
  const desc = currentMilestone.description ? stripMarkdown(currentMilestone.description) : '';

  const completed = currentIssues.filter((t) => isTaskDone(t)).length;
  const progress = currentIssues.length > 0 ? Math.round((completed / currentIssues.length) * 100) : 0;

  const targetId = currentMilestone.id;
  const handleDateChange = async (value: string) => {
    const updateDate = getMilestoneDateHandler();
    if (!value || !updateDate || isLockedExternal) return;
    setSavingMilestoneId(targetId);
    try {
      const ok = await updateDate(targetId, value);
      if (ok === false) return;
      setState((prev) =>
        prev && prev.milestone.id === targetId
          ? {
              ...prev,
              milestone: { ...prev.milestone, targetDate: value, isTargetImplicit: false, effectiveTargetDate: value },
            }
          : prev,
      );
    } catch {
      // Handler rejected; keep previous confirmed state
    } finally {
      setSavingMilestoneId((prev) => (prev === targetId ? null : prev));
    }
  };

  return (
    <SlideOverShell
      open={Boolean(state)}
      visible={visible}
      panelRef={panelRef}
      labelledBy="milestone-panel-title"
      onClose={closeMilestonePanel}
    >
      <div className="flex items-center justify-between px-5 py-4 border-b border-border-primary shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-3 h-3 rotate-45 rounded-[2px] border-2 border-milestone bg-milestone/30 shrink-0" />
          <span className="text-[10px] font-bold uppercase tracking-wider text-milestone">Milestone</span>
          {isLockedExternal && (
            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-[4px] bg-bg-hover text-text-muted">
              Read-only
            </span>
          )}
        </div>
        <PanelCloseButton onClose={closeMilestonePanel} />
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="px-5 pt-5 pb-4">
          <h2 id="milestone-panel-title" className="text-base font-semibold text-text-primary leading-snug mb-4">
            {currentMilestone.name}
          </h2>

          <div className="space-y-3">
            <MetadataRow label="Target Date">
              {canEditDate ? (
                <SingleDatePicker
                  taskId={currentMilestone.id}
                  kind="due"
                  value={currentMilestone.targetDate}
                  title={
                    currentMilestone.targetDate
                      ? formatDateShort(currentMilestone.targetDate)
                      : currentMilestone.isTargetImplicit && currentMilestone.effectiveTargetDate
                        ? `Estimated ~${formatDateShort(currentMilestone.effectiveTargetDate)}`
                        : 'Not set'
                  }
                  disabled={saving}
                  ariaLabel={`Edit target date for ${currentMilestone.name}`}
                  popoverLabel={`Target date for ${currentMilestone.name}`}
                  onChange={(iso) => {
                    if (iso === currentMilestone.targetDate) return;
                    void handleDateChange(iso);
                  }}
                >
                  {currentMilestone.targetDate ? (
                    formatDateShort(currentMilestone.targetDate)
                  ) : currentMilestone.isTargetImplicit && currentMilestone.effectiveTargetDate ? (
                    <span className="italic opacity-75">~{formatDateShort(currentMilestone.effectiveTargetDate)}</span>
                  ) : (
                    <span className="text-text-muted">Not set</span>
                  )}
                </SingleDatePicker>
              ) : (
                <span className="text-xs font-medium text-text-primary tabular-nums">
                  {currentMilestone.targetDate
                    ? formatDateShort(currentMilestone.targetDate)
                    : currentMilestone.isTargetImplicit && currentMilestone.effectiveTargetDate
                      ? `~${formatDateShort(currentMilestone.effectiveTargetDate)}`
                      : 'Not set'}
                </span>
              )}
            </MetadataRow>

            {currentMilestone.isTargetImplicit && currentMilestone.effectiveTargetDate && (
              <MetadataRow label="Estimated">
                <InfoTooltip content="Estimated from the latest due date of assigned issues because no explicit target date is set in Linear.">
                  {(tipProps) => (
                    <span
                      className="text-xs text-text-secondary tabular-nums cursor-help"
                      data-testid="milestone-estimated-date"
                      {...tipProps}
                    >
                      ~{formatDateShort(currentMilestone.effectiveTargetDate ?? '')} (from{' '}
                      {String(currentMilestone.derivedIssueCount ?? currentIssues.length)}{' '}
                      {(currentMilestone.derivedIssueCount ?? currentIssues.length) === 1 ? 'issue' : 'issues'})
                    </span>
                  )}
                </InfoTooltip>
              </MetadataRow>
            )}

            {daysLeft !== null && (
              <MetadataRow label="Status">
                <span
                  className="text-xs font-medium tabular-nums"
                  style={{
                    color: overdue
                      ? 'var(--color-urgent)'
                      : daysLeft <= 7
                        ? 'var(--color-high)'
                        : 'var(--color-text-secondary)',
                  }}
                >
                  {overdue
                    ? `${String(Math.abs(daysLeft))}d overdue`
                    : daysLeft === 0
                      ? 'Due today'
                      : `${String(daysLeft)}d remaining`}
                </span>
              </MetadataRow>
            )}

            {currentMilestone.updatedAt && (
              <MetadataRow label="Last updated">
                <span className="text-xs text-text-secondary tabular-nums">
                  {new Date(currentMilestone.updatedAt).toLocaleDateString('en-US', {
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric',
                  })}
                </span>
              </MetadataRow>
            )}
          </div>
        </div>

        {currentIssues.length > 0 && (
          <ProgressCard label="Issue Progress" completed={completed} total={currentIssues.length} percent={progress} />
        )}

        <DescriptionSection text={desc} />

        {currentIssues.length > 0 && (
          <>
            <div className="mx-5 border-t border-border-primary" />
            <div className="px-5 py-4">
              <div className="text-[11px] font-medium text-text-muted mb-2.5">Issues ({currentIssues.length})</div>
              <div className="space-y-1.5">
                {currentIssues.map((t) => {
                  const done = isTaskDone(t);
                  const hasNoDueDate = Boolean(t.isUnscheduledExternal || t.isUnscheduled) || !t.due;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        clearDetailOpenTimer();
                        closeMilestonePanel();
                        detailOpenTimerRef.current = setTimeout(() => {
                          detailOpenTimerRef.current = null;
                          openDetailPanel(t);
                        }, 260);
                      }}
                      className="w-full flex items-center gap-2 p-2 rounded-md border border-border-primary hover:border-border-secondary hover:bg-bg-hover transition-colors cursor-pointer text-left"
                    >
                      <span className="font-mono tabular-nums text-[10px] text-text-muted shrink-0">{t.id}</span>
                      <span
                        className={`text-[12px] text-text-primary truncate flex-1 ${done ? 'line-through opacity-60' : ''}`}
                      >
                        {t.title}
                      </span>
                      <span className="text-[10px] text-text-muted tabular-nums shrink-0">
                        {hasNoDueDate ? 'No due date' : formatDateShort(t.due)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>
    </SlideOverShell>
  );
}
