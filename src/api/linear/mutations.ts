import {
  LinearRequestFailed,
  confirmMutation,
  createDebouncedPatchFlusher,
  debouncedApiCall,
  enqueueScheduleWrite,
  gql,
  isCommentMissingError,
  isCommentPermissionError,
  requireNonEmpty,
  requirePriority,
  scalarUpdate,
} from './client';
import { ISSUE_SCHEDULE_QUERY } from './queries';
import {
  formatScheduleComment,
  parseInitiativeStartDate,
  parseScheduleComments,
  parseStartDate,
  pickScheduleComment,
  resolveIssueSchedule,
  stripStartDateFromDescription,
  upsertScheduleBlockInMarkdown,
  type ScheduleCommentNode,
} from './scheduleMarkdown';
import type { DateResolution, InitiativeStatus } from '@/types';
import { compact } from '@/utils/compact';

function writeIssueDueDateMutation(issueId: string, dueDate: string | null): Promise<void> {
  const isSet = dueDate !== null;
  return confirmMutation(
    'issueUpdate',
    `mutation($id: String!${isSet ? ', $dueDate: TimelessDate!' : ''}) {
      issueUpdate(id: $id, input: { dueDate: ${isSet ? '$dueDate' : 'null'} }) {
        success
      }
    }`,
    isSet ? { id: issueId, dueDate } : { id: issueId },
    'Linear did not confirm issue due date update.',
  );
}

async function createScheduleComment(issueId: string, body: string, parentId: string | null): Promise<void> {
  const runCreate = (pid: string | null) =>
    confirmMutation(
      'commentCreate',
      `mutation($issueId: String!, $body: String!${pid ? ', $parentId: String!' : ''}) {
        commentCreate(input: { issueId: $issueId, body: $body${pid ? ', parentId: $parentId' : ''} }) {
          success
        }
      }`,
      pid ? { issueId, body, parentId: pid } : { issueId, body },
      'Linear did not confirm schedule comment creation.',
      { retryable: false },
    );

  if (parentId) {
    try {
      await runCreate(parentId);
      return;
    } catch (err) {
      if (
        !(err instanceof LinearRequestFailed) ||
        !/parent|entity not found|comment.*not found|synced|inline/i.test(err.message)
      ) {
        throw err;
      }
    }
  }
  await runCreate(null);
}

async function upsertThreadComment(
  issueId: string,
  existing: { id: string; parentId?: string | null },
  ownership: 'own' | 'other' | 'unknown',
  body: string,
): Promise<void> {
  const rootId = existing.parentId ?? existing.id;
  if (ownership === 'other') {
    await createScheduleComment(issueId, body, rootId);
    return;
  }
  try {
    await confirmMutation(
      'commentUpdate',
      `mutation($commentId: String!, $body: String!) {
        commentUpdate(id: $commentId, input: { body: $body }) {
          success
        }
      }`,
      { commentId: existing.id, body },
      'Linear did not confirm schedule comment update.',
    );
  } catch (err) {
    if (isCommentPermissionError(err)) {
      await createScheduleComment(issueId, body, rootId);
    } else if (isCommentMissingError(err)) {
      await createScheduleComment(issueId, body, existing.parentId ?? null);
    } else {
      throw err;
    }
  }
}

/**
 * Write schedule dates to the issue's GanttSmart schedule comment thread (updating the viewer's own
 * latest comment in place, or replying in the same thread via `parentId` when another user authored it).
 * The date not being changed is preserved from the existing comment, native dueDate or legacy description tag.
 * A new due date is also written to Linear's native `dueDate`, with deterministic-failure rollback.
 */
