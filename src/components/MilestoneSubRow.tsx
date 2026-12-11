import { Fragment, memo, useMemo, useRef, useState } from 'react';
import type { DayOff, Milestone, Task } from '@/types';
import { addDays, formatDateCompact, formatIsoDate, parseIsoLocal } from '@/utils/date';
import type { NonWorkSpan } from '@/utils/daysOff';
import { CELL_HIT_PAD, computeTaskIndent, ROW_HEIGHT } from '@/utils/ganttLayout';
import type { ClassifiedMilestone } from '@/utils/milestones';
import { estimateMilestoneWidth } from '@/utils/milestones';
import { getColumnDef, type ColumnKey, type ColumnWidths } from '@/utils/scheduleColumns';
import { isTaskDone } from '@/utils/tasks';
import { isMilestoneLabelFlipped, type TimelineGeometry } from '@/utils/timelineGeometry';
import MilestoneIssuesPopover from './MilestoneIssuesPopover';
import NonWorkSpanOverlays from './NonWorkSpanOverlays';
import SingleDatePicker from './SingleDatePicker';

interface MilestoneSubRowProps {
  milestone: Milestone;
  assignedIssues: readonly Task[];
  projectIssues: readonly Task[];
  today: Date;
  geometry: TimelineGeometry;
  visibleColumns: ColumnKey[];
  colWidths: ColumnWidths;
  stickyOffsets?: Partial<Record<ColumnKey, number>>;
  lastFrozenColumn?: ColumnKey | null;
  multiYear?: boolean;
  daysOff?: DayOff[] | undefined;
  companyNonWorkSpans: readonly NonWorkSpan[];
  activeMilestoneDrag?: { id: string; delta: number } | null;
  rowHeight?: number;
  cellHitPad?: number;
  ariaRowIndex?: number | undefined;
  onUpdateMilestoneDate: (milestoneId: string, newTargetDate: string) => Promise<boolean | undefined>;
  onSetTaskMilestone?: ((taskUuid: string, milestoneId: string | null) => Promise<boolean>) | undefined;
  onMilestoneMouseDown: (
    e: React.MouseEvent,
    milestone: ClassifiedMilestone & { dayOffset: number },
    allowDrag: boolean,
  ) => void;
  onMilestoneClick: (milestone: ClassifiedMilestone) => void;
  onMilestoneKeyReschedule: (milestone: ClassifiedMilestone, deltaDays: number) => void;
}

