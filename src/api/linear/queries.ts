import {
  LinearRequestFailed,
  PROJECTS_MAX_PAGES,
  getOrLoadAssignableUsers,
  gql,
  paginateCursor,
  paginateFrom,
  type PageConnection,
} from './client';
import {
  SCHEDULE_COMMENTS_FIELDS,
  SCHEDULE_COMMENTS_WITH_AUTHOR_FIELDS,
  SCHEDULE_COMMENT_BATCH_SIZE,
  parseInitiativeStartDate,
  pickScheduleComment,
  resolveIssueSchedule,
  type ParsedScheduleComment,
  type ResolvedSchedule,
  type ScheduleCommentNode,
} from './scheduleMarkdown';
import {
  PRIORITY_MAP,
  type AssignableUser,
  type DateResolution,
  type InitiativeHealth,
  type InitiativeNode,
  type InitiativeStatus,
  type IssueCycle,
  type IssueLabel,
  type IssueSubIssue,
  type Milestone,
  type Project,
  type ProjectAnchor,
  type ProjectNode,
  type ProjectRelationNode,
  type ProjectStatus,
  type ProjectSummary,
  type ProjectTeamInfo,
  type Task,
  type WorkflowState,
} from '@/types';
import { compact } from '@/utils/compact';
import { isIgnoredIssueState, type IssueStateLike } from '@/utils/issues';
import { normalizeInitiativeStatusType, normalizeProjectStatusType } from '@/utils/scheduleState';
import { sortTasks } from '@/utils/tasks';

function localTodayIso(): string {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
}

export async function fetchViewer(): Promise<{ id: string; name: string }> {
  const data = await gql<{ viewer?: { id: string; name: string } | null }>('{ viewer { id name } }');
  const viewer = data.viewer;
  if (!viewer) throw new LinearRequestFailed('Invalid API key');
  return viewer;
}

const PROJECTS_PAGE_SIZE = 250;