function writeIssueSchedule(
  issueId: string,
  patch: { startDate?: string | null; dueDate?: string | null },
): Promise<void> {
  return enqueueScheduleWrite(issueId, async () => {
    const data = await gql<{
      viewer?: { id?: string | null } | null;
      issue?: {
        description?: string | null;
        dueDate?: string | null;
        updatedAt?: string | null;
        comments?: { nodes?: ScheduleCommentNode[] } | null;
      } | null;
    }>(ISSUE_SCHEDULE_QUERY, { id: issueId });
    const issue = data.issue;
    if (!issue) throw new LinearRequestFailed('Linear issue not found.');

    const commentNodes = issue.comments?.nodes ?? [];
    const validComments = parseScheduleComments(commentNodes);
    const existing = pickScheduleComment(commentNodes);
    const current = resolveIssueSchedule(
      compact({
        description: issue.description,
        dueDate: issue.dueDate,
        issueUpdatedAt: issue.updatedAt,
        comment: existing,
      }),
    );

    const nextStartDate = patch.startDate !== undefined ? patch.startDate : current.startDate;
    const nextDueDate = patch.dueDate !== undefined ? patch.dueDate : current.dueDate;

    if (nextStartDate && nextDueDate && nextStartDate > nextDueDate) {
      throw new Error('Start date cannot be after due date.');
    }

    const rollbackDueDate = current.dueDate;
    const rollbackDescription = issue.description ?? null;
    let dueDateWritten = false;
    let descriptionWritten = false;

    // Write the native dueDate before the comment so the comment is never older than the issue.
    if (patch.dueDate !== undefined) {
      await writeIssueDueDateMutation(issueId, patch.dueDate);
      dueDateWritten = true;
    }

    try {
      // When clearing start date, strip any legacy start: ... tag from description so it cannot resurrect.
      if (patch.startDate === null && issue.description && parseStartDate(issue.description)) {
        const description = stripStartDateFromDescription(issue.description);
        await scalarUpdate('issueUpdate', issueId, 'description', 'String!', description, 'issue description update');
        descriptionWritten = true;
      }

      const viewerId = data.viewer?.id ?? null;
      const ownership: 'own' | 'other' | 'unknown' =
        !existing || !viewerId || !('userId' in existing) ? 'unknown' : existing.userId === viewerId ? 'own' : 'other';

      if (nextStartDate || nextDueDate) {
        if (existing) {
          if (existing.startDate === nextStartDate && existing.endDate === nextDueDate) {
            return;
          }
          await upsertThreadComment(
            issueId,
            existing,
            ownership,
            formatScheduleComment({ startDate: nextStartDate, dueDate: nextDueDate }),
          );
        } else if (nextStartDate || patch.dueDate) {
          await createScheduleComment(
            issueId,
            formatScheduleComment({ startDate: nextStartDate, dueDate: nextDueDate }),
            null,
          );
        }
      } else if (existing && (existing.startDate !== null || existing.endDate !== null)) {
        const canDeleteSingle =
          validComments.length === 1 && !existing.parentId && !existing.hasChildren && ownership !== 'other';
        if (canDeleteSingle) {
          try {
            await confirmMutation(
              'commentDelete',
              `mutation($id: String!) {
                commentDelete(id: $id) {
                  success
                }
              }`,
              { id: existing.id },
              'Linear did not confirm schedule comment deletion.',
            );
            return;
          } catch (err) {
            if (isCommentMissingError(err)) return;
            if (!isCommentPermissionError(err)) throw err;
          }
        }
        await upsertThreadComment(
          issueId,
          existing,
          canDeleteSingle ? 'other' : ownership,
          formatScheduleComment({ startDate: null, dueDate: null }),
        );
      }
    } catch (err) {
      if (err instanceof LinearRequestFailed) {
        if (dueDateWritten) {
          await writeIssueDueDateMutation(issueId, rollbackDueDate).catch(() => {});
        }
        if (descriptionWritten) {
          await scalarUpdate(
            'issueUpdate',
            issueId,
            'description',
            'String!',
            rollbackDescription ?? '',
            'issue description rollback',
          ).catch(() => {});
        }
      }
      throw err;
    }
  });
}

export function writeIssueScheduleImmediate(
  issueId: string,
  patch: { startDate?: string | null; dueDate?: string | null },
): Promise<void> {
  return writeIssueSchedule(issueId, patch);
}

export async function updateIssueDueDate(issueId: string, dueDate: string | null): Promise<void> {
  await debouncedApiCall(`due-${issueId}`, () => writeIssueSchedule(issueId, { dueDate }));
}

