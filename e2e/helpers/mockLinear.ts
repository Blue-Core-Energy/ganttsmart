import type { Page, Route } from '@playwright/test';
import { isoOffsetDays, startTagOffsetDays } from './dates.js';
import { createScheduleMock, type ScheduleMock } from './scheduleMock.js';
import { blockFonts } from './setup.js';

export interface MockIssue {
  id: string;
  identifier: string;
  title: string;
  assignee: string;
  startOffset: number;
  dueOffset: number;
}

export interface BootAppOptions {
  /** Project ID stored in `linear_selected_project`. Defaults to `'proj-1'`. Pass `null` to clear saved scope/project. */
  selectedProject?: string | null;
  /** Pre-mark `gantt_onboarding_done` in `localStorage`. Defaults to `true`. */
  onboardingDone?: boolean;
  /** Theme stored in `gantt_theme`. Defaults to `'dark'`. Pass `null` to omit. */
  theme?: 'dark' | 'light' | null;
  /** Visible schedule columns stored in `gantt_columns`. Omit to keep default columns. */
  columns?: string[];
  /** Email returned by `/api/me`. Defaults to `'dev@bluecore.energy'`. */
  email?: string;
  /** Linear connection state returned by `/api/me`. Defaults to `true`. */
  linearConnected?: boolean | (() => boolean);
}

export interface GraphqlPayload {
  query?: string;
  variables?: Record<string, unknown>;
}

export interface GraphqlRouteContext {
  route: Route;
  query: string;
  variables: Record<string, unknown>;
  payload: GraphqlPayload | null;
  reply: (data: unknown) => Promise<void>;
  replyError: (message: string, status?: number) => Promise<void>;
}

export type GraphqlRouteHandler = (ctx: GraphqlRouteContext) => unknown;

export interface GraphqlRouteHandlers {
  // Mutations
  commentCreate?: GraphqlRouteHandler;
  commentUpdate?: GraphqlRouteHandler;
  commentDelete?: GraphqlRouteHandler;
  issueCreate?: GraphqlRouteHandler;
  issueUpdate?: GraphqlRouteHandler;
  projectMilestoneUpdate?: GraphqlRouteHandler;
  projectUpdate?: GraphqlRouteHandler;
  initiativeUpdate?: GraphqlRouteHandler;
  issueRelationCreate?: GraphqlRouteHandler;
  issueRelationDelete?: GraphqlRouteHandler;
  entityExternalLinkCreate?: GraphqlRouteHandler;

  // Compound / named queries (evaluated before generic `projects(`, `project(id:`, `issue(id:`, `relations`)
  feedbackTarget?: GraphqlRouteHandler;
  externalProjectMilestones?: GraphqlRouteHandler;
  initiativesDirectory?: GraphqlRouteHandler;
  projectDirectory?: GraphqlRouteHandler;
  projectRelations?: GraphqlRouteHandler;
  projectStatuses?: GraphqlRouteHandler;
  initiativeExternalLinks?: GraphqlRouteHandler;
  projectExternalLinks?: GraphqlRouteHandler;
  externalLinks?: GraphqlRouteHandler;
  projectSchedule?: GraphqlRouteHandler;
  initiativeSchedule?: GraphqlRouteHandler;
  scheduleComments?: GraphqlRouteHandler;
  issueSchedule?: GraphqlRouteHandler;
  issueByIdentifier?: GraphqlRouteHandler;
  issueRelationsPage?: GraphqlRouteHandler;
  issueChildrenPage?: GraphqlRouteHandler;
  issueRelations?: GraphqlRouteHandler;

  // Generic queries
  projects?: GraphqlRouteHandler;
  project?: GraphqlRouteHandler;
  viewer?: GraphqlRouteHandler;
  workflowStates?: GraphqlRouteHandler;
  users?: GraphqlRouteHandler;
  teamMembers?: GraphqlRouteHandler;
  issue?: GraphqlRouteHandler;
  relations?: GraphqlRouteHandler;
}

export interface MockLinearGraphqlOptions {
  /** Schedule-comment mock handling viewer, InitiativesDirectory, projectStatuses, ScheduleComments, IssueSchedule, and comment*. */
  scheduleMock?: ScheduleMock;
  /** Hook run before query routing; return `true` or call `reply`/`replyError` to short-circuit. */
  beforeRoute?: (ctx: GraphqlRouteContext) => unknown;
  /** Operation-specific handlers. Unmatched operations return HTTP 400. */
  handlers?: GraphqlRouteHandlers;
}

export interface GqlIssueInput {
  id: string;
  identifier: string;
  title: string;
  description?: string | null;
  dueDate?: string | null;
  url?: string;
  priority?: number;
  estimate?: number | null;
  state?: { name: string; type: string };
  createdAt?: string;
  updatedAt?: string;
  completedAt?: string | null;
  canceledAt?: string | null;
  assignee?: { id?: string; name: string } | null;
  team?: { id: string; name?: string; key?: string } | null;
  cycle?: { id: string; name?: string; number: number; startsAt?: string; endsAt?: string } | null;
  projectMilestone?: { id: string; name?: string; targetDate?: string } | null;
  parent?: { id?: string; identifier: string; title?: string } | null;
}

