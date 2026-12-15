// ---- Schedule dates & Markdown block parsing ----
//
// Linear issues have a native `dueDate` but no native start date and no custom fields, so GanttSmart
// stores schedule dates in a dedicated comment thread on the issue:
//
//   **GanttSmart Schedule**
//   start: YYYY-MM-DD
//   end: YYYY-MM-DD
//
// Or, when explicit dates are cleared in a shared thread:
//
//   **GanttSmart Schedule**
//   schedule: cleared
//
// Multi-user writes use a hybrid comment chain:
//   - If the authenticated viewer authored the latest schedule comment, it is updated in place.
//   - If another user authored it (or updating/deleting fails with a permission error), a reply
//     is created in the same thread (`parentId: rootCommentId`).
//
// Precedence when reading:
//   start: latest schedule comment `start:` -> legacy `start: DD-MM-YY` / `start: YYYY-MM-DD` in the description.
//   end:   latest schedule comment `end:` (or `due:`) -> issue.dueDate -> project.targetDate (implicit, caller-side).
//          GanttSmart always writes the comment `end:` and the native `dueDate` together so they normally match.
//          If they differ, someone changed one of them outside GanttSmart; the most recently updated of the
//          schedule comment (`comment.editedAt ?? comment.createdAt`, falling back to `updatedAt || createdAt`)
//          and the issue (`issue.updatedAt`) wins. This keeps edits made to the due date in Linear's own UI
//          visible without ignoring a deliberately edited schedule comment.
//          This includes clearing the due date in Linear: a null `issue.dueDate` on an issue updated after the comment
//          means the date was removed, so the stale comment `end:` is ignored (the task becomes unscheduled/implicit).
//          Writes update the issue first and the comment second so the comment timestamp >= issue.updatedAt afterwards.
// The legacy description tag is never rewritten; the schedule comment simply takes precedence over it.

/** Max issues per comments query. Keep batch * SCHEDULE_COMMENTS_PER_ISSUE far below Linear's 10,000 limit. */
export const SCHEDULE_COMMENT_BATCH_SIZE = 25;
export const SCHEDULE_COMMENTS_PER_ISSUE = 20;

const SCHEDULE_COMMENT_FILTER = 'GanttSmart schedule';
const SCHEDULE_HEADING_RE = /^\s*(?:\*\*\s*GanttSmart schedule\s*:?\s*\*\*|GanttSmart schedule\s*:)/i;
const SCHEDULE_CLEARED_RE = /^[ \t>*-]*schedule[ \t]*:[ \t]*cleared[ \t*]*$/im;
const DATE_TOKEN = '(?:\\d{4}-\\d{2}-\\d{2}|\\d{2}-\\d{2}-\\d{2})(?!\\d)';

const SCHEDULE_COMMENTS_PREFIX = `comments(first: ${SCHEDULE_COMMENTS_PER_ISSUE}, orderBy: updatedAt, filter: { body: { containsIgnoreCase: "${SCHEDULE_COMMENT_FILTER}" } })`;

export const SCHEDULE_COMMENTS_FIELDS = `${SCHEDULE_COMMENTS_PREFIX} {
        nodes { id body createdAt updatedAt editedAt }
      }`;

export const SCHEDULE_COMMENTS_WITH_AUTHOR_FIELDS = `${SCHEDULE_COMMENTS_PREFIX} {
        nodes { id body createdAt updatedAt editedAt parentId user { id } children(first: 1) { nodes { id } } }
      }`;

export interface ScheduleCommentNode {
  id: string;
  body: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  editedAt?: string | null;
  parentId?: string | null;
  user?: { id?: string | null } | null;
  children?: { nodes?: Array<{ id?: string | null }> } | null;
}

export interface ParsedScheduleComment {
  id: string;
  startDate: string | null;
  endDate: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  editedAt?: string | null;
  parentId?: string | null;
  /** Omitted when the query/mock did not select `user`; `null` when Linear returned `user: null` (deleted user or bot). */
  userId?: string | null;
  hasChildren?: boolean;
}

export interface ResolvedSchedule {
  startDate: string | null;
  dueDate: string | null;
}