export async function updateIssueStartDate(issueId: string, startDate: string | null): Promise<void> {
  await debouncedApiCall(`start-${issueId}`, () => writeIssueSchedule(issueId, { startDate }));
}

export async function updateIssueSchedule(
  issueId: string,
  patch: { startDate?: string | null; dueDate?: string | null },
): Promise<void> {
  await debouncedApiCall(`schedule-${issueId}`, () => writeIssueSchedule(issueId, patch));
}

/** Move a project milestone's target date (or pass null to clear it). Debounced — driven by dragging on the chart. */
export async function updateMilestoneTargetDate(milestoneId: string, targetDate: string | null): Promise<void> {
  await debouncedApiCall(`milestone-${milestoneId}`, () =>
    scalarUpdate(
      'projectMilestoneUpdate',
      milestoneId,
      'targetDate',
      'TimelessDate',
      targetDate,
      'milestone target date update',
    ),
  );
}

export async function updateIssueState(issueId: string, stateId: string): Promise<void> {
  await scalarUpdate('issueUpdate', issueId, 'stateId', 'String!', stateId, 'issue status update');
}

export async function updateIssueAssignee(issueId: string, assigneeId: string | null): Promise<void> {
  await scalarUpdate('issueUpdate', issueId, 'assigneeId', 'String', assigneeId, 'issue assignee update');
}

export async function updateIssueTitle(issueId: string, title: string): Promise<void> {
  await scalarUpdate(
    'issueUpdate',
    issueId,
    'title',
    'String!',
    requireNonEmpty(title, 'Issue title'),
    'issue title update',
  );
}

export async function updateIssuePriority(issueId: string, priority: number): Promise<void> {
  await scalarUpdate('issueUpdate', issueId, 'priority', 'Int!', requirePriority(priority), 'issue priority update');
}

export async function updateIssueMilestone(issueId: string, milestoneId: string | null): Promise<void> {
  await scalarUpdate('issueUpdate', issueId, 'projectMilestoneId', 'String', milestoneId, 'issue milestone update');
}

// ---- Project & Initiative Mutations ----

export interface ProjectSchedulePatch {
  startDate?: string | null;
  startDateResolution?: DateResolution | null;
  targetDate?: string | null;
  targetDateResolution?: DateResolution | null;
}

export const PROJECT_SCHEDULE_QUERY = `query ProjectSchedule($id: String!) {
  project(id: $id) {
    startDate
    targetDate
  }
}`;

function writeProjectSchedule(projectId: string, patch: ProjectSchedulePatch): Promise<void> {
  return enqueueScheduleWrite(`project:${projectId}`, async () => {
    if (patch.startDate && patch.targetDate && patch.startDate > patch.targetDate) {
      throw new Error('Start date cannot be after target date.');
    }

    const needsExistingDates =
      (patch.startDate !== undefined) !== (patch.targetDate !== undefined) &&
      Boolean(patch.startDate || patch.targetDate);
    if (needsExistingDates) {
      const currentData = await gql<{ project?: { startDate?: string | null; targetDate?: string | null } | null }>(
        PROJECT_SCHEDULE_QUERY,
        { id: projectId },
      );
      const project = currentData.project;
      if (project) {
        const nextStart = patch.startDate !== undefined ? patch.startDate : (project.startDate ?? null);
        const nextTarget = patch.targetDate !== undefined ? patch.targetDate : (project.targetDate ?? null);
        if (nextStart && nextTarget && nextStart > nextTarget) {
          throw new Error('Start date cannot be after target date.');
        }
      }
    }

    const input: Record<string, unknown> = {};
    if (patch.startDate !== undefined) {
      input['startDate'] = patch.startDate;
      input['startDateResolution'] = patch.startDateResolution !== undefined ? patch.startDateResolution : null;
    }
    if (patch.targetDate !== undefined) {
      input['targetDate'] = patch.targetDate;
      input['targetDateResolution'] = patch.targetDateResolution !== undefined ? patch.targetDateResolution : null;
    }
    if (Object.keys(input).length === 0) return;
    await confirmMutation(
      'projectUpdate',
      `mutation($id: String!, $input: ProjectUpdateInput!) {
        projectUpdate(id: $id, input: $input) {
          success
        }
      }`,
      { id: projectId, input },
      'Linear did not confirm project schedule update.',
    );
  });
}