export interface GqlProjectInput {
  name: string;
  startDate?: string | null;
  targetDate?: string | null;
  milestones?: unknown[];
  issues?: unknown[];
  doneIssues?: unknown[];
}

export function gqlReply(route: Route, data: unknown, status = 200): Promise<void> {
  return route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify({ data }),
  });
}

export function gqlError(route: Route, message: string, status = 400): Promise<void> {
  return route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify({ errors: [{ message }] }),
  });
}

export function gqlIssue(issue: GqlIssueInput) {
  return {
    id: issue.id,
    identifier: issue.identifier,
    title: issue.title,
    description: issue.description !== undefined ? issue.description : '',
    dueDate: issue.dueDate ?? null,
    url: issue.url ?? `https://linear.app/bluecoreenergy/issue/${issue.identifier}`,
    priority: issue.priority ?? 2,
    state: issue.state ?? { name: 'In Progress', type: 'started' },
    createdAt: issue.createdAt ?? '2026-01-01T00:00:00Z',
    ...(issue.updatedAt !== undefined ? { updatedAt: issue.updatedAt } : {}),
    ...(issue.estimate !== undefined ? { estimate: issue.estimate } : {}),
    completedAt: issue.completedAt ?? null,
    ...(issue.canceledAt !== undefined ? { canceledAt: issue.canceledAt } : {}),
    assignee: issue.assignee !== undefined ? issue.assignee : { name: 'Andrew Phillips' },
    team: issue.team !== undefined ? issue.team : { id: 'team-1' },
    ...(issue.cycle !== undefined ? { cycle: issue.cycle } : {}),
    projectMilestone: issue.projectMilestone ?? null,
    ...(issue.parent !== undefined ? { parent: issue.parent } : {}),
  };
}

export function gqlProject(project: GqlProjectInput) {
  return {
    project: {
      name: project.name,
      startDate: project.startDate ?? null,
      targetDate: project.targetDate ?? null,
      projectMilestones: { nodes: project.milestones ?? [] },
      issues: { nodes: project.issues ?? [] },
      doneIssues: { nodes: project.doneIssues ?? [] },
    },
  };
}

/** Seeds `localStorage` and mocks `/api/me` so `/app` boots into the authenticated workspace. */
export async function bootApp(page: Page, options: BootAppOptions = {}): Promise<void> {
  const {
    selectedProject = 'proj-1',
    onboardingDone = true,
    theme = 'dark',
    columns,
    email = 'dev@bluecore.energy',
    linearConnected = true,
  } = options;

  await page.addInitScript(
    ({ project, done, initTheme, initColumns }) => {
      if (done) localStorage.setItem('gantt_onboarding_done', '1');
      if (initTheme !== null) localStorage.setItem('gantt_theme', initTheme);
      if (initColumns !== null) localStorage.setItem('gantt_columns', JSON.stringify(initColumns));
      if (project === null) {
        localStorage.removeItem('linear_selected_project');
        localStorage.removeItem('linear_selected_scope');
      } else {
        localStorage.setItem('linear_selected_project', project);
      }
    },
    { project: selectedProject, done: onboardingDone, initTheme: theme, initColumns: columns ?? null },
  );

  await page.route('**/api/me', (route) => {
    const connected = typeof linearConnected === 'function' ? linearConnected() : linearConnected;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ email, linearConnected: connected }),
    });
  });
}

