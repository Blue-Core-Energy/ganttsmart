import { Fragment, useMemo, type ReactNode } from 'react';
import type { InitiativeNode, ProjectNode, Task } from '@/types';
import { statusDotColorFor } from '@/utils/colors';
import { formatDateShort } from '@/utils/date';
import { parseMarkdownBlocks, type MarkdownBlock, type MarkdownInlineToken } from '@/utils/markdownParser';
import { isSafeUrl } from '@/utils/url';
import StatusIcon from './StatusIcon';
import { MetadataRow } from './SlideOverShell';
import {
  getDetailPanelInitiative,
  getDetailPanelProject,
  getDetailPanelTask,
  openDetailPanel,
} from './detailPanelStore';

const TIMESTAMP_FORMATTER = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

function formatTimestamp(iso?: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return TIMESTAMP_FORMATTER.format(d);
}

function renderInlines(tokens: readonly MarkdownInlineToken[], keyPrefix: string): ReactNode[] {
  return tokens.map((tok, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (tok.kind) {
      case 'text':
        return <Fragment key={key}>{tok.text}</Fragment>;
      case 'code':
        return (
          <code
            key={key}
            className="font-mono text-[11px] px-1 py-0.5 rounded bg-bg-hover text-text-primary border border-border-primary"
          >
            {tok.text}
          </code>
        );
      case 'bold':
        return (
          <strong key={key} className="font-semibold text-text-primary">
            {renderInlines(tok.children, key)}
          </strong>
        );
      case 'italic':
        return (
          <em key={key} className="italic">
            {renderInlines(tok.children, key)}
          </em>
        );
      case 'strike':
        return (
          <del key={key} className="line-through text-text-muted">
            {renderInlines(tok.children, key)}
          </del>
        );
      case 'link':
        if (isSafeUrl(tok.href)) {
          return (
            <a
              key={key}
              href={tok.href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent underline underline-offset-2"
            >
              {tok.label}
            </a>
          );
        }
        return <Fragment key={key}>{tok.label}</Fragment>;
    }
  });
}

function renderBlocks(blocks: readonly MarkdownBlock[], keyPrefix: string): ReactNode[] {
  return blocks.map((block, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (block.kind) {
      case 'heading': {
        const cls =
          block.level === 1
            ? 'text-sm font-semibold text-text-primary'
            : block.level === 2
              ? 'text-xs font-semibold text-text-primary'
              : 'text-xs font-medium text-text-primary';
        return (
          <div key={key} role="heading" aria-level={Math.min(6, block.level + 2)} className={cls}>
            {renderInlines(block.inlines, key)}
          </div>
        );
      }
      case 'paragraph':
        return (
          <p key={key} className="text-xs text-text-secondary leading-relaxed break-words">
            {renderInlines(block.inlines, key)}
          </p>
        );
      case 'code':
        return (
          <pre
            key={key}
            className="p-2.5 rounded-md bg-bg-primary border border-border-primary font-mono text-[11px] text-text-primary overflow-auto whitespace-pre-wrap break-words"
          >
            <code>{block.code}</code>
          </pre>
        );
      case 'blockquote':
        return (
          <blockquote
            key={key}
            className="space-y-1.5 text-text-muted"
            style={{ borderLeft: '2px solid var(--color-accent)', paddingLeft: 12 }}
          >
            {renderBlocks(block.blocks, key)}
          </blockquote>
        );
      case 'hr':
        return <hr key={key} className="border-border-primary" style={{ marginBlock: 8 }} />;
      case 'list': {
        const ListTag = block.ordered ? 'ol' : 'ul';
        const hasTaskItems = block.items.some((it) => it.checked !== undefined);
        return (
          <ListTag
            key={key}
            className="text-xs text-text-secondary leading-relaxed flex flex-col gap-1"
            style={{
              listStyleType: hasTaskItems ? 'none' : block.ordered ? 'decimal' : 'disc',
              paddingLeft: hasTaskItems ? '0.25rem' : '1.125rem',
            }}
          >
            {block.items.map((item, itemIdx) => (
              <li key={`${key}-li-${itemIdx}`} className="break-words">
                {item.checked !== undefined && (
                  <span
                    aria-label={item.checked ? 'Checked' : 'Unchecked'}
                    className="inline-block mr-1.5 font-mono text-[11px] text-text-muted"
                  >
                    {item.checked ? '[x]' : '[ ]'}
                  </span>
                )}
                {renderInlines(item.inlines, `${key}-li-${itemIdx}`)}
              </li>
            ))}
          </ListTag>
        );
      }
    }
  });
}

function MarkdownContent({ text }: { text: string }) {
  const blocks = useMemo(() => parseMarkdownBlocks(text), [text]);
  if (blocks.length === 0) return null;
  return <div className="flex flex-col gap-2">{renderBlocks(blocks, 'md')}</div>;
}

function IssueExtraMetadata({ task }: { task: Task }) {
  const issueProject = task.projectId ? getDetailPanelProject(task.projectId) : undefined;
  const milestoneName =
    task.milestoneName ||
    (task.milestoneId ? issueProject?.milestones.find((m) => m.id === task.milestoneId)?.name : undefined);
  const milestoneTargetDate =
    task.milestoneTargetDate ||
    (task.milestoneId ? issueProject?.milestones.find((m) => m.id === task.milestoneId)?.targetDate : undefined);
  const parentTask = task.parentId ? getDetailPanelTask(task.parentId) : undefined;

  return (
    <>
      {typeof task.estimate === 'number' && (
        <MetadataRow label="Estimate">
          <span className="text-xs font-medium text-text-primary tabular-nums">
            {task.estimate} {task.estimate === 1 ? 'pt' : 'pts'}
          </span>
        </MetadataRow>
      )}

      {task.teamName && (
        <MetadataRow label="Team">
          <span className="text-xs font-medium text-text-primary">
            {task.teamName}
            {task.teamKey ? <span className="ml-1 text-[10px] font-mono text-text-muted">({task.teamKey})</span> : null}
          </span>
        </MetadataRow>
      )}

      {task.labels && task.labels.length > 0 && (
        <MetadataRow label="Labels">
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {task.labels.map((lbl) => {
              const dotColor = HEX_COLOR_RE.test(lbl.color) ? lbl.color : '#6b7280';
              return (
                <span
                  key={lbl.id}
                  className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-full bg-bg-hover border border-border-primary text-text-primary"
                >
                  <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: dotColor }} />
                  <span>{lbl.name}</span>
                </span>
              );
            })}
          </div>
        </MetadataRow>
      )}

      {task.cycle && (
        <MetadataRow label="Cycle">
          <span className="text-xs font-medium text-text-primary tabular-nums">
            {task.cycle.name || `Cycle ${task.cycle.number}`}
            {task.cycle.startsAt && task.cycle.endsAt
              ? ` · ${formatDateShort(task.cycle.startsAt.slice(0, 10))} – ${formatDateShort(task.cycle.endsAt.slice(0, 10))}`
              : ''}
          </span>
        </MetadataRow>
      )}

      {milestoneName && (
        <MetadataRow label="Milestone">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-text-primary">
            <span className="w-2.5 h-2.5 rotate-45 rounded-[2px] border border-milestone bg-milestone/30 shrink-0" />
            <span>{milestoneName}</span>
            {milestoneTargetDate && (
              <span className="text-[11px] text-text-muted tabular-nums">· {formatDateShort(milestoneTargetDate)}</span>
            )}
          </span>
        </MetadataRow>
      )}

      {task.parentId && (
        <MetadataRow label="Parent">
          {parentTask ? (
            <button
              type="button"
              onClick={() => {
                openDetailPanel({ kind: 'issue', data: parentTask });
              }}
              className="text-xs font-medium text-accent hover:underline underline-offset-2 text-right truncate max-w-[240px] cursor-pointer"
            >
              {task.parentId}
              {task.parentTitle || parentTask.title ? ` · ${task.parentTitle || parentTask.title}` : ''}
            </button>
          ) : (
            <span className="text-xs font-medium text-text-primary text-right truncate max-w-[240px]">
              {task.parentId}
              {task.parentTitle ? ` · ${task.parentTitle}` : ''}
            </span>
          )}
        </MetadataRow>
      )}
    </>
  );
}