function mergeProjectSchedulePatch(
  prev: ProjectSchedulePatch | undefined,
  next: ProjectSchedulePatch,
): ProjectSchedulePatch {
  const merged: ProjectSchedulePatch = { ...prev, ...next };
  if (next.startDate !== undefined && !('startDateResolution' in next)) {
    delete merged.startDateResolution;
  }
  if (next.targetDate !== undefined && !('targetDateResolution' in next)) {
    delete merged.targetDateResolution;
  }
  return merged;
}

export const updateProjectSchedule = createDebouncedPatchFlusher<ProjectSchedulePatch>(
  'project',
  mergeProjectSchedulePatch,
  writeProjectSchedule,
);

export async function updateProjectTitle(projectId: string, name: string): Promise<void> {
  await scalarUpdate(
    'projectUpdate',
    projectId,
    'name',
    'String!',
    requireNonEmpty(name, 'Project name'),
    'project name update',
  );
}

export async function updateProjectLead(projectId: string, leadId: string | null): Promise<void> {
  await scalarUpdate('projectUpdate', projectId, 'leadId', 'String', leadId, 'project lead update');
}

export async function updateProjectStatus(projectId: string, statusId: string): Promise<void> {
  await scalarUpdate(
    'projectUpdate',
    projectId,
    'statusId',
    'String!',
    requireNonEmpty(statusId, 'Project status ID'),
    'project status update',
  );
}

export async function updateProjectPriority(projectId: string, priority: number): Promise<void> {
  await scalarUpdate(
    'projectUpdate',
    projectId,
    'priority',
    'Int!',
    requirePriority(priority),
    'project priority update',
  );
}

export interface InitiativeSchedulePatch {
  startDate?: string | null;
  targetDate?: string | null;
  targetDateResolution?: DateResolution | null;
}

export const INITIATIVE_SCHEDULE_QUERY = `query InitiativeSchedule($id: String!) {
  initiative(id: $id) {
    content
    description
    targetDate
  }
}`;

function writeInitiativeSchedule(initiativeId: string, patch: InitiativeSchedulePatch): Promise<void> {
  return enqueueScheduleWrite(`initiative:${initiativeId}`, async () => {
    const currentData = await gql<{
      initiative?: {
        content?: string | null;
        description?: string | null;
        targetDate?: string | null;
      } | null;
    }>(INITIATIVE_SCHEDULE_QUERY, { id: initiativeId });
    const initiative = currentData.initiative;
    if (!initiative) throw new LinearRequestFailed('Linear initiative not found.');

    const currentStart = parseInitiativeStartDate(initiative.content, initiative.description);
    const currentTarget = initiative.targetDate ?? null;
    const nextStart = patch.startDate !== undefined ? patch.startDate : currentStart;
    const nextTarget = patch.targetDate !== undefined ? patch.targetDate : currentTarget;

    if (nextStart && nextTarget && nextStart > nextTarget) {
      throw new Error('Start date cannot be after target date.');
    }

    const input: Record<string, unknown> = {};
    if (patch.targetDate !== undefined) {
      input['targetDate'] = patch.targetDate;
      input['targetDateResolution'] = patch.targetDateResolution !== undefined ? patch.targetDateResolution : null;
    }

    if (patch.startDate !== undefined) {
      const nextContent = upsertScheduleBlockInMarkdown(initiative.content, patch.startDate);
      if (nextContent !== null) {
        input['content'] = nextContent;
      }
      if (patch.startDate === null && initiative.description && parseStartDate(initiative.description)) {
        input['description'] = stripStartDateFromDescription(initiative.description);
      }
    }

    if (Object.keys(input).length === 0) return;

    await confirmMutation(
      'initiativeUpdate',
      `mutation($id: String!, $input: InitiativeUpdateInput!) {
        initiativeUpdate(id: $id, input: $input) {
          success
        }
      }`,
      { id: initiativeId, input },
      'Linear did not confirm initiative schedule update.',
    );
  });
}

