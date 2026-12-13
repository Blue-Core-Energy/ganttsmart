import { lazy, Suspense, useEffect, useState } from 'react';
import { ExternalLink, X } from 'lucide-react';
import type { DateResolution, DetailPanelItem, InitiativeHealth, InitiativeNode, ProjectNode, Task } from '@/types';
import { stripScheduleBlockFromMarkdown } from '@/api/linear';
import { Avatar } from '@/utils/avatar';
import { isSafeUrl } from '@/utils/url';
import { priorityBadgeStyle, statusDotColorFor } from '@/utils/colors';
import { countWorkdaysInclusive, formatDateShort, parseIsoLocal } from '@/utils/date';
import { calendarFor } from '@/utils/daysOff';
import { isTaskDone } from '@/utils/scheduleState';
import PriorityIcon from './PriorityIcon';
import InfoTooltip from './InfoTooltip';
import StatusIcon from './StatusIcon';
import { DescriptionSection, MetadataRow, PanelCloseButton, ProgressCard, SlideOverShell } from './SlideOverShell';
import { useSlideOverPanel } from './useSlideOverPanel';
import { openMilestonePanel } from './milestonePanelStore';
import {
  closeDetailPanel,
  getDetailPanelAllInitiatives,
  getDetailPanelAllProjects,
  getDetailPanelAllTasks,
  getDetailPanelDaysOff,
  getDetailPanelExternalEditState,
  getDetailPanelInitiative,
  getDetailPanelProject,
  getDetailPanelScopeSelectHandler,
  getDetailPanelTask,
  getRemoveRelationHandler,
  openDetailPanel,
  registerDetailPanelHandlers,
  subscribeDetailPanelContext,
} from './detailPanelStore';

const DetailPanelExtras = lazy(() => import('./DetailPanelExtras'));

function RichMarkdown({ text }: { text: string }) {
  if (!text) return null;
  return (
    <Suspense
      fallback={
        <div className="text-xs text-text-secondary leading-relaxed whitespace-pre-wrap break-words">{text}</div>
      }
    >
      <DetailPanelExtras mode="markdown" text={text} />
    </Suspense>
  );
}

function formatResolutionLabel(resolution: DateResolution): string {
  switch (resolution) {
    case 'halfYear':
      return 'half year';
    case 'month':
    case 'quarter':
    case 'year':
      return resolution;
  }
}

function initiativeHealthMeta(health: InitiativeHealth): {
  label: string;
  dotClass: string;
  pillClass: string;
} {
  switch (health) {
    case 'onTrack':
      return {
        label: 'On track',
        dotClass: 'bg-success',
        pillClass: 'bg-success/15 text-success border border-success/25',
      };
    case 'atRisk':
      return {
        label: 'At risk',
        dotClass: 'bg-medium',
        pillClass: 'bg-medium/15 text-medium border border-medium/25',
      };
    case 'offTrack':
      return {
        label: 'Off track',
        dotClass: 'bg-urgent',
        pillClass: 'bg-urgent/15 text-urgent border border-urgent/25',
      };
  }
}

function PriorityBadge({ priority, compact = false }: { priority: Task['priority']; compact?: boolean }) {
  return (
    <span
      {...(!compact ? { 'data-priority-badge': '' } : {})}
      className={`inline-flex items-center font-medium rounded-[4px] ${
        compact ? 'gap-1 text-[10px] px-1.5 py-0.5' : 'gap-1.5 text-[11px] px-2 py-0.5'
      }`}
      style={priorityBadgeStyle(priority)}
    >
      <PriorityIcon priority={priority} size={compact ? 11 : 13} className="shrink-0" />
      <span>{priority}</span>
    </span>
  );
}

