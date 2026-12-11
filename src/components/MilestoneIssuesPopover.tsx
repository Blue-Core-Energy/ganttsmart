import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import AnchoredPopover from '@/components/AnchoredPopover';
import { StatusIcon } from '@/components/StatusIcon';
import type { Milestone, Task } from '@/types';
import { statusDotColorFor } from '@/utils/colors';
import { formatDateCompact, parseIsoLocal } from '@/utils/date';
import { getNextHighlightIndex } from '@/utils/dropdown';
import { isTaskDone } from '@/utils/tasks';

interface MilestoneIssuesPopoverProps {
  milestone: Milestone;
  projectIssues: readonly Task[];
  anchorRef: React.RefObject<HTMLElement | null>;
  today: Date;
  multiYear?: boolean;
  onSetTaskMilestone: (taskUuid: string, milestoneId: string | null) => Promise<boolean>;
  onClose: (restoreFocus?: boolean) => void;
}

const POPOVER_WIDTH = 280;
const POPOVER_MAX_HEIGHT = 340;
const VIEWPORT_MARGIN = 8;

export default function MilestoneIssuesPopover({
  milestone,
  projectIssues,
  anchorRef,
  today,
  multiYear = false,
  onSetTaskMilestone,
  onClose,
}: MilestoneIssuesPopoverProps) {
  const [query, setQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [pendingUuid, setPendingUuid] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const previousFocusRef = useRef<HTMLElement | null>(
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  const listboxId = useId();
  const todayYear = today.getFullYear();

  const sortedIssues = useMemo(() => {
    const list = [...projectIssues];
    list.sort((a, b) => {
      const aAssigned = a.milestoneId === milestone.id ? 0 : 1;
      const bAssigned = b.milestoneId === milestone.id ? 0 : 1;
      if (aAssigned !== bAssigned) return aAssigned - bAssigned;
      return a.id.localeCompare(b.id, undefined, { numeric: true });
    });
    return list;
  }, [projectIssues, milestone.id]);

  const filteredIssues = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return sortedIssues;
    const tokens = normalized.split(/\s+/);
    return sortedIssues.filter((t) => {
      const haystack = `${t.id} ${t.title} ${t.status} ${t.assignee}`.toLowerCase();
      return tokens.every((tok) => haystack.includes(tok));
    });
  }, [sortedIssues, query]);

  const activeIndex =
    filteredIssues.length === 0
      ? -1
      : highlightedIndex < 0 || highlightedIndex >= filteredIssues.length
        ? 0
        : highlightedIndex;

  const activeDescendantId = activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined;

  useEffect(() => {
    if (activeIndex >= 0) optionRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  const close = useCallback(
    (returnFocus?: boolean) => {
      onClose(returnFocus);
      const prev = previousFocusRef.current;
      if (returnFocus && prev && prev.isConnected && prev !== document.body) prev.focus();
    },
    [onClose],
  );

  const toggleIssue = useCallback(
    async (task: Task) => {
      if (pendingUuid === task.uuid) return;
      const isAssigned = task.milestoneId === milestone.id;
      setPendingUuid(task.uuid);
      try {
        await onSetTaskMilestone(task.uuid, isAssigned ? null : milestone.id);
      } finally {
        setPendingUuid((cur) => (cur === task.uuid ? null : cur));
      }
    },
    [milestone.id, onSetTaskMilestone, pendingUuid],
  );

  const handleKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (filteredIssues.length > 0) {
        setHighlightedIndex(
          getNextHighlightIndex(activeIndex, filteredIssues.length, e.key === 'ArrowDown' ? 'next' : 'prev'),
        );
      }
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      if (filteredIssues.length > 0) {
        setHighlightedIndex(
          getNextHighlightIndex(activeIndex, filteredIssues.length, e.key === 'Home' ? 'first' : 'last'),
        );
      }
    } else if (e.key === 'Enter') {
      const opt = filteredIssues[activeIndex];
      if (opt) {
        e.preventDefault();
        void toggleIssue(opt);
      }
    } else if (e.key === 'Tab') {
      close(false);
    }
  };

  return (
    <AnchoredPopover
      anchorRef={anchorRef}
      onClose={close}
      restoreFocusOnClose={false}
      gap={4}
      viewportMargin={VIEWPORT_MARGIN}
      minSpaceBelowToAvoidFlip={200}
      onPlaced={() => {
        inputRef.current?.focus();
      }}
      data-inline-menu={`Assigned issues for ${milestone.name}`}
      data-popover="milestone-issues"
      data-popover-milestone={milestone.id}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      className="z-[300] flex flex-col bg-bg-card border border-border-secondary rounded-lg shadow-xl outline-none print:hidden"
      style={{
        width: POPOVER_WIDTH,
        maxWidth: 'calc(100vw - 16px)',
        maxHeight: POPOVER_MAX_HEIGHT,
      }}
    >
      <div className="px-2.5 pt-2 pb-1 flex items-center justify-between gap-2 text-[11px] font-medium text-text-muted shrink-0">
        <span>Assigned Issues</span>
        <span className="truncate text-text-secondary" title={milestone.name}>
          {milestone.name}
        </span>
      </div>

      <div className="px-2 pb-1.5 border-b border-border-primary shrink-0">
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={activeDescendantId}
          aria-label={`Search issues to assign to ${milestone.name}`}
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setHighlightedIndex(0);
          }}
          placeholder="Search project issues…"
          className="w-full h-7 px-2 bg-bg-primary border border-border-primary rounded-md text-text-primary text-xs outline-none transition-colors hover:border-border-secondary focus:border-accent placeholder:text-text-muted"
        />
      </div>

      <div
        id={listboxId}
        role="listbox"
        aria-multiselectable="true"
        aria-label={`Assigned issues for ${milestone.name}`}
        className="overflow-y-auto py-1 flex-1 min-h-0"
      >
        {filteredIssues.length === 0 ? (
          <div className="px-3 py-4 text-center text-xs text-text-muted">
            {projectIssues.length === 0 ? 'No issues in this project' : 'No matching issues'}
          </div>
        ) : (
          filteredIssues.map((t, idx) => {
            const isAssigned = t.milestoneId === milestone.id;
            const highlighted = idx === activeIndex;
            const hasDue = Boolean(t.due) && !t.isUnscheduled;
            const isLate = Boolean(hasDue && milestone.targetDate && !isTaskDone(t) && t.due > milestone.targetDate);
            const dueLabel = hasDue
              ? formatDateCompact(t.due, multiYear || parseIsoLocal(t.due).getFullYear() !== todayYear)
              : '—';

            return (
              <button
                key={t.uuid}
                ref={(el) => {
                  optionRefs.current[idx] = el;
                }}
                id={`${listboxId}-opt-${idx}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={isAssigned}
                disabled={pendingUuid === t.uuid}
                title={`${t.id} · ${t.title}`}
                onMouseEnter={() => {
                  setHighlightedIndex(idx);
                }}
                onClick={() => void toggleIssue(t)}
                className={`w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-left cursor-pointer transition-colors disabled:opacity-60 ${
                  highlighted ? 'bg-bg-hover text-text-primary' : 'text-text-primary hover:bg-bg-hover'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-4 h-4 rounded-[3px] border flex items-center justify-center shrink-0 transition-colors ${
                    isAssigned ? 'bg-accent border-accent text-white' : 'border-border-secondary bg-bg-primary'
                  }`}
                >
                  {isAssigned && <Check size={10} strokeWidth={1.5} aria-hidden="true" />}
                </span>
                <StatusIcon type={t.statusType} color={statusDotColorFor(t.statusType)} size={13} />
                <span className="font-mono text-[11px] text-text-muted shrink-0">{t.id}</span>
                <span className="truncate flex-1">{t.title}</span>
                <span
                  className={`font-mono text-[11px] tabular-nums shrink-0 ${
                    isLate ? 'text-high font-medium' : 'text-text-muted'
                  }`}
                >
                  {dueLabel}
                </span>
              </button>
            );
          })
        )}
      </div>
    </AnchoredPopover>
  );
}