function mergeInitiativeSchedulePatch(
  prev: InitiativeSchedulePatch | undefined,
  next: InitiativeSchedulePatch,
): InitiativeSchedulePatch {
  const merged: InitiativeSchedulePatch = { ...prev, ...next };
  if (next.targetDate !== undefined && !('targetDateResolution' in next)) {
    delete merged.targetDateResolution;
  }
  return merged;
}

export const updateInitiativeSchedule = createDebouncedPatchFlusher<InitiativeSchedulePatch>(
  'initiative',
  mergeInitiativeSchedulePatch,
  writeInitiativeSchedule,
);

export async function updateInitiativeTitle(initiativeId: string, name: string): Promise<void> {
  await scalarUpdate(
    'initiativeUpdate',
    initiativeId,
    'name',
    'String!',
    requireNonEmpty(name, 'Initiative name'),
    'initiative name update',
  );
}

export async function updateInitiativeOwner(initiativeId: string, ownerId: string | null): Promise<void> {
  await scalarUpdate('initiativeUpdate', initiativeId, 'ownerId', 'String', ownerId, 'initiative owner update');
}

export async function updateInitiativeStatus(initiativeId: string, status: InitiativeStatus): Promise<void> {
  await scalarUpdate(
    'initiativeUpdate',
    initiativeId,
    'status',
    'InitiativeStatus!',
    status,
    'initiative status update',
  );
}

export async function updateInitiativePriority(initiativeId: string, priority: number): Promise<void> {
  await scalarUpdate(
    'initiativeUpdate',
    initiativeId,
    'priority',
    'Int!',
    requirePriority(priority),
    'initiative priority update',
  );
}

export async function createIssueRelation(issueId: string, relatedIssueId: string): Promise<void> {
  await confirmMutation(
    'issueRelationCreate',
    `mutation($issueId: String!, $relatedIssueId: String!) {
      issueRelationCreate(input: { issueId: $issueId, relatedIssueId: $relatedIssueId, type: blocks }) {
        success
      }
    }`,
    { issueId, relatedIssueId },
    'Linear did not confirm issue relation creation.',
    { retryable: false },
  );
}

const REMOVE_RELATION_PAGE_SIZE = 50;
const REMOVE_RELATION_MAX_PAGES = 20;

export async function removeIssueRelation(issueId: string, relatedIssueId: string): Promise<void> {
  interface RelationRow {
    id?: string | null;
    type?: string | null;
    relatedIssue?: { id?: string | null } | null;
  }
  interface RelationConn {
    nodes?: Array<RelationRow | null>;
    pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
  }

  let relationId: string | null = null;
  let after: string | null = null;

  for (let page = 0; page < REMOVE_RELATION_MAX_PAGES; page++) {
    const data: { issue?: { relations?: RelationConn | null } | null } = await gql(
      `query($id: String!, $after: String) {
        issue(id: $id) {
          relations(first: ${REMOVE_RELATION_PAGE_SIZE}, after: $after) {
            nodes {
              id
              type
              relatedIssue { id }
            }
            pageInfo { hasNextPage endCursor }
          }
        }
      }`,
      { id: issueId, after },
    );

    const issue = data.issue;
    if (!issue?.relations) return;

    const match = (issue.relations.nodes ?? []).find(
      (r) => r?.type?.toLowerCase() === 'blocks' && r.relatedIssue?.id === relatedIssueId,
    );
    if (match?.id) {
      relationId = match.id;
      break;
    }

    const next = issue.relations.pageInfo?.endCursor;
    if (!issue.relations.pageInfo?.hasNextPage || !next) break;
    after = next;
  }

  if (!relationId) return;

  await confirmMutation(
    'issueRelationDelete',
    `mutation($id: String!) {
      issueRelationDelete(id: $id) { success }
    }`,
    { id: relationId },
    'Linear did not confirm issue relation deletion.',
  );
}