interface FenceState {
  char: '`' | '~';
  length: number;
}

function updateFenceState(line: string, current: FenceState | null): { next: FenceState | null; isFenceLine: boolean } {
  const trimmed = line.replace(/^[ \t]+/, '');
  if (!current) {
    const match = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
    const fenceRun = match?.[1];
    const rest = match?.[2] ?? '';
    if (!fenceRun) return { next: null, isFenceLine: false };
    const char = fenceRun[0] as '`' | '~';
    if (char === '`' && rest.includes('`')) return { next: null, isFenceLine: false };
    return { next: { char, length: fenceRun.length }, isFenceLine: true };
  }
  const closeMatch = new RegExp(`^${current.char}{${current.length},}[ \\t]*$`).exec(trimmed);
  if (closeMatch) {
    return { next: null, isFenceLine: true };
  }
  return { next: current, isFenceLine: false };
}

function findScheduleBlockBounds(lines: string[]): { startIdx: number; endIdx: number } | null {
  let fence: FenceState | null = null;
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    if (rawLine === undefined) continue;
    const state = updateFenceState(rawLine, fence);
    const insideFence = Boolean(fence) || state.isFenceLine;
    fence = state.next;
    if (insideFence) continue;

    const normalizedHeading = rawLine.replace(/\\(?=[-_*])/g, '');
    if (
      !/^[ \t]*(?:\*\*[ \t]*GanttSmart schedule[ \t]*:?[ \t]*\*\*|GanttSmart schedule[ \t]*:)[ \t]*$/i.test(
        normalizedHeading,
      )
    ) {
      continue;
    }
    let scanIdx = i + 1;
    let endIdx = i + 1;
    let blockFence: FenceState | null = null;
    while (scanIdx < lines.length) {
      const scanLine = lines[scanIdx];
      if (scanLine === undefined) break;
      const fState = updateFenceState(scanLine, blockFence);
      if (fState.isFenceLine || blockFence) {
        break;
      }
      blockFence = fState.next;
      const line = scanLine.replace(/\\(?=[-_*])/g, '');
      if (line.trim() === '') {
        scanIdx++;
        continue;
      }
      if (/^[ \t>*-]*(?:start|end|due)[ \t]*:[ \t]*(?:\d{4}-\d{2}-\d{2}|\d{2}-\d{2}-\d{2})(?!\d)[ \t*]*$/i.test(line)) {
        scanIdx++;
        endIdx = scanIdx;
      } else {
        break;
      }
    }
    return { startIdx: i, endIdx };
  }
  return null;
}

/** Extract `start: YYYY-MM-DD` from an Initiative's `content` (GanttSmart Schedule block or inline) or `description`. */
export function parseInitiativeStartDate(content?: string | null, description?: string | null): string | null {
  const src = (content || '').replace(/\\(?=[-_*])/g, '');
  if (src) {
    const lines = src.split(/\r?\n/);
    const bounds = findScheduleBlockBounds(lines);
    if (bounds) {
      const blockText = lines.slice(bounds.startIdx, bounds.endIdx).join('\n');
      const parsed = parseScheduleComment(blockText);
      if (parsed?.startDate) return parsed.startDate;
    }
    const fromContent = parseStartDate(src);
    if (fromContent) return fromContent;
  }
  if (description) {
    return parseStartDate(description);
  }
  return null;
}

/** Remove any GanttSmart Schedule block and `start:` lines from Markdown overview text for clean display. */
export function stripScheduleBlockFromMarkdown(content: string): string {
  if (!content) return '';
  const lines = content.split(/\r?\n/);
  const bounds = findScheduleBlockBounds(lines);
  const withoutBlock = bounds ? [...lines.slice(0, bounds.startIdx), ...lines.slice(bounds.endIdx)] : lines;
  let fence: FenceState | null = null;
  const normalized = withoutBlock.map((line) => {
    const state = updateFenceState(line, fence);
    const insideFence = Boolean(fence) || state.isFenceLine;
    fence = state.next;
    if (insideFence) return line;
    const unescaped = line.replace(/\\(?=[-_*])/g, '');
    return parseStartDate(unescaped) ? unescaped : line;
  });
  return stripStartDateFromDescription(normalized.join('\n'));
}