function ProgressBar({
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
    <div className="pt-1">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-xs text-text-muted">{label}</span>
        <span className="text-xs font-medium text-text-primary tabular-nums">
          {completed} of {total} completed ({percent}%)
        </span>
      </div>
      <div className="w-full h-1.5 rounded-full bg-bg-hover overflow-hidden">
        <div
          className="h-full rounded-full bg-accent transition-colors duration-300"
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

function FuzzyDate({
  date,
  resolution,
  emptyText,
}: {
  date: string | null;
  resolution?: DateResolution | null;
  emptyText?: string;
}) {
  if (!date) {
    return emptyText ? <span className="text-xs font-medium text-text-muted italic">{emptyText}</span> : null;
  }
  return (
    <span className="text-xs font-medium text-text-primary tabular-nums">
      {formatDateShort(date)}
      {resolution && (
        <InfoTooltip content="Linear fuzzy date precision; the timeline bar spans through the end of this period.">
          {(tipProps) => (
            <span className="ml-1.5 text-[10px] font-normal text-text-muted cursor-help" {...tipProps}>
              ({formatResolutionLabel(resolution)})
            </span>
          )}
        </InfoTooltip>
      )}
    </span>
  );
}

function DependencyChip({
  direction,
  depId,
  taskId,
  dep,
  jumpToProject,
}: {
  direction: 'blockedBy' | 'blocks';
  depId: string;
  taskId: string;
  dep: Task | undefined;
  jumpToProject: ((projectId: string) => void) | null;
}) {
  const isBlockedBy = direction === 'blockedBy';
  const sourceId = isBlockedBy ? depId : taskId;
  const targetId = isBlockedBy ? taskId : depId;
  const removeHandler = getRemoveRelationHandler();
  const chipCls = isBlockedBy ? 'bg-urgent/10 text-urgent border-urgent/20' : 'bg-high/10 text-high border-high/20';
  const projectBtnCls = isBlockedBy ? 'bg-urgent/15 hover:bg-urgent/25' : 'bg-high/15 hover:bg-high/25';
  const removeBtnCls = isBlockedBy ? 'hover:bg-urgent/20' : 'hover:bg-high/20';

  return (
    <span
      title={
        dep
          ? `${dep.title}${dep.isExternal ? ` (${dep.projectName || 'External'})` : ''} · ${dep.isUnscheduledExternal || dep.isUnscheduled || !dep.due ? 'No due date' : formatDateShort(dep.due)}`
          : undefined
      }
      className={`inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-md border font-medium ${chipCls}`}
    >
      {isBlockedBy ? `Blocked by ${depId}` : `Blocks ${depId}`}
      {dep?.isExternal && (
        <>
          {dep.projectId && jumpToProject ? (
            <button
              type="button"
              onClick={() => {
                if (dep.projectId) jumpToProject(dep.projectId);
                closeDetailPanel();
              }}
              className={`px-1 py-0.2 rounded text-[10px] underline underline-offset-2 cursor-pointer ${projectBtnCls}`}
              title={`Open ${dep.projectName ?? 'External'} project`}
            >
              {dep.projectName}
            </button>
          ) : (
            <span className="text-[10px] opacity-80">· {dep.projectName}</span>
          )}
          {dep.isUnscheduledExternal && <span className="text-[10px] opacity-75">(unscheduled)</span>}
        </>
      )}
      {removeHandler && (
        <button
          type="button"
          className={`ml-0.5 -m-1 w-6 h-6 inline-flex items-center justify-center rounded transition-colors cursor-pointer ${removeBtnCls}`}
          aria-label={`Remove dependency: ${sourceId} → ${targetId}`}
          title={`Remove dependency: ${sourceId} → ${targetId}`}
          onClick={() => {
            void removeHandler(sourceId, targetId);
            closeDetailPanel();
          }}
        >
          <X size={10} strokeWidth={1.5} aria-hidden="true" />
        </button>
      )}
    </span>
  );
}

function HeaderActions({ url }: { url: string }) {
  return (
    <div className="flex items-center gap-1 shrink-0">
      {isSafeUrl(url) && (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="p-1.5 rounded-md hover:bg-bg-hover text-text-muted hover:text-accent transition-colors"
          title="Open in Linear"
        >
          <ExternalLink size={14} strokeWidth={1.5} aria-hidden="true" />
        </a>
      )}
      <PanelCloseButton onClose={closeDetailPanel} />
    </div>
  );
}

export default function DetailPanel() {
  const { payload: item, visible, open, close, panelRef } = useSlideOverPanel<DetailPanelItem>();
  const [, setContextVersion] = useState(0);

  useEffect(() => {
    registerDetailPanelHandlers(open, close);
    const unsubscribe = subscribeDetailPanelContext(() => {
      setContextVersion((v) => v + 1);
    });
    return () => {
      unsubscribe();
      registerDetailPanelHandlers(null, null);
    };
  }, [open, close]);

  if (!item) return null;

  const selectScope = getDetailPanelScopeSelectHandler();
  const jumpToProject = selectScope
    ? (projectId: string) => {
        selectScope({ kind: 'project', id: projectId });
      }
    : null;

  const renderIssueContent = (taskData: Task) => {
    const currentTask = getDetailPanelTask(taskData.id) ?? taskData;
    const { allowExternalEdits, onToggleExternalEdits } = getDetailPanelExternalEditState();

    const parsedDue = currentTask.due ? parseIsoLocal(currentTask.due) : null;
    const dueDate = parsedDue && !Number.isNaN(parsedDue.getTime()) ? parsedDue : null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const daysLeft = dueDate ? Math.round((dueDate.getTime() - today.getTime()) / 86400000) : 0;
    const isDone = isTaskDone(currentTask);
    const hasNoDueDate = Boolean(currentTask.isUnscheduledExternal || currentTask.isUnscheduled) || !dueDate;
    const overdue = !isDone && !hasNoDueDate && daysLeft < 0;
    const cleanedDesc = stripScheduleBlockFromMarkdown(currentTask.description || '').trim();
    const statusDotColor = statusDotColorFor(currentTask.statusType);

    return (
      <>
        <div className="flex items-center justify-between px-5 py-4 border-b border-border-primary shrink-0">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span className="text-xs font-mono tabular-nums font-medium tracking-wide text-text-muted">
              {currentTask.id}
            </span>
            {currentTask.teamName && (
              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-[4px] bg-bg-hover text-text-secondary border border-border-primary truncate max-w-[120px]">
                {currentTask.teamName}
              </span>
            )}
            <span className="text-[10px] text-text-muted">·</span>
            <PriorityBadge priority={currentTask.priority} compact />
            {currentTask.isExternal && (
              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-[4px] bg-accent/10 text-accent border border-accent/25 truncate max-w-[140px]">
                {currentTask.projectName || 'External'}
              </span>
            )}
          </div>
          <HeaderActions url={currentTask.url} />
        </div>

        <div className="flex-1 overflow-y-auto">
          {currentTask.isExternal && (
            <div className="mx-5 mt-4 p-3 rounded-lg bg-accent/[0.06] border border-accent/20 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-text-secondary font-medium">
                  Cross-project issue ·{' '}
                  <span className="text-text-primary font-semibold">{currentTask.projectName || 'No Project'}</span>
                </span>
                <span className="text-[10px] font-medium text-text-muted">
                  {allowExternalEdits ? 'Write mode' : 'Read-only'}
                </span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {currentTask.projectId && jumpToProject && (
                  <button
                    type="button"
                    onClick={() => {
                      if (currentTask.projectId) jumpToProject(currentTask.projectId);
                      closeDetailPanel();
                    }}
                    className="px-2.5 py-1 rounded-md bg-accent text-white text-[11px] font-medium hover:bg-accent-light transition-colors cursor-pointer"
                  >
                    Open {currentTask.projectName || 'project'}
                  </button>
                )}
                {onToggleExternalEdits && (
                  <InfoTooltip content="Allows dragging and inline editing cross-project issues directly in Linear, or locks them back to read-only.">
                    {(tipProps) => (
                      <button
                        type="button"
                        onClick={() => {
                          onToggleExternalEdits(!allowExternalEdits);
                        }}
                        {...tipProps}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                          allowExternalEdits
                            ? 'bg-medium/15 border-medium/40 text-medium'
                            : 'bg-bg-card border-border-secondary text-text-secondary hover:text-text-primary'
                        }`}
                      >
                        {allowExternalEdits ? 'Lock external edits' : 'Unlock editing'}
                      </button>
                    )}
                  </InfoTooltip>
                )}
              </div>
            </div>
          )}

          <div className="px-5 pt-5 pb-4">
            <h2 id="detail-panel-title" className="text-base font-semibold text-text-primary leading-snug mb-4">
              {currentTask.title}
            </h2>

            <div className="space-y-3">
              <MetadataRow label="Status">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-text-primary">
                  <StatusIcon type={currentTask.statusType} color={statusDotColor} size={14} />
                  {currentTask.status}
                </span>
              </MetadataRow>

              <MetadataRow label="Priority">
                <PriorityBadge priority={currentTask.priority} />
              </MetadataRow>

              <MetadataRow label="Assignee">
                <div className="flex items-center gap-2">
                  <Avatar name={currentTask.assignee} size="sm" />
                  <span className="text-xs font-medium text-text-primary">{currentTask.assignee}</span>
                </div>
              </MetadataRow>

              {currentTask.startDate && (
                <MetadataRow label="Start Date">
                  <span className="text-xs font-medium text-text-primary tabular-nums">
                    {formatDateShort(currentTask.startDate)}
                  </span>
                </MetadataRow>
              )}

              <MetadataRow label="Due Date">
                {hasNoDueDate ? (
                  <span className="text-xs font-medium text-text-muted italic">No due date</span>
                ) : (
                  <span
                    className="text-xs font-medium tabular-nums"
                    style={{
                      color: isDone
                        ? 'var(--color-success)'
                        : overdue
                          ? 'var(--color-urgent)'
                          : daysLeft <= 7
                            ? 'var(--color-high)'
                            : undefined,
                    }}
                  >
                    {formatDateShort(currentTask.due)}
                    <span className="ml-1.5 text-[11px]">
                      ({isDone ? 'Completed' : overdue ? `${Math.abs(daysLeft)}d overdue` : `${daysLeft}d left`})
                    </span>
                  </span>
                )}
              </MetadataRow>

              {currentTask.startDate &&
                !hasNoDueDate &&
                (() => {
                  const workdays = countWorkdaysInclusive(
                    parseIsoLocal(currentTask.startDate),
                    dueDate,
                    calendarFor(getDetailPanelDaysOff(), currentTask.assignee),
                  );
                  if (workdays <= 0) return null;
                  return (
                    <MetadataRow label="Duration">
                      <InfoTooltip content="Workdays between start and due dates, excluding weekends and this assignee's Days Off.">
                        {(tipProps) => (
                          <span
                            className="text-xs font-medium text-text-primary tabular-nums cursor-help"
                            {...tipProps}
                          >
                            {workdays} {workdays === 1 ? 'workday' : 'workdays'}
                          </span>
                        )}
                      </InfoTooltip>
                    </MetadataRow>
                  );
                })()}

              <Suspense fallback={null}>
                <DetailPanelExtras mode="issue-meta" task={currentTask} />
              </Suspense>
            </div>
          </div>

          {currentTask.totalChildren > 0 && (
            <ProgressCard
              label="Sub-issue Progress"
              completed={currentTask.completedChildren}
              total={currentTask.totalChildren}
              percent={currentTask.progress}
            />
          )}

          <Suspense fallback={null}>
            <DetailPanelExtras mode="issue-subissues" task={currentTask} />
          </Suspense>

          {(currentTask.blocks.length > 0 || currentTask.blockedBy.length > 0) && (
            <div className="px-5 pb-4">
              <div className="text-[11px] font-medium text-text-muted mb-2">Dependencies</div>
              <div className="flex flex-wrap gap-1.5">
                {currentTask.blockedBy.map((blockerId) => (
                  <DependencyChip
                    key={`by-${blockerId}`}
                    direction="blockedBy"
                    depId={blockerId}
                    taskId={currentTask.id}
                    dep={getDetailPanelTask(blockerId)}
                    jumpToProject={jumpToProject}
                  />
                ))}
                {currentTask.blocks.map((blockedId) => (
                  <DependencyChip
                    key={`blocks-${blockedId}`}
                    direction="blocks"
                    depId={blockedId}
                    taskId={currentTask.id}
                    dep={getDetailPanelTask(blockedId)}
                    jumpToProject={jumpToProject}
                  />
                ))}
              </div>
            </div>
          )}

          <DescriptionSection text={cleanedDesc}>
            {cleanedDesc ? <RichMarkdown text={cleanedDesc} /> : undefined}
          </DescriptionSection>
          <Suspense fallback={null}>
            <DetailPanelExtras mode="timestamps" createdAt={currentTask.createdAt} updatedAt={currentTask.updatedAt} />
          </Suspense>
        </div>
      </>
    );
  };

  const renderProjectContent = (projData: ProjectNode) => {
    const proj = getDetailPanelProject(projData.id) ?? projData;
    const statusDotColor = statusDotColorFor(proj.statusType);
    const cleanedDesc = stripScheduleBlockFromMarkdown(proj.description || '').trim();
    const leadDisplay = proj.leadName || 'Unassigned';
    const projectIssues = getDetailPanelAllTasks().filter((t) => !t.isExternal && t.projectId === proj.id);
    const completedProjectIssues = projectIssues.filter((t) => isTaskDone(t)).length;
    const projectProgressPct =
      projectIssues.length > 0 ? Math.round((completedProjectIssues / projectIssues.length) * 100) : 0;

    return (
      <>
        <div className="flex items-center justify-between px-5 py-4 border-b border-border-primary shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[10px] font-mono tabular-nums font-bold tracking-wider uppercase px-1.5 py-0.5 rounded-[4px] bg-accent/15 text-accent border border-accent/25">
              {proj.slugId?.toUpperCase() || 'PROJ'}
            </span>
            <span className="text-[10px] text-text-muted">·</span>
            <PriorityBadge priority={proj.priority} compact />
          </div>
          <HeaderActions url={proj.url} />
        </div>

        <div className="flex-1 overflow-y-auto">
          <div className="px-5 pt-5 pb-4">
            <h2 id="detail-panel-title" className="text-base font-semibold text-text-primary leading-snug mb-3">
              {proj.name}
            </h2>

            {jumpToProject && (
              <div className="mb-4">
                <button
                  type="button"
                  onClick={() => {
                    jumpToProject(proj.id);
                    closeDetailPanel();
                  }}
                  className="px-3 py-1.5 rounded-md bg-accent text-white text-xs font-medium hover:bg-accent-light transition-colors cursor-pointer"
                >
                  Open Project
                </button>
              </div>
            )}

            <div className="space-y-3">
              <MetadataRow label="Lead">
                <div className="flex items-center gap-2">
                  <Avatar name={leadDisplay} size="sm" />
                  <span className="text-xs font-medium text-text-primary">{leadDisplay}</span>
                </div>
              </MetadataRow>

              <MetadataRow label="Status">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-text-primary">
                  <StatusIcon type={proj.statusType} color={statusDotColor} size={14} />
                  {proj.status}
                </span>
              </MetadataRow>

              <MetadataRow label="Priority">
                <PriorityBadge priority={proj.priority} />
              </MetadataRow>

              <Suspense fallback={null}>
                <DetailPanelExtras mode="project-meta" proj={proj} />
              </Suspense>

              {proj.startDate && (
                <MetadataRow label="Start Date">
                  <FuzzyDate date={proj.startDate} resolution={proj.startDateResolution} />
                </MetadataRow>
              )}

              <MetadataRow label="Target Date">
                <FuzzyDate date={proj.targetDate} resolution={proj.targetDateResolution} emptyText="No target date" />
              </MetadataRow>

              {projectIssues.length > 0 && (
                <ProgressBar
                  label="Issue Progress"
                  completed={completedProjectIssues}
                  total={projectIssues.length}
                  percent={projectProgressPct}
                />
              )}
            </div>
          </div>

          {proj.milestones.length > 0 && (
            <>
              <div className="mx-5 border-t border-border-primary" />
              <div className="px-5 py-4">
                <div className="text-[11px] font-medium text-text-muted mb-2.5">
                  Milestones ({proj.milestones.length})
                </div>
                <div className="space-y-1.5">
                  {proj.milestones.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        const milestoneIssues = projectIssues.filter((t) => t.milestoneId === m.id);
                        openMilestonePanel(
                          {
                            ...m,
                            effectiveTargetDate: m.effectiveTargetDate || m.targetDate || '',
                          },
                          milestoneIssues,
                        );
                        closeDetailPanel();
                      }}
                      className="w-full flex items-center justify-between gap-2 p-2 rounded-md border border-border-primary hover:border-border-secondary hover:bg-bg-hover transition-colors cursor-pointer text-left"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="w-2.5 h-2.5 rotate-45 rounded-[2px] border-2 border-milestone bg-milestone/30 shrink-0" />
                        <span className="text-xs font-medium text-text-primary truncate">{m.name}</span>
                      </span>
                      <span className="text-[11px] text-text-muted tabular-nums shrink-0">
                        {m.targetDate
                          ? formatDateShort(m.targetDate)
                          : m.effectiveTargetDate
                            ? `~${formatDateShort(m.effectiveTargetDate)}`
                            : 'Unscheduled'}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          <DescriptionSection text={cleanedDesc}>
            {cleanedDesc ? <RichMarkdown text={cleanedDesc} /> : undefined}
          </DescriptionSection>
          <Suspense fallback={null}>
            <DetailPanelExtras mode="timestamps" createdAt={proj.createdAt} updatedAt={proj.updatedAt} />
          </Suspense>
        </div>
      </>
    );
  };

  const renderInitiativeContent = (initData: InitiativeNode) => {
    const init = getDetailPanelInitiative(initData.id) ?? initData;
    const statusDotColor = statusDotColorFor(init.statusType);
    const healthMeta = init.health ? initiativeHealthMeta(init.health) : null;
    const ownerDisplay = init.ownerName || 'Unassigned';
    const cleanedContent = stripScheduleBlockFromMarkdown(init.content || '').trim();
    const cleanedDesc = stripScheduleBlockFromMarkdown(init.description || '').trim();
    const overview = cleanedContent || cleanedDesc;
    const parentInit = init.parentInitiativeId ? getDetailPanelInitiative(init.parentInitiativeId) : undefined;
    const childInits = getDetailPanelAllInitiatives().filter((c) => c.parentInitiativeId === init.id);
    const childProjs = getDetailPanelAllProjects().filter((p) => p.initiativeIds.includes(init.id));
    const totalChildItems = childInits.length + childProjs.length;
    const completedChildItems =
      childInits.filter((c) => c.statusType === 'completed').length +
      childProjs.filter((p) => p.statusType === 'completed').length;
    const initRollupPct = totalChildItems > 0 ? Math.round((completedChildItems / totalChildItems) * 100) : 0;

    return (
      <>
        <div className="flex items-center justify-between px-5 py-4 border-b border-border-primary shrink-0">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span className="text-[10px] font-mono tabular-nums font-bold tracking-wider uppercase px-1.5 py-0.5 rounded-[4px] bg-accent/15 text-accent border border-accent/25">
              {init.slugId?.toUpperCase() || 'INIT'}
            </span>
            {healthMeta && (
              <span
                className={`inline-flex items-center gap-1.5 text-[10px] font-medium px-1.5 py-0.5 rounded-[4px] ${healthMeta.pillClass}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${healthMeta.dotClass}`} />
                <span>{healthMeta.label}</span>
              </span>
            )}
            <span className="text-[10px] text-text-muted">·</span>
            <PriorityBadge priority={init.priority} compact />
          </div>
          <HeaderActions url={init.url} />
        </div>

        <div className="flex-1 overflow-y-auto">
          <div className="px-5 pt-5 pb-4">
            <h2 id="detail-panel-title" className="text-base font-semibold text-text-primary leading-snug mb-3">
              {init.name}
            </h2>

            {selectScope && (
              <div className="mb-4">
                <button
                  type="button"
                  onClick={() => {
                    selectScope({ kind: 'initiative', id: init.id });
                    closeDetailPanel();
                  }}
                  className="px-3 py-1.5 rounded-md bg-accent text-white text-xs font-medium hover:bg-accent-light transition-colors cursor-pointer"
                >
                  Open Initiative
                </button>
              </div>
            )}

            <div className="space-y-3">
              <MetadataRow label="Owner">
                <div className="flex items-center gap-2">
                  <Avatar name={ownerDisplay} size="sm" />
                  <span className="text-xs font-medium text-text-primary">{ownerDisplay}</span>
                </div>
              </MetadataRow>

              <MetadataRow label="Status">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-text-primary">
                  <StatusIcon type={init.statusType} color={statusDotColor} size={14} />
                  {init.status}
                </span>
              </MetadataRow>

              <MetadataRow label="Priority">
                <PriorityBadge priority={init.priority} />
              </MetadataRow>

              {parentInit && (
                <MetadataRow label="Parent">
                  <button
                    type="button"
                    onClick={() => {
                      openDetailPanel({ kind: 'initiative', data: parentInit });
                    }}
                    className="text-xs font-medium text-accent hover:underline underline-offset-2 text-right truncate max-w-[240px] cursor-pointer"
                  >
                    {parentInit.name}
                  </button>
                </MetadataRow>
              )}

              {init.startDate && (
                <MetadataRow label="Start Date">
                  <span className="text-xs font-medium text-text-primary tabular-nums">
                    {formatDateShort(init.startDate)}
                  </span>
                </MetadataRow>
              )}

              <MetadataRow label="Target Date">
                <FuzzyDate date={init.targetDate} resolution={init.targetDateResolution} emptyText="No target date" />
              </MetadataRow>

              {totalChildItems > 0 && (
                <ProgressBar
                  label="Child Rollup"
                  completed={completedChildItems}
                  total={totalChildItems}
                  percent={initRollupPct}
                />
              )}
            </div>
          </div>

          <Suspense fallback={null}>
            <DetailPanelExtras mode="initiative-children" childInits={childInits} childProjs={childProjs} />
          </Suspense>

          <DescriptionSection title="Overview" emptyText="No overview" text={overview}>
            {overview ? <RichMarkdown text={overview} /> : undefined}
          </DescriptionSection>
          <Suspense fallback={null}>
            <DetailPanelExtras mode="timestamps" createdAt={init.createdAt} updatedAt={init.updatedAt} />
          </Suspense>
        </div>
      </>
    );
  };

  return (
    <SlideOverShell
      open={Boolean(item)}
      visible={visible}
      panelRef={panelRef}
      labelledBy="detail-panel-title"
      onClose={closeDetailPanel}
    >
      {item.kind === 'issue' && renderIssueContent(item.data)}
      {item.kind === 'project' && renderProjectContent(item.data)}
      {item.kind === 'initiative' && renderInitiativeContent(item.data)}
    </SlideOverShell>
  );
}