function matchGraphqlHandler(query: string, handlers: GraphqlRouteHandlers): GraphqlRouteHandler | undefined {
  // 1. Mutations
  if (query.includes('commentCreate')) return handlers.commentCreate;
  if (query.includes('commentUpdate')) return handlers.commentUpdate;
  if (query.includes('commentDelete')) return handlers.commentDelete;
  if (query.includes('issueCreate')) return handlers.issueCreate;
  if (query.includes('issueUpdate')) return handlers.issueUpdate;
  if (query.includes('projectMilestoneUpdate')) return handlers.projectMilestoneUpdate;
  if (query.includes('projectUpdate')) return handlers.projectUpdate;
  if (query.includes('initiativeUpdate')) return handlers.initiativeUpdate;
  if (query.includes('issueRelationCreate')) return handlers.issueRelationCreate;
  if (query.includes('issueRelationDelete')) return handlers.issueRelationDelete;
  if (query.includes('entityExternalLinkCreate')) return handlers.entityExternalLinkCreate;

  // 2. Named / compound queries BEFORE generic substrings (`projects(`, `project(id:`, `issue(id:`, `relations`):
  //    - FeedbackTarget / FeedbackProjectsPage contain `projects(`
  //    - ExternalProjectMilestones contains `projects(` and `projectMilestones(`
  //    - ProjectDirectory contains `projects(`
  //    - ProjectExternalLinks / ProjectSchedule contain `project(id:`
  //    - IssueSchedule / IssueByIdentifier / IssueRelationsPage / IssueChildrenPage contain `issue(id:`
  //      (and IssueByIdentifier also contains `projectMilestones`)
  if (query.includes('FeedbackTarget') || query.includes('FeedbackProjectsPage')) return handlers.feedbackTarget;
  if (query.includes('ExternalProjectMilestones')) return handlers.externalProjectMilestones;
  if (query.includes('InitiativesDirectory')) return handlers.initiativesDirectory;
  if (query.includes('ProjectDirectory')) return handlers.projectDirectory ?? handlers.projects;
  if (query.includes('ProjectRelations') || query.includes('projectRelations(')) {
    return (
      handlers.projectRelations ??
      (() => ({ projectRelations: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } }))
    );
  }
  if (query.includes('projectStatuses(')) return handlers.projectStatuses;
  if (query.includes('InitiativeExternalLinks')) return handlers.initiativeExternalLinks ?? handlers.externalLinks;
  if (query.includes('ProjectExternalLinks')) return handlers.projectExternalLinks ?? handlers.externalLinks;
  if (query.includes('externalLinks')) return handlers.externalLinks;
  if (query.includes('ProjectSchedule')) return handlers.projectSchedule;
  if (query.includes('InitiativeSchedule')) return handlers.initiativeSchedule;
  if (query.includes('ScheduleComments')) return handlers.scheduleComments;
  if (query.includes('IssueSchedule')) return handlers.issueSchedule;
  if (query.includes('IssueByIdentifier')) return handlers.issueByIdentifier;
  if (query.includes('IssueRelationsPage')) return handlers.issueRelationsPage;
  if (query.includes('IssueChildrenPage')) return handlers.issueChildrenPage;
  if (query.includes('issue(id:') && query.includes('relations')) return handlers.issueRelations ?? handlers.issue;

  // 3. Generic queries (safe after compound checks above)
  if (query.includes('projects(')) return handlers.projects;
  if (query.includes('project(id:')) return handlers.project;
  if (query.includes('viewer')) return handlers.viewer;
  if (query.includes('workflowStates')) return handlers.workflowStates;
  if (query.includes('users(')) return handlers.users;
  if (query.includes('team(id:')) return handlers.teamMembers;
  if (query.includes('issue(id:')) return handlers.issue;
  if (query.includes('relations')) return handlers.relations;

  return undefined;
}

/**
 * Installs a GraphQL route handler at `/api/linear/graphql` with explicit query precedence.
 * Unmatched queries default to HTTP 400 so stray network requests fail loudly.
 */
export async function mockLinearGraphql(page: Page, options: MockLinearGraphqlOptions = {}): Promise<void> {
  const handlers = options.handlers ?? {};

  await page.route('**/api/linear/graphql', async (route) => {
    const payload = route.request().postDataJSON() as GraphqlPayload | null;
    const query = payload?.query ?? '';
    const variables = payload?.variables ?? {};
    const state = { fulfilled: false };

    const ctx: GraphqlRouteContext = {
      route,
      query,
      variables,
      payload,
      reply: async (data: unknown) => {
        state.fulfilled = true;
        await gqlReply(route, data);
      },
      replyError: async (message: string, status = 400) => {
        state.fulfilled = true;
        await gqlError(route, message, status);
      },
    };

    if (options.beforeRoute) {
      const handled = await options.beforeRoute(ctx);
      if (state.fulfilled || handled === true) return;
    }

    const handler = matchGraphqlHandler(query, handlers);
    if (handler) {
      const result = await handler(ctx);
      if (state.fulfilled) return;
      if (result !== undefined) {
        await gqlReply(route, result);
        return;
      }
    }

    if (options.scheduleMock && (await options.scheduleMock.handle(route, payload))) {
      return;
    }

    await gqlError(route, `Unexpected query: ${query.slice(0, 80)}`, 400);
  });
}