/**
 * Upsert or clear the `**GanttSmart Schedule**` start-date block inside an Initiative's `content`.
 * When `startDate` is null and no other text remains, returns `' '` when original content was non-empty
 * because Linear's `initiativeUpdate` ignores empty string `""`.
 */
export function upsertScheduleBlockInMarkdown(
  content: string | null | undefined,
  startDate: string | null,
): string | null {
  const original = content ?? '';
  const stripped = stripScheduleBlockFromMarkdown(original);
  if (startDate) {
    const block = `**GanttSmart Schedule**\nstart: ${startDate}`;
    return stripped ? `${stripped}\n\n${block}` : block;
  }
  if (stripped) return stripped;
  return original.trim() ? ' ' : null;
}

function toIsoDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  d.setUTCFullYear(year);
  if (
    Number.isNaN(d.getTime()) ||
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Parse `YYYY-MM-DD` or legacy `DD-MM-YY` into `YYYY-MM-DD`. */
function parseDateToken(raw: string): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (iso?.[1] && iso[2] && iso[3]) {
    return toIsoDate(parseInt(iso[1], 10), parseInt(iso[2], 10), parseInt(iso[3], 10));
  }
  const legacy = /^(\d{2})-(\d{2})-(\d{2})$/.exec(raw);
  if (legacy?.[1] && legacy[2] && legacy[3]) {
    return toIsoDate(2000 + parseInt(legacy[3], 10), parseInt(legacy[2], 10), parseInt(legacy[1], 10));
  }
  return null;
}

/** Parse `start: YYYY-MM-DD` or legacy `start: DD-MM-YY` from an issue description (ignoring fenced code blocks). */
export function parseStartDate(description: string): string | null {
  if (!description) return null;
  const startRe = new RegExp(`start:\\s*(${DATE_TOKEN})`, 'i');
  let fence: FenceState | null = null;
  for (const line of description.split(/\r?\n/)) {
    const state = updateFenceState(line, fence);
    const insideFence = Boolean(fence) || state.isFenceLine;
    fence = state.next;
    if (insideFence) continue;
    const match = startRe.exec(line);
    if (match?.[1]) {
      const parsed = parseDateToken(match[1]);
      if (parsed) return parsed;
    }
  }
  return null;
}