function IssueSubIssuesSection({ task }: { task: Task }) {
  if (!task.subIssues || task.subIssues.length === 0) return null;
  return (
    <div className="px-5 pb-4">
      <div className="text-[11px] font-medium text-text-muted mb-2">Sub-issues ({task.subIssues.length})</div>
      <div className="flex flex-col gap-1">
        {task.subIssues.map((sub) => {
          const loadedSub = getDetailPanelTask(sub.identifier);
          const subDot = statusDotColorFor(sub.statusType);
          const inner = (
            <>
              <StatusIcon type={sub.statusType} color={subDot} size={13} />
              <span className="font-mono text-[11px] text-text-muted shrink-0">{sub.identifier}</span>
              <span className="text-xs text-text-primary truncate">{sub.title}</span>
            </>
          );
          return loadedSub ? (
            <button
              key={sub.id}
              type="button"
              onClick={() => {
                openDetailPanel({ kind: 'issue', data: loadedSub });
              }}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md border border-border-primary hover:border-border-secondary hover:bg-bg-hover text-left transition-colors cursor-pointer"
            >
              {inner}
            </button>
          ) : (
            <div key={sub.id} className="flex items-center gap-2 px-2 py-1.5 rounded-md border border-border-primary">
              {inner}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ProjectExtraMetadata({ proj }: { proj: ProjectNode }) {
  const linkedInitiatives = proj.initiativeIds
    .map((id) => getDetailPanelInitiative(id))
    .filter((i): i is InitiativeNode => Boolean(i));

  return (
    <>
      {proj.teams && proj.teams.length > 0 && (
        <MetadataRow label="Teams">
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {proj.teams.map((t) => (
              <span
                key={t.id}
                className="text-[11px] font-medium px-2 py-0.5 rounded bg-bg-hover border border-border-primary text-text-primary"
              >
                {t.name}
              </span>
            ))}
          </div>
        </MetadataRow>
      )}

      {linkedInitiatives.length > 0 && (
        <MetadataRow label="Initiatives">
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {linkedInitiatives.map((init) => (
              <button
                key={init.id}
                type="button"
                onClick={() => {
                  openDetailPanel({ kind: 'initiative', data: init });
                }}
                className="text-[11px] font-medium px-2 py-0.5 rounded bg-accent/10 border border-accent/25 text-accent hover:bg-accent/20 cursor-pointer"
              >
                {init.name}
              </button>
            ))}
          </div>
        </MetadataRow>
      )}
    </>
  );
}

function InitiativeChildrenSection({
  childInits,
  childProjs,
}: {
  childInits: InitiativeNode[];
  childProjs: ProjectNode[];
}) {
  const total = childInits.length + childProjs.length;
  if (total === 0) return null;
  return (
    <>
      <div className="mx-5 border-t border-border-primary" />
      <div className="px-5 py-4">
        <div className="text-[11px] font-medium text-text-muted mb-2">Sub-initiatives &amp; Projects ({total})</div>
        <div className="flex flex-col gap-1">
          {childInits.map((ci) => (
            <button
              key={ci.id}
              type="button"
              onClick={() => {
                openDetailPanel({ kind: 'initiative', data: ci });
              }}
              className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md border border-border-primary hover:border-border-secondary hover:bg-bg-hover text-left transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 min-w-0">
                <StatusIcon type={ci.statusType} color={statusDotColorFor(ci.statusType)} size={13} />
                <span className="text-xs text-text-primary truncate">{ci.name}</span>
              </span>
              <span className="text-[10px] font-mono text-text-muted shrink-0">INIT</span>
            </button>
          ))}
          {childProjs.map((cp) => (
            <button
              key={cp.id}
              type="button"
              onClick={() => {
                openDetailPanel({ kind: 'project', data: cp });
              }}
              className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md border border-border-primary hover:border-border-secondary hover:bg-bg-hover text-left transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 min-w-0">
                <StatusIcon type={cp.statusType} color={statusDotColorFor(cp.statusType)} size={13} />
                <span className="text-xs text-text-primary truncate">{cp.name}</span>
              </span>
              <span className="text-[10px] font-mono text-text-muted shrink-0">PROJ</span>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

function TimestampsFooter({
  createdAt,
  updatedAt,
}: {
  createdAt?: string | null | undefined;
  updatedAt?: string | null | undefined;
}) {
  const created = formatTimestamp(createdAt);
  const updated = formatTimestamp(updatedAt);
  if (!created && !updated) return null;
  return (
    <div className="mx-5 py-2.5 border-t border-border-primary text-[11px] text-text-muted flex items-center gap-2 flex-wrap">
      {created && <span>Created {created}</span>}
      {created && updated && <span>·</span>}
      {updated && <span>Updated {updated}</span>}
    </div>
  );
}

export type DetailPanelExtrasProps =
  | { mode: 'issue-meta'; task: Task }
  | { mode: 'issue-subissues'; task: Task }
  | { mode: 'project-meta'; proj: ProjectNode }
  | { mode: 'initiative-children'; childInits: InitiativeNode[]; childProjs: ProjectNode[] }
  | { mode: 'markdown'; text: string }
  | { mode: 'timestamps'; createdAt?: string | null | undefined; updatedAt?: string | null | undefined };

export default function DetailPanelExtras(props: DetailPanelExtrasProps) {
  switch (props.mode) {
    case 'issue-meta':
      return <IssueExtraMetadata task={props.task} />;
    case 'issue-subissues':
      return <IssueSubIssuesSection task={props.task} />;
    case 'project-meta':
      return <ProjectExtraMetadata proj={props.proj} />;
    case 'initiative-children':
      return <InitiativeChildrenSection childInits={props.childInits} childProjs={props.childProjs} />;
    case 'markdown':
      return <MarkdownContent text={props.text} />;
    case 'timestamps':
      return <TimestampsFooter createdAt={props.createdAt} updatedAt={props.updatedAt} />;
  }
}