/** Mocks Linear for one project; returns the due-date and start-date updates the app sends, by issue id. */
export async function mockLinearIssues(
  page: Page,
  issues: MockIssue[],
  viewer: { id: string; name: string } | null = { id: 'usr-1', name: 'Demo User' },
) {
  const dueUpdates: Array<{ id: string; dueDate: string }> = [];
  const startUpdates: Array<{ id: string; body: string }> = [];
  const milestoneUpdates: Array<{ id: string; projectMilestoneId: string | null }> = [];
  const descriptionOf = (i: MockIssue) => `${startTagOffsetDays(i.startOffset)}\n${i.title}`;
  const currentStartById = new Map(issues.map((i) => [i.id, isoOffsetDays(i.startOffset)]));
  const currentDueById = new Map(issues.map((i) => [i.id, isoOffsetDays(i.dueOffset)]));
  const commentsByIssue = new Map<
    string,
    Array<{
      id: string;
      body: string;
      createdAt: string;
      updatedAt: string;
      editedAt: string | null;
      parentId: string | null;
      user: { id: string } | null;
      children: { nodes: Array<{ id: string }> };
    }>
  >();

  await bootApp(page);

  const recordScheduleBody = (issueId: string, body: string) => {
    const m = body.match(/start:\s*(\d{4}-\d{2}-\d{2})/i);
    const startDate = m?.[1];
    if (startDate && startDate !== currentStartById.get(issueId)) {
      currentStartById.set(issueId, startDate);
      startUpdates.push({ id: issueId, body });
    }
  };

  await mockLinearGraphql(page, {
    handlers: {
      initiativesDirectory: () => ({
        initiatives: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
      }),
      projectStatuses: () => ({
        projectStatuses: {
          nodes: [
            { id: 'ps-planned', name: 'Planned', type: 'planned', position: 0 },
            { id: 'ps-started', name: 'In Progress', type: 'started', position: 1 },
            { id: 'ps-completed', name: 'Completed', type: 'completed', position: 2 },
          ],
        },
      }),
      externalProjectMilestones: () => ({ projects: { nodes: [] } }),
      projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } }),
      viewer: () => ({ viewer }),
      externalLinks: () => ({
        project: { url: 'https://linear.app/bluecoreenergy/project/demo', externalLinks: { nodes: [] } },
      }),
      project: () => {
        const last = Math.max(...issues.map((i) => i.dueOffset));
        return gqlProject({
          name: 'Demo Project',
          startDate: isoOffsetDays(Math.min(...issues.map((i) => i.startOffset)) - 2),
          targetDate: isoOffsetDays(last + 10),
          issues: issues.map((i) =>
            gqlIssue({
              id: i.id,
              identifier: i.identifier,
              title: i.title,
              description: descriptionOf(i),
              dueDate: isoOffsetDays(i.dueOffset),
              priority: 3,
              state: { name: 'Todo', type: 'unstarted' },
              assignee: { name: i.assignee },
            }),
          ),
        });
      },
      relations: () => ({ issues: { nodes: [] } }),
      scheduleComments: () => ({ issues: { nodes: [] } }),
      issueSchedule: ({ variables }) => {
        const issueId = typeof variables['id'] === 'string' ? variables['id'] : '';
        const issue = issues.find((i) => i.id === issueId);
        return {
          viewer,
          issue: {
            description: issue ? descriptionOf(issue) : '',
            dueDate: currentDueById.get(issueId) ?? null,
            updatedAt: '2026-01-01T00:00:00Z',
            comments: { nodes: commentsByIssue.get(issueId) ?? [] },
          },
        };
      },
      commentCreate: ({ variables }) => {
        const issueId = typeof variables['issueId'] === 'string' ? variables['issueId'] : '';
        const body = typeof variables['body'] === 'string' ? variables['body'] : '';
        const parentId = typeof variables['parentId'] === 'string' ? variables['parentId'] : null;
        const now = new Date().toISOString();
        const list = commentsByIssue.get(issueId) ?? [];
        list.push({
          id: `comment-${issueId}-${list.length + 1}`,
          body,
          createdAt: now,
          updatedAt: now,
          editedAt: null,
          parentId,
          user: viewer ? { id: viewer.id } : null,
          children: { nodes: [] },
        });
        commentsByIssue.set(issueId, list);
        recordScheduleBody(issueId, body);
        return { commentCreate: { success: true } };
      },
      commentUpdate: ({ variables }) => {
        const commentId = typeof variables['commentId'] === 'string' ? variables['commentId'] : '';
        const body = typeof variables['body'] === 'string' ? variables['body'] : '';
        for (const [issueId, list] of commentsByIssue.entries()) {
          const hit = list.find((c) => c.id === commentId);
          if (hit) {
            const now = new Date().toISOString();
            hit.body = body;
            hit.updatedAt = now;
            hit.editedAt = now;
            recordScheduleBody(issueId, body);
            break;
          }
        }
        return { commentUpdate: { success: true } };
      },
      workflowStates: () => ({
        workflowStates: { nodes: [{ id: 'st-1', name: 'Todo', type: 'unstarted', position: 0 }] },
      }),
      issue: ({ variables }) => {
        const issue = issues.find((i) => i.id === variables['id']);
        return { issue: { description: issue ? descriptionOf(issue) : '' } };
      },
      issueUpdate: ({ variables }) => {
        const id = typeof variables['id'] === 'string' ? variables['id'] : '';
        const dueDate = typeof variables['dueDate'] === 'string' ? variables['dueDate'] : undefined;
        const description = typeof variables['description'] === 'string' ? variables['description'] : undefined;
        if (dueDate) {
          currentDueById.set(id, dueDate);
          dueUpdates.push({ id, dueDate });
        }
        if (description) startUpdates.push({ id, body: description });
        if ('projectMilestoneId' in variables) {
          const projectMilestoneId =
            typeof variables['projectMilestoneId'] === 'string' ? variables['projectMilestoneId'] : null;
          milestoneUpdates.push({ id, projectMilestoneId });
        }
        return { issueUpdate: { success: true } };
      },
    },
  });

  return { dueUpdates, startUpdates, milestoneUpdates };
}

/**
 * Mock a project with a two-level hierarchy:
 * ENG-200 (parent) > ENG-201 > ENG-203, ENG-200 > ENG-202, plus standalone ENG-210 and ENG-220.
 * ENG-201 blocks ENG-210 and ENG-202; ENG-202 blocks ENG-210.
 * The API's priority/due sort lists ENG-201 before its parent, so grouping has to pull it under ENG-200.
 */