/** Strip any `start: ...` tag line (or inline token) from an issue description (ignoring fenced code blocks). */
export function stripStartDateFromDescription(description: string): string {
  if (!description) return '';
  const lines = description.split(/\r?\n/);
  const startLineRe = new RegExp(`^[ \\t>*_~\`-]*start:\\s*${DATE_TOKEN}[ \\t*_\`~-]*$`, 'i');
  const inlineRe = new RegExp(`[ \\t]*[\`*_~]*start:\\s*${DATE_TOKEN}[\`*_~]*[ \\t]*`, 'gi');

  let fence: FenceState | null = null;
  const processed: string[] = [];
  for (const line of lines) {
    const state = updateFenceState(line, fence);
    const insideFence = Boolean(fence) || state.isFenceLine;
    fence = state.next;
    if (insideFence) {
      processed.push(line);
      continue;
    }
    if (startLineRe.test(line)) continue;
    if (!parseStartDate(line)) {
      processed.push(line);
      continue;
    }
    processed.push(
      line
        .replace(inlineRe, ' ')
        .replace(/^[ \t]+/, '')
        .replace(/[ \t]+$/, '')
        .replace(/[ \t]{2,}/g, ' '),
    );
  }

  return processed
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Parse a GanttSmart schedule comment body.
 * Returns `{ startDate, endDate }` for dated comments or `schedule: cleared` tombstones,
 * or `null` if it is not a valid schedule comment.
 */
export function parseScheduleComment(body: string): { startDate: string | null; endDate: string | null } | null {
  const text = body.replace(/\\(?=[-_*])/g, '');
  if (!SCHEDULE_HEADING_RE.test(text)) return null;
  const read = (key: string): string | null => {
    const match = new RegExp(`^[ \\t>*-]*${key}[ \\t]*:[ \\t]*(${DATE_TOKEN})[ \\t*]*$`, 'im').exec(text);
    return match?.[1] ? parseDateToken(match[1]) : null;
  };
  const startDate = read('start');
  const endDate = read('end') ?? read('due');
  if (startDate || endDate) return { startDate, endDate };
  if (SCHEDULE_CLEARED_RE.test(text)) return { startDate: null, endDate: null };
  return null;
}

export function formatScheduleComment(schedule: { startDate?: string | null; dueDate?: string | null }): string {
  const lines = ['**GanttSmart Schedule**'];
  if (schedule.startDate) lines.push(`start: ${schedule.startDate}`);
  if (schedule.dueDate) lines.push(`end: ${schedule.dueDate}`);
  if (!schedule.startDate && !schedule.dueDate) lines.push('schedule: cleared');
  return lines.join('\n');
}

function timeOf(iso: string | null | undefined): number {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? 0 : t;
}

function effectiveCommentStamp(comment: {
  editedAt?: string | null;
  updatedAt?: string | null;
  createdAt?: string | null;
}): string | null {
  if (comment.editedAt !== undefined) {
    return comment.editedAt || comment.createdAt || null;
  }
  return comment.updatedAt || comment.createdAt || null;
}

/** Parse all valid GanttSmart schedule comments among an issue's comments. */
export function parseScheduleComments(comments: ScheduleCommentNode[]): ParsedScheduleComment[] {
  const result: ParsedScheduleComment[] = [];
  for (const c of comments) {
    if (typeof c.body !== 'string') continue;
    const parsed = parseScheduleComment(c.body);
    if (!parsed) continue;
    result.push({
      id: c.id,
      startDate: parsed.startDate,
      endDate: parsed.endDate,
      createdAt: c.createdAt ?? null,
      updatedAt: c.updatedAt ?? null,
      ...(c.editedAt !== undefined ? { editedAt: c.editedAt } : {}),
      ...(c.parentId !== undefined ? { parentId: c.parentId } : {}),
      ...(c.user !== undefined ? { userId: c.user?.id ?? null } : {}),
      ...(c.children !== undefined ? { hasChildren: (c.children?.nodes?.length ?? 0) > 0 } : {}),
    });
  }
  return result;
}

/** Latest valid schedule comment (by editedAt ?? createdAt when available, else updatedAt || createdAt) among an issue's comments. */
export function pickScheduleComment(comments: ScheduleCommentNode[]): ParsedScheduleComment | null {
  let best: ParsedScheduleComment | null = null;
  for (const candidate of parseScheduleComments(comments)) {
    if (!best) {
      best = candidate;
      continue;
    }
    const bestTime = timeOf(effectiveCommentStamp(best));
    const bestCreated = timeOf(best.createdAt);
    const candTime = timeOf(effectiveCommentStamp(candidate));
    const candCreated = timeOf(candidate.createdAt);
    if (candTime > bestTime || (candTime === bestTime && candCreated >= bestCreated)) best = candidate;
  }
  return best;
}

/** Combine the schedule comment, native dueDate and legacy description tag into one schedule (see precedence above). */
export function resolveIssueSchedule(input: {
  description?: string | null;
  dueDate?: string | null;
  issueUpdatedAt?: string | null;
  comment?: ParsedScheduleComment | null;
}): ResolvedSchedule {
  const { comment } = input;
  const nativeDue = input.dueDate || null;
  const startDate = comment?.startDate ?? parseStartDate(input.description || '');

  let dueDate = nativeDue;
  if (comment?.endDate) {
    const commentStamp = effectiveCommentStamp(comment);
    const issueIsNewer =
      Boolean(commentStamp) && Boolean(input.issueUpdatedAt) && timeOf(input.issueUpdatedAt) > timeOf(commentStamp);
    if (issueIsNewer && nativeDue === null) {
      // dueDate was cleared in Linear after the schedule comment was written
      dueDate = null;
    } else if (issueIsNewer && nativeDue !== comment.endDate) {
      dueDate = nativeDue;
    } else {
      dueDate = comment.endDate;
    }
  }
  return { startDate, dueDate };
}