const MilestoneSubRow = memo(function MilestoneSubRow({
  milestone,
  assignedIssues,
  projectIssues,
  today,
  geometry,
  visibleColumns,
  colWidths,
  stickyOffsets,
  lastFrozenColumn,
  multiYear = false,
  daysOff,
  companyNonWorkSpans,
  activeMilestoneDrag,
  rowHeight = ROW_HEIGHT,
  cellHitPad = CELL_HIT_PAD,
  ariaRowIndex,
  onUpdateMilestoneDate,
  onSetTaskMilestone,
  onMilestoneMouseDown,
  onMilestoneClick,
  onMilestoneKeyReschedule,
}: MilestoneSubRowProps) {
  const [issuesPopoverOpen, setIssuesPopoverOpen] = useState(false);
  const assignedAnchorRef = useRef<HTMLDivElement>(null);

  const includeYear = multiYear || geometry.chartStart.getFullYear() !== today.getFullYear();
  const todayYear = today.getFullYear();
  const formatCompactIso = (iso: string) => {
    const d = parseIsoLocal(iso);
    return formatDateCompact(iso, includeYear || d.getFullYear() !== todayYear);
  };

  const effectiveTargetDate = milestone.effectiveTargetDate ?? milestone.targetDate ?? null;
  const isTargetImplicit = Boolean(milestone.isTargetImplicit && !milestone.targetDate);
  const isExplicit = Boolean(milestone.targetDate);

  const conflictingIssues = useMemo(() => {
    if (!milestone.targetDate) return [];
    const target = milestone.targetDate;
    return assignedIssues.filter((t) => !isTaskDone(t) && Boolean(t.due) && !t.isUnscheduled && t.due > target);
  }, [assignedIssues, milestone.targetDate]);

  const conflictIds = useMemo(() => new Set(conflictingIssues.map((t) => t.id)), [conflictingIssues]);

  const completedAssignedCount = useMemo(() => assignedIssues.filter((t) => isTaskDone(t)).length, [assignedIssues]);
  const totalAssignedCount = assignedIssues.length;
  const progressPct = totalAssignedCount > 0 ? Math.round((completedAssignedCount / totalAssignedCount) * 100) : 0;

  const classifiedMilestone: ClassifiedMilestone | null = effectiveTargetDate
    ? {
        ...milestone,
        effectiveTargetDate,
        isTargetImplicit,
        derivedIssueCount: milestone.derivedIssueCount ?? totalAssignedCount,
      }
    : null;

  const dayOffset = effectiveTargetDate ? geometry.dayOffsetForDate(effectiveTargetDate) : null;
  const todayMarker = geometry.todayRect(today);
  const timelineBackgroundStyle = useMemo(() => geometry.gridBackgroundStyle(), [geometry]);

  const openPanel = () => {
    const targetForPanel: ClassifiedMilestone = classifiedMilestone ?? {
      ...milestone,
      effectiveTargetDate: '',
      isTargetImplicit: false,
      derivedIssueCount: totalAssignedCount,
    };
    onMilestoneClick(targetForPanel);
  };

  function renderCell(key: ColumnKey) {
    switch (key) {
      case 'id':
        return (
          <span className="inline-flex items-center font-mono text-[10px] font-semibold tracking-[0.04em] px-1.5 py-0.5 rounded bg-milestone/20 text-milestone border border-milestone/40 shrink-0">
            MS
          </span>
        );

      case 'task': {
        const indent = computeTaskIndent(1);
        const conflictMsg =
          conflictingIssues.length > 0
            ? `${conflictingIssues.map((t) => t.id).join(', ')} ${conflictingIssues.length === 1 ? 'finishes' : 'finish'} after milestone target date`
            : '';
        return (
          <div className="min-w-0 flex items-center gap-1.5" style={{ paddingLeft: indent }} data-task-indent={1}>
            <span
              aria-hidden="true"
              className={`w-2.5 h-2.5 rotate-45 rounded-[2px] shrink-0 ${
                isExplicit
                  ? 'bg-milestone border border-milestone-border'
                  : 'bg-milestone/20 border border-dashed border-milestone'
              }`}
            />
            {conflictingIssues.length > 0 && (
              <span
                role="img"
                aria-label={conflictMsg}
                title={conflictMsg}
                data-milestone-conflict={milestone.id}
                className="inline-flex items-center shrink-0 cursor-help text-high"
              >
                <svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                  <path d="M8.893 1.5c-.183-.31-.52-.5-.887-.5s-.703.19-.886.5L.138 13.499a.98.98 0 00.016 1.001c.184.31.524.5.893.5h13.906c.37 0 .709-.19.893-.5a.98.98 0 00.016-1.001L8.893 1.5zM8 5c.535 0 .954.462.9.995l-.35 3.507a.552.552 0 01-1.1 0L7.1 5.995A.905.905 0 018 5zm.002 6.5a.75.75 0 110 1.5.75.75 0 010-1.5z" />
                </svg>
              </span>
            )}
            <button
              type="button"
              data-milestone-title={milestone.id}
              title={`${milestone.name} — click for details`}
              style={{ paddingBlock: cellHitPad, marginBlock: -cellHitPad }}
              onClick={(e) => {
                e.stopPropagation();
                openPanel();
              }}
              onMouseDown={(e) => {
                e.stopPropagation();
              }}
              className="min-w-0 flex-1 text-left text-[13px] font-medium leading-snug truncate text-text-primary hover:text-accent cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
            >
              {milestone.name}
            </button>
          </div>
        );
      }

      case 'due': {
        const formattedDue = effectiveTargetDate ? formatCompactIso(effectiveTargetDate) : '';
        const dueLabel = isExplicit ? (
          formattedDue
        ) : isTargetImplicit && effectiveTargetDate ? (
          <span className="italic">~{formattedDue}</span>
        ) : (
          <span className="text-text-muted">—</span>
        );
        const implicitTooltip =
          isTargetImplicit && effectiveTargetDate
            ? 'Estimated from the latest due date of assigned issues because no explicit target date is set in Linear.'
            : undefined;
        return (
          <SingleDatePicker
            taskId={milestone.id}
            kind="due"
            value={milestone.targetDate}
            title={
              isExplicit
                ? formattedDue
                : isTargetImplicit && effectiveTargetDate
                  ? `Estimated ~${formattedDue}`
                  : 'No target date — click to set'
            }
            tooltip={implicitTooltip}
            ariaLabel={`Target date for ${milestone.name}`}
            popoverLabel={`Target date for ${milestone.name}`}
            onChange={(iso) => {
              if (iso === milestone.targetDate) return;
              void onUpdateMilestoneDate(milestone.id, iso);
            }}
          >
            {dueLabel}
          </SingleDatePicker>
        );
      }

      case 'blockedBy': {
        const idsContent =
          assignedIssues.length === 0 ? (
            <span className="text-[11.5px] text-text-muted">—</span>
          ) : (
            <span className="block truncate font-mono text-[11.5px]">
              {assignedIssues.map((t, idx) => {
                const isLate = conflictIds.has(t.id);
                return (
                  <Fragment key={t.uuid}>
                    {idx > 0 && <span className="text-text-muted">, </span>}
                    <span className={isLate ? 'text-high font-medium' : 'text-text-secondary'}>{t.id}</span>
                  </Fragment>
                );
              })}
            </span>
          );

        if (!onSetTaskMilestone) {
          return (
            <div data-milestone-assigned-cell={milestone.id} className="flex items-center min-w-0">
              {idsContent}
            </div>
          );
        }

        const title =
          assignedIssues.length > 0
            ? `${assignedIssues.map((t) => `${t.id} · ${t.title}`).join('\n')}\nClick to assign or unassign issues`
            : 'No assigned issues — click to assign';

        return (
          <div
            ref={assignedAnchorRef}
            data-milestone-assigned-cell={milestone.id}
            className="flex items-center min-w-0"
          >
            <button
              type="button"
              aria-haspopup="listbox"
              aria-expanded={issuesPopoverOpen}
              aria-label={`Assign issues to ${milestone.name}${assignedIssues.length > 0 ? `, currently ${assignedIssues.map((t) => t.id).join(', ')}` : ''}`}
              title={title}
              style={{ paddingBlock: cellHitPad, marginBlock: -cellHitPad }}
              onMouseDown={(e) => {
                e.stopPropagation();
              }}
              onClick={(e) => {
                e.stopPropagation();
                setIssuesPopoverOpen((o) => !o);
              }}
              className="min-w-0 w-full text-left truncate cursor-pointer outline-none rounded hover:text-text-primary focus-visible:ring-2 focus-visible:ring-accent"
            >
              {idsContent}
            </button>
            {issuesPopoverOpen && (
              <MilestoneIssuesPopover
                milestone={milestone}
                projectIssues={projectIssues}
                anchorRef={assignedAnchorRef}
                today={today}
                multiYear={multiYear}
                onSetTaskMilestone={onSetTaskMilestone}
                onClose={() => {
                  setIssuesPopoverOpen(false);
                }}
              />
            )}
          </div>
        );
      }

      case 'progress':
        return totalAssignedCount > 0 ? (
          <div
            className="flex items-center gap-1.5 min-w-0"
            title={`${completedAssignedCount} of ${totalAssignedCount} assigned issues complete`}
          >
            <span className="text-[11px] font-mono tabular-nums shrink-0 text-text-secondary">
              {completedAssignedCount}/{totalAssignedCount}
            </span>
            <span className="h-1 flex-1 min-w-[16px] rounded-full bg-bg-hover overflow-hidden">
              <span className="block h-full rounded-full bg-accent" style={{ width: `${progressPct}%` }} />
            </span>
          </div>
        ) : (
          <span className="text-[11.5px] text-text-muted">—</span>
        );

      case 'assignee':
      case 'status':
      case 'start':
      case 'duration':
      case 'priority':
      case 'blocks':
        return <span className="text-[11.5px] text-text-muted">—</span>;
    }
  }

  return (
    <tr
      data-row-kind="milestone"
      data-row-key={`ms:${milestone.id}`}
      data-milestone-subrow={milestone.id}
      data-task-depth={1}
      role="row"
      aria-rowindex={ariaRowIndex}
      tabIndex={0}
      aria-label={`Milestone: ${milestone.name}, ${effectiveTargetDate ? (isTargetImplicit ? `estimated ${formatCompactIso(effectiveTargetDate)}` : `due ${formatCompactIso(effectiveTargetDate)}`) : 'unscheduled'}, ${totalAssignedCount} assigned ${totalAssignedCount === 1 ? 'issue' : 'issues'}`}
      className="group group/row transition-[background-color,border-color] duration-150 hover:bg-accent/[0.03] focus-within:bg-accent/[0.04]"
      onKeyDown={(e) => {
        const targetEl = e.target instanceof Element ? e.target : null;
        if (targetEl && !e.currentTarget.contains(targetEl)) return;
        const isInteractiveChild = Boolean(
          targetEl && targetEl !== e.currentTarget && targetEl.closest('button, a, input, select, textarea'),
        );
        if ((e.key === 'Enter' || e.key === ' ') && !isInteractiveChild) {
          e.preventDefault();
          openPanel();
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          (e.currentTarget.nextElementSibling as HTMLElement | null)?.focus();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          (e.currentTarget.previousElementSibling as HTMLElement | null)?.focus();
        }
      }}
    >
      {visibleColumns.map((key, i) => {
        const stickyLeft = stickyOffsets?.[key];
        const isSticky = stickyLeft !== undefined;
        const isLastFrozen = key === lastFrozenColumn;
        const isFirstCol = i === 0;

        return (
          <td
            key={key}
            data-column-key={key}
            data-frozen={isSticky ? 'true' : undefined}
            data-frozen-edge={isLastFrozen ? 'true' : undefined}
            className={`border-b border-r border-border-primary align-middle overflow-hidden gantt-sticky-cell ${
              key === 'task' ? 'px-3.5' : 'px-3'
            } ${isSticky ? 'sticky z-[6]' : ''} ${
              isFirstCol
                ? 'border-l-2 border-l-transparent group-hover:border-l-accent group-focus-within:border-l-accent'
                : ''
            } ${isLastFrozen ? 'border-r-border-secondary shadow-[2px_0_4px_-1px_rgba(0,0,0,0.2)]' : ''}`}
            style={{
              width: colWidths[key],
              minWidth: Math.min(getColumnDef(key).minWidth, colWidths[key]),
              maxWidth: colWidths[key],
              left: isSticky ? stickyLeft : undefined,
              height: rowHeight,
            }}
          >
            {renderCell(key)}
          </td>
        );
      })}
      <td className="p-0 relative border-b border-border-primary align-middle" style={{ height: rowHeight }}>
        <div className="relative h-full flex items-center" style={{ width: geometry.timelineWidth }}>
          <div data-timeline-background className="absolute inset-0 cursor-grab" style={timelineBackgroundStyle}>
            {todayMarker?.showCell && (
              <div
                data-today-cell="true"
                className="absolute top-0 bottom-0 border-r border-border-primary/30 bg-accent/[0.08] pointer-events-none"
                style={{ left: todayMarker.left, width: todayMarker.width }}
              />
            )}
            <NonWorkSpanOverlays spans={companyNonWorkSpans} daysOff={daysOff} geometry={geometry} pointerEventsNone />
          </div>

          {todayMarker?.showLine && (
            <div
              data-today-line
              className="absolute top-0 bottom-0 w-px bg-accent/50 pointer-events-none z-[1]"
              style={{ left: todayMarker.lineLeft }}
            />
          )}

          {classifiedMilestone !== null &&
            dayOffset !== null &&
            geometry.isDayOffsetInRange(dayOffset) &&
            (() => {
              const isDragging = activeMilestoneDrag?.id === milestone.id;
              const dragDelta = isDragging ? activeMilestoneDrag.delta : 0;
              const dragDays = isDragging ? geometry.dayDeltaForPixels(dragDelta) : 0;
              const dragDateLabel =
                isDragging && dragDays !== 0
                  ? formatDateCompact(
                      formatIsoDate(addDays(parseIsoLocal(classifiedMilestone.effectiveTargetDate), dragDays)),
                      includeYear,
                    )
                  : null;
              const labelText = dragDateLabel ?? milestone.name;
              const width = estimateMilestoneWidth(labelText);
              const baseX = geometry.xForDay(dayOffset) + geometry.dayWidth / 2;
              const x = baseX + dragDelta;
              const flipLeft = isMilestoneLabelFlipped(x, geometry.timelineWidth, width);
              const dateDisplay = classifiedMilestone.isTargetImplicit
                ? `~${classifiedMilestone.effectiveTargetDate} (estimated from ${classifiedMilestone.derivedIssueCount} ${classifiedMilestone.derivedIssueCount === 1 ? 'issue' : 'issues'})`
                : classifiedMilestone.effectiveTargetDate;
              const tooltip = `${milestone.name} — ${dateDisplay} · drag to reschedule, click for details`;
              const mWithOffset = { ...classifiedMilestone, dayOffset };

              return (
                <div
                  className="absolute pointer-events-none select-none"
                  style={{
                    left: x,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    height: 18,
                    zIndex: isDragging ? 10 : 3,
                  }}
                >
                  <div
                    data-milestone-subrow-diamond={milestone.id}
                    data-task-bar={`ms:${milestone.id}`}
                    data-bar-row-key={`ms:${milestone.id}`}
                    data-milestone-implicit={classifiedMilestone.isTargetImplicit ? 'true' : undefined}
                    role="button"
                    tabIndex={0}
                    className="pointer-events-auto absolute left-0 top-1/2 -translate-x-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-accent rounded cursor-grab active:cursor-grabbing"
                    title={tooltip}
                    aria-label={`${milestone.name}, milestone target date ${dateDisplay}. Use Left/Right arrow keys or drag to reschedule, Enter for details.`}
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      onMilestoneMouseDown(e, mWithOffset, true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        e.stopPropagation();
                        onMilestoneClick(classifiedMilestone);
                      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                        e.preventDefault();
                        e.stopPropagation();
                        onMilestoneKeyReschedule(classifiedMilestone, e.key === 'ArrowRight' ? 1 : -1);
                      }
                    }}
                  >
                    <span
                      className={`w-2.5 h-2.5 rotate-45 rounded-[2px] transition-transform ${
                        isDragging
                          ? 'bg-accent border-2 border-accent scale-125 shadow-md'
                          : classifiedMilestone.isTargetImplicit
                            ? 'bg-milestone/40 border border-dashed border-milestone opacity-80 hover:scale-125'
                            : 'bg-milestone border border-milestone-border shadow-sm hover:scale-125'
                      }`}
                    />
                  </div>
                  <span
                    role="presentation"
                    className={`pointer-events-auto absolute top-1/2 -translate-y-1/2 whitespace-nowrap text-[11px] max-w-[150px] truncate ${
                      flipLeft ? 'right-[11px] text-right' : 'left-[11px] text-left'
                    } cursor-grab active:cursor-grabbing ${
                      isDragging
                        ? 'font-bold text-accent'
                        : classifiedMilestone.isTargetImplicit
                          ? 'font-normal italic text-text-secondary hover:text-accent transition-colors'
                          : 'font-medium text-text-primary hover:text-accent transition-colors'
                    }`}
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      onMilestoneMouseDown(e, mWithOffset, true);
                    }}
                    title={tooltip}
                  >
                    {labelText}
                  </span>
                </div>
              );
            })()}
        </div>
      </td>
    </tr>
  );
});

export default MilestoneSubRow;