export async function mockSubtaskProject(page: Page, scheduleMock: ScheduleMock = createScheduleMock()) {
  await blockFonts(page);
  await bootApp(page);

  const issue = (
    n: number,
    title: string,
    priority: number,
    dueInDays: number,
    assignee: string,
    parent: number | null,
    description = '',
  ) =>
    gqlIssue({
      id: `uuid-${n}`,
      identifier: `ENG-${n}`,
      title,
      description,
      dueDate: isoOffsetDays(dueInDays),
      priority,
      state: { name: 'Todo', type: 'unstarted' },
      canceledAt: null,
      assignee: { name: assignee },
      parent: parent === null ? null : { id: `uuid-${parent}`, identifier: `ENG-${parent}` },
    });

  const relation = (n: number, blocks: number[], blockedBy: number[], children: number[]) => ({
    id: `uuid-${n}`,
    identifier: `ENG-${n}`,
    relations: {
      nodes: [
        ...blocks.map((b) => ({ type: 'blocks', relatedIssue: { identifier: `ENG-${b}` } })),
        ...blockedBy.map((b) => ({ type: 'blocked_by', relatedIssue: { identifier: `ENG-${b}` } })),
      ],
    },
    children: {
      nodes: children.map((c) => ({
        id: `uuid-${c}`,
        completedAt: null,
        state: { name: 'Todo', type: 'unstarted' },
      })),
    },
  });

  await mockLinearGraphql(page, {
    scheduleMock,
    handlers: {
      projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Hierarchy Project' }] } }),
      projectExternalLinks: () => ({ project: { url: null, externalLinks: { nodes: [] } } }),
      project: () =>
        gqlProject({
          name: 'Hierarchy Project',
          startDate: isoOffsetDays(-5),
          targetDate: isoOffsetDays(30),
          issues: [
            issue(200, 'Valve program', 2, 12, 'Andrew Phillips', null, 'Valve program details'),
            issue(201, 'Valve seat design', 1, 4, 'Andrew Phillips', 200),
            issue(202, 'Valve needle test', 3, 8, 'Nate Jones', 200),
            issue(203, 'Needle calibration', 3, 9, 'Nate Jones', 201),
            issue(210, 'Commissioning plan', 2, 16, 'Nate Jones', null),
            issue(220, 'Urgent standalone', 1, 2, 'Andrew Phillips', null),
          ],
        }),
      relations: () => ({
        issues: {
          nodes: [
            relation(200, [], [], [201, 202]),
            relation(201, [210, 202], [], [203]),
            relation(202, [210], [201], []),
            relation(203, [], [], []),
            relation(210, [], [201, 202], []),
            relation(220, [], [], []),
          ],
        },
      }),
      workflowStates: () => ({
        workflowStates: { nodes: [{ id: 'st-1', name: 'Todo', type: 'unstarted', position: 0 }] },
      }),
    },
  });
}

interface MockProjectRelation {
  id: string;
  projectId: string;
  relatedProjectId: string;
  anchorType: 'start' | 'end' | 'milestone';
  relatedAnchorType: 'start' | 'end' | 'milestone';
  projectMilestoneId?: string | null;
  relatedProjectMilestoneId?: string | null;
}

export interface MockInitiativeWorkspaceOptions {
  extraProjectCount?: number;
  initialQuery?: string;
  projectRelations?: MockProjectRelation[];
  projectOverrides?: Record<
    string,
    {
      startDate?: string | null;
      targetDate?: string | null;
      status?: { id: string; name: string; type: string };
      completedAt?: string | null;
      canceledAt?: string | null;
      initiatives?: { nodes: Array<{ id: string }> };
      milestones?: Array<{ id: string; name: string; targetDate: string | null }>;
    }
  >;
}

/**
 * Mocks a multi-level Initiative / Sub-initiative / Project workspace for E2E tests.
 * Supports flat InitiativesDirectory, ProjectDirectory, ProjectStatuses, ExternalProjectMilestones,
 * lazy project(id:) issue loading, projectUpdate, initiativeUpdate, and entityExternalLinkCreate.
 */