export async function fetchProjects(): Promise<Project[]> {
  const byId = new Map<string, Project>();
  await paginateCursor<Project>(
    PROJECTS_MAX_PAGES,
    async (after) => {
      const data = await gql<{ projects?: PageConnection<Project> }>(
        `query Projects($after: String) {
          projects(first: ${PROJECTS_PAGE_SIZE}, after: $after) {
            nodes { id name }
            pageInfo { hasNextPage endCursor }
          }
        }`,
        { after },
      );
      return data.projects;
    },
    (project) => {
      if (project.id && !byId.has(project.id)) byId.set(project.id, project);
    },
  );
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const DIRECTORY_PAGE_SIZE = 100;
const DIRECTORY_MAX_PAGES = 20;

function normalizeDateResolution(raw: unknown): DateResolution | null {
  if (raw === 'month' || raw === 'quarter' || raw === 'halfYear' || raw === 'year') return raw;
  return null;
}

function normalizeInitiativeHealth(raw: unknown): InitiativeHealth | null {
  if (raw === 'onTrack' || raw === 'atRisk' || raw === 'offTrack') return raw;
  return null;
}

function normalizeInitiativeStatus(raw: unknown): InitiativeStatus {
  if (raw === 'Proposed' || raw === 'Planned' || raw === 'Active' || raw === 'Completed' || raw === 'Canceled') {
    return raw;
  }
  return 'Planned';
}

interface RawInitiativeNode {
  id: string;
  slugId?: string | null;
  name: string;
  description?: string | null;
  content?: string | null;
  url?: string | null;
  status?: string | null;
  health?: string | null;
  priority?: number | null;
  targetDate?: string | null;
  targetDateResolution?: string | null;
  completedAt?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  archivedAt?: string | null;
  parentInitiative?: { id?: string | null } | null;
  owner?: { id?: string | null; name?: string | null } | null;
}

/**
 * Fetch workspace Initiatives using flat scalar pagination (no nested projects/subInitiatives)
 * so queries stay far below Linear's 10,000 complexity limit.
 */
export async function fetchInitiatives(): Promise<InitiativeNode[]> {
  const byId = new Map<string, InitiativeNode>();
  await paginateCursor<RawInitiativeNode>(
    DIRECTORY_MAX_PAGES,
    async (after) => {
      const data = await gql<{ initiatives?: PageConnection<RawInitiativeNode> }>(
        `query InitiativesDirectory($after: String) { initiatives(first: ${DIRECTORY_PAGE_SIZE}, after: $after) { nodes { id slugId name description content url status health priority targetDate targetDateResolution completedAt createdAt updatedAt archivedAt parentInitiative { id } owner { id name } } pageInfo { hasNextPage endCursor } } }`,
        { after },
      );
      return data.initiatives;
    },
    (node) => {
      if (!node.id || node.archivedAt) return;
      const status = normalizeInitiativeStatus(node.status);
      if (status === 'Canceled' || byId.has(node.id)) return;
      const priorityVal = typeof node.priority === 'number' ? node.priority : 0;
      const content = node.content || '';
      const description = node.description || '';
      byId.set(node.id, {
        id: node.id,
        slugId: node.slugId ?? null,
        name: node.name,
        description,
        content,
        url: node.url || '',
        status,
        statusType: normalizeInitiativeStatusType(status),
        health: normalizeInitiativeHealth(node.health),
        priorityVal,
        priority: PRIORITY_MAP[priorityVal] || 'None',
        ownerName: node.owner?.name || 'Unassigned',
        ownerId: node.owner?.id ?? null,
        startDate: parseInitiativeStartDate(content, description),
        targetDate: node.targetDate ?? null,
        targetDateResolution: normalizeDateResolution(node.targetDateResolution),
        parentInitiativeId: node.parentInitiative?.id ?? null,
        ...(node.completedAt ? { completedAt: node.completedAt } : {}),
        ...(node.createdAt ? { createdAt: node.createdAt } : {}),
        ...(node.updatedAt ? { updatedAt: node.updatedAt } : {}),
      });
    },
  );
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

interface RawProjectDirectoryNode {
  id: string;
  slugId?: string | null;
  name: string;
  description?: string | null;
  url?: string | null;
  startDate?: string | null;
  startDateResolution?: string | null;
  targetDate?: string | null;
  targetDateResolution?: string | null;
  priority?: number | null;
  completedAt?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  canceledAt?: string | null;
  archivedAt?: string | null;
  status?: { id?: string | null; name?: string | null; type?: string | null } | null;
  lead?: { id?: string | null; name?: string | null } | null;
  teams?: { nodes?: Array<{ id?: string | null; name?: string | null; key?: string | null }> } | null;
  initiatives?: { nodes?: Array<{ id?: string | null }> } | null;
}

/**
 * Fetch workspace Projects with dates, status, lead, and linked initiative IDs using flat pagination
 * (milestones are loaded separately in 25-project batches via `fetchProjectMilestonesBatch`).
 */
export async function fetchProjectDirectory(): Promise<ProjectNode[]> {
  const byId = new Map<string, ProjectNode>();
  await paginateCursor<RawProjectDirectoryNode>(
    DIRECTORY_MAX_PAGES,
    async (after) => {
      const data = await gql<{ projects?: PageConnection<RawProjectDirectoryNode> }>(
        `query ProjectDirectory($after: String) { projects(first: ${DIRECTORY_PAGE_SIZE}, after: $after) { nodes { id slugId name description url startDate startDateResolution targetDate targetDateResolution priority completedAt createdAt updatedAt canceledAt archivedAt status { id name type } lead { id name } teams(first: 10) { nodes { id name key } } initiatives(first: 20) { nodes { id } } } pageInfo { hasNextPage endCursor } } }`,
        { after },
      );
      return data.projects;
    },
    (node) => {
      if (!node.id || node.archivedAt) return;
      if (isIgnoredIssueState(node.status, node.canceledAt) || byId.has(node.id)) return;
      const priorityVal = typeof node.priority === 'number' ? node.priority : 0;
      const initiativeIds = (node.initiatives?.nodes ?? [])
        .map((i) => i.id)
        .filter((id): id is string => typeof id === 'string' && id.length > 0);
      const teams: ProjectTeamInfo[] = [];
      for (const t of node.teams?.nodes ?? []) {
        if (t.id && t.name) {
          teams.push(compact({ id: t.id, name: t.name, key: t.key ?? undefined }));
        }
      }
      byId.set(node.id, {
        id: node.id,
        slugId: node.slugId ?? null,
        name: node.name,
        description: node.description || '',
        url: node.url || '',
        startDate: node.startDate ?? null,
        startDateResolution: normalizeDateResolution(node.startDateResolution),
        targetDate: node.targetDate ?? null,
        targetDateResolution: normalizeDateResolution(node.targetDateResolution),
        status: node.status?.name || 'Planned',
        statusId: node.status?.id || '',
        statusType: normalizeProjectStatusType(node.status?.type),
        priorityVal,
        priority: PRIORITY_MAP[priorityVal] || 'None',
        leadName: node.lead?.name || 'Unassigned',
        leadId: node.lead?.id ?? null,
        initiativeIds,
        ...(teams.length > 0 ? { teams } : {}),
        milestones: [],
        ...(node.completedAt ? { completedAt: node.completedAt } : {}),
        ...(node.createdAt ? { createdAt: node.createdAt } : {}),
        ...(node.updatedAt ? { updatedAt: node.updatedAt } : {}),
      });
    },
  );
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export async function fetchProjectStatuses(): Promise<ProjectStatus[]> {
  const data = await gql<{ projectStatuses?: { nodes?: ProjectStatus[] } }>(
    `query ProjectStatuses { projectStatuses(first: 100) { nodes { id name type position color } } }`,
  );
  const nodes = data.projectStatuses?.nodes ?? [];
  return [...nodes].sort((a, b) => a.position - b.position);
}

const PROJECT_RELATIONS_PAGE_SIZE = 250;

export const PROJECT_RELATIONS_QUERY = `query ProjectRelations($after: String) { projectRelations(first: ${PROJECT_RELATIONS_PAGE_SIZE}, after: $after) { nodes { id type archivedAt anchorType relatedAnchorType project { id } relatedProject { id } projectMilestone { id } relatedProjectMilestone { id } } pageInfo { hasNextPage endCursor } } }`;

interface RawProjectRelationNode {
  id?: string | null;
  type?: string | null;
  archivedAt?: string | null;
  anchorType?: string | null;
  relatedAnchorType?: string | null;
  project?: { id?: string | null } | null;
  relatedProject?: { id?: string | null } | null;
  projectMilestone?: { id?: string | null } | null;
  relatedProjectMilestone?: { id?: string | null } | null;
}

function normalizeProjectAnchor(raw: unknown): ProjectAnchor | null {
  if (raw === 'start' || raw === 'end' || raw === 'milestone') return raw;
  return null;
}

/**
 * Fetch workspace ProjectRelations using flat scalar/reference pagination so queries stay
 * far below Linear's 10,000 complexity limit.
 */
export async function fetchProjectRelations(): Promise<ProjectRelationNode[]> {
  const byId = new Map<string, ProjectRelationNode>();
  await paginateCursor<RawProjectRelationNode>(
    PROJECTS_MAX_PAGES,
    async (after) => {
      const data = await gql<{ projectRelations?: PageConnection<RawProjectRelationNode> }>(PROJECT_RELATIONS_QUERY, {
        after,
      });
      return data.projectRelations;
    },
    (node) => {
      if (!node.id || node.archivedAt || byId.has(node.id)) return;
      if (node.type && node.type.toLowerCase() !== 'dependency') return;
      const projectId = node.project?.id;
      const relatedProjectId = node.relatedProject?.id;
      if (!projectId || !relatedProjectId) return;
      const anchorType = normalizeProjectAnchor(node.anchorType);
      const relatedAnchorType = normalizeProjectAnchor(node.relatedAnchorType);
      if (!anchorType || !relatedAnchorType) return;
      byId.set(node.id, {
        id: node.id,
        projectId,
        relatedProjectId,
        anchorType,
        relatedAnchorType,
        projectMilestoneId: node.projectMilestone?.id || null,
        relatedProjectMilestoneId: node.relatedProjectMilestone?.id || null,
      });
    },
  );
  return [...byId.values()];
}

export const SCHEDULE_COMMENTS_QUERY = `query ScheduleComments($ids: [ID!]!) { issues(first: ${SCHEDULE_COMMENT_BATCH_SIZE}, filter: { id: { in: $ids } }) { nodes { id updatedAt ${SCHEDULE_COMMENTS_FIELDS} } } }`;

export const ISSUE_SCHEDULE_QUERY = `query IssueSchedule($id: String!) { viewer { id } issue(id: $id) { description dueDate updatedAt ${SCHEDULE_COMMENTS_WITH_AUTHOR_FIELDS} } }`;

interface IssueScheduleSource {
  comment: ParsedScheduleComment | null;
  issueUpdatedAt: string | null;
}

/** Fetch schedule comments in small batches so each request stays far below Linear's 10,000 complexity limit. */
async function fetchScheduleSources(
  issueIds: string[],
  onFailure?: () => void,
): Promise<Map<string, IssueScheduleSource>> {
  const sources = new Map<string, IssueScheduleSource>();
  const batches: string[][] = [];
  for (let i = 0; i < issueIds.length; i += SCHEDULE_COMMENT_BATCH_SIZE) {
    batches.push(issueIds.slice(i, i + SCHEDULE_COMMENT_BATCH_SIZE));
  }
  const outcomes = await Promise.all(
    batches.map(async (ids) => {
      try {
        const data = await gql<{
          issues?: {
            nodes?: Array<{
              id: string;
              updatedAt?: string | null;
              comments?: { nodes?: ScheduleCommentNode[] } | null;
            }>;
          };
        }>(SCHEDULE_COMMENTS_QUERY, { ids });
        const nodes = data.issues?.nodes ?? [];
        for (const node of nodes) {
          sources.set(node.id, {
            comment: pickScheduleComment(node.comments?.nodes ?? []),
            issueUpdatedAt: node.updatedAt ?? null,
          });
        }
        return true;
      } catch {
        console.warn('Failed to fetch schedule comments — falling back to descriptions and due dates');
        return false;
      }
    }),
  );
  if (outcomes.includes(false)) onFailure?.();
  return sources;
}

const EXTERNAL_PROJECT_BATCH_SIZE = 25;

const MILESTONE_FIELDS = 'id name description targetDate sortOrder createdAt updatedAt';

export const EXTERNAL_PROJECT_MILESTONES_QUERY = `query ExternalProjectMilestones($ids: [ID!]!) { projects(first: ${EXTERNAL_PROJECT_BATCH_SIZE}, filter: { id: { in: $ids } }) { nodes { id startDate targetDate projectMilestones(first: 100) { nodes {${MILESTONE_FIELDS}} } } } }`;

interface MilestoneNode {
  id: string;
  name: string;
  description?: string | null;
  targetDate: string | null;
  sortOrder?: number | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

function mapMilestones(nodes: MilestoneNode[] | null | undefined): Milestone[] {
  return (nodes || [])
    .map(
      (m): Milestone => ({
        id: m.id,
        name: m.name,
        targetDate: m.targetDate,
        ...(m.description ? { description: m.description } : {}),
        ...(m.sortOrder !== undefined && m.sortOrder !== null ? { sortOrder: m.sortOrder } : {}),
        ...(m.createdAt ? { createdAt: m.createdAt } : {}),
        ...(m.updatedAt ? { updatedAt: m.updatedAt } : {}),
      }),
    )
    .sort((a, b) => {
      // Chronological where possible; undated milestones last, then by sortOrder
      if (a.targetDate && b.targetDate) return a.targetDate.localeCompare(b.targetDate);
      if (a.targetDate) return -1;
      if (b.targetDate) return 1;
      return (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    });
}

async function fetchExternalProjectMilestones(
  projectIds: string[],
  options: { throwOnError?: boolean; onFailure?: () => void } = {},
): Promise<Map<string, { startDate: string | null; targetDate: string | null; milestones: Milestone[] }>> {
  const result = new Map<string, { startDate: string | null; targetDate: string | null; milestones: Milestone[] }>();
  if (projectIds.length === 0) return result;

  const batches: string[][] = [];
  for (let i = 0; i < projectIds.length; i += EXTERNAL_PROJECT_BATCH_SIZE) {
    batches.push(projectIds.slice(i, i + EXTERNAL_PROJECT_BATCH_SIZE));
  }

  const outcomes = await Promise.all(
    batches.map(async (ids) => {
      try {
        const data = await gql<{
          projects?: {
            nodes?: Array<{
              id: string;
              startDate?: string | null;
              targetDate?: string | null;
              projectMilestones?: { nodes?: MilestoneNode[] } | null;
            } | null>;
          };
        }>(EXTERNAL_PROJECT_MILESTONES_QUERY, { ids });
        const nodes = data.projects?.nodes ?? [];
        for (const node of nodes) {
          if (!node?.id) continue;
          result.set(node.id, {
            startDate: node.startDate ?? null,
            targetDate: node.targetDate ?? null,
            milestones: mapMilestones(node.projectMilestones?.nodes),
          });
        }
        return true;
      } catch (e) {
        if (options.throwOnError) throw e;
        console.warn('Failed to fetch external project milestones — continuing without them');
        return false;
      }
    }),
  );

  if (outcomes.includes(false)) options.onFailure?.();
  return result;
}

/** Batch-fetch milestones for any list of project IDs (25 projects per request). */
export function fetchProjectMilestonesBatch(
  projectIds: string[],
): Promise<Map<string, { startDate: string | null; targetDate: string | null; milestones: Milestone[] }>> {
  return fetchExternalProjectMilestones(projectIds, { throwOnError: true });
}

const PROJECT_ISSUE_FIELDS =
  'id identifier title description dueDate url priority estimate state { name type } createdAt updatedAt completedAt canceledAt assignee { id name } team { id name key } cycle { id name number startsAt endsAt } projectMilestone { id name targetDate } parent { identifier title }';

const PROJECT_ISSUES_MAX_PAGES = 20;
export const ISSUE_DETAILS_BATCH_SIZE = 25;
const ISSUE_DETAILS_CHILD_PAGE_SIZE = 25;
const ISSUE_DETAILS_MAX_PAGES = 20;

const RELATED_ISSUE_FIELDS =
  'id identifier title description dueDate url priority estimate createdAt updatedAt completedAt canceledAt state { name type } assignee { id name } team { id } projectMilestone { id } project { id name startDate targetDate }';

const ISSUE_CHILD_FIELDS = 'id identifier title completedAt canceledAt state { name type }';

interface IssueScalarSource {
  id: string;
  identifier: string;
  title: string;
  description?: string | null;
  url?: string | null;
  priority?: number | null;
  estimate?: number | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  completedAt?: string | null;
  state?: IssueStateLike | null;
  assignee?: { id?: string; name?: string | null } | null;
  team?: { id?: string; name?: string | null; key?: string | null } | null;
  cycle?: {
    id?: string | null;
    name?: string | null;
    number?: number | null;
    startsAt?: string | null;
    endsAt?: string | null;
  } | null;
  projectMilestone?: { id?: string; name?: string | null; targetDate?: string | null } | null;
}

function mapIssueScalars(
  node: IssueScalarSource,
  schedule: { startDate: string | null; due: string; isDueImplicit: boolean },
) {
  const priorityVal = typeof node.priority === 'number' ? node.priority : 0;
  const cycle: IssueCycle | undefined =
    node.cycle?.id && typeof node.cycle.number === 'number'
      ? compact({
          id: node.cycle.id,
          name: node.cycle.name ?? undefined,
          number: node.cycle.number,
          startsAt: node.cycle.startsAt ?? undefined,
          endsAt: node.cycle.endsAt ?? undefined,
        })
      : undefined;
  return {
    id: node.identifier,
    uuid: node.id,
    title: node.title,
    description: node.description || '',
    due: schedule.due,
    startDate: schedule.startDate,
    url: node.url || '',
    priorityVal,
    priority: PRIORITY_MAP[priorityVal] || 'None',
    status: node.state?.name || '',
    statusType: node.state?.type || '',
    assignee: node.assignee?.name || 'Unassigned',
    assigneeId: node.assignee?.id ?? null,
    teamId: node.team?.id || '',
    ...(node.team?.name ? { teamName: node.team.name } : {}),
    ...(node.team?.key ? { teamKey: node.team.key } : {}),
    ...(typeof node.estimate === 'number' ? { estimate: node.estimate } : {}),
    ...(node.createdAt ? { createdAt: node.createdAt } : {}),
    ...(node.updatedAt ? { updatedAt: node.updatedAt } : {}),
    ...(cycle ? { cycle } : {}),
    ...(node.completedAt ? { completedAt: node.completedAt } : {}),
    ...(schedule.isDueImplicit ? { isDueImplicit: true } : {}),
    milestoneId: node.projectMilestone?.id ?? null,
    ...(node.projectMilestone?.name ? { milestoneName: node.projectMilestone.name } : {}),
    ...(node.projectMilestone?.targetDate ? { milestoneTargetDate: node.projectMilestone.targetDate } : {}),
  };
}

export async function fetchIssues(
  projectId: string,
  options?: { onWarning?: (message: string) => void },
): Promise<{
  projectName: string;
  projectStartDate?: string | null;
  projectTargetDate?: string | null;
  tasks: Task[];
  unscheduledTasks: Task[];
  externalTasks: Task[];
  externalUnscheduledTasks: Task[];
  milestones: Milestone[];
  externalProjects: ProjectSummary[];
  warnings: string[];
}> {
  const data = await gql(
    `query($id: String!) { project(id: $id) { name startDate targetDate projectMilestones(first: 100) { nodes {${MILESTONE_FIELDS}} } issues(first: 250, filter: { completedAt: { null: true }, canceledAt: { null: true } }) { nodes {${PROJECT_ISSUE_FIELDS}} pageInfo { hasNextPage endCursor } } doneIssues: issues(first: 100, filter: { completedAt: { null: false }, canceledAt: { null: true } }) { nodes {${PROJECT_ISSUE_FIELDS}} pageInfo { hasNextPage endCursor } } } }`,
    { id: projectId },
  );

  interface IssueNode {
    id: string;
    identifier: string;
    title: string;
    description: string | null;
    dueDate: string | null;
    url: string;
    priority: number;
    estimate?: number | null;
    state: { name: string; type: string } | null;
    createdAt: string;
    updatedAt?: string | null;
    completedAt: string | null;
    canceledAt?: string | null;
    assignee: { id?: string; name: string } | null;
    team: { id: string; name?: string | null; key?: string | null } | null;
    cycle?: {
      id?: string | null;
      name?: string | null;
      number?: number | null;
      startsAt?: string | null;
      endsAt?: string | null;
    } | null;
    projectMilestone: { id: string; name?: string | null; targetDate?: string | null } | null;
    parent?: { identifier: string; title?: string | null } | null;
  }

  type IssuePageConnection = PageConnection<IssueNode>;

  interface ProjectFetchPayload {
    name: string;
    startDate: string | null;
    targetDate: string | null;
    projectMilestones?: { nodes: MilestoneNode[] } | null;
    issues: IssuePageConnection;
    doneIssues: IssuePageConnection;
  }

  const typedData = data as { project?: ProjectFetchPayload | null };
  const project = typedData.project;
  if (!project) throw new LinearRequestFailed('Project not found');

  async function collectAllIssuePages(
    initial: IssuePageConnection | undefined,
    completedNull: boolean,
  ): Promise<IssueNode[]> {
    const collected = new Map<string, IssueNode>();
    await paginateFrom<IssueNode>(
      initial,
      PROJECT_ISSUES_MAX_PAGES,
      async (after) => {
        const pageData = await gql<{ project?: { issues?: IssuePageConnection } | null }>(
          `query($id: String!, $after: String!) {
            project(id: $id) {
              issues(first: 250, after: $after, filter: { completedAt: { null: ${String(completedNull)} }, canceledAt: { null: true } }) {
                nodes {${PROJECT_ISSUE_FIELDS}}
                pageInfo { hasNextPage endCursor }
              }
            }
          }`,
          { id: projectId, after },
        );
        return pageData.project?.issues;
      },
      (node) => {
        if (node.id && !collected.has(node.id)) collected.set(node.id, node);
      },
    );
    return [...collected.values()];
  }

  const [rawIssueNodes, rawDoneIssueNodes] = await Promise.all([
    collectAllIssuePages(project.issues, true),
    collectAllIssuePages(project.doneIssues, false),
  ]);

  const ignoredIdentifiers = new Set<string>();
  const issueNodes: IssueNode[] = [];
  for (const n of rawIssueNodes) {
    if (isIgnoredIssueState(n.state, n.canceledAt)) {
      ignoredIdentifiers.add(n.identifier);
    } else {
      issueNodes.push(n);
    }
  }

  const doneIssueNodes: IssueNode[] = [];
  for (const n of rawDoneIssueNodes) {
    if (isIgnoredIssueState(n.state, n.canceledAt)) {
      ignoredIdentifiers.add(n.identifier);
    } else {
      doneIssueNodes.push(n);
    }
  }
  const projectTargetDate = project.targetDate;

  // Effective due date: explicit dueDate, falling back to project's targetDate.
  // Returns { date, isImplicit } or null if no date can be derived at all.
  function effectiveDue(n: IssueNode): { date: string; isImplicit: boolean } | null {
    const dueDate = scheduleOf(n).dueDate;
    if (dueDate) return { date: dueDate, isImplicit: false };
    if (projectTargetDate) return { date: projectTargetDate, isImplicit: true };
    return null;
  }

  // Query 2: fetch relations and children for all scheduled/unscheduled issues (active + completed).
  // We want relation/child counts on every issue so dependencies and progress work across all tasks.
  // Also collect full metadata for cross-project related issues in the same query (zero extra requests).
  const issueIds = [...new Set([...issueNodes, ...doneIssueNodes].map((n) => n.id))];
  const localIssueUuids = new Set(issueIds);

  const relationsMap: Record<string, { blocks: string[]; blockedBy: string[] }> = {};
  const childrenMap: Record<string, { total: number; completed: number }> = {};
  const labelsMap: Record<string, IssueLabel[]> = {};
  const subIssuesMap: Record<string, IssueSubIssue[]> = {};

  interface ExternalCandidate {
    node: {
      id: string;
      identifier: string;
      title: string;
      description?: string | null;
      dueDate?: string | null;
      url?: string;
      priority?: number;
      estimate?: number | null;
      createdAt?: string | null;
      updatedAt?: string | null;
      completedAt?: string | null;
      canceledAt?: string | null;
      state?: { name?: string | null; type?: string | null } | null;
      assignee?: { id?: string; name: string } | null;
      team?: { id: string; name?: string | null; key?: string | null } | null;
      projectMilestone?: { id: string; name?: string | null; targetDate?: string | null } | null;
      project?: { id: string; name: string; startDate?: string | null; targetDate?: string | null } | null;
    };
    blocksLocalIds: Set<string>;
    blockedByLocalIds: Set<string>;
  }
  const externalCandidates = new Map<string, ExternalCandidate>();

  const warnings: string[] = [];
  const addWarning = (msg: string) => {
    if (!warnings.includes(msg)) {
      warnings.push(msg);
      options?.onWarning?.(msg);
    }
  };

  if (issueIds.length > 0) {
    interface RelNode {
      type: string;
      relatedIssue?: {
        id?: string;
        identifier?: string | null;
        title?: string;
        description?: string | null;
        dueDate?: string | null;
        url?: string;
        priority?: number;
        estimate?: number | null;
        createdAt?: string | null;
        updatedAt?: string | null;
        completedAt?: string | null;
        canceledAt?: string | null;
        state?: IssueStateLike | null;
        assignee?: { id?: string; name: string } | null;
        team?: { id: string; name?: string | null; key?: string | null } | null;
        projectMilestone?: { id: string; name?: string | null; targetDate?: string | null } | null;
        project?: { id: string; name: string; startDate?: string | null; targetDate?: string | null } | null;
      } | null;
    }
    interface ChildNode {
      id: string;
      identifier?: string | null;
      title?: string | null;
      completedAt: string | null;
      canceledAt?: string | null;
      state?: IssueStateLike | null;
    }
    interface LabelNode {
      id?: string | null;
      name?: string | null;
      color?: string | null;
    }
    type RelConnection = PageConnection<RelNode>;
    type ChildConnection = PageConnection<ChildNode>;

    const collectAllRelations = async (issueId: string, initial?: RelConnection | null): Promise<RelNode[]> => {
      const collected: RelNode[] = [];
      await paginateFrom<RelNode>(
        initial,
        ISSUE_DETAILS_MAX_PAGES,
        async (after) => {
          const pageData = await gql<{ issue?: { relations?: RelConnection } | null }>(
            `query IssueRelationsPage($id: String!, $after: String!) {
              issue(id: $id) {
                relations(first: ${ISSUE_DETAILS_CHILD_PAGE_SIZE}, after: $after) {
                  nodes {
                    type
                    relatedIssue {${RELATED_ISSUE_FIELDS}}
                  }
                  pageInfo { hasNextPage endCursor }
                }
              }
            }`,
            { id: issueId, after },
          );
          return pageData.issue?.relations;
        },
        (rel) => {
          collected.push(rel);
        },
      );
      return collected;
    };

    const collectAllChildren = async (issueId: string, initial?: ChildConnection | null): Promise<ChildNode[]> => {
      const collected = new Map<string, ChildNode>();
      await paginateFrom<ChildNode>(
        initial,
        ISSUE_DETAILS_MAX_PAGES,
        async (after) => {
          const pageData = await gql<{ issue?: { children?: ChildConnection } | null }>(
            `query IssueChildrenPage($id: String!, $after: String!) {
              issue(id: $id) {
                children(first: ${ISSUE_DETAILS_CHILD_PAGE_SIZE}, after: $after) {
                  nodes {${ISSUE_CHILD_FIELDS}}
                  pageInfo { hasNextPage endCursor }
                }
              }
            }`,
            { id: issueId, after },
          );
          return pageData.issue?.children;
        },
        (child) => {
          if (child.id && !collected.has(child.id)) collected.set(child.id, child);
        },
      );
      return [...collected.values()];
    };

    for (let i = 0; i < issueIds.length; i += ISSUE_DETAILS_BATCH_SIZE) {
      const batchIds = issueIds.slice(i, i + ISSUE_DETAILS_BATCH_SIZE);
      try {
        const detailData = await gql<{
          issues?: {
            nodes?: Array<{
              id?: string;
              identifier?: string;
              labels?: { nodes?: LabelNode[] } | null;
              relations?: RelConnection | null;
              children?: ChildConnection | null;
            } | null>;
          };
        }>(
          `query($ids: [ID!]!) { issues(first: ${ISSUE_DETAILS_BATCH_SIZE}, filter: { id: { in: $ids } }) { nodes { id identifier labels(first: 15) { nodes { id name color } } relations(first: ${ISSUE_DETAILS_CHILD_PAGE_SIZE}) { nodes { type relatedIssue {${RELATED_ISSUE_FIELDS}} } pageInfo { hasNextPage endCursor } } children(first: ${ISSUE_DETAILS_CHILD_PAGE_SIZE}) { nodes {${ISSUE_CHILD_FIELDS}} pageInfo { hasNextPage endCursor } } } } }`,
          { ids: batchIds },
        );

        const issues = detailData.issues;

        for (const node of issues?.nodes ?? []) {
          if (!node?.id || !node.identifier) continue;
          const identifier = node.identifier;
          const [relations, rawChildren] = await Promise.all([
            collectAllRelations(node.id, node.relations),
            collectAllChildren(node.id, node.children),
          ]);

          const blocks: string[] = [];
          const blockedBy: string[] = [];
          for (const rel of relations) {
            const relType = rel.type.toLowerCase();
            if (relType === 'duplicate') {
              // Issue has an outgoing duplicate relation ("this issue is a duplicate of relatedIssue")
              ignoredIdentifiers.add(identifier);
              continue;
            }
            const related = rel.relatedIssue;
            if (!related?.identifier) continue;
            if (ignoredIdentifiers.has(related.identifier) || isIgnoredIssueState(related.state, related.canceledAt)) {
              ignoredIdentifiers.add(related.identifier);
              continue;
            }
            if (relType === 'blocks' && !blocks.includes(related.identifier)) {
              blocks.push(related.identifier);
            } else if (relType === 'blocked_by' && !blockedBy.includes(related.identifier)) {
              blockedBy.push(related.identifier);
            }

            if (
              (relType === 'blocks' || relType === 'blocked_by') &&
              related.id &&
              typeof related.title === 'string' &&
              !localIssueUuids.has(related.id) &&
              related.project?.id !== projectId
            ) {
              let entry = externalCandidates.get(related.id);
              if (!entry) {
                entry = {
                  node: compact({
                    id: related.id,
                    identifier: related.identifier,
                    title: related.title,
                    description: related.description,
                    dueDate: related.dueDate,
                    url: related.url,
                    priority: related.priority,
                    estimate: related.estimate,
                    createdAt: related.createdAt,
                    updatedAt: related.updatedAt,
                    completedAt: related.completedAt,
                    canceledAt: related.canceledAt,
                    state: related.state,
                    assignee: related.assignee,
                    team: related.team,
                    projectMilestone: related.projectMilestone,
                    project: related.project,
                  }),
                  blocksLocalIds: new Set<string>(),
                  blockedByLocalIds: new Set<string>(),
                };
                externalCandidates.set(related.id, entry);
              }
              if (relType === 'blocked_by') {
                // Local issue is blocked by this external issue -> external blocks local
                entry.blocksLocalIds.add(identifier);
              } else {
                // Local issue blocks this external issue -> external is blocked by local
                entry.blockedByLocalIds.add(identifier);
              }
            }
          }
          relationsMap[identifier] = { blocks, blockedBy };

          const labels: IssueLabel[] = [];
          for (const lbl of node.labels?.nodes ?? []) {
            if (lbl.id && lbl.name) {
              labels.push({ id: lbl.id, name: lbl.name, color: lbl.color || '#6b7280' });
            }
          }
          if (labels.length > 0) labelsMap[identifier] = labels;

          const children = rawChildren.filter((c) => !isIgnoredIssueState(c.state, c.canceledAt));
          childrenMap[identifier] = {
            total: children.length,
            completed: children.filter((c) => c.completedAt !== null).length,
          };
          const subIssues: IssueSubIssue[] = [];
          for (const c of children) {
            if (c.identifier && c.title) {
              subIssues.push(
                compact({
                  id: c.id,
                  identifier: c.identifier,
                  title: c.title,
                  status: c.state?.name || '',
                  statusType: c.state?.type || '',
                  completedAt: c.completedAt ?? undefined,
                }),
              );
            }
          }
          if (subIssues.length > 0) subIssuesMap[identifier] = subIssues;
        }
      } catch {
        console.warn('Failed to fetch relations/children — continuing without them');
        addWarning('Some issue dependencies and sub-issue progress could not be loaded.');
      }
    }

    // Remove references to any issues discovered to be duplicates in Query 2
    if (ignoredIdentifiers.size > 0) {
      for (const rel of Object.values(relationsMap)) {
        rel.blocks = rel.blocks.filter((id) => !ignoredIdentifiers.has(id));
        rel.blockedBy = rel.blockedBy.filter((id) => !ignoredIdentifiers.has(id));
      }
      for (const [extUuid, entry] of externalCandidates.entries()) {
        if (ignoredIdentifiers.has(entry.node.identifier)) {
          externalCandidates.delete(extUuid);
          continue;
        }
        for (const ignoredId of ignoredIdentifiers) {
          entry.blocksLocalIds.delete(ignoredId);
          entry.blockedByLocalIds.delete(ignoredId);
        }
        if (entry.blocksLocalIds.size === 0 && entry.blockedByLocalIds.size === 0) {
          externalCandidates.delete(extUuid);
        }
      }
    }
  }

  const externalProjectMeta = new Map<
    string,
    { id: string; name: string; startDate: string | null; targetDate: string | null }
  >();
  for (const entry of externalCandidates.values()) {
    const p = entry.node.project;
    if (p?.id && p.id !== projectId && !externalProjectMeta.has(p.id)) {
      externalProjectMeta.set(p.id, {
        id: p.id,
        name: p.name,
        startDate: p.startDate ?? null,
        targetDate: p.targetDate ?? null,
      });
    }
  }

  const scheduleIds = [
    ...new Set([
      ...issueNodes.filter((n) => !ignoredIdentifiers.has(n.identifier)).map((n) => n.id),
      ...doneIssueNodes.filter((n) => !ignoredIdentifiers.has(n.identifier)).map((n) => n.id),
      ...[...externalCandidates.values()]
        .filter((e) => !ignoredIdentifiers.has(e.node.identifier))
        .map((e) => e.node.id),
    ]),
  ];
  const [scheduleSources, externalMilestonesByProject] = await Promise.all([
    scheduleIds.length > 0
      ? fetchScheduleSources(scheduleIds, () => {
          addWarning('Some issue schedule start dates could not be loaded — showing fallback dates.');
        })
      : Promise.resolve(new Map<string, IssueScheduleSource>()),
    fetchExternalProjectMilestones([...externalProjectMeta.keys()], {
      onFailure: () => {
        addWarning('Some external project milestones could not be loaded.');
      },
    }),
  ]);

  function scheduleOf(n: { id: string; description?: string | null; dueDate?: string | null }): ResolvedSchedule {
    const source = scheduleSources.get(n.id);
    return resolveIssueSchedule(
      compact({
        description: n.description,
        dueDate: n.dueDate,
        issueUpdatedAt: source?.issueUpdatedAt,
        comment: source?.comment,
      }),
    );
  }

  const activeIssueNodes =
    ignoredIdentifiers.size > 0 ? issueNodes.filter((n) => !ignoredIdentifiers.has(n.identifier)) : issueNodes;
  const activeDoneIssueNodes =
    ignoredIdentifiers.size > 0 ? doneIssueNodes.filter((n) => !ignoredIdentifiers.has(n.identifier)) : doneIssueNodes;

  const projectName = project.name;
  function mapNode(n: IssueNode, due: string, isDueImplicit: boolean): Task {
    const rel = relationsMap[n.identifier] || { blocks: [], blockedBy: [] };
    const ch = childrenMap[n.identifier] || { total: 0, completed: 0 };
    const progress = ch.total > 0 ? Math.round((ch.completed / ch.total) * 100) : 0;
    const labels = labelsMap[n.identifier];
    const subIssues = subIssuesMap[n.identifier];

    return {
      ...mapIssueScalars(n, { startDate: scheduleOf(n).startDate, due, isDueImplicit }),
      blocks: rel.blocks,
      blockedBy: rel.blockedBy,
      progress,
      totalChildren: ch.total,
      completedChildren: ch.completed,
      parentId: n.parent?.identifier ?? null,
      ...(n.parent?.title ? { parentTitle: n.parent.title } : {}),
      ...(labels ? { labels } : {}),
      ...(subIssues ? { subIssues } : {}),
      projectId,
      projectName,
    };
  }

  // Unify active scheduled issues and completed scheduled issues into a single tasks list
  // so completed work appears inline in context with remaining work.
  const tasks: Task[] = [];
  const unscheduledTasks: Task[] = [];
  const seenUuids = new Set<string>();
  const todayStr = localTodayIso();

  for (const n of activeIssueNodes) {
    seenUuids.add(n.id);
    const eff = effectiveDue(n);
    if (eff) {
      tasks.push(mapNode(n, eff.date, eff.isImplicit));
    } else {
      // No date — show as unscheduled with a placeholder due date (today) so consumers
      // that need `due` can render. UI treats these specially via isDueImplicit & isUnscheduled.
      unscheduledTasks.push({ ...mapNode(n, todayStr, true), isUnscheduled: true });
    }
  }

  for (const n of activeDoneIssueNodes) {
    if (seenUuids.has(n.id)) continue;
    const eff = effectiveDue(n);
    if (eff) {
      seenUuids.add(n.id);
      tasks.push(mapNode(n, eff.date, eff.isImplicit));
    }
  }

  const sortedTasks = sortTasks(tasks);
  unscheduledTasks.sort((a, b) => a.priorityVal - b.priorityVal || a.id.localeCompare(b.id));

  const externalTasks: Task[] = [];
  const externalUnscheduledTasks: Task[] = [];

  for (const entry of externalCandidates.values()) {
    const ext = entry.node;
    if (seenUuids.has(ext.id) || ignoredIdentifiers.has(ext.identifier)) continue;

    const extTargetDate = ext.project?.targetDate || null;
    const extSchedule = scheduleOf(ext);
    const due = extSchedule.dueDate || extTargetDate || todayStr;
    const isDueImplicit = !extSchedule.dueDate;
    const isUnscheduledExternal = !extSchedule.dueDate && !extTargetDate;

    const extTask: Task = {
      ...mapIssueScalars(ext, { startDate: extSchedule.startDate, due, isDueImplicit }),
      blocks: [...entry.blocksLocalIds],
      blockedBy: [...entry.blockedByLocalIds],
      progress: 0,
      totalChildren: 0,
      completedChildren: 0,
      // External tasks render flat (depth 0) and must not couple inside reorderWithinHierarchy;
      // omitting `parent` from RELATED_ISSUE_FIELDS also saves ~1,375 complexity on Query 2 (25 * 50).
      parentId: null,
      projectId: ext.project?.id ?? null,
      projectName: ext.project?.name || 'No Project',
      isExternal: true,
      ...(isUnscheduledExternal ? { isUnscheduledExternal: true } : {}),
    };

    if (isUnscheduledExternal) {
      externalUnscheduledTasks.push(extTask);
    } else {
      externalTasks.push(extTask);
    }
  }

  const sortedExternalTasks = sortTasks(externalTasks);
  externalUnscheduledTasks.sort((a, b) => a.priorityVal - b.priorityVal || a.id.localeCompare(b.id));

  const milestones: Milestone[] = mapMilestones(project.projectMilestones?.nodes);

  const externalProjects: ProjectSummary[] = [...externalProjectMeta.values()]
    .map((meta) => {
      const fetched = externalMilestonesByProject.get(meta.id);
      return {
        id: meta.id,
        name: meta.name,
        startDate: fetched?.startDate ?? meta.startDate,
        targetDate: fetched?.targetDate ?? meta.targetDate,
        milestones: fetched?.milestones ?? [],
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id));

  return {
    projectName: project.name,
    projectStartDate: project.startDate ?? null,
    projectTargetDate: project.targetDate ?? null,
    tasks: sortedTasks,
    unscheduledTasks,
    externalTasks: sortedExternalTasks,
    externalUnscheduledTasks,
    milestones,
    externalProjects,
    warnings,
  };
}

export const ISSUE_BY_IDENTIFIER_QUERY = `query IssueByIdentifier($identifier: String!) { issue(id: $identifier) { id identifier title description dueDate updatedAt url priority completedAt canceledAt state { name type } assignee { id name } team { id } projectMilestone { id } parent { identifier } project { id name startDate targetDate projectMilestones(first: 100) { nodes {${MILESTONE_FIELDS}} } } ${SCHEDULE_COMMENTS_FIELDS} } }`;

interface IssueByIdentifierNode {
  id: string;
  identifier: string;
  title: string;
  description?: string | null;
  dueDate?: string | null;
  updatedAt?: string | null;
  url?: string | null;
  priority?: number | null;
  completedAt?: string | null;
  canceledAt?: string | null;
  state?: IssueStateLike | null;
  assignee?: { id?: string; name?: string | null } | null;
  team?: { id?: string } | null;
  projectMilestone?: { id?: string } | null;
  parent?: { identifier?: string } | null;
  project?: {
    id?: string | null;
    name?: string | null;
    startDate?: string | null;
    targetDate?: string | null;
    projectMilestones?: { nodes?: MilestoneNode[] } | null;
  } | null;
  comments?: { nodes?: ScheduleCommentNode[] } | null;
}

export async function fetchIssueByIdentifier(
  identifier: string,
  currentProjectId: string | null,
): Promise<{ task: Task; projectSummary: ProjectSummary | null }> {
  const normalizedId = identifier.trim().toUpperCase();

  let data: { issue?: IssueByIdentifierNode | null };
  try {
    data = await gql<{ issue?: IssueByIdentifierNode | null }>(ISSUE_BY_IDENTIFIER_QUERY, {
      identifier: normalizedId,
    });
  } catch (err) {
    if (err instanceof LinearRequestFailed && /entity not found|not found/i.test(err.message)) {
      throw new LinearRequestFailed(`Issue ${normalizedId} not found`, err.status);
    }
    throw err;
  }

  const node = data.issue;
  if (!node) {
    throw new LinearRequestFailed(`Issue ${normalizedId} not found`);
  }

  if (isIgnoredIssueState(node.state, node.canceledAt)) {
    throw new LinearRequestFailed(`Issue ${node.identifier} is canceled or duplicate`);
  }

  const comment = pickScheduleComment(node.comments?.nodes ?? []);
  const schedule = resolveIssueSchedule(
    compact({
      description: node.description,
      dueDate: node.dueDate,
      issueUpdatedAt: node.updatedAt,
      comment,
    }),
  );

  const isLocal = Boolean(currentProjectId && node.project?.id === currentProjectId);
  const projectTargetDate = node.project?.targetDate ?? null;
  const due = schedule.dueDate || projectTargetDate || localTodayIso();
  const isDueImplicit = !schedule.dueDate;
  const isUnscheduled = isLocal && !schedule.dueDate && !projectTargetDate;
  const isUnscheduledExternal = !isLocal && !schedule.dueDate && !projectTargetDate;

  const task: Task = {
    ...mapIssueScalars(node, { startDate: schedule.startDate, due, isDueImplicit }),
    blocks: [],
    blockedBy: [],
    progress: 0,
    totalChildren: 0,
    completedChildren: 0,
    // Keep external tasks consistent with extTask (`parentId: null`) so flat external rows never couple in reorderWithinHierarchy.
    parentId: isLocal ? (node.parent?.identifier ?? null) : null,
    projectId: node.project?.id ?? null,
    projectName: node.project?.name || (isLocal ? '' : 'No Project'),
    ...(!isLocal ? { isExternal: true } : {}),
    ...(isUnscheduled ? { isUnscheduled: true } : {}),
    ...(isUnscheduledExternal ? { isUnscheduledExternal: true } : {}),
  };

  const projectSummary: ProjectSummary | null =
    !isLocal && node.project?.id
      ? {
          id: node.project.id,
          name: node.project.name || '',
          startDate: node.project.startDate ?? null,
          targetDate: node.project.targetDate ?? null,
          milestones: mapMilestones(node.project.projectMilestones?.nodes),
        }
      : null;

  return { task, projectSummary };
}

const ASSIGNABLE_USERS_PAGE_SIZE = 100;
const ASSIGNABLE_USERS_MAX_PAGES = 5;
const WORKSPACE_USERS_KEY = '__workspace__';

interface UserNode {
  id: string;
  name?: string | null;
  displayName?: string | null;
  active?: boolean | null;
}

interface UserConnection {
  nodes?: UserNode[];
  pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
}

/** Drop deactivated users and sort by name; every query selects only scalar fields to stay far below Linear's complexity limit. */
function toAssignableUsers(nodes: UserNode[]): AssignableUser[] {
  const seen = new Set<string>();
  const users: AssignableUser[] = [];
  for (const n of nodes) {
    if (!n.id || n.active === false || seen.has(n.id)) continue;
    seen.add(n.id);
    const name = n.name || n.displayName || 'Unknown';
    users.push({ id: n.id, name, displayName: n.displayName || name });
  }
  return users.sort((a, b) => a.name.localeCompare(b.name));
}

async function fetchAssignableUsersUncached(teamId: string): Promise<AssignableUser[]> {
  const nodes: UserNode[] = [];
  let after: string | null = null;
  for (let page = 0; page < ASSIGNABLE_USERS_MAX_PAGES; page++) {
    let connection: UserConnection | undefined;
    if (teamId) {
      const data: { team?: { members?: UserConnection } | null } = await gql(
        `query($teamId: String!, $after: String) {
          team(id: $teamId) {
            members(first: ${ASSIGNABLE_USERS_PAGE_SIZE}, after: $after) {
              nodes { id name displayName active }
              pageInfo { hasNextPage endCursor }
            }
          }
        }`,
        { teamId, after },
      );
      connection = data.team?.members;
    } else {
      const data: { users?: UserConnection } = await gql(
        `query($after: String) {
          users(first: ${ASSIGNABLE_USERS_PAGE_SIZE}, after: $after, filter: { active: { eq: true } }) {
            nodes { id name displayName active }
            pageInfo { hasNextPage endCursor }
          }
        }`,
        { after },
      );
      connection = data.users;
    }
    nodes.push(...(connection?.nodes ?? []));
    const next: string | null | undefined = connection?.pageInfo?.endCursor;
    if (!connection?.pageInfo?.hasNextPage || !next) break;
    after = next;
  }
  return toAssignableUsers(nodes);
}

/**
 * Active users that can be assigned to an issue: the members of the issue's team, or all active
 * workspace users when the team is unknown. Cached per team for the session; failures are not cached.
 */
export function fetchAssignableUsers(teamId: string): Promise<AssignableUser[]> {
  return getOrLoadAssignableUsers(teamId || WORKSPACE_USERS_KEY, () => fetchAssignableUsersUncached(teamId));
}

export async function fetchWorkflowStates(teamId: string): Promise<WorkflowState[]> {
  const data = await gql<{ workflowStates?: { nodes?: WorkflowState[] } }>(
    `query($teamId: ID!) {
      workflowStates(first: 100, filter: { team: { id: { eq: $teamId } } }) {
        nodes {
          id
          name
          type
          position
        }
      }
    }`,
    { teamId },
  );
  const states = data.workflowStates?.nodes ?? [];
  return [...states].sort((a, b) => a.position - b.position);
}