export async function mockInitiativeWorkspace(page: Page, options: MockInitiativeWorkspaceOptions = {}) {
  const extraCount = options.extraProjectCount ?? 0;
  await blockFonts(page);
  await bootApp(page, { selectedProject: null });

  const projectIssueFetches: string[] = [];
  const projectUpdates: Array<{ id: string; input: Record<string, unknown> }> = [];
  const initiativeUpdates: Array<{ id: string; input: Record<string, unknown> }> = [];
  const externalLinkCreates: Array<Record<string, unknown>> = [];
  const relationCreates: Array<{ issueId: string; relatedIssueId: string }> = [];
  const relationDeletes: Array<{ id: string }> = [];

  const initiativesState: Array<{
    id: string;
    slugId: string;
    name: string;
    description: string;
    content: string;
    url: string;
    status: string;
    health: string | null;
    priority: number;
    targetDate: string | null;
    targetDateResolution: string | null;
    completedAt: string | null;
    archivedAt: string | null;
    parentInitiative: { id: string } | null;
    owner: { id: string; name: string } | null;
  }> = [
    {
      id: 'init-root',
      slugId: 'I-7',
      name: 'BC15 Gen 1',
      description: 'Multi-year nuclear program',
      content: 'Program charter\n\n**GanttSmart Schedule**\nstart: 2026-01-15',
      url: 'https://linear.app/bluecoreenergy/initiative/I-7',
      status: 'Active',
      health: 'onTrack',
      priority: 1,
      targetDate: '2028-12-31',
      targetDateResolution: 'year',
      completedAt: null,
      archivedAt: null,
      parentInitiative: null,
      owner: { id: 'usr-1', name: 'Demo User' },
    },
    {
      id: 'init-ops',
      slugId: 'I-13',
      name: 'Operations Software',
      description: 'Control & plant software',
      content: '',
      url: 'https://linear.app/bluecoreenergy/initiative/I-13',
      status: 'Planned',
      health: 'atRisk',
      priority: 2,
      targetDate: null,
      targetDateResolution: null,
      completedAt: null,
      archivedAt: null,
      parentInitiative: { id: 'init-root' },
      owner: { id: 'usr-2', name: 'Nate Jones' },
    },
  ];

  const projectsState: Array<{
    id: string;
    slugId: string | null;
    name: string;
    description: string;
    url: string;
    startDate: string | null;
    startDateResolution: string | null;
    targetDate: string | null;
    targetDateResolution: string | null;
    priority: number;
    completedAt: string | null;
    canceledAt: string | null;
    archivedAt: string | null;
    status: { id: string; name: string; type: string };
    lead: { id: string; name: string } | null;
    initiatives: { nodes: Array<{ id: string }> };
    milestones: Array<{ id: string; name: string; targetDate: string | null }>;
  }> = [
    {
      id: 'proj-ops-mvp',
      slugId: 'a1b2c3d4e5f6',
      name: 'Ops MVP',
      description: 'First operations release',
      url: 'https://linear.app/bluecoreenergy/project/ops-mvp',
      startDate: '2026-03-01',
      startDateResolution: null,
      targetDate: '2026-09-30',
      targetDateResolution: null,
      priority: 2,
      completedAt: null,
      canceledAt: null,
      archivedAt: null,
      status: { id: 'ps-started', name: 'In Progress', type: 'started' },
      lead: { id: 'usr-1', name: 'Demo User' },
      initiatives: { nodes: [{ id: 'init-ops' }] },
      milestones: [{ id: 'ms-ops-1', name: 'Ops Beta', targetDate: '2026-07-15' }],
    },
    {
      id: 'proj-core',
      slugId: '9f8e7d6c5b4a',
      name: 'Shared Core',
      description: 'Core platform services',
      url: 'https://linear.app/bluecoreenergy/project/shared-core',
      startDate: '2026-02-01',
      startDateResolution: null,
      targetDate: '2027-06-30',
      targetDateResolution: 'quarter',
      priority: 1,
      completedAt: null,
      canceledAt: null,
      archivedAt: null,
      status: { id: 'ps-planned', name: 'Planned', type: 'planned' },
      lead: { id: 'usr-2', name: 'Nate Jones' },
      initiatives: { nodes: [{ id: 'init-root' }] },
      milestones: [{ id: 'ms-core-1', name: 'Core GA', targetDate: '2027-03-01' }],
    },
    ...Array.from({ length: extraCount }, (_, i) => ({
      id: `proj-extra-${i + 1}`,
      slugId: `ext${String(i + 1).padStart(9, '0')}`,
      name: `Workstream ${String(i + 1).padStart(2, '0')}`,
      description: '',
      url: `https://linear.app/bluecoreenergy/project/ws-${i + 1}`,
      startDate: '2026-04-01',
      startDateResolution: null,
      targetDate: '2027-11-30',
      targetDateResolution: null,
      priority: 3,
      completedAt: null,
      canceledAt: null,
      archivedAt: null,
      status: { id: 'ps-planned', name: 'Planned', type: 'planned' },
      lead: { id: 'usr-1', name: 'Demo User' },
      initiatives: { nodes: [{ id: 'init-root' }] },
      milestones: [],
    })),
  ].map((p) => {
    const ov = options.projectOverrides?.[p.id];
    return ov ? { ...p, ...ov } : p;
  });

  const issuesByProject: Record<string, unknown[]> = {
    'proj-ops-mvp': [
      gqlIssue({
        id: 'uuid-ops-1',
        identifier: 'OPS-1',
        title: 'Telemetry ingestion',
        description: 'start: 2026-03-05',
        dueDate: '2026-05-15',
        priority: 2,
        state: { name: 'In Progress', type: 'started' },
        canceledAt: null,
        assignee: { id: 'usr-1', name: 'Demo User' },
        parent: null,
      }),
      gqlIssue({
        id: 'uuid-ops-2',
        identifier: 'OPS-2',
        title: 'Parser sub-task',
        description: 'start: 2026-03-10',
        dueDate: '2026-04-20',
        priority: 3,
        state: { name: 'Todo', type: 'unstarted' },
        canceledAt: null,
        assignee: { id: 'usr-2', name: 'Nate Jones' },
        parent: { id: 'uuid-ops-1', identifier: 'OPS-1' },
      }),
    ],
    'proj-core': [
      gqlIssue({
        id: 'uuid-core-1',
        identifier: 'CORE-1',
        title: 'Core gateway',
        description: 'start: 2026-06-01',
        dueDate: '2026-09-01',
        priority: 1,
        state: { name: 'Todo', type: 'unstarted' },
        canceledAt: null,
        assignee: { id: 'usr-2', name: 'Nate Jones' },
        parent: null,
      }),
    ],
  };

  const relationsByIssueId: Record<string, unknown> = {
    'uuid-ops-1': {
      id: 'uuid-ops-1',
      identifier: 'OPS-1',
      relations: { nodes: [{ type: 'blocks', relatedIssue: { identifier: 'CORE-1' } }] },
      children: { nodes: [{ id: 'uuid-ops-2', completedAt: null, state: { name: 'Todo', type: 'unstarted' } }] },
    },
    'uuid-ops-2': {
      id: 'uuid-ops-2',
      identifier: 'OPS-2',
      relations: { nodes: [] },
      children: { nodes: [] },
    },
    'uuid-core-1': {
      id: 'uuid-core-1',
      identifier: 'CORE-1',
      relations: { nodes: [{ type: 'blocked_by', relatedIssue: { identifier: 'OPS-1' } }] },
      children: { nodes: [] },
    },
  };

  await mockLinearGraphql(page, {
    handlers: {
      viewer: () => ({ viewer: { id: 'usr-1', name: 'Demo User' } }),
      initiativesDirectory: () => ({
        initiatives: { nodes: initiativesState, pageInfo: { hasNextPage: false, endCursor: null } },
      }),
      projectRelations: () => ({
        projectRelations: {
          nodes: (options.projectRelations ?? []).map((r) => ({
            id: r.id,
            type: 'dependency',
            archivedAt: null,
            anchorType: r.anchorType,
            relatedAnchorType: r.relatedAnchorType,
            project: { id: r.projectId },
            relatedProject: { id: r.relatedProjectId },
            projectMilestone: r.projectMilestoneId ? { id: r.projectMilestoneId } : null,
            relatedProjectMilestone: r.relatedProjectMilestoneId ? { id: r.relatedProjectMilestoneId } : null,
          })),
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      }),
      projects: () => ({
        projects: { nodes: projectsState, pageInfo: { hasNextPage: false, endCursor: null } },
      }),
      projectStatuses: () => ({
        projectStatuses: {
          nodes: [
            { id: 'ps-planned', name: 'Planned', type: 'planned', position: 0 },
            { id: 'ps-started', name: 'In Progress', type: 'started', position: 1 },
            { id: 'ps-completed', name: 'Completed', type: 'completed', position: 2 },
          ],
        },
      }),
      externalProjectMilestones: ({ variables }) => {
        const ids = (variables['ids'] as string[] | undefined) ?? [];
        return {
          projects: {
            nodes: projectsState
              .filter((p) => ids.includes(p.id))
              .map((p) => ({
                id: p.id,
                startDate: p.startDate,
                targetDate: p.targetDate,
                projectMilestones: { nodes: p.milestones },
              })),
          },
        };
      },
      initiativeExternalLinks: ({ variables }) => {
        const init = initiativesState.find((i) => i.id === variables['id']);
        return { initiative: { url: init?.url ?? null, externalLinks: { nodes: [] } } };
      },
      projectExternalLinks: ({ variables }) => {
        const proj = projectsState.find((p) => p.id === variables['id']);
        return { project: { url: proj?.url ?? null, externalLinks: { nodes: [] } } };
      },
      entityExternalLinkCreate: ({ variables }) => {
        const input = (variables['input'] as Record<string, unknown> | undefined) ?? {};
        externalLinkCreates.push(input);
        return {
          entityExternalLinkCreate: {
            success: true,
            entityExternalLink: {
              id: 'ext-1',
              label: typeof input['label'] === 'string' ? input['label'] : '',
              url: typeof input['url'] === 'string' ? input['url'] : '',
            },
          },
        };
      },
      projectSchedule: ({ variables }) => {
        const pid = typeof variables['id'] === 'string' ? variables['id'] : '';
        const proj = projectsState.find((p) => p.id === pid);
        return { project: proj ? { startDate: proj.startDate, targetDate: proj.targetDate } : null };
      },
      project: ({ variables }) => {
        const pid = typeof variables['id'] === 'string' ? variables['id'] : '';
        projectIssueFetches.push(pid);
        const proj = projectsState.find((p) => p.id === pid);
        return gqlProject({
          name: proj?.name ?? 'Project',
          startDate: proj?.startDate ?? null,
          targetDate: proj?.targetDate ?? null,
          milestones: proj?.milestones ?? [],
          issues: issuesByProject[pid] ?? [],
        });
      },
      relations: ({ variables }) => {
        const ids = (variables['ids'] as string[] | undefined) ?? [];
        return {
          issues: {
            nodes: ids.map((id) => relationsByIssueId[id]).filter(Boolean),
          },
        };
      },
      scheduleComments: () => ({ issues: { nodes: [] } }),
      workflowStates: () => ({
        workflowStates: {
          nodes: [
            { id: 'st-todo', name: 'Todo', type: 'unstarted', position: 0 },
            { id: 'st-started', name: 'In Progress', type: 'started', position: 1 },
            { id: 'st-done', name: 'Done', type: 'completed', position: 2 },
          ],
        },
      }),
      users: () => ({
        users: {
          nodes: [
            { id: 'usr-1', name: 'Demo User', displayName: 'Demo User', active: true },
            { id: 'usr-2', name: 'Nate Jones', displayName: 'Nate Jones', active: true },
          ],
        },
      }),
      initiativeSchedule: ({ variables }) => {
        const init = initiativesState.find((i) => i.id === variables['id']);
        return {
          initiative: init
            ? { content: init.content, description: init.description, targetDate: init.targetDate }
            : null,
        };
      },
      initiativeUpdate: ({ variables }) => {
        const id = typeof variables['id'] === 'string' ? variables['id'] : '';
        const rawInput = (variables['input'] as Record<string, unknown> | undefined) ?? {
          ...(variables['name'] !== undefined ? { name: variables['name'] } : {}),
          ...(variables['status'] !== undefined ? { status: variables['status'] } : {}),
          ...(variables['ownerId'] !== undefined ? { ownerId: variables['ownerId'] } : {}),
          ...(variables['priority'] !== undefined ? { priority: variables['priority'] } : {}),
        };
        initiativeUpdates.push({ id, input: rawInput });
        const init = initiativesState.find((i) => i.id === id);
        if (init) {
          if (typeof rawInput['name'] === 'string') init.name = rawInput['name'];
          if (typeof rawInput['content'] === 'string') init.content = rawInput['content'];
          if (rawInput['targetDate'] !== undefined) init.targetDate = (rawInput['targetDate'] as string | null) ?? null;
          if (rawInput['targetDateResolution'] !== undefined) {
            init.targetDateResolution = (rawInput['targetDateResolution'] as string | null) ?? null;
          }
          if (typeof rawInput['status'] === 'string') init.status = rawInput['status'];
          if ('ownerId' in rawInput) {
            const ownerId = (rawInput['ownerId'] as string | null) ?? null;
            const user = ownerId
              ? [
                  { id: 'usr-1', name: 'Demo User' },
                  { id: 'usr-2', name: 'Nate Jones' },
                ].find((u) => u.id === ownerId)
              : null;
            init.owner = user ? { id: user.id, name: user.name } : null;
          }
        }
        return { initiativeUpdate: { success: true } };
      },
      projectUpdate: ({ variables }) => {
        const id = typeof variables['id'] === 'string' ? variables['id'] : '';
        const rawInput = (variables['input'] as Record<string, unknown> | undefined) ?? {
          ...(variables['name'] !== undefined ? { name: variables['name'] } : {}),
          ...(variables['statusId'] !== undefined ? { statusId: variables['statusId'] } : {}),
          ...(variables['leadId'] !== undefined ? { leadId: variables['leadId'] } : {}),
          ...(variables['priority'] !== undefined ? { priority: variables['priority'] } : {}),
        };
        projectUpdates.push({ id, input: rawInput });
        const proj = projectsState.find((p) => p.id === id);
        if (proj) {
          if (typeof rawInput['name'] === 'string') proj.name = rawInput['name'];
          if (rawInput['startDate'] !== undefined) proj.startDate = (rawInput['startDate'] as string | null) ?? null;
          if (rawInput['startDateResolution'] !== undefined) {
            proj.startDateResolution = (rawInput['startDateResolution'] as string | null) ?? null;
          }
          if (rawInput['targetDate'] !== undefined) proj.targetDate = (rawInput['targetDate'] as string | null) ?? null;
          if (rawInput['targetDateResolution'] !== undefined) {
            proj.targetDateResolution = (rawInput['targetDateResolution'] as string | null) ?? null;
          }
          if (typeof rawInput['statusId'] === 'string') {
            const st = [
              { id: 'ps-planned', name: 'Planned', type: 'planned' },
              { id: 'ps-started', name: 'In Progress', type: 'started' },
              { id: 'ps-completed', name: 'Completed', type: 'completed' },
            ].find((s) => s.id === rawInput['statusId']);
            if (st) proj.status = st;
          }
          if ('leadId' in rawInput) {
            const leadId = (rawInput['leadId'] as string | null) ?? null;
            const user = leadId
              ? [
                  { id: 'usr-1', name: 'Demo User' },
                  { id: 'usr-2', name: 'Nate Jones' },
                ].find((u) => u.id === leadId)
              : null;
            proj.lead = user ? { id: user.id, name: user.name } : null;
          }
        }
        return { projectUpdate: { success: true } };
      },
      issueRelationCreate: ({ variables }) => {
        relationCreates.push({
          issueId: typeof variables['issueId'] === 'string' ? variables['issueId'] : '',
          relatedIssueId: typeof variables['relatedIssueId'] === 'string' ? variables['relatedIssueId'] : '',
        });
        return { issueRelationCreate: { success: true } };
      },
      issueRelationDelete: ({ variables }) => {
        relationDeletes.push({ id: typeof variables['id'] === 'string' ? variables['id'] : '' });
        return { issueRelationDelete: { success: true } };
      },
    },
  });

  return {
    projectIssueFetches,
    projectUpdates,
    initiativeUpdates,
    externalLinkCreates,
    relationCreates,
    relationDeletes,
  };
}
