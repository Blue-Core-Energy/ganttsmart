import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { linearRequestMock } = vi.hoisted(() => ({
  linearRequestMock: vi.fn<(_body: { query: string; variables?: Record<string, unknown> }) => Promise<Response>>(),
}));

vi.mock('@/backend', () => ({
  backend: {
    linearRequest: linearRequestMock,
  },
}));

import {
  EXTERNAL_PROJECT_MILESTONES_QUERY,
  FEEDBACK_TARGET_QUERY,
  GANTT_LINK_LABEL,
  ISSUE_BY_IDENTIFIER_QUERY,
  ISSUE_DETAILS_BATCH_SIZE,
  ISSUE_SCHEDULE_QUERY,
  PROJECT_RELATIONS_QUERY,
  SCHEDULE_COMMENTS_PER_ISSUE,
  SCHEDULE_COMMENTS_QUERY,
  SCHEDULE_COMMENT_BATCH_SIZE,
  formatScheduleComment,
  parseInitiativeStartDate,
  parseRetryAfterMs,
  parseScheduleComment,
  parseStartDate,
  stripScheduleBlockFromMarkdown,
  stripStartDateFromDescription,
  upsertScheduleBlockInMarkdown,
  pickScheduleComment,
  resolveIssueSchedule,
  updateInitiativeSchedule,
  updateIssueDueDate,
  updateIssueSchedule,
  updateIssueStartDate,
  updateMilestoneTargetDate,
  updateProjectSchedule,
  writeIssueScheduleImmediate,
  createEntityExternalLink,
  createFeedbackIssue,
  createIssueRelation,
  FeedbackTargetNotFoundError,
  clearAssignableUsersCache,
  DebounceCancelled,
  LinearAuthExpired,
  LinearError,
  LinearRateLimited,
  LinearRequestFailed,
  LinearTransient,
  debouncedApiCall,
  fetchAssignableUsers,
  fetchEntityExternalLinks,
  fetchIssueByIdentifier,
  fetchIssues,
  fetchProjectRelations,
  fetchProjects,
  fetchWorkflowStates,
  findActiveExternalLink,
  isCommentMissingError,
  isCommentPermissionError,
  isRetryableNetworkError,
  parseScheduleComments,
  removeIssueRelation,
  resolveFeedbackTarget,
  fetchViewer,
  updateIssueAssignee,
  updateIssueState,
  updateIssueTitle,
} from './linear';

type GqlCall = { query: string; variables?: Record<string, unknown> };
type RouteResult = Response | Promise<Response> | Record<string, unknown>;
type RouteHandler = RouteResult | ((body: GqlCall) => RouteResult);

function toResponsePromise(result: RouteResult): Promise<Response> {
  if (result instanceof Promise) return result;
  if (result instanceof Response) return Promise.resolve(result);
  return Promise.resolve(jsonResponse(result));
}

function routeByQuery(
  routes: Record<string, RouteHandler>,
  options?: {
    fallback?: RouteHandler;
    onCall?: (body: GqlCall) => void;
  },
) {
  linearRequestMock.mockImplementation((body: GqlCall) => {
    options?.onCall?.(body);
    for (const [needle, handler] of Object.entries(routes)) {
      if (body.query.includes(needle)) {
        const result = typeof handler === 'function' ? handler(body) : handler;
        return toResponsePromise(result);
      }
    }
    if (options?.fallback !== undefined) {
      const result = typeof options.fallback === 'function' ? options.fallback(body) : options.fallback;
      return toResponsePromise(result);
    }
    throw new Error(`Unexpected query: ${body.query}`);
  });
}

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify({ data }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function makeProjectPayload(overrides: Record<string, unknown> = {}) {
  return {
    project: {
      name: 'GanttSmart',
      startDate: null,
      targetDate: null,
      projectMilestones: { nodes: [] },
      issues: { nodes: [] },
      doneIssues: { nodes: [] },
      ...overrides,
    },
  };
}

function makeIssueNode(overrides: Record<string, unknown> = {}) {
  return {
    id: 'uuid-1',
    identifier: 'ENG-1',
    title: 'Active task',
    description: '',
    dueDate: '2026-11-20',
    url: 'https://linear.app/test/issue/ENG-1',
    priority: 2,
    state: { name: 'In Progress', type: 'started' },
    createdAt: '2026-11-01T00:00:00Z',
    completedAt: null,
    canceledAt: null,
    assignee: { id: 'user-1', name: 'Alice' },
    team: { id: 'team-1' },
    projectMilestone: null,
    ...overrides,
  };
}

describe('fetchIssues', () => {
  beforeEach(() => {
    linearRequestMock.mockReset();
  });

  it('requests canceledAt: { null: true } in GraphQL filters, ignores duplicate/canceled issues, and unifies completed issues', async () => {
    const capturedQueries: GqlCall[] = [];

    routeByQuery(
      {
        'project(id:': makeProjectPayload({
          issues: {
            nodes: [
              makeIssueNode({ id: 'uuid-1', identifier: 'ENG-1', title: 'Keep active' }),
              makeIssueNode({
                id: 'uuid-2',
                identifier: 'ENG-2',
                title: 'Duplicate by type',
                state: { name: 'Duplicate', type: 'duplicate' },
                canceledAt: '2026-11-02T00:00:00Z',
              }),
              makeIssueNode({
                id: 'uuid-3',
                identifier: 'ENG-3',
                title: 'Canceled by type',
                state: { name: 'Rejected', type: 'canceled' },
                canceledAt: '2026-11-02T00:00:00Z',
              }),
              makeIssueNode({
                id: 'uuid-4',
                identifier: 'ENG-4',
                title: 'Duplicate custom state without canceledAt',
                dueDate: null,
                state: { name: 'Duplicate', type: 'backlog' },
                canceledAt: null,
              }),
              makeIssueNode({
                id: 'uuid-5',
                identifier: 'ENG-5',
                title: 'Unscheduled active',
                dueDate: null,
                state: { name: 'Backlog', type: 'backlog' },
              }),
            ],
          },
          doneIssues: {
            nodes: [
              makeIssueNode({
                id: 'uuid-6',
                identifier: 'ENG-6',
                title: 'Completed task',
                state: { name: 'Done', type: 'completed' },
                completedAt: '2026-11-05T00:00:00Z',
              }),
              makeIssueNode({
                id: 'uuid-7',
                identifier: 'ENG-7',
                title: 'Done query leaked duplicate',
                state: { name: 'Duplicate', type: 'duplicate' },
                completedAt: '2026-11-05T00:00:00Z',
              }),
            ],
          },
        }),
        relations: {
          issues: {
            nodes: [
              {
                id: 'uuid-1',
                identifier: 'ENG-1',
                relations: {
                  nodes: [
                    {
                      type: 'blocks',
                      relatedIssue: { identifier: 'ENG-2', state: { name: 'Duplicate', type: 'duplicate' } },
                    },
                    { type: 'blocks', relatedIssue: { identifier: 'ENG-3' } },
                    { type: 'blocks', relatedIssue: { identifier: 'ENG-5' } },
                    {
                      type: 'blocked_by',
                      relatedIssue: {
                        identifier: 'EXT-9',
                        canceledAt: '2026-11-01T00:00:00Z',
                        state: { name: 'Duplicate', type: 'duplicate' },
                      },
                    },
                  ],
                },
                children: {
                  nodes: [
                    {
                      id: 'c1',
                      completedAt: '2026-11-03T00:00:00Z',
                      canceledAt: null,
                      state: { name: 'Done', type: 'completed' },
                    },
                    { id: 'c2', completedAt: null, canceledAt: null, state: { name: 'Todo', type: 'unstarted' } },
                    {
                      id: 'c3',
                      completedAt: null,
                      canceledAt: '2026-11-03T00:00:00Z',
                      state: { name: 'Duplicate', type: 'duplicate' },
                    },
                    {
                      id: 'c4',
                      completedAt: null,
                      canceledAt: '2026-11-03T00:00:00Z',
                      state: { name: 'Canceled', type: 'canceled' },
                    },
                  ],
                },
              },
              {
                id: 'uuid-5',
                identifier: 'ENG-5',
                relations: {
                  nodes: [{ type: 'blocked_by', relatedIssue: { identifier: 'ENG-1' } }],
                },
                children: { nodes: [] },
              },
              {
                id: 'uuid-6',
                identifier: 'ENG-6',
                relations: { nodes: [] },
                children: { nodes: [] },
              },
            ],
          },
        },
      },
      { onCall: (body) => capturedQueries.push(body) },
    );

    const result = await fetchIssues('proj-1');

    expect(capturedQueries[0]?.query).toContain('canceledAt: { null: true }');
    // Only non-ignored issue IDs (active + completed) should be fetched in Query 2
    expect(capturedQueries[1]?.variables).toEqual({ ids: ['uuid-1', 'uuid-5', 'uuid-6'] });

    expect(result.tasks.map((t) => t.id)).toEqual(['ENG-1', 'ENG-6']);
    expect(result.tasks[0]).toMatchObject({ projectId: 'proj-1', projectName: 'GanttSmart' });
    expect(result.unscheduledTasks.map((t) => t.id)).toEqual(['ENG-5']);
    expect(result.unscheduledTasks[0]).toMatchObject({ projectId: 'proj-1', projectName: 'GanttSmart' });
    expect(result.externalProjects).toEqual([]);
    expect(capturedQueries.some((c) => c.query.includes('ExternalProjectMilestones'))).toBe(false);

    // Relations to ignored duplicate/canceled issues are stripped
    expect(result.tasks[0]?.blocks).toEqual(['ENG-5']);
    expect(result.tasks[0]?.blockedBy).toEqual([]);

    // Sub-issue progress ignores duplicate and canceled children (1 completed / 2 active = 50%)
    expect(result.tasks[0]?.totalChildren).toBe(2);
    expect(result.tasks[0]?.completedChildren).toBe(1);
    expect(result.tasks[0]?.progress).toBe(50);
  });

  it('ignores issues marked with an outgoing duplicate relation even if state is still unstarted', async () => {
    routeByQuery(
      {
        'project(id:': makeProjectPayload({
          targetDate: '2026-11-30',
          issues: {
            nodes: [
              makeIssueNode({ id: 'uuid-1', identifier: 'ENG-1', title: 'Canonical issue' }),
              makeIssueNode({
                id: 'uuid-2',
                identifier: 'ENG-2',
                title: 'Duplicate via relation',
                state: { name: 'Todo', type: 'unstarted' },
              }),
            ],
          },
        }),
      },
      {
        fallback: {
          issues: {
            nodes: [
              {
                id: 'uuid-1',
                identifier: 'ENG-1',
                relations: { nodes: [{ type: 'blocks', relatedIssue: { identifier: 'ENG-2' } }] },
                children: { nodes: [] },
              },
              {
                id: 'uuid-2',
                identifier: 'ENG-2',
                relations: { nodes: [{ type: 'duplicate', relatedIssue: { identifier: 'ENG-1' } }] },
                children: { nodes: [] },
              },
            ],
          },
        },
      },
    );

    const result = await fetchIssues('proj-1');
    expect(result.tasks.map((t) => t.id)).toEqual(['ENG-1']);
    expect(result.tasks[0]?.blocks).toEqual([]);
    expect(result.unscheduledTasks).toEqual([]);
  });

  it('skips the relations query when all project issues are duplicate or canceled', async () => {
    linearRequestMock.mockResolvedValueOnce(
      jsonResponse({
        project: {
          name: 'Empty Project',
          startDate: null,
          targetDate: null,
          projectMilestones: { nodes: [] },
          issues: {
            nodes: [
              makeIssueNode({
                id: 'uuid-1',
                identifier: 'ENG-1',
                state: { name: 'Duplicate', type: 'duplicate' },
                canceledAt: '2026-11-02T00:00:00Z',
              }),
              makeIssueNode({
                id: 'uuid-2',
                identifier: 'ENG-2',
                state: { name: 'Canceled', type: 'canceled' },
                canceledAt: '2026-11-02T00:00:00Z',
              }),
            ],
          },
          doneIssues: { nodes: [] },
        },
      }),
    );

    const result = await fetchIssues('proj-1');
    expect(linearRequestMock).toHaveBeenCalledTimes(1);
    expect(result.tasks).toEqual([]);
    expect(result.unscheduledTasks).toEqual([]);
  });

  it('unifies scheduled completed tasks into tasks and fetches relations/children for them', async () => {
    routeByQuery({
      'project(id:': makeProjectPayload({
        name: 'Unified Project',
        startDate: '2026-05-01',
        targetDate: '2026-05-30',
        issues: {
          nodes: [
            makeIssueNode({
              id: 'uuid-active',
              identifier: 'ENG-2',
              title: 'Active work',
              description: 'start: 05-05-26',
              dueDate: '2026-05-12',
              url: 'https://linear.app/test/ENG-2',
              priority: 2,
              state: { name: 'In Progress', type: 'started' },
              createdAt: '2026-05-01T00:00:00Z',
            }),
          ],
        },
        doneIssues: {
          nodes: [
            makeIssueNode({
              id: 'uuid-done',
              identifier: 'ENG-1',
              title: 'Done work',
              description: 'start: 01-05-26',
              dueDate: '2026-05-04',
              url: 'https://linear.app/test/ENG-1',
              priority: 1,
              state: { name: 'Done', type: 'completed' },
              createdAt: '2026-04-28T00:00:00Z',
              completedAt: '2026-05-04T12:00:00Z',
              assignee: { name: 'Bob' },
            }),
          ],
        },
      }),
      relations: (body) => {
        expect(body.variables?.['ids']).toEqual(['uuid-active', 'uuid-done']);
        return {
          issues: {
            nodes: [
              {
                id: 'uuid-done',
                identifier: 'ENG-1',
                relations: { nodes: [{ type: 'blocks', relatedIssue: { identifier: 'ENG-2' } }] },
                children: {
                  nodes: [
                    {
                      id: 'c1',
                      completedAt: '2026-05-03T00:00:00Z',
                      canceledAt: null,
                      state: { name: 'Done', type: 'completed' },
                    },
                  ],
                },
              },
              {
                id: 'uuid-active',
                identifier: 'ENG-2',
                relations: { nodes: [{ type: 'blocked_by', relatedIssue: { identifier: 'ENG-1' } }] },
                children: { nodes: [] },
              },
            ],
          },
        };
      },
    });

    const result = await fetchIssues('proj-1');
    expect(result.projectName).toBe('Unified Project');
    expect(result.unscheduledTasks).toEqual([]);
    expect(result.tasks.map((t) => t.id)).toEqual(['ENG-1', 'ENG-2']);
    expect(result.tasks[0]).toMatchObject({
      id: 'ENG-1',
      statusType: 'completed',
      blocks: ['ENG-2'],
      totalChildren: 1,
      completedChildren: 1,
      progress: 100,
    });
    expect(result.tasks[1]).toMatchObject({
      id: 'ENG-2',
      statusType: 'started',
      blockedBy: ['ENG-1'],
    });
  });

  it('omits completed tasks that have neither dueDate nor project targetDate', async () => {
    routeByQuery(
      {
        'project(id:': makeProjectPayload({
          name: 'No Target Project',
          doneIssues: {
            nodes: [
              makeIssueNode({
                id: 'uuid-done-undated',
                identifier: 'ENG-9',
                title: 'Undated done',
                description: null,
                dueDate: null,
                url: 'https://linear.app/test/ENG-9',
                priority: 2,
                state: { name: 'Done', type: 'completed' },
                createdAt: '2026-05-01T00:00:00Z',
                completedAt: '2026-05-02T00:00:00Z',
                assignee: null,
              }),
            ],
          },
        }),
      },
      { fallback: { issues: { nodes: [] } } },
    );

    const result = await fetchIssues('proj-2');
    expect(result.tasks).toEqual([]);
    expect(result.unscheduledTasks).toEqual([]);
  });

  it('extracts cross-project dependencies from Query 2 without extra requests and deduplicates shared blockers', async () => {
    const queries: string[] = [];
    routeByQuery(
      {
        'project(id:': makeProjectPayload({
          name: 'Commissioning',
          startDate: '2026-05-01',
          targetDate: '2026-06-01',
          issues: {
            nodes: [
              makeIssueNode({ id: 'uuid-1', identifier: 'COMM-1', title: 'Loop check', dueDate: '2026-05-20' }),
              makeIssueNode({ id: 'uuid-2', identifier: 'COMM-2', title: 'Pressure test', dueDate: '2026-05-25' }),
            ],
          },
        }),
        ScheduleComments: { issues: { nodes: [] } },
        ExternalProjectMilestones: {
          projects: {
            nodes: [
              {
                id: 'proj-ops',
                startDate: '2026-05-10',
                targetDate: '2026-06-10',
                projectMilestones: {
                  nodes: [
                    {
                      id: 'ms-ops-1',
                      name: 'Go Live',
                      description: null,
                      targetDate: '2026-06-08',
                      sortOrder: 1,
                      createdAt: null,
                      updatedAt: null,
                    },
                  ],
                },
              },
              {
                id: 'proj-ctrl',
                startDate: '2026-04-15',
                targetDate: '2026-05-30',
                projectMilestones: {
                  nodes: [
                    {
                      id: 'ms-ctrl-2',
                      name: 'FAT Complete',
                      description: 'Factory acceptance',
                      targetDate: '2026-05-28',
                      sortOrder: 2,
                      createdAt: '2026-04-01T00:00:00Z',
                      updatedAt: '2026-04-02T00:00:00Z',
                    },
                    {
                      id: 'ms-ctrl-1',
                      name: 'Panel Build',
                      description: null,
                      targetDate: '2026-05-12',
                      sortOrder: 1,
                      createdAt: null,
                      updatedAt: null,
                    },
                  ],
                },
              },
            ],
          },
        },
      },
      {
        onCall: (body) => queries.push(body.query),
        fallback: {
          issues: {
            nodes: [
              {
                id: 'uuid-1',
                identifier: 'COMM-1',
                relations: {
                  nodes: [
                    {
                      type: 'blocked_by',
                      relatedIssue: {
                        id: 'ext-ctrl-1',
                        identifier: 'CTRL-42',
                        title: 'Wire PLC panel',
                        description: 'start: 02-05-26',
                        dueDate: '2026-05-15',
                        url: 'https://linear.app/test/CTRL-42',
                        priority: 1,
                        completedAt: null,
                        canceledAt: null,
                        state: { name: 'In Progress', type: 'started' },
                        assignee: { name: 'Carol' },
                        team: { id: 'team-ctrl' },
                        projectMilestone: { id: 'ms-ctrl-1' },
                        project: {
                          id: 'proj-ctrl',
                          name: 'Controls',
                          startDate: '2026-04-15',
                          targetDate: '2026-05-30',
                        },
                      },
                    },
                    {
                      // Same-project unscheduled/known issue should never be duplicated as external
                      type: 'blocks',
                      relatedIssue: {
                        id: 'uuid-2',
                        identifier: 'COMM-2',
                        title: 'Pressure test',
                        project: { id: 'proj-1', name: 'Commissioning', targetDate: '2026-06-01' },
                      },
                    },
                  ],
                },
                children: { nodes: [] },
              },
              {
                id: 'uuid-2',
                identifier: 'COMM-2',
                relations: {
                  nodes: [
                    {
                      // Same external blocker linked to second local issue — deduplicated
                      type: 'blocked_by',
                      relatedIssue: {
                        id: 'ext-ctrl-1',
                        identifier: 'CTRL-42',
                        title: 'Wire PLC panel',
                        description: 'start: 02-05-26',
                        dueDate: '2026-05-15',
                        url: 'https://linear.app/test/CTRL-42',
                        priority: 1,
                        completedAt: null,
                        canceledAt: null,
                        state: { name: 'In Progress', type: 'started' },
                        assignee: { name: 'Carol' },
                        team: { id: 'team-ctrl' },
                        project: { id: 'proj-ctrl', name: 'Controls', targetDate: '2026-05-30' },
                      },
                    },
                    {
                      // External issue with no dueDate falls back to its project.targetDate (isDueImplicit)
                      type: 'blocks',
                      relatedIssue: {
                        id: 'ext-ops-1',
                        identifier: 'OPS-7',
                        title: 'Site handover',
                        description: null,
                        dueDate: null,
                        url: 'https://linear.app/test/OPS-7',
                        priority: 3,
                        completedAt: null,
                        canceledAt: null,
                        state: { name: 'Todo', type: 'unstarted' },
                        assignee: null,
                        team: { id: 'team-ops' },
                        project: { id: 'proj-ops', name: 'Operations', targetDate: '2026-06-10' },
                      },
                    },
                    {
                      // Unscheduled external issue (no dueDate and no project targetDate)
                      type: 'blocked_by',
                      relatedIssue: {
                        id: 'ext-unsched',
                        identifier: 'CTRL-99',
                        title: 'Undated sensor check',
                        description: null,
                        dueDate: null,
                        url: 'https://linear.app/test/CTRL-99',
                        priority: 4,
                        completedAt: null,
                        canceledAt: null,
                        state: { name: 'Backlog', type: 'backlog' },
                        assignee: null,
                        team: { id: 'team-ctrl' },
                        project: { id: 'proj-ctrl', name: 'Controls', targetDate: null },
                      },
                    },
                    {
                      // Canceled external issue should be ignored completely
                      type: 'blocked_by',
                      relatedIssue: {
                        id: 'ext-canceled',
                        identifier: 'CTRL-88',
                        title: 'Canceled task',
                        canceledAt: '2026-05-01T00:00:00Z',
                        state: { name: 'Canceled', type: 'canceled' },
                        project: { id: 'proj-ctrl', name: 'Controls', targetDate: '2026-05-30' },
                      },
                    },
                  ],
                },
                children: { nodes: [] },
              },
            ],
          },
        },
      },
    );

    const result = await fetchIssues('proj-1');
    // project query, relations/children query, then ScheduleComments + ExternalProjectMilestones in parallel
    expect(linearRequestMock).toHaveBeenCalledTimes(4);
    expect(queries[1]).toContain('project {');
    expect(queries[1]).toContain('startDate');
    expect(queries[1]).toContain('projectMilestone { id');
    expect(queries[1]).not.toMatch(/\bparent\s*\{/);
    expect(queries.some((q) => q.includes('ScheduleComments'))).toBe(true);
    expect(queries.some((q) => q.includes('ExternalProjectMilestones'))).toBe(true);

    expect(result.tasks[0]).toMatchObject({
      id: 'COMM-1',
      projectId: 'proj-1',
      projectName: 'Commissioning',
    });

    expect(result.externalTasks).toHaveLength(2);
    expect(result.externalTasks[0]).toMatchObject({
      id: 'CTRL-42',
      uuid: 'ext-ctrl-1',
      isExternal: true,
      parentId: null,
      milestoneId: 'ms-ctrl-1',
      projectId: 'proj-ctrl',
      projectName: 'Controls',
      startDate: '2026-05-02',
      due: '2026-05-15',
      blocks: ['COMM-1', 'COMM-2'],
      blockedBy: [],
      teamId: 'team-ctrl',
    });
    expect(result.externalTasks[0]?.isDueImplicit).toBeUndefined();

    expect(result.externalTasks[1]).toMatchObject({
      id: 'OPS-7',
      uuid: 'ext-ops-1',
      isExternal: true,
      milestoneId: null,
      projectId: 'proj-ops',
      projectName: 'Operations',
      due: '2026-06-10',
      isDueImplicit: true,
      blocks: [],
      blockedBy: ['COMM-2'],
    });

    expect(result.externalUnscheduledTasks).toHaveLength(1);
    expect(result.externalUnscheduledTasks[0]).toMatchObject({
      id: 'CTRL-99',
      isExternal: true,
      isUnscheduledExternal: true,
      parentId: null,
      projectName: 'Controls',
      blocks: ['COMM-2'],
    });
    expect(result.tasks.find((t) => t.id === 'COMM-2')?.blockedBy).toEqual(['CTRL-42', 'CTRL-99']);

    expect(result.externalProjects).toEqual([
      {
        id: 'proj-ctrl',
        name: 'Controls',
        startDate: '2026-04-15',
        targetDate: '2026-05-30',
        milestones: [
          {
            id: 'ms-ctrl-1',
            name: 'Panel Build',
            targetDate: '2026-05-12',
            sortOrder: 1,
          },
          {
            id: 'ms-ctrl-2',
            name: 'FAT Complete',
            targetDate: '2026-05-28',
            description: 'Factory acceptance',
            sortOrder: 2,
            createdAt: '2026-04-01T00:00:00Z',
            updatedAt: '2026-04-02T00:00:00Z',
          },
        ],
      },
      {
        id: 'proj-ops',
        name: 'Operations',
        startDate: '2026-05-10',
        targetDate: '2026-06-10',
        milestones: [
          {
            id: 'ms-ops-1',
            name: 'Go Live',
            targetDate: '2026-06-08',
            sortOrder: 1,
          },
        ],
      },
    ]);
  });

  it('maps labels, team, cycle, milestone, estimate, subIssues, and timestamps without fetching comments (IT-294)', async () => {
    routeByQuery(
      {
        'project(id:': makeProjectPayload({
          issues: {
            nodes: [
              makeIssueNode({
                id: 'uuid-1',
                identifier: 'ENG-1',
                title: 'Full metadata issue',
                estimate: 3,
                createdAt: '2026-05-01T10:00:00Z',
                updatedAt: '2026-05-05T12:00:00Z',
                team: { id: 'team-1', name: 'Engineering', key: 'ENG' },
                cycle: { id: 'cyc-24', name: 'Cycle 24', number: 24, startsAt: '2026-05-01', endsAt: '2026-05-14' },
                projectMilestone: { id: 'ms-1', name: 'Beta', targetDate: '2026-05-20' },
                parent: { identifier: 'ENG-0', title: 'Epic Parent' },
              }),
            ],
          },
        }),
        ScheduleComments: { issues: { nodes: [] } },
      },
      {
        fallback: {
          issues: {
            nodes: [
              {
                id: 'uuid-1',
                identifier: 'ENG-1',
                labels: { nodes: [{ id: 'lbl-1', name: 'Safety', color: '#ef4444' }] },
                relations: { nodes: [] },
                children: {
                  nodes: [
                    {
                      id: 'child-1',
                      identifier: 'ENG-2',
                      title: 'Subtask A',
                      completedAt: null,
                      state: { name: 'In Progress', type: 'started' },
                    },
                  ],
                },
              },
            ],
          },
        },
      },
    );

    const res = await fetchIssues('proj-1');
    expect(res.tasks[0]).toMatchObject({
      teamName: 'Engineering',
      teamKey: 'ENG',
      estimate: 3,
      createdAt: '2026-05-01T10:00:00Z',
      updatedAt: '2026-05-05T12:00:00Z',
      cycle: { id: 'cyc-24', name: 'Cycle 24', number: 24, startsAt: '2026-05-01', endsAt: '2026-05-14' },
      milestoneName: 'Beta',
      milestoneTargetDate: '2026-05-20',
      parentId: 'ENG-0',
      parentTitle: 'Epic Parent',
      labels: [{ id: 'lbl-1', name: 'Safety', color: '#ef4444' }],
      subIssues: [
        { id: 'child-1', identifier: 'ENG-2', title: 'Subtask A', status: 'In Progress', statusType: 'started' },
      ],
    });
  });

  it('degrades gracefully when ExternalProjectMilestones fails and batches >25 external projects', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const milestoneBatches: string[][] = [];

    routeByQuery(
      {
        'project(id:': makeProjectPayload({
          name: 'Main',
          targetDate: '2026-06-01',
          issues: {
            nodes: [makeIssueNode({ id: 'uuid-1', identifier: 'MAIN-1', title: 'Main issue' })],
          },
        }),
        ScheduleComments: { issues: { nodes: [] } },
        ExternalProjectMilestones: (body) => {
          milestoneBatches.push((body.variables?.['ids'] as string[] | undefined) ?? []);
          return Promise.reject(new Error('milestones unavailable'));
        },
      },
      {
        fallback: {
          issues: {
            nodes: [
              {
                id: 'uuid-1',
                identifier: 'MAIN-1',
                relations: {
                  nodes: Array.from({ length: 27 }, (_, i) => ({
                    type: 'blocked_by',
                    relatedIssue: {
                      id: `ext-${i}`,
                      identifier: `EXT-${i}`,
                      title: `Ext ${i}`,
                      dueDate: '2026-05-10',
                      state: { name: 'Todo', type: 'unstarted' },
                      project: {
                        id: `proj-ext-${String(i).padStart(2, '0')}`,
                        name: `Project ${String(i).padStart(2, '0')}`,
                        startDate: '2026-05-01',
                        targetDate: '2026-05-20',
                      },
                    },
                  })),
                },
                children: { nodes: [] },
              },
            ],
          },
        },
      },
    );

    const result = await fetchIssues('proj-1');
    expect(milestoneBatches).toHaveLength(2);
    expect(milestoneBatches[0]).toHaveLength(25);
    expect(milestoneBatches[1]).toHaveLength(2);
    expect(result.externalProjects).toHaveLength(27);
    expect(result.externalProjects[0]).toEqual({
      id: 'proj-ext-00',
      name: 'Project 00',
      startDate: '2026-05-01',
      targetDate: '2026-05-20',
      milestones: [],
    });
    expect(estimateLinearQueryComplexity(EXTERNAL_PROJECT_MILESTONES_QUERY)).toBeLessThan(10000);
    warn.mockRestore();
  });
});

/**
 * Estimate static GraphQL query complexity using Linear's documented rules:
 * - scalar field: 0.1
 * - object field: 1 + children
 * - paginated connection (has `nodes { ... }`): `first` (default 50) * node cost
 */
function estimateLinearQueryComplexity(query: string): number {
  const tokens: string[] = [];
  let i = 0;
  while (i < query.length) {
    const ch = query[i] ?? '';
    if (/\s|,/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '#') {
      while (i < query.length && query[i] !== '\n') i++;
      continue;
    }
    if (ch === '"') {
      i++;
      while (i < query.length && query[i] !== '"') {
        if (query[i] === '\\') i++;
        i++;
      }
      i++;
      continue;
    }
    if (ch === '{' || ch === '}' || ch === '(' || ch === ')') {
      tokens.push(ch);
      i++;
      continue;
    }
    let j = i;
    while (j < query.length && !/[\s,{}()#"]/.test(query[j] ?? '')) j++;
    tokens.push(query.slice(i, j));
    i = j;
  }

  let pos = 0;
  if (tokens[pos] === 'query' || tokens[pos] === 'mutation') {
    pos++;
    if (tokens[pos] && tokens[pos] !== '{' && tokens[pos] !== '(') pos++;
    if (tokens[pos] === '(') {
      let depth = 1;
      pos++;
      while (pos < tokens.length && depth > 0) {
        if (tokens[pos] === '(') depth++;
        else if (tokens[pos] === ')') depth--;
        pos++;
      }
    }
  }

  function parseSelectionSet(): { cost: number; hasNodes: boolean; nodesCost: number } {
    pos++; // consume '{'
    let cost = 0;
    let hasNodes = false;
    let nodesCost = 0;

    while (pos < tokens.length && tokens[pos] !== '}') {
      const name = tokens[pos++] ?? '';
      // Skip alias if present (`alias: field`)
      const fieldName = name.endsWith(':') ? tokens[pos++] : name;
      let firstArg: number | null = null;

      if (tokens[pos] === '(') {
        let depth = 1;
        pos++;
        const argTokens: string[] = [];
        while (pos < tokens.length && depth > 0) {
          const t = tokens[pos++] ?? '';
          if (t === '(') depth++;
          else if (t === ')') {
            depth--;
            if (depth === 0) break;
          }
          argTokens.push(t);
        }
        const firstMatch = /\b(?:first|last):\s*(\d+)\b/.exec(argTokens.join(' '));
        if (firstMatch) {
          firstArg = Number(firstMatch[1]);
        }
      }

      if (tokens[pos] === '{') {
        const sub = parseSelectionSet();
        if (fieldName === 'nodes') {
          hasNodes = true;
          nodesCost = 1 + sub.cost;
        } else if (sub.hasNodes) {
          cost += 1 + (firstArg ?? 50) * sub.nodesCost;
        } else {
          cost += 1 + sub.cost;
        }
      } else {
        cost += 0.1;
      }
    }
    pos++; // consume '}'
    return { cost, hasNodes, nodesCost };
  }

  return Math.ceil(parseSelectionSet().cost);
}

describe('fetchIssues sub-issue parents', () => {
  beforeEach(() => {
    linearRequestMock.mockReset();
  });

  async function fetchWithParents() {
    const queries: string[] = [];
    routeByQuery(
      {
        'project(id:': makeProjectPayload({
          name: 'Hierarchy',
          issues: {
            nodes: [
              makeIssueNode({ id: 'uuid-1', identifier: 'ENG-1', title: 'Parent', parent: null }),
              makeIssueNode({
                id: 'uuid-2',
                identifier: 'ENG-2',
                title: 'Child',
                parent: { identifier: 'ENG-1' },
              }),
              // Older payloads (or issues outside the selection) may omit `parent` entirely
              makeIssueNode({ id: 'uuid-3', identifier: 'ENG-3', title: 'Plain' }),
            ],
          },
          doneIssues: {
            nodes: [
              makeIssueNode({
                id: 'uuid-4',
                identifier: 'ENG-4',
                title: 'Done child',
                state: { name: 'Done', type: 'completed' },
                completedAt: '2026-11-05T00:00:00Z',
                parent: { identifier: 'ENG-1' },
              }),
            ],
          },
        }),
      },
      {
        onCall: (body) => queries.push(body.query),
        fallback: { issues: { nodes: [] } },
      },
    );
    const result = await fetchIssues('proj-1');
    return { result, queries };
  }

  it('maps each issue parent to the parent identifier for active and completed issues', async () => {
    const { result } = await fetchWithParents();
    const byId = new Map(result.tasks.map((t) => [t.id, t]));
    expect(byId.get('ENG-1')?.parentId).toBeNull();
    expect(byId.get('ENG-2')?.parentId).toBe('ENG-1');
    expect(byId.get('ENG-3')?.parentId).toBeNull();
    expect(byId.get('ENG-4')?.parentId).toBe('ENG-1');
  });

  it('selects parent { identifier title } on both project issue connections', async () => {
    const { queries } = await fetchWithParents();
    const projectQuery = queries.find((q) => q.includes('project(id:')) ?? '';
    expect(projectQuery).not.toBe('');
    expect(projectQuery.match(/parent \{ identifier title \}/g)).toHaveLength(2);
  });

  it('keeps the project issues query far below Linear 10,000 complexity limit with parent selected', async () => {
    const { queries } = await fetchWithParents();
    const projectQuery = queries.find((q) => q.includes('project(id:')) ?? '';
    expect(projectQuery).not.toBe('');
    const withParent = estimateLinearQueryComplexity(projectQuery);
    const withoutParent = estimateLinearQueryComplexity(projectQuery.replaceAll('parent { identifier title }', ''));
    expect(withParent).toBeLessThan(10000);
    // parent is a single object per issue: a few percent of the query, not a multiplier
    expect(withParent - withoutParent).toBeLessThan(withoutParent * 0.25);

    const detailsQuery = queries.find((q) => q.includes('labels(first:')) ?? '';
    expect(detailsQuery).not.toBe('');
    expect(estimateLinearQueryComplexity(detailsQuery)).toBeLessThan(10000);
  });
});

describe('FEEDBACK_TARGET_QUERY complexity', () => {
  it('stays well below Linear 10,000 single-query complexity limit without nested label connections', () => {
    expect(FEEDBACK_TARGET_QUERY).not.toMatch(/\blabels\s*\(/);
    expect(FEEDBACK_TARGET_QUERY).toContain('eqIgnoreCase: "feature"');
    expect(FEEDBACK_TARGET_QUERY).toContain('eqIgnoreCase: "bug"');
    expect(FEEDBACK_TARGET_QUERY).toContain('type: { eq: "triage" }');

    const complexity = estimateLinearQueryComplexity(FEEDBACK_TARGET_QUERY);
    expect(complexity).toBeLessThan(4000);
    expect(complexity).toBeLessThan(10000);
  });
});

describe('resolveFeedbackTarget', () => {
  beforeEach(() => {
    linearRequestMock.mockReset();
  });

  it('resolves GanttSmart project, IT team, and Feature/Bug labels', async () => {
    linearRequestMock.mockResolvedValueOnce(
      jsonResponse({
        projects: {
          nodes: [
            {
              id: '0ac0d58d-1852-4d27-9fbc-944cabc5b492',
              name: 'GanttSmart',
              url: 'https://linear.app/bluecoreenergy/project/ganttsmart-5114378da6de',
              slugId: '5114378da6de',
              teams: {
                nodes: [
                  {
                    id: '2e7232fc-d509-4471-9922-e5f8c89459d3',
                    key: 'IT',
                    name: 'IT',
                  },
                ],
              },
            },
          ],
        },
        teams: { nodes: [] },
        issueLabels: {
          nodes: [
            {
              id: '6ef1fd41-af6d-48ec-ae08-2a529cfc0013',
              name: 'Feature',
              isGroup: false,
              team: { id: '2e7232fc-d509-4471-9922-e5f8c89459d3' },
            },
            {
              id: '79878471-e70d-405d-83b7-a50dd8a853fe',
              name: 'Bug',
              isGroup: false,
              team: { id: '2e7232fc-d509-4471-9922-e5f8c89459d3' },
            },
          ],
        },
        workflowStates: {
          nodes: [
            {
              id: 'st-triage-other',
              type: 'triage',
              team: { id: 'other-team-id' },
            },
            {
              id: '676b25df-f57b-42ca-b046-bd5987b7637f',
              type: 'triage',
              team: { id: '2e7232fc-d509-4471-9922-e5f8c89459d3' },
            },
          ],
        },
      }),
    );

    const target = await resolveFeedbackTarget();
    expect(target).toEqual({
      teamId: '2e7232fc-d509-4471-9922-e5f8c89459d3',
      teamKey: 'IT',
      teamName: 'IT',
      projectId: '0ac0d58d-1852-4d27-9fbc-944cabc5b492',
      projectName: 'GanttSmart',
      projectUrl: 'https://linear.app/bluecoreenergy/project/ganttsmart-5114378da6de',
      labelIds: {
        feature: '6ef1fd41-af6d-48ec-ae08-2a529cfc0013',
        bug: '79878471-e70d-405d-83b7-a50dd8a853fe',
      },
      triageStateId: '676b25df-f57b-42ca-b046-bd5987b7637f',
    });
  });

  it('falls back to top-level IT team and workspace issueLabels, ignoring groups and preferring team labels', async () => {
    linearRequestMock.mockResolvedValueOnce(
      jsonResponse({
        projects: {
          nodes: [
            {
              id: 'proj-gs',
              name: 'ganttsmart',
              url: null,
              slugId: '5114378da6de',
              teams: { nodes: [] },
            },
          ],
        },
        teams: {
          nodes: [
            { id: 'team-eng', key: 'ENG', name: 'Engineering' },
            { id: 'team-it', key: 'IT', name: 'IT' },
          ],
        },
        issueLabels: {
          nodes: [
            { id: 'lbl-feat-group', name: 'Feature', isGroup: true, team: { id: 'team-it' } },
            { id: 'lbl-feat-ws', name: 'feature', isGroup: false, team: null },
            { id: 'lbl-bug-ws', name: 'Bug', isGroup: false, team: null },
            { id: 'lbl-bug-other', name: 'Bug', isGroup: false, team: { id: 'team-eng' } },
            { id: 'lbl-bug-it', name: 'Bug', isGroup: false, team: { id: 'team-it' } },
          ],
        },
      }),
    );

    const target = await resolveFeedbackTarget();
    expect(target.teamId).toBe('team-it');
    expect(target.projectId).toBe('proj-gs');
    expect(target.labelIds).toEqual({
      feature: 'lbl-feat-ws',
      bug: 'lbl-bug-it',
    });
  });

  it('supports VITE_FEEDBACK_PROJECT_URL and VITE_FEEDBACK_TEAM_KEY overrides and project leadTeam fallback', async () => {
    linearRequestMock.mockResolvedValueOnce(
      jsonResponse({
        projects: {
          nodes: [
            {
              id: 'proj-custom',
              name: 'Custom Tracker',
              url: 'https://linear.app/acme/project/custom-tracker-abc999',
              slugId: 'abc999',
              teams: {
                nodes: [
                  {
                    id: 'team-ops',
                    key: 'OPS',
                    name: 'Operations',
                  },
                ],
              },
            },
          ],
        },
        teams: { nodes: [] },
        issueLabels: {
          nodes: [{ id: 'lbl-bug-ops', name: 'Bug', isGroup: false, team: { id: 'team-ops' } }],
        },
      }),
    );

    const target = await resolveFeedbackTarget({
      VITE_FEEDBACK_PROJECT_URL: 'https://linear.app/acme/project/custom-tracker-abc999',
      VITE_FEEDBACK_TEAM_KEY: 'OPS',
    });

    expect(target.projectId).toBe('proj-custom');
    expect(target.teamId).toBe('team-ops');
    expect(target.teamKey).toBe('OPS');
    expect(target.labelIds).toEqual({ feature: undefined, bug: 'lbl-bug-ops' });
  });

  it('throws FeedbackTargetNotFoundError when the workspace has no GanttSmart project', async () => {
    linearRequestMock.mockResolvedValueOnce(
      jsonResponse({
        projects: {
          nodes: [{ id: 'proj-other', name: 'Completely Different Project', teams: { nodes: [] } }],
        },
        teams: {
          nodes: [{ id: 'team-eng', key: 'ENG', name: 'Engineering' }],
        },
        issueLabels: { nodes: [] },
      }),
    );

    await expect(resolveFeedbackTarget()).rejects.toBeInstanceOf(FeedbackTargetNotFoundError);
  });
});

describe('createFeedbackIssue', () => {
  beforeEach(() => {
    linearRequestMock.mockReset();
  });

  it('creates a Feature Request issue with resolved team, project, and Feature label', async () => {
    const capturedCalls: GqlCall[] = [];

    routeByQuery(
      {
        FeedbackTarget: {
          projects: {
            nodes: [
              {
                id: 'proj-gs',
                name: 'GanttSmart',
                url: 'https://linear.app/bluecoreenergy/project/ganttsmart-5114378da6de',
                slugId: '5114378da6de',
                teams: {
                  nodes: [{ id: 'team-it', key: 'IT', name: 'IT' }],
                },
              },
            ],
          },
          teams: { nodes: [] },
          issueLabels: {
            nodes: [
              { id: 'lbl-feature', name: 'Feature', isGroup: false, team: { id: 'team-it' } },
              { id: 'lbl-bug', name: 'Bug', isGroup: false, team: { id: 'team-it' } },
            ],
          },
          workflowStates: {
            nodes: [{ id: 'st-triage-it', type: 'triage', team: { id: 'team-it' } }],
          },
        },
        issueCreate: {
          issueCreate: {
            success: true,
            issue: {
              id: 'issue-uuid-1',
              identifier: 'IT-99',
              title: 'Add CSV export',
              url: 'https://linear.app/bluecoreenergy/issue/IT-99',
            },
          },
        },
      },
      { onCall: (body) => capturedCalls.push(body) },
    );

    const created = await createFeedbackIssue({
      type: 'feature',
      title: '  Add CSV export  ',
      description: '### What would help?\nExport milestones to CSV.',
    });

    expect(created).toEqual({
      id: 'issue-uuid-1',
      identifier: 'IT-99',
      title: 'Add CSV export',
      url: 'https://linear.app/bluecoreenergy/issue/IT-99',
    });

    expect(capturedCalls).toHaveLength(2);
    expect(capturedCalls[1]?.variables).toEqual({
      input: {
        teamId: 'team-it',
        projectId: 'proj-gs',
        title: 'Add CSV export',
        description: '### What would help?\nExport milestones to CSV.',
        labelIds: ['lbl-feature'],
        stateId: 'st-triage-it',
      },
    });
  });

  it('creates a Bug Report issue without optional labelIds or description when omitted', async () => {
    const capturedCalls: GqlCall[] = [];

    routeByQuery(
      {
        FeedbackTarget: {
          projects: {
            nodes: [
              {
                id: 'proj-gs',
                name: 'GanttSmart',
                teams: { nodes: [{ id: 'team-it', key: 'IT', name: 'IT' }] },
              },
            ],
          },
          teams: { nodes: [] },
          issueLabels: { nodes: [] },
        },
      },
      {
        onCall: (body) => capturedCalls.push(body),
        fallback: {
          issueCreate: {
            success: true,
            issue: {
              id: 'issue-uuid-2',
              identifier: 'IT-100',
              title: 'Drag glitch',
              url: 'https://linear.app/bluecoreenergy/issue/IT-100',
            },
          },
        },
      },
    );

    const created = await createFeedbackIssue({
      type: 'bug',
      title: 'Drag glitch',
      description: '   ',
    });

    expect(created.identifier).toBe('IT-100');
    expect(capturedCalls[1]?.variables).toEqual({
      input: {
        teamId: 'team-it',
        projectId: 'proj-gs',
        title: 'Drag glitch',
      },
    });
  });

  it('rejects empty titles and unconfirmed Linear mutations', async () => {
    await expect(
      createFeedbackIssue({
        type: 'feature',
        title: '   ',
        description: '',
      }),
    ).rejects.toThrow('Title is required');

    linearRequestMock.mockResolvedValueOnce(
      jsonResponse({
        projects: {
          nodes: [
            {
              id: 'proj-gs',
              name: 'GanttSmart',
              teams: { nodes: [{ id: 'team-it', key: 'IT', name: 'IT' }] },
            },
          ],
        },
        teams: { nodes: [] },
        issueLabels: { nodes: [] },
      }),
    );
    linearRequestMock.mockResolvedValueOnce(
      jsonResponse({
        issueCreate: { success: false, issue: null },
      }),
    );

    await expect(
      createFeedbackIssue({
        type: 'bug',
        title: 'Broken bar',
        description: 'Details',
      }),
    ).rejects.toThrow('Linear did not confirm issue creation.');
  });
});

describe('Linear project external links', () => {
  beforeEach(() => {
    linearRequestMock.mockReset();
  });

  it('fetchEntityExternalLinks returns project url and filters out archived links', async () => {
    linearRequestMock.mockResolvedValueOnce(
      jsonResponse({
        project: {
          url: 'https://linear.app/bluecoreenergy/project/beta-mobile-proj-2',
          externalLinks: {
            nodes: [
              {
                id: 'link-1',
                label: GANTT_LINK_LABEL,
                url: 'https://gantt.example.com/app?project=proj-2',
                archivedAt: null,
              },
              {
                id: 'link-2',
                label: 'Old link',
                url: 'https://gantt.example.com/app?project=proj-2',
                archivedAt: '2026-01-01T00:00:00Z',
              },
            ],
          },
        },
      }),
    );

    const result = await fetchEntityExternalLinks({ kind: 'project', id: 'proj-2' });
    expect(result).toEqual({
      url: 'https://linear.app/bluecoreenergy/project/beta-mobile-proj-2',
      externalLinks: [
        {
          id: 'link-1',
          label: GANTT_LINK_LABEL,
          url: 'https://gantt.example.com/app?project=proj-2',
          archivedAt: null,
        },
      ],
    });
  });

  it('createEntityExternalLink creates a new link when none exists for the target URL', async () => {
    const calls: GqlCall[] = [];
    routeByQuery(
      {
        externalLinks: {
          project: {
            url: 'https://linear.app/bluecoreenergy/project/beta-mobile-proj-2',
            externalLinks: {
              nodes: [
                // Archived link with same URL should not block creating an active link
                {
                  id: 'archived-1',
                  label: GANTT_LINK_LABEL,
                  url: 'https://gantt.example.com/app?project=proj-2',
                  archivedAt: '2026-01-01T00:00:00Z',
                },
                // Active link for a different origin should not block creating one for this origin
                {
                  id: 'other-origin',
                  label: GANTT_LINK_LABEL,
                  url: 'http://localhost:5173/app?project=proj-2',
                  archivedAt: null,
                },
              ],
            },
          },
        },
        entityExternalLinkCreate: {
          entityExternalLinkCreate: {
            success: true,
            entityExternalLink: {
              id: 'new-link-1',
              label: GANTT_LINK_LABEL,
              url: 'https://gantt.example.com/app?project=proj-2',
            },
          },
        },
      },
      { onCall: (body) => calls.push(body) },
    );

    const res = await createEntityExternalLink({ kind: 'project', id: 'proj-2' }, 'https://gantt.example.com');
    expect(res).toEqual({
      created: true,
      projectUrl: 'https://linear.app/bluecoreenergy/project/beta-mobile-proj-2',
      link: {
        id: 'new-link-1',
        label: GANTT_LINK_LABEL,
        url: 'https://gantt.example.com/app?project=proj-2',
        archivedAt: null,
      },
    });
    expect(calls).toHaveLength(2);
    expect(calls[1]?.variables).toEqual({
      input: {
        projectId: 'proj-2',
        url: 'https://gantt.example.com/app?project=proj-2',
        label: GANTT_LINK_LABEL,
      },
    });
  });

  it('createEntityExternalLink avoids duplicate creation when an active link with the same URL exists', async () => {
    linearRequestMock.mockResolvedValueOnce(
      jsonResponse({
        project: {
          url: 'https://linear.app/bluecoreenergy/project/beta-mobile-proj-2',
          externalLinks: {
            nodes: [
              {
                id: 'existing-1',
                label: 'Existing GanttSmart Link',
                url: 'https://gantt.example.com/app?project=proj-2',
                archivedAt: null,
              },
            ],
          },
        },
      }),
    );

    const res = await createEntityExternalLink({ kind: 'project', id: 'proj-2' }, 'https://gantt.example.com');
    expect(res).toEqual({
      created: false,
      projectUrl: 'https://linear.app/bluecoreenergy/project/beta-mobile-proj-2',
      link: {
        id: 'existing-1',
        label: 'Existing GanttSmart Link',
        url: 'https://gantt.example.com/app?project=proj-2',
        archivedAt: null,
      },
    });
    expect(linearRequestMock).toHaveBeenCalledTimes(1);
  });

  it('createEntityExternalLink throws when entityExternalLinkCreate returns success: false', async () => {
    linearRequestMock
      .mockResolvedValueOnce(
        jsonResponse({
          project: { url: null, externalLinks: { nodes: [] } },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          entityExternalLinkCreate: { success: false, entityExternalLink: null },
        }),
      );

    await expect(
      createEntityExternalLink({ kind: 'project', id: 'proj-2' }, 'https://gantt.example.com'),
    ).rejects.toThrow('Could not create external link on Linear project');
  });

  it('findActiveExternalLink ignores archived links and matches normalized URLs', () => {
    expect(
      findActiveExternalLink(
        [
          {
            id: '1',
            label: 'Archived',
            url: 'https://gantt.example.com/app?project=proj-2',
            archivedAt: '2026-01-01T00:00:00Z',
          },
          {
            id: '2',
            label: 'Active',
            url: 'https://gantt.example.com/app?project=proj-2',
            archivedAt: null,
          },
        ],
        'https://gantt.example.com/app?project=proj-2',
      )?.id,
    ).toBe('2');
  });
});

describe('workflowStates & updateIssueState', () => {
  beforeEach(() => {
    linearRequestMock.mockReset();
  });

  it('fetchWorkflowStates declares $teamId as ID! and sorts nodes by position', async () => {
    const calls: GqlCall[] = [];
    routeByQuery(
      {},
      {
        onCall: (body) => calls.push(body),
        fallback: {
          workflowStates: {
            nodes: [
              { id: 'st-3', name: 'Done', type: 'completed', position: 2 },
              { id: 'st-1', name: 'Todo', type: 'unstarted', position: 0 },
              { id: 'st-2', name: 'In Progress', type: 'started', position: 1 },
            ],
          },
        },
      },
    );

    const states = await fetchWorkflowStates('team-1');
    expect(calls[0]?.query).toContain('$teamId: ID!');
    expect(calls[0]?.query).toContain('first: 100');
    expect(calls[0]?.variables).toEqual({ teamId: 'team-1' });
    expect(states.map((s) => s.id)).toEqual(['st-1', 'st-2', 'st-3']);
  });

  it('updateIssueState sends issueUpdate mutation and throws when success is false', async () => {
    const calls: GqlCall[] = [];
    routeByQuery({}, { onCall: (body) => calls.push(body), fallback: { issueUpdate: { success: true } } });

    await updateIssueState('uuid-1', 'st-2');
    expect(calls[0]?.query).toContain('issueUpdate');
    expect(calls[0]?.variables).toEqual({ id: 'uuid-1', stateId: 'st-2' });

    linearRequestMock.mockResolvedValueOnce(jsonResponse({ issueUpdate: { success: false } }));
    await expect(updateIssueState('uuid-1', 'st-3')).rejects.toThrow('Linear did not confirm issue status update.');
  });
});

describe('inline issue edits (assignee, title) and assignable users', () => {
  beforeEach(() => {
    linearRequestMock.mockReset();
    clearAssignableUsersCache();
  });

  it('fetchIssues exposes the assignee UUID and null when unassigned', async () => {
    routeByQuery(
      {
        'project(id:': (body) => {
          expect(body.query).toContain('assignee { id name }');
          return makeProjectPayload({
            issues: {
              nodes: [
                makeIssueNode({ id: 'uuid-1', identifier: 'ENG-1' }),
                makeIssueNode({ id: 'uuid-2', identifier: 'ENG-2', assignee: null }),
              ],
            },
          });
        },
      },
      { fallback: { issues: { nodes: [] } } },
    );

    const result = await fetchIssues('proj-1');
    expect(result.tasks.map((t) => [t.id, t.assignee, t.assigneeId])).toEqual([
      ['ENG-1', 'Alice', 'user-1'],
      ['ENG-2', 'Unassigned', null],
    ]);
  });

  it('updateIssueAssignee sends the user id, null to unassign, and throws when success is false', async () => {
    const calls: GqlCall[] = [];
    routeByQuery({}, { onCall: (body) => calls.push(body), fallback: { issueUpdate: { success: true } } });

    await updateIssueAssignee('uuid-1', 'user-2');
    await updateIssueAssignee('uuid-1', null);
    expect(calls[0]?.query).toContain('$assigneeId: String');
    expect(calls[0]?.query).not.toContain('$assigneeId: String!');
    expect(calls[0]?.variables).toEqual({ id: 'uuid-1', assigneeId: 'user-2' });
    expect(calls[1]?.variables).toEqual({ id: 'uuid-1', assigneeId: null });

    linearRequestMock.mockResolvedValueOnce(jsonResponse({ issueUpdate: { success: false } }));
    await expect(updateIssueAssignee('uuid-1', 'user-3')).rejects.toThrow(
      'Linear did not confirm issue assignee update.',
    );
  });

  it('updateIssueTitle trims the title, rejects empty titles, and throws when success is false', async () => {
    const calls: GqlCall[] = [];
    routeByQuery({}, { onCall: (body) => calls.push(body), fallback: { issueUpdate: { success: true } } });

    await updateIssueTitle('uuid-1', '  Better title  ');
    expect(calls[0]?.query).toContain('$title: String!');
    expect(calls[0]?.variables).toEqual({ id: 'uuid-1', title: 'Better title' });

    await expect(updateIssueTitle('uuid-1', '   ')).rejects.toThrow('Issue title cannot be empty.');
    expect(calls).toHaveLength(1);

    linearRequestMock.mockResolvedValueOnce(jsonResponse({ issueUpdate: { success: false } }));
    await expect(updateIssueTitle('uuid-1', 'Other')).rejects.toThrow('Linear did not confirm issue title update.');
  });

  it('fetchAssignableUsers queries team members with scalar fields only, drops inactive users, sorts, and caches per team', async () => {
    const calls: GqlCall[] = [];
    routeByQuery(
      {},
      {
        onCall: (body) => calls.push(body),
        fallback: {
          team: {
            members: {
              nodes: [
                { id: 'u-2', name: 'Zed Zane', displayName: 'zed', active: true },
                { id: 'u-3', name: 'Gone Person', displayName: 'gone', active: false },
                { id: 'u-1', name: 'Amy Adams', displayName: 'amy', active: true },
              ],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
        },
      },
    );

    const users = await fetchAssignableUsers('team-1');
    expect(users).toEqual([
      { id: 'u-1', name: 'Amy Adams', displayName: 'amy' },
      { id: 'u-2', name: 'Zed Zane', displayName: 'zed' },
    ]);
    expect(calls[0]?.query).toContain('team(id: $teamId)');
    expect(calls[0]?.query).toContain('members(first: 100');
    expect(calls[0]?.query).toContain('nodes { id name displayName active }');
    expect(calls[0]?.variables).toEqual({ teamId: 'team-1', after: null });

    await fetchAssignableUsers('team-1');
    expect(calls).toHaveLength(1);
    await fetchAssignableUsers('team-2');
    expect(calls).toHaveLength(2);
  });

  it('clearAssignableUsersCache resets cached team lists', async () => {
    let callCount = 0;
    linearRequestMock.mockImplementation(() => {
      callCount++;
      return Promise.resolve(
        jsonResponse({
          team: {
            members: {
              nodes: [{ id: `user-${callCount}`, name: `User ${callCount}`, active: true }],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
        }),
      );
    });

    expect((await fetchAssignableUsers('team-1'))[0]?.id).toBe('user-1');
    clearAssignableUsersCache();
    expect((await fetchAssignableUsers('team-1'))[0]?.id).toBe('user-2');
    expect(callCount).toBe(2);
  });

  it('fetchAssignableUsers follows pagination and falls back to active workspace users without a team', async () => {
    const calls: GqlCall[] = [];
    routeByQuery(
      {
        'users(': {
          users: { nodes: [{ id: 'w-1', name: 'Wes', displayName: 'wes', active: true }], pageInfo: {} },
        },
      },
      {
        onCall: (body) => calls.push(body),
        fallback: (body) => ({
          team: {
            members: {
              nodes: [
                {
                  id: body.variables?.['after'] ? 'u-2' : 'u-1',
                  name: body.variables?.['after'] ? 'B' : 'A',
                  active: true,
                },
              ],
              pageInfo: { hasNextPage: !body.variables?.['after'], endCursor: 'cursor-1' },
            },
          },
        }),
      },
    );

    const paged = await fetchAssignableUsers('team-9');
    expect(paged.map((u) => u.id)).toEqual(['u-1', 'u-2']);
    expect(calls[1]?.variables).toEqual({ teamId: 'team-9', after: 'cursor-1' });

    const workspace = await fetchAssignableUsers('');
    expect(workspace.map((u) => u.id)).toEqual(['w-1']);
    expect(calls[2]?.query).toContain('filter: { active: { eq: true } }');
  });

  it('fetchAssignableUsers does not cache failures', async () => {
    linearRequestMock.mockResolvedValueOnce(new Response('boom', { status: 400 }));
    const err = await fetchAssignableUsers('team-1').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LinearRequestFailed);
    expect((err as LinearRequestFailed).status).toBe(400);

    linearRequestMock.mockResolvedValueOnce(
      jsonResponse({
        team: { members: { nodes: [{ id: 'u-1', name: 'Amy', active: true }], pageInfo: { hasNextPage: false } } },
      }),
    );
    await expect(fetchAssignableUsers('team-1')).resolves.toHaveLength(1);
  });
});

describe('isRetryableNetworkError', () => {
  it('treats TypeError network errors across browsers as retryable', () => {
    expect(isRetryableNetworkError(new TypeError('Load failed'))).toBe(true);
    expect(isRetryableNetworkError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isRetryableNetworkError(new TypeError('NetworkError when attempting to fetch resource.'))).toBe(true);
    expect(isRetryableNetworkError(new TypeError('fetch failed'))).toBe(true);
  });

  it('excludes AbortError even if wrapped or named AbortError', () => {
    expect(isRetryableNetworkError(new DOMException('The operation was aborted.', 'AbortError'))).toBe(false);
    expect(isRetryableNetworkError(Object.assign(new Error('Aborted'), { name: 'AbortError' }))).toBe(false);
    expect(isRetryableNetworkError(Object.assign(new TypeError('Load failed'), { name: 'AbortError' }))).toBe(false);
  });

  it('excludes non-network errors and non-objects', () => {
    expect(isRetryableNetworkError(new LinearAuthExpired())).toBe(false);
    expect(isRetryableNetworkError(new SyntaxError('Unexpected token'))).toBe(false);
    expect(isRetryableNetworkError(null)).toBe(false);
    expect(isRetryableNetworkError(undefined)).toBe(false);
    expect(isRetryableNetworkError('Load failed')).toBe(false);
  });
});

describe('gql retry behavior', () => {
  beforeEach(() => {
    linearRequestMock.mockReset();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('retries once on Safari TypeError("Load failed") and succeeds when retry recovers', async () => {
    linearRequestMock
      .mockRejectedValueOnce(new TypeError('Load failed'))
      .mockResolvedValueOnce(jsonResponse({ viewer: { id: 'user-1', name: 'Alice' } }));

    const promise = fetchViewer();
    const assertion = expect(promise).resolves.toEqual({ id: 'user-1', name: 'Alice' });
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;

    expect(linearRequestMock).toHaveBeenCalledTimes(2);
  });

  it('retries once on Safari TypeError("Load failed") for mutations and succeeds on retry', async () => {
    linearRequestMock
      .mockRejectedValueOnce(new TypeError('Load failed'))
      .mockResolvedValueOnce(jsonResponse({ issueUpdate: { success: true } }));

    const promise = updateIssueState('issue-1', 'state-2');
    const assertion = expect(promise).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;

    expect(linearRequestMock).toHaveBeenCalledTimes(2);
  });

  it('fails after one retry if Safari TypeError("Load failed") persists', async () => {
    linearRequestMock.mockRejectedValue(new TypeError('Load failed'));

    const promise = fetchViewer();
    const assertion = expect(promise).rejects.toThrow('Load failed');
    await vi.advanceTimersByTimeAsync(5000);
    await assertion;

    expect(linearRequestMock).toHaveBeenCalledTimes(2);
  });

  it('retries a network error only once even after an earlier 429 retry', async () => {
    linearRequestMock
      .mockResolvedValueOnce(new Response('Too Many Requests', { status: 429, headers: { 'retry-after': '1' } }))
      .mockRejectedValue(new TypeError('Failed to fetch'));

    const promise = fetchViewer();
    const assertion = expect(promise).rejects.toThrow('Failed to fetch');
    await vi.advanceTimersByTimeAsync(10000);
    await assertion;

    expect(linearRequestMock).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['Chrome', 'Failed to fetch'],
    ['Firefox', 'NetworkError when attempting to fetch resource.'],
  ])('retries once on %s TypeError("%s") and succeeds on retry', async (_browser, message) => {
    linearRequestMock
      .mockRejectedValueOnce(new TypeError(message))
      .mockResolvedValueOnce(jsonResponse({ viewer: { id: 'user-1', name: 'Alice' } }));

    const promise = fetchViewer();
    const assertion = expect(promise).resolves.toEqual({ id: 'user-1', name: 'Alice' });
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;

    expect(linearRequestMock).toHaveBeenCalledTimes(2);
  });

  it('retries once if reading the response body fails mid-stream with TypeError("Load failed")', async () => {
    const brokenBodyResponse = {
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: new Headers(),
      json: () => Promise.reject(new TypeError('Load failed')),
    } as unknown as Response;

    linearRequestMock
      .mockResolvedValueOnce(brokenBodyResponse)
      .mockResolvedValueOnce(jsonResponse({ viewer: { id: 'user-1', name: 'Alice' } }));

    const promise = fetchViewer();
    const assertion = expect(promise).resolves.toEqual({ id: 'user-1', name: 'Alice' });
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;

    expect(linearRequestMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry on DOMException AbortError or Error with name AbortError', async () => {
    const domAbort = new DOMException('The user aborted a request.', 'AbortError');
    linearRequestMock.mockRejectedValueOnce(domAbort);
    await expect(fetchViewer()).rejects.toBe(domAbort);
    expect(linearRequestMock).toHaveBeenCalledTimes(1);

    linearRequestMock.mockReset();
    const errAbort = Object.assign(new Error('Aborted'), { name: 'AbortError' });
    linearRequestMock.mockRejectedValueOnce(errAbort);
    await expect(fetchViewer()).rejects.toBe(errAbort);
    expect(linearRequestMock).toHaveBeenCalledTimes(1);
  });

  it('does not retry on 401 auth expiry, HTTP 4xx, GraphQL errors, or invalid JSON SyntaxError', async () => {
    linearRequestMock.mockResolvedValueOnce(new Response('Unauthorized', { status: 401 }));
    await expect(fetchViewer()).rejects.toBeInstanceOf(LinearAuthExpired);
    expect(linearRequestMock).toHaveBeenCalledTimes(1);

    linearRequestMock.mockReset();
    linearRequestMock.mockResolvedValueOnce(new Response('Bad Request', { status: 400, statusText: 'Bad Request' }));
    await expect(fetchViewer()).rejects.toBeInstanceOf(LinearRequestFailed);
    expect(linearRequestMock).toHaveBeenCalledTimes(1);

    linearRequestMock.mockReset();
    linearRequestMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ errors: [{ message: 'Entity not found' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    await expect(fetchViewer()).rejects.toBeInstanceOf(LinearRequestFailed);
    expect(linearRequestMock).toHaveBeenCalledTimes(1);

    linearRequestMock.mockReset();
    linearRequestMock.mockResolvedValueOnce(new Response('<html>502</html>', { status: 200 }));
    await expect(fetchViewer()).rejects.toMatchObject({ name: 'SyntaxError' });
    expect(linearRequestMock).toHaveBeenCalledTimes(1);
  });

  it('continues retrying 5xx responses up to 2 times and throws LinearTransient when exhausted', async () => {
    linearRequestMock
      .mockResolvedValueOnce(new Response('Bad Gateway', { status: 502 }))
      .mockResolvedValueOnce(new Response('Service Unavailable', { status: 503 }))
      .mockResolvedValueOnce(jsonResponse({ viewer: { id: 'user-1', name: 'Alice' } }));

    const promise = fetchViewer();
    const assertion = expect(promise).resolves.toEqual({ id: 'user-1', name: 'Alice' });
    await vi.advanceTimersByTimeAsync(2000);
    await assertion;

    expect(linearRequestMock).toHaveBeenCalledTimes(3);

    linearRequestMock.mockReset();
    linearRequestMock.mockImplementation(() => Promise.resolve(new Response('Server Error', { status: 500 })));
    const failingPromise = fetchViewer();
    const failingAssertion = expect(failingPromise).rejects.toBeInstanceOf(LinearTransient);
    await vi.advanceTimersByTimeAsync(5000);
    await failingAssertion;

    expect(linearRequestMock).toHaveBeenCalledTimes(3);
  });

  it('retries 429 and transient GraphQL errors and throws LinearRateLimited or LinearTransient when exhausted', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    linearRequestMock.mockImplementation(() =>
      Promise.resolve(new Response('Too Many Requests', { status: 429, headers: { 'retry-after': '1' } })),
    );
    const rateLimitedPromise = fetchViewer();
    const rateLimitedAssertion = expect(rateLimitedPromise).rejects.toBeInstanceOf(LinearRateLimited);
    await vi.advanceTimersByTimeAsync(5000);
    await rateLimitedAssertion;
    expect(linearRequestMock).toHaveBeenCalledTimes(3);

    linearRequestMock.mockReset();
    linearRequestMock.mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({ errors: [{ message: 'Rate limit exceeded', extensions: { code: 'RATELIMITED' } }] }),
          { status: 200, headers: { 'content-type': 'application/json', 'retry-after': '1' } },
        ),
      ),
    );
    const gqlRatePromise = fetchViewer();
    const gqlRateAssertion = expect(gqlRatePromise).rejects.toBeInstanceOf(LinearRateLimited);
    await vi.advanceTimersByTimeAsync(5000);
    await gqlRateAssertion;
    expect(linearRequestMock).toHaveBeenCalledTimes(3);

    linearRequestMock.mockReset();
    linearRequestMock.mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ errors: [{ message: 'Service temporarily unavailable' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    const transientGqlPromise = fetchViewer();
    const transientGqlAssertion = expect(transientGqlPromise).rejects.toBeInstanceOf(LinearTransient);
    await vi.advanceTimersByTimeAsync(5000);
    await transientGqlAssertion;
    expect(linearRequestMock).toHaveBeenCalledTimes(3);

    linearRequestMock.mockReset();
    linearRequestMock.mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ errors: [{ message: 'Upstream request timeout' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    const timeoutGqlPromise = fetchViewer();
    const timeoutGqlAssertion = expect(timeoutGqlPromise).rejects.toBeInstanceOf(LinearTransient);
    await vi.advanceTimersByTimeAsync(5000);
    await timeoutGqlAssertion;
    expect(linearRequestMock).toHaveBeenCalledTimes(3);
  });
});

describe('schedule date parsing', () => {
  it('parseStartDate reads YYYY-MM-DD and legacy DD-MM-YY and rejects invalid dates', () => {
    expect(parseStartDate('Intro\nstart: 2026-05-04\nmore')).toBe('2026-05-04');
    expect(parseStartDate('START:   2026-12-31')).toBe('2026-12-31');
    expect(parseStartDate('start: 04-05-26')).toBe('2026-05-04');
    expect(parseStartDate('start:04-05-26 trailing')).toBe('2026-05-04');
    expect(parseStartDate('start: 32-05-26')).toBeNull();
    expect(parseStartDate('start: 04-13-26')).toBeNull();
    expect(parseStartDate('start: 2026-13-01')).toBeNull();
    expect(parseStartDate('start: 04-05-2026')).toBeNull();
    expect(parseStartDate('no tag here')).toBeNull();
  });

  it('stripStartDateFromDescription removes lines with start: tag in various formats and leaves other content intact', () => {
    expect(stripStartDateFromDescription('Plan\nstart: 2026-05-04\nNotes')).toBe('Plan\nNotes');
    expect(stripStartDateFromDescription('start: 01-12-26')).toBe('');
    expect(stripStartDateFromDescription('  * start: 2026-12-01\n- item 2')).toBe('- item 2');
    expect(stripStartDateFromDescription('No start date here')).toBe('No start date here');
    expect(stripStartDateFromDescription('Note with start: 2026-12-01 embedded')).toBe('Note with embedded');
    expect(stripStartDateFromDescription('Note `start: 2026-12-01` extra')).toBe('Note extra');
    expect(stripStartDateFromDescription('Note _start: 2026-12-01_ extra')).toBe('Note extra');
    expect(stripStartDateFromDescription('Note **start: 2026-12-01** extra')).toBe('Note extra');
    expect(stripStartDateFromDescription('`start: 2026-12-01`')).toBe('');
    expect(stripStartDateFromDescription('_start: 2026-12-01_')).toBe('');
    expect(
      stripStartDateFromDescription(
        '# Notes\n  - Sub-bullet 1\n    const x = 1;\nNote **start: 2026-12-01** end\n  - Sub-bullet 2',
      ),
    ).toBe('# Notes\n  - Sub-bullet 1\n    const x = 1;\nNote end\n  - Sub-bullet 2');
  });

  it('parseScheduleComment reads start/end from the bold heading or the plain heading, case-insensitively', () => {
    expect(parseScheduleComment('**GanttSmart Schedule**\nstart: 2026-05-04\nend: 2026-05-08')).toEqual({
      startDate: '2026-05-04',
      endDate: '2026-05-08',
    });
    expect(parseScheduleComment('GanttSmart schedule:\nStart: 2026-05-04\nEND: 2026-05-08')).toEqual({
      startDate: '2026-05-04',
      endDate: '2026-05-08',
    });
    expect(parseScheduleComment('**ganttsmart schedule**\n\nstart: 2026-05-04\n\nend: 2026-05-08\n')).toEqual({
      startDate: '2026-05-04',
      endDate: '2026-05-08',
    });
  });

  it('parseScheduleComment accepts partial schedules, due: as an alias for end:, and legacy DD-MM-YY', () => {
    expect(parseScheduleComment('**GanttSmart Schedule**\nstart: 2026-05-04')).toEqual({
      startDate: '2026-05-04',
      endDate: null,
    });
    expect(parseScheduleComment('**GanttSmart Schedule**\nend: 2026-05-08')).toEqual({
      startDate: null,
      endDate: '2026-05-08',
    });
    expect(parseScheduleComment('**GanttSmart Schedule**\ndue: 2026-05-08')).toEqual({
      startDate: null,
      endDate: '2026-05-08',
    });
    expect(parseScheduleComment('**GanttSmart Schedule**\nstart: 04-05-26\nend: 08-05-26')).toEqual({
      startDate: '2026-05-04',
      endDate: '2026-05-08',
    });
    expect(parseScheduleComment('**GanttSmart Schedule**\nend: 2026-05-08\ndue: 2026-06-01')?.endDate).toBe(
      '2026-05-08',
    );
  });

  it('parseScheduleComment ignores unrelated comments and schedule comments without a valid date', () => {
    expect(parseScheduleComment('start: 2026-05-04\nend: 2026-05-08')).toBeNull();
    expect(parseScheduleComment('Please see the GanttSmart Schedule\nstart: 2026-05-04')).toBeNull();
    expect(parseScheduleComment('**GanttSmart Schedule**\nstart: soon\nend: tomorrow')).toBeNull();
    expect(parseScheduleComment('**GanttSmart Schedule**')).toBeNull();
  });

  it('formatScheduleComment round-trips and omits unset dates', () => {
    const body = formatScheduleComment({ startDate: '2026-05-04', dueDate: '2026-05-08' });
    expect(body).toBe('**GanttSmart Schedule**\nstart: 2026-05-04\nend: 2026-05-08');
    expect(parseScheduleComment(body)).toEqual({ startDate: '2026-05-04', endDate: '2026-05-08' });
    expect(formatScheduleComment({ dueDate: '2026-05-08' })).toBe('**GanttSmart Schedule**\nend: 2026-05-08');
    expect(formatScheduleComment({ startDate: '2026-05-04', dueDate: null })).toBe(
      '**GanttSmart Schedule**\nstart: 2026-05-04',
    );
  });

  it('pickScheduleComment takes the latest valid schedule comment, skipping unrelated or invalid ones', () => {
    const picked = pickScheduleComment([
      { id: 'old', body: '**GanttSmart Schedule**\nstart: 2026-05-01', createdAt: '2026-05-01T00:00:00Z' },
      {
        id: 'edited',
        body: '**GanttSmart Schedule**\nstart: 2026-05-03\nend: 2026-05-09',
        createdAt: '2026-05-02T00:00:00Z',
        updatedAt: '2026-05-10T00:00:00Z',
      },
      { id: 'reply', body: '**GanttSmart Schedule**\nstart: 2026-05-02', createdAt: '2026-05-05T00:00:00Z' },
      { id: 'chatter', body: 'looks good', createdAt: '2026-05-20T00:00:00Z' },
      { id: 'invalid', body: '**GanttSmart Schedule**\nstart: nope', createdAt: '2026-05-21T00:00:00Z' },
      { id: 'null-body', body: null, createdAt: '2026-05-22T00:00:00Z' },
    ]);
    expect(picked).toMatchObject({ id: 'edited', startDate: '2026-05-03', endDate: '2026-05-09' });
    expect(pickScheduleComment([{ id: 'x', body: 'nothing' }])).toBeNull();
    expect(pickScheduleComment([])).toBeNull();
  });
});

describe('resolveIssueSchedule precedence', () => {
  const comment = {
    id: 'c1',
    startDate: '2026-05-04',
    endDate: '2026-05-08',
    createdAt: '2026-05-01T00:00:00Z',
    updatedAt: '2026-05-02T00:00:00Z',
  };

  it('prefers the comment start over a legacy description tag and falls back to it', () => {
    expect(resolveIssueSchedule({ description: 'start: 01-05-26', comment })).toMatchObject({
      startDate: '2026-05-04',
    });
    expect(resolveIssueSchedule({ description: 'start: 01-05-26' })).toEqual({
      startDate: '2026-05-01',
      dueDate: null,
    });
    expect(
      resolveIssueSchedule({ description: 'start: 2026-05-02', comment: { ...comment, startDate: null } }),
    ).toEqual({ startDate: '2026-05-02', dueDate: '2026-05-08' });
  });

  it('uses the comment end, falling back to the native dueDate when the comment has no end', () => {
    expect(resolveIssueSchedule({ dueDate: '2026-05-08', comment }).dueDate).toBe('2026-05-08');
    expect(resolveIssueSchedule({ dueDate: null, comment }).dueDate).toBe('2026-05-08');
    expect(resolveIssueSchedule({ dueDate: '2026-05-20', comment: { ...comment, endDate: null } }).dueDate).toBe(
      '2026-05-20',
    );
    expect(resolveIssueSchedule({ dueDate: '2026-05-20' }).dueDate).toBe('2026-05-20');
  });

  it('lets a newer native dueDate edit (made in Linear) win over a stale comment end', () => {
    expect(
      resolveIssueSchedule({ dueDate: '2026-05-15', issueUpdatedAt: '2026-05-03T00:00:00Z', comment }).dueDate,
    ).toBe('2026-05-15');
  });

  it('treats the due date as cleared when dueDate is removed in Linear after the schedule comment was written', () => {
    expect(resolveIssueSchedule({ dueDate: null, issueUpdatedAt: '2026-05-03T00:00:00Z', comment }).dueDate).toBeNull();
    // Comment newer than the issue, or no timestamps: the comment end still applies
    expect(resolveIssueSchedule({ dueDate: null, issueUpdatedAt: '2026-05-01T00:00:00Z', comment }).dueDate).toBe(
      '2026-05-08',
    );
    expect(resolveIssueSchedule({ dueDate: null, comment }).dueDate).toBe('2026-05-08');
  });

  it('keeps the comment end when it is newer than the issue or timestamps are unavailable', () => {
    expect(
      resolveIssueSchedule({ dueDate: '2026-05-15', issueUpdatedAt: '2026-05-01T00:00:00Z', comment }).dueDate,
    ).toBe('2026-05-08');
    expect(resolveIssueSchedule({ dueDate: '2026-05-15', comment }).dueDate).toBe('2026-05-08');
  });
});

describe('fetchIssues schedule comments', () => {
  beforeEach(() => {
    linearRequestMock.mockReset();
  });

  function projectResponse(nodes: Array<Record<string, unknown>>) {
    return makeProjectPayload({ name: 'Sched', targetDate: '2026-06-30', issues: { nodes } });
  }

  it('prefers schedule comment dates, falling back to legacy description tags and native dueDate', async () => {
    routeByQuery(
      {
        'project(id:': projectResponse([
          makeIssueNode({ id: 'u1', identifier: 'S-1', description: 'start: 01-05-26', dueDate: '2026-05-10' }),
          makeIssueNode({
            id: 'u2',
            identifier: 'S-2',
            description: 'start: 2026-05-03\nnotes',
            dueDate: '2026-05-12',
          }),
          makeIssueNode({ id: 'u3', identifier: 'S-3', description: '', dueDate: null }),
          makeIssueNode({ id: 'u4', identifier: 'S-4', description: 'start: 01-05-26', dueDate: '2026-05-30' }),
        ]),
        ScheduleComments: {
          issues: {
            nodes: [
              {
                id: 'u1',
                updatedAt: '2026-05-02T00:00:00Z',
                comments: {
                  nodes: [
                    {
                      id: 'c1',
                      body: '**GanttSmart Schedule**\nstart: 2026-05-04\nend: 2026-05-08',
                      createdAt: '2026-05-01T00:00:00Z',
                      updatedAt: '2026-05-02T00:00:00Z',
                    },
                  ],
                },
              },
              { id: 'u2', updatedAt: '2026-05-02T00:00:00Z', comments: { nodes: [] } },
              {
                id: 'u3',
                updatedAt: '2026-05-02T00:00:00Z',
                comments: {
                  nodes: [{ id: 'c3', body: '**GanttSmart Schedule**\nstart: 2026-05-05\nend: 2026-05-07' }],
                },
              },
              {
                // Native dueDate edited in Linear after the comment was last written
                id: 'u4',
                updatedAt: '2026-05-20T00:00:00Z',
                comments: {
                  nodes: [
                    {
                      id: 'c4',
                      body: '**GanttSmart Schedule**\nstart: 2026-05-04\nend: 2026-05-08',
                      createdAt: '2026-05-01T00:00:00Z',
                      updatedAt: '2026-05-02T00:00:00Z',
                    },
                  ],
                },
              },
            ],
          },
        },
      },
      { fallback: { issues: { nodes: [] } } },
    );

    const result = await fetchIssues('proj-1');
    const byId = Object.fromEntries([...result.tasks, ...result.unscheduledTasks].map((t) => [t.id, t]));

    expect(byId['S-1']).toMatchObject({ startDate: '2026-05-04', due: '2026-05-08' });
    expect(byId['S-1']?.isDueImplicit).toBeUndefined();
    expect(byId['S-2']).toMatchObject({ startDate: '2026-05-03', due: '2026-05-12' });
    // Schedule comment gives an otherwise unscheduled issue an explicit due date
    expect(result.unscheduledTasks).toEqual([]);
    expect(byId['S-3']).toMatchObject({ startDate: '2026-05-05', due: '2026-05-07' });
    expect(byId['S-3']?.isDueImplicit).toBeUndefined();
    expect(byId['S-4']).toMatchObject({ startDate: '2026-05-04', due: '2026-05-30' });
  });

  it('applies schedule comments to cross-project external issues', async () => {
    routeByQuery(
      {
        'project(id:': projectResponse([makeIssueNode({ id: 'u1', identifier: 'S-1' })]),
        ScheduleComments: {
          issues: {
            nodes: [
              {
                id: 'ext-1',
                updatedAt: '2026-05-02T00:00:00Z',
                comments: {
                  nodes: [{ id: 'c1', body: '**GanttSmart Schedule**\nstart: 2026-05-04\nend: 2026-05-09' }],
                },
              },
            ],
          },
        },
      },
      {
        fallback: {
          issues: {
            nodes: [
              {
                id: 'u1',
                identifier: 'S-1',
                relations: {
                  nodes: [
                    {
                      type: 'blocked_by',
                      relatedIssue: {
                        id: 'ext-1',
                        identifier: 'X-1',
                        title: 'External',
                        description: 'start: 01-05-26',
                        dueDate: null,
                        state: { name: 'Todo', type: 'unstarted' },
                        project: { id: 'proj-x', name: 'Other', targetDate: null },
                      },
                    },
                  ],
                },
                children: { nodes: [] },
              },
            ],
          },
        },
      },
    );

    const result = await fetchIssues('proj-1');
    expect(result.externalUnscheduledTasks).toEqual([]);
    expect(result.externalTasks[0]).toMatchObject({
      id: 'X-1',
      startDate: '2026-05-04',
      due: '2026-05-09',
    });
    const commentCall = linearRequestMock.mock.calls.find((c) => c[0].query.includes('ScheduleComments'));
    expect(commentCall?.[0].variables?.['ids']).toEqual(['u1', 'ext-1']);
  });

  it('fetches comments in batches that keep every request far below the 10,000 complexity limit', async () => {
    const nodes = Array.from({ length: 260 }, (_, i) =>
      makeIssueNode({ id: `u${i}`, identifier: `S-${i}`, title: `Task ${i}` }),
    );
    const commentBatches: string[][] = [];
    routeByQuery(
      {
        'project(id:': projectResponse(nodes),
        ScheduleComments: (body) => {
          const ids = (body.variables?.['ids'] as string[] | undefined) ?? [];
          commentBatches.push(ids);
          return {
            issues: {
              nodes: ids.map((id) => ({ id, updatedAt: null, comments: { nodes: [] } })),
            },
          };
        },
      },
      { fallback: { issues: { nodes: [] } } },
    );

    const result = await fetchIssues('proj-1');
    expect(result.tasks).toHaveLength(260);
    expect(commentBatches).toHaveLength(Math.ceil(260 / SCHEDULE_COMMENT_BATCH_SIZE));
    for (const batch of commentBatches) expect(batch.length).toBeLessThanOrEqual(SCHEDULE_COMMENT_BATCH_SIZE);
    expect(commentBatches.flat().sort()).toEqual(nodes.map((n) => n.id).sort());

    // Each request: batch size issues * comments per issue, well under the limit
    const perRequest = estimateLinearQueryComplexity(SCHEDULE_COMMENTS_QUERY);
    expect(perRequest).toBeLessThan(1500);
    expect(SCHEDULE_COMMENT_BATCH_SIZE * SCHEDULE_COMMENTS_PER_ISSUE).toBeLessThan(1000);
    expect(estimateLinearQueryComplexity(ISSUE_SCHEDULE_QUERY)).toBeLessThan(500);

    // Regression guard: nesting comments in the 250-issue project query would have blown the limit
    const naive = `query { project(id: "p") { issues(first: 250) { nodes { id comments(first: 50) { nodes { id body createdAt updatedAt } } } } } }`;
    expect(estimateLinearQueryComplexity(naive)).toBeGreaterThan(10_000);
    const issuesQueryCall = linearRequestMock.mock.calls.find((c) => c[0].query.includes('project(id:'));
    expect(issuesQueryCall).toBeDefined();
    expect(issuesQueryCall?.[0].query).not.toContain('comments');
  });

  it('requests the newest-updated schedule comments with a server-side body filter', () => {
    for (const query of [SCHEDULE_COMMENTS_QUERY, ISSUE_SCHEDULE_QUERY, ISSUE_BY_IDENTIFIER_QUERY]) {
      expect(query).toContain(
        `comments(first: ${SCHEDULE_COMMENTS_PER_ISSUE}, orderBy: updatedAt, filter: { body: { containsIgnoreCase: "GanttSmart schedule" } })`,
      );
    }
  });

  it('keeps legacy and native dates when the schedule comments request fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    routeByQuery(
      {
        'project(id:': projectResponse([
          makeIssueNode({ id: 'u1', identifier: 'S-1', description: 'start: 01-05-26' }),
        ]),
        ScheduleComments: () => Promise.reject(new Error('boom')),
      },
      { fallback: { issues: { nodes: [] } } },
    );
    const result = await fetchIssues('proj-1');
    expect(result.tasks[0]).toMatchObject({ startDate: '2026-05-01', due: '2026-11-20' });
    warn.mockRestore();
  });
});

describe('schedule mutations', () => {
  interface MockComment {
    id: string;
    body: string;
    createdAt: string;
    updatedAt: string;
  }

  interface MockIssue {
    description: string | null;
    dueDate: string | null;
    updatedAt: string;
    comments: MockComment[];
  }

  let issue: MockIssue;
  let calls: Array<{ kind: string; variables: Record<string, unknown> }>;

  function installBackend() {
    routeByQuery({
      IssueSchedule: (body) => {
        calls.push({ kind: 'read', variables: body.variables ?? {} });
        return { issue: { ...issue, comments: { nodes: issue.comments } } };
      },
      commentCreate: (body) => {
        const variables = body.variables ?? {};
        calls.push({ kind: 'commentCreate', variables });
        issue.comments.push({
          id: `comment-${issue.comments.length + 1}`,
          body: (variables['body'] as string | undefined) ?? '',
          createdAt: '2026-11-21T10:00:00Z',
          updatedAt: '2026-11-21T10:00:00Z',
        });
        return { commentCreate: { success: true } };
      },
      commentUpdate: (body) => {
        const variables = body.variables ?? {};
        calls.push({ kind: 'commentUpdate', variables });
        const target = issue.comments.find((c) => c.id === variables['commentId']);
        if (!target) throw new Error('Missing comment');
        target.body = (variables['body'] as string | undefined) ?? '';
        target.updatedAt = '2026-11-21T11:00:00Z';
        return { commentUpdate: { success: true } };
      },
      commentDelete: (body) => {
        const variables = body.variables ?? {};
        calls.push({ kind: 'commentDelete', variables });
        issue.comments = issue.comments.filter((c) => c.id !== variables['id']);
        return { commentDelete: { success: true } };
      },
      issueUpdate: (body) => {
        const variables = body.variables ?? {};
        calls.push({ kind: 'issueUpdate', variables });
        if (typeof variables['dueDate'] === 'string') issue.dueDate = variables['dueDate'];
        if ('description' in variables) issue.description = variables['description'] as string | null;
        return { issueUpdate: { success: true } };
      },
    });
  }

  async function runDebounced<T>(action: () => Promise<T>): Promise<T> {
    const promise = action();
    promise.catch(() => {});
    await vi.advanceTimersByTimeAsync(300);
    return await promise;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    linearRequestMock.mockReset();
    calls = [];
    issue = { description: null, dueDate: null, updatedAt: '2026-11-01T00:00:00Z', comments: [] };
    installBackend();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('creates a schedule comment with both dates, preserving the native dueDate when only start changes', async () => {
    issue.dueDate = '2026-12-10';
    issue.description = 'Plan\nstart: 01-12-26';

    await runDebounced(() => updateIssueStartDate('uuid-1', '2026-12-03'));

    expect(calls.map((c) => c.kind)).toEqual(['read', 'commentCreate']);
    expect(calls[1]?.variables).toEqual({
      issueId: 'uuid-1',
      body: '**GanttSmart Schedule**\nstart: 2026-12-03\nend: 2026-12-10',
    });
    // Description (with its legacy tag) is left untouched and no description mutation is sent
    expect(issue.description).toBe('Plan\nstart: 01-12-26');
    expect(calls.some((c) => 'description' in c.variables)).toBe(false);
  });

  it('creates a start-only comment when no dates exist, and preserves a legacy description start on due updates', async () => {
    await runDebounced(() => updateIssueStartDate('uuid-1', '2026-12-03'));
    expect(issue.comments[0]?.body).toBe('**GanttSmart Schedule**\nstart: 2026-12-03');

    calls = [];
    issue = { description: 'start: 01-12-26', dueDate: null, updatedAt: '2026-11-01T00:00:00Z', comments: [] };
    await runDebounced(() => updateIssueDueDate('uuid-2', '2026-12-09'));
    expect(calls.map((c) => c.kind)).toEqual(['read', 'issueUpdate', 'commentCreate']);
    expect(issue.comments[0]?.body).toBe('**GanttSmart Schedule**\nstart: 2026-12-01\nend: 2026-12-09');
  });

  it('updates the existing schedule comment in place instead of creating another', async () => {
    issue.dueDate = '2026-12-10';
    issue.comments = [
      { id: 'chat', body: 'unrelated', createdAt: '2026-11-02T00:00:00Z', updatedAt: '2026-11-02T00:00:00Z' },
      {
        id: 'sched',
        body: '**GanttSmart Schedule**\nstart: 2026-12-01\nend: 2026-12-10',
        createdAt: '2026-11-03T00:00:00Z',
        updatedAt: '2026-11-03T00:00:00Z',
      },
    ];
    issue.updatedAt = '2026-11-03T00:00:00Z';

    await runDebounced(() => updateIssueStartDate('uuid-1', '2026-12-02'));

    expect(calls.map((c) => c.kind)).toEqual(['read', 'commentUpdate']);
    expect(calls[1]?.variables).toEqual({
      commentId: 'sched',
      body: '**GanttSmart Schedule**\nstart: 2026-12-02\nend: 2026-12-10',
    });
    expect(issue.comments).toHaveLength(2);
  });

  it('updateIssueDueDate updates the comment end and syncs the native dueDate', async () => {
    issue.dueDate = '2026-12-10';
    issue.comments = [
      {
        id: 'sched',
        body: '**GanttSmart Schedule**\nstart: 2026-12-01\nend: 2026-12-10',
        createdAt: '2026-11-03T00:00:00Z',
        updatedAt: '2026-11-03T00:00:00Z',
      },
    ];

    await runDebounced(() => updateIssueDueDate('uuid-1', '2026-12-15'));

    expect(calls.map((c) => c.kind)).toEqual(['read', 'issueUpdate', 'commentUpdate']);
    expect(calls[1]?.variables).toEqual({ id: 'uuid-1', dueDate: '2026-12-15' });
    expect(calls[2]?.variables['body']).toBe('**GanttSmart Schedule**\nstart: 2026-12-01\nend: 2026-12-15');
    expect(issue.dueDate).toBe('2026-12-15');
  });

  it('uses a newer native dueDate (edited in Linear) when preserving the end on a start update', async () => {
    issue.dueDate = '2026-12-20';
    issue.updatedAt = '2026-11-10T00:00:00Z';
    issue.comments = [
      {
        id: 'sched',
        body: '**GanttSmart Schedule**\nstart: 2026-12-01\nend: 2026-12-10',
        createdAt: '2026-11-03T00:00:00Z',
        updatedAt: '2026-11-03T00:00:00Z',
      },
    ];

    await runDebounced(() => updateIssueStartDate('uuid-1', '2026-12-02'));
    expect(issue.comments[0]?.body).toBe('**GanttSmart Schedule**\nstart: 2026-12-02\nend: 2026-12-20');
  });

  it('serializes concurrent start and due updates so moving a bar yields one comment containing both dates', async () => {
    issue.dueDate = '2026-12-10';
    issue.description = 'start: 01-12-26';

    await runDebounced(() =>
      Promise.all([updateIssueStartDate('uuid-1', '2026-12-03'), updateIssueDueDate('uuid-1', '2026-12-12')]),
    );

    expect(calls.filter((c) => c.kind === 'commentCreate')).toHaveLength(1);
    expect(calls.filter((c) => c.kind === 'commentUpdate')).toHaveLength(1);
    expect(issue.comments).toHaveLength(1);
    expect(issue.comments[0]?.body).toBe('**GanttSmart Schedule**\nstart: 2026-12-03\nend: 2026-12-12');
    expect(issue.dueDate).toBe('2026-12-12');
    // No interleaving: each write completes (read -> comment write [-> issueUpdate]) before the next begins
    const kinds = calls.map((c) => c.kind);
    expect(kinds.indexOf('read', 1)).toBeGreaterThan(kinds.indexOf('commentCreate'));
  });

  it('keeps writing after a failed update for the same issue', async () => {
    linearRequestMock.mockImplementationOnce(() => Promise.reject(new Error('Linear down')));
    await expect(runDebounced(() => updateIssueStartDate('uuid-1', '2026-12-03'))).rejects.toThrow('Linear down');
    await runDebounced(() => updateIssueStartDate('uuid-1', '2026-12-04'));
    expect(issue.comments[0]?.body).toBe('**GanttSmart Schedule**\nstart: 2026-12-04');
  });

  it('throws when Linear does not confirm the comment write', async () => {
    routeByQuery(
      { IssueSchedule: { issue: { comments: { nodes: [] } } } },
      { fallback: { commentCreate: { success: false } } },
    );
    await expect(runDebounced(() => updateIssueStartDate('uuid-1', '2026-12-03'))).rejects.toThrow(/schedule comment/);
  });

  it('clearing start date strips legacy description tag and updates comment in place when end remains', async () => {
    issue.dueDate = '2026-12-10';
    issue.description = 'Plan notes\nstart: 01-12-26';
    issue.comments = [
      {
        id: 'sched-1',
        body: '**GanttSmart Schedule**\nstart: 2026-12-01\nend: 2026-12-10',
        createdAt: '2026-11-03T00:00:00Z',
        updatedAt: '2026-11-03T00:00:00Z',
      },
    ];

    await runDebounced(() => updateIssueStartDate('uuid-1', null));

    expect(calls.map((c) => c.kind)).toEqual(['read', 'issueUpdate', 'commentUpdate']);
    expect(calls[1]?.variables).toEqual({ id: 'uuid-1', description: 'Plan notes' });
    expect(calls[2]?.variables).toEqual({
      commentId: 'sched-1',
      body: '**GanttSmart Schedule**\nend: 2026-12-10',
    });
    expect(issue.description).toBe('Plan notes');
    expect(issue.comments[0]?.body).toBe('**GanttSmart Schedule**\nend: 2026-12-10');
  });

  it('clearing start date deletes the schedule comment when no due date remains', async () => {
    issue.dueDate = null;
    issue.description = 'Only notes';
    issue.comments = [
      {
        id: 'sched-1',
        body: '**GanttSmart Schedule**\nstart: 2026-12-01',
        createdAt: '2026-11-03T00:00:00Z',
        updatedAt: '2026-11-03T00:00:00Z',
      },
    ];

    await runDebounced(() => updateIssueStartDate('uuid-1', null));

    expect(calls.map((c) => c.kind)).toEqual(['read', 'commentDelete']);
    expect(calls[1]?.variables).toEqual({ id: 'sched-1' });
    expect(issue.comments).toHaveLength(0);
  });

  it('rejects setting a start date after the issue due date', async () => {
    issue.dueDate = '2026-12-10';
    await expect(runDebounced(() => updateIssueStartDate('uuid-1', '2026-12-15'))).rejects.toThrow(
      'Start date cannot be after due date.',
    );
  });

  it('throws when Linear does not confirm comment deletion', async () => {
    issue.dueDate = null;
    issue.comments = [
      {
        id: 'sched-1',
        body: '**GanttSmart Schedule**\nstart: 2026-12-01',
        createdAt: '2026-11-03T00:00:00Z',
        updatedAt: '2026-11-03T00:00:00Z',
      },
    ];
    routeByQuery({
      IssueSchedule: () => ({ issue: { ...issue, comments: { nodes: issue.comments } } }),
      commentDelete: { commentDelete: { success: false } },
    });
    await expect(runDebounced(() => updateIssueStartDate('uuid-1', null))).rejects.toThrow(/schedule comment deletion/);
  });

  it('throws when Linear does not confirm description update', async () => {
    issue.description = 'start: 01-12-26';
    routeByQuery({
      IssueSchedule: () => ({ issue: { ...issue, comments: { nodes: issue.comments } } }),
      issueUpdate: { issueUpdate: { success: false } },
    });
    await expect(runDebounced(() => updateIssueStartDate('uuid-1', null))).rejects.toThrow(/description update/);
  });

  it('clearing legacy-only start tag with no existing comment strips tag without creating a schedule comment', async () => {
    issue.dueDate = '2026-12-10';
    issue.description = 'Plan\nstart: 01-12-26';
    issue.comments = [];

    await runDebounced(() => updateIssueStartDate('uuid-1', null));

    expect(calls.map((c) => c.kind)).toEqual(['read', 'issueUpdate']);
    expect(calls[1]?.variables).toEqual({ id: 'uuid-1', description: 'Plan' });
    expect(calls.some((c) => c.kind === 'commentCreate')).toBe(false);
    expect(issue.comments).toHaveLength(0);
    expect(issue.description).toBe('Plan');
  });

  it('updateIssueSchedule updates both start and due dates in a single write', async () => {
    issue.dueDate = '2026-12-10';
    issue.comments = [
      {
        id: 'sched-1',
        body: '**GanttSmart Schedule**\nstart: 2026-12-01\nend: 2026-12-10',
        createdAt: '2026-11-03T00:00:00Z',
        updatedAt: '2026-11-03T00:00:00Z',
      },
    ];

    await runDebounced(() => updateIssueSchedule('uuid-1', { startDate: '2026-12-05', dueDate: '2026-12-15' }));

    expect(calls.map((c) => c.kind)).toEqual(['read', 'issueUpdate', 'commentUpdate']);
    expect(calls[1]?.variables).toEqual({ id: 'uuid-1', dueDate: '2026-12-15' });
    expect(calls[2]?.variables).toEqual({
      commentId: 'sched-1',
      body: '**GanttSmart Schedule**\nstart: 2026-12-05\nend: 2026-12-15',
    });
  });

  it('debounces rapid calls on the same key and rejects superseded calls with DebounceCancelled', async () => {
    const fn1 = vi.fn().mockResolvedValue('first');
    const fn2 = vi.fn().mockResolvedValue('second');

    const p1 = debouncedApiCall('test-debounce', fn1, 300);
    const assertion1 = expect(p1).rejects.toBeInstanceOf(DebounceCancelled);

    await vi.advanceTimersByTimeAsync(200);
    const p2 = debouncedApiCall('test-debounce', fn2, 300);
    await assertion1;
    expect(fn1).not.toHaveBeenCalled();

    // At t = 300ms (100ms after p2), the reset timer must not have fired yet
    await vi.advanceTimersByTimeAsync(100);
    expect(fn2).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(200);
    await expect(p2).resolves.toBe('second');
    expect(fn2).toHaveBeenCalledTimes(1);
  });
});

describe('pagination for projects, project issues, and feedback target', () => {
  beforeEach(() => {
    linearRequestMock.mockReset();
  });

  it('fetchProjects paginates through all pages, deduplicates, and sorts alphabetically', async () => {
    const calls: Array<{ query: string; variables?: Record<string, unknown> }> = [];
    linearRequestMock.mockImplementation((body: { query: string; variables?: Record<string, unknown> }) => {
      calls.push(body);
      if (!body.variables?.['after']) {
        return Promise.resolve(
          jsonResponse({
            projects: {
              nodes: [
                { id: 'p-1', name: 'Alpha' },
                { id: 'p-2', name: 'Operations software' },
              ],
              pageInfo: { hasNextPage: true, endCursor: 'cursor-p1' },
            },
          }),
        );
      }
      return Promise.resolve(
        jsonResponse({
          projects: {
            nodes: [
              // Duplicate across pages due to concurrent update should be deduplicated
              { id: 'p-2', name: 'Operations software' },
              { id: 'p-3', name: 'ZPPT - Neutronics' },
              { id: 'p-4', name: 'ZPPT - DOE Authorization' },
            ],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        }),
      );
    });

    const projects = await fetchProjects();
    expect(calls).toHaveLength(2);
    expect(calls[0]?.query).toContain('first: 250');
    expect(calls[0]?.variables).toEqual({ after: null });
    expect(calls[1]?.variables).toEqual({ after: 'cursor-p1' });
    expect(projects).toEqual([
      { id: 'p-1', name: 'Alpha' },
      { id: 'p-2', name: 'Operations software' },
      { id: 'p-4', name: 'ZPPT - DOE Authorization' },
      { id: 'p-3', name: 'ZPPT - Neutronics' },
    ]);
  });

  it('fetchProjects stops after a single page when pageInfo is omitted', async () => {
    linearRequestMock.mockResolvedValueOnce(
      jsonResponse({
        projects: {
          nodes: [
            { id: 'p-2', name: 'Zeta' },
            { id: 'p-1', name: 'Beta' },
          ],
        },
      }),
    );

    const projects = await fetchProjects();
    expect(linearRequestMock).toHaveBeenCalledTimes(1);
    expect(projects.map((p) => p.name)).toEqual(['Beta', 'Zeta']);
  });

  it('fetchIssues paginates active and completed project issues when hasNextPage is true', async () => {
    const calls: GqlCall[] = [];
    routeByQuery(
      {
        'doneIssues:': makeProjectPayload({
          name: 'Big Project',
          targetDate: '2026-12-31',
          issues: {
            nodes: [makeIssueNode({ id: 'a-1', identifier: 'BIG-1', title: 'Active 1' })],
            pageInfo: { hasNextPage: true, endCursor: 'act-cursor-1' },
          },
          doneIssues: {
            nodes: [
              makeIssueNode({
                id: 'd-1',
                identifier: 'BIG-10',
                title: 'Done 1',
                state: { name: 'Done', type: 'completed' },
                completedAt: '2026-11-01T00:00:00Z',
              }),
            ],
            pageInfo: { hasNextPage: true, endCursor: 'done-cursor-1' },
          },
        }),
        'completedAt: { null: true }': {
          project: {
            issues: {
              nodes: [
                makeIssueNode({ id: 'a-1', identifier: 'BIG-1', title: 'Active 1' }),
                makeIssueNode({ id: 'a-2', identifier: 'BIG-2', title: 'Active 2' }),
              ],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
        },
        'completedAt: { null: false }': {
          project: {
            issues: {
              nodes: [
                makeIssueNode({
                  id: 'd-2',
                  identifier: 'BIG-11',
                  title: 'Done 2',
                  state: { name: 'Done', type: 'completed' },
                  completedAt: '2026-11-02T00:00:00Z',
                }),
              ],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
        },
      },
      { onCall: (body) => calls.push(body), fallback: { issues: { nodes: [] } } },
    );

    const result = await fetchIssues('proj-big');
    expect(result.tasks.map((t) => t.id)).toEqual(['BIG-1', 'BIG-10', 'BIG-11', 'BIG-2']);
    expect(calls.some((c) => c.variables?.['after'] === 'act-cursor-1')).toBe(true);
    expect(calls.some((c) => c.variables?.['after'] === 'done-cursor-1')).toBe(true);
  });

  it('resolveFeedbackTarget paginates projects when GanttSmart is beyond the first page', async () => {
    const calls: GqlCall[] = [];
    routeByQuery(
      {
        FeedbackTarget: {
          projects: {
            nodes: [{ id: 'proj-other', name: 'Other', url: null, slugId: 'other', teams: { nodes: [] } }],
            pageInfo: { hasNextPage: true, endCursor: 'fb-cursor-1' },
          },
          teams: { nodes: [{ id: 'team-it', key: 'IT', name: 'IT' }] },
          issueLabels: {
            nodes: [{ id: 'lbl-feat', name: 'Feature', isGroup: false, team: { id: 'team-it' } }],
          },
        },
      },
      {
        onCall: (body) => calls.push(body),
        fallback: {
          projects: {
            nodes: [
              {
                id: 'proj-gs',
                name: 'GanttSmart',
                url: 'https://linear.app/bluecoreenergy/project/ganttsmart-5114378da6de',
                slugId: '5114378da6de',
                teams: { nodes: [{ id: 'team-it', key: 'IT', name: 'IT' }] },
              },
            ],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        },
      },
    );

    const target = await resolveFeedbackTarget();
    expect(calls).toHaveLength(2);
    expect(calls[1]?.query).toContain('FeedbackProjectsPage');
    expect(calls[1]?.variables).toEqual({ after: 'fb-cursor-1' });
    expect(target.projectId).toBe('proj-gs');
    expect(target.teamId).toBe('team-it');
    expect(target.labelIds.feature).toBe('lbl-feat');
  });
});

describe('fetchIssueByIdentifier', () => {
  beforeEach(() => {
    linearRequestMock.mockReset();
  });

  function makeSingleIssueNode(overrides: Record<string, unknown> = {}) {
    return {
      id: 'ext-uuid-1',
      identifier: 'EXT-42',
      title: 'External dependency',
      description: 'Some description',
      dueDate: '2026-12-10',
      updatedAt: '2026-11-10T00:00:00Z',
      url: 'https://linear.app/test/issue/EXT-42',
      priority: 2,
      completedAt: null,
      canceledAt: null,
      state: { name: 'In Progress', type: 'started' },
      assignee: { id: 'user-2', name: 'Bob' },
      team: { id: 'team-2' },
      projectMilestone: { id: 'ms-1' },
      parent: { identifier: 'EXT-1' },
      project: {
        id: 'proj-ext',
        name: 'External Project',
        startDate: '2026-10-01',
        targetDate: '2026-12-31',
        projectMilestones: {
          nodes: [
            {
              id: 'ms-2',
              name: 'Milestone B',
              description: null,
              targetDate: '2026-12-20',
              sortOrder: 2,
              createdAt: '2026-10-01T00:00:00Z',
              updatedAt: '2026-10-02T00:00:00Z',
            },
            {
              id: 'ms-1',
              name: 'Milestone A',
              description: 'First',
              targetDate: '2026-11-15',
              sortOrder: 1,
              createdAt: '2026-10-01T00:00:00Z',
              updatedAt: '2026-10-02T00:00:00Z',
            },
          ],
        },
      },
      comments: { nodes: [] },
      ...overrides,
    };
  }

  it('fetches an external issue with schedule comment and external project milestones', async () => {
    linearRequestMock.mockResolvedValueOnce(
      jsonResponse({
        issue: makeSingleIssueNode({
          updatedAt: '2026-11-01T00:00:00Z',
          comments: {
            nodes: [
              {
                id: 'c-1',
                body: '**GanttSmart Schedule**\nstart: 2026-11-05\nend: 2026-12-15',
                createdAt: '2026-11-02T00:00:00Z',
                updatedAt: '2026-11-02T00:00:00Z',
              },
            ],
          },
        }),
      }),
    );

    const result = await fetchIssueByIdentifier(' ext-42 ', 'proj-local');

    expect(linearRequestMock).toHaveBeenCalledTimes(1);
    expect(linearRequestMock.mock.calls[0]?.[0].variables).toEqual({ identifier: 'EXT-42' });
    expect(result.task).toEqual({
      id: 'EXT-42',
      uuid: 'ext-uuid-1',
      title: 'External dependency',
      description: 'Some description',
      due: '2026-12-15',
      startDate: '2026-11-05',
      url: 'https://linear.app/test/issue/EXT-42',
      priorityVal: 2,
      priority: 'High',
      status: 'In Progress',
      statusType: 'started',
      assignee: 'Bob',
      assigneeId: 'user-2',
      teamId: 'team-2',
      updatedAt: '2026-11-01T00:00:00Z',
      blocks: [],
      blockedBy: [],
      progress: 0,
      totalChildren: 0,
      completedChildren: 0,
      completedAt: undefined,
      isDueImplicit: undefined,
      milestoneId: 'ms-1',
      parentId: null,
      projectId: 'proj-ext',
      projectName: 'External Project',
      isExternal: true,
      isUnscheduledExternal: undefined,
    });
    expect(result.projectSummary).toEqual({
      id: 'proj-ext',
      name: 'External Project',
      startDate: '2026-10-01',
      targetDate: '2026-12-31',
      milestones: [
        {
          id: 'ms-1',
          name: 'Milestone A',
          description: 'First',
          targetDate: '2026-11-15',
          sortOrder: 1,
          createdAt: '2026-10-01T00:00:00Z',
          updatedAt: '2026-10-02T00:00:00Z',
        },
        {
          id: 'ms-2',
          name: 'Milestone B',
          description: undefined,
          targetDate: '2026-12-20',
          sortOrder: 2,
          createdAt: '2026-10-01T00:00:00Z',
          updatedAt: '2026-10-02T00:00:00Z',
        },
      ],
    });
  });

  it('marks an external issue without dueDate or project.targetDate as unscheduled external', async () => {
    linearRequestMock.mockResolvedValueOnce(
      jsonResponse({
        issue: makeSingleIssueNode({
          dueDate: null,
          project: {
            id: 'proj-ext',
            name: 'Undated Project',
            startDate: null,
            targetDate: null,
            projectMilestones: { nodes: [] },
          },
        }),
      }),
    );

    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

    const result = await fetchIssueByIdentifier('EXT-42', 'proj-local');
    expect(result.task.due).toBe(todayStr);
    expect(result.task.isExternal).toBe(true);
    expect(result.task.isDueImplicit).toBe(true);
    expect(result.task.isUnscheduledExternal).toBe(true);
    expect(result.projectSummary).toEqual({
      id: 'proj-ext',
      name: 'Undated Project',
      startDate: null,
      targetDate: null,
      milestones: [],
    });
  });

  it('treats an issue in the current project as local and returns projectSummary: null', async () => {
    linearRequestMock.mockResolvedValueOnce(
      jsonResponse({
        issue: makeSingleIssueNode({
          id: 'local-uuid-1',
          identifier: 'LOC-7',
          project: {
            id: 'proj-local',
            name: 'Local Project',
            startDate: '2026-10-01',
            targetDate: '2026-12-31',
            projectMilestones: { nodes: [] },
          },
        }),
      }),
    );

    const result = await fetchIssueByIdentifier('loc-7', 'proj-local');
    expect(result.task.isExternal).toBeUndefined();
    expect(result.task.isUnscheduledExternal).toBeUndefined();
    expect(result.task.parentId).toBe('EXT-1');
    expect(result.task.projectId).toBe('proj-local');
    expect(result.task.projectName).toBe('Local Project');
    expect(result.projectSummary).toBeNull();
  });

  it('normalizes GraphQL "Entity not found: Issue" error to "Issue <ID> not found"', async () => {
    linearRequestMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ errors: [{ message: 'Entity not found: Issue' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    await expect(fetchIssueByIdentifier('eng-999', 'proj-local')).rejects.toThrow('Issue ENG-999 not found');
  });

  it('throws a friendly error when the issue is in a canceled or duplicate state', async () => {
    linearRequestMock.mockResolvedValueOnce(
      jsonResponse({
        issue: makeSingleIssueNode({
          identifier: 'EXT-88',
          state: { name: 'Canceled', type: 'canceled' },
          canceledAt: '2026-11-05T00:00:00Z',
        }),
      }),
    );

    await expect(fetchIssueByIdentifier('EXT-88', 'proj-local')).rejects.toThrow(
      'Issue EXT-88 is canceled or duplicate',
    );
  });

  it('preserves LinearAuthExpired and LinearTransient across fetchIssueByIdentifier without masking as not-found', async () => {
    linearRequestMock.mockResolvedValueOnce(
      new Response('Unauthorized', {
        status: 401,
        statusText: 'Unauthorized',
      }),
    );

    const err = await fetchIssueByIdentifier('ENG-1', 'proj-local').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LinearAuthExpired);
    expect(err).toBeInstanceOf(LinearError);

    linearRequestMock.mockReset();
    linearRequestMock.mockResolvedValue(new Response('Upstream not found', { status: 502 }));
    const transientErr = await fetchIssueByIdentifier('ENG-1', 'proj-local').catch((e: unknown) => e);
    expect(transientErr).toBeInstanceOf(LinearTransient);
    expect((transientErr as LinearTransient).status).toBe(502);
  });

  it('keeps ISSUE_BY_IDENTIFIER_QUERY complexity well below Linear 10,000 limit', () => {
    expect(estimateLinearQueryComplexity(ISSUE_BY_IDENTIFIER_QUERY)).toBeLessThan(10000);
  });
});

describe('IT-196 Linear GraphQL hardening', () => {
  beforeEach(() => {
    linearRequestMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('Query 2 null safety, batching, pagination, and warning surfacing', () => {
    it('skips null rel.relatedIssue without discarding remaining relations or children', async () => {
      routeByQuery(
        {
          'project(id:': makeProjectPayload({
            name: 'Proj',
            targetDate: '2026-12-31',
            issues: {
              nodes: [
                makeIssueNode({ id: 'u-1', identifier: 'ENG-1', title: 'Task 1' }),
                makeIssueNode({ id: 'u-2', identifier: 'ENG-2', title: 'Task 2' }),
              ],
            },
          }),
          ScheduleComments: { issues: { nodes: [] } },
        },
        {
          fallback: {
            issues: {
              nodes: [
                {
                  id: 'u-1',
                  identifier: 'ENG-1',
                  relations: {
                    nodes: [
                      { type: 'blocks', relatedIssue: null },
                      { type: 'blocks', relatedIssue: { identifier: 'ENG-2' } },
                    ],
                    pageInfo: { hasNextPage: false, endCursor: null },
                  },
                  children: {
                    nodes: [
                      { id: 'c-1', completedAt: null, canceledAt: null, state: { name: 'Todo', type: 'unstarted' } },
                    ],
                    pageInfo: { hasNextPage: false, endCursor: null },
                  },
                },
              ],
            },
          },
        },
      );

      const res = await fetchIssues('proj-1');
      expect(res.warnings).toEqual([]);
      expect(res.tasks.find((t) => t.id === 'ENG-1')?.blocks).toEqual(['ENG-2']);
      expect(res.tasks.find((t) => t.id === 'ENG-1')?.totalChildren).toBe(1);
    });

    it('batches Query 2 at ISSUE_DETAILS_BATCH_SIZE (25), uses first: 25, and paginates truncated relations & children', async () => {
      const nodes = Array.from({ length: 30 }, (_, i) =>
        makeIssueNode({ id: `u-${i}`, identifier: `ENG-${i + 1}`, title: `Task ${i + 1}` }),
      );
      const query2Batches: string[][] = [];
      let query2Text = '';

      routeByQuery(
        {
          'project(id:': makeProjectPayload({
            name: 'Large Proj',
            targetDate: '2026-12-31',
            issues: { nodes },
          }),
          ScheduleComments: { issues: { nodes: [] } },
          IssueRelationsPage: (body) => {
            expect(body.variables).toEqual({ id: 'u-0', after: 'rel-cur-1' });
            return {
              issue: {
                relations: {
                  nodes: [{ type: 'blocks', relatedIssue: { identifier: 'ENG-3' } }],
                  pageInfo: { hasNextPage: false, endCursor: null },
                },
              },
            };
          },
          IssueChildrenPage: (body) => {
            expect(body.variables).toEqual({ id: 'u-0', after: 'ch-cur-1' });
            return {
              issue: {
                children: {
                  nodes: [
                    // Duplicate c-1 across page boundary should deduplicate
                    { id: 'c-1', completedAt: null, canceledAt: null, state: { name: 'Todo', type: 'unstarted' } },
                    {
                      id: 'c-2',
                      completedAt: '2026-11-01T00:00:00Z',
                      canceledAt: null,
                      state: { name: 'Done', type: 'completed' },
                    },
                  ],
                  pageInfo: { hasNextPage: false, endCursor: null },
                },
              },
            };
          },
        },
        {
          fallback: (body) => {
            query2Text = body.query;
            const ids = (body.variables?.['ids'] as string[] | undefined) ?? [];
            query2Batches.push(ids);
            return {
              issues: {
                nodes: ids.map((id) => {
                  const num = Number(id.slice(2)) + 1;
                  return id === 'u-0'
                    ? {
                        id,
                        identifier: 'ENG-1',
                        relations: {
                          nodes: [{ type: 'blocks', relatedIssue: { identifier: 'ENG-2' } }],
                          pageInfo: { hasNextPage: true, endCursor: 'rel-cur-1' },
                        },
                        children: {
                          nodes: [
                            {
                              id: 'c-1',
                              completedAt: null,
                              canceledAt: null,
                              state: { name: 'Todo', type: 'unstarted' },
                            },
                          ],
                          pageInfo: { hasNextPage: true, endCursor: 'ch-cur-1' },
                        },
                      }
                    : {
                        id,
                        identifier: `ENG-${num}`,
                        relations: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
                        children: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
                      };
                }),
              },
            };
          },
        },
      );

      const res = await fetchIssues('proj-1');
      expect(ISSUE_DETAILS_BATCH_SIZE).toBe(25);
      expect(query2Batches).toHaveLength(2);
      expect(query2Batches[0]).toHaveLength(25);
      expect(query2Batches[1]).toHaveLength(5);
      expect(query2Text).toContain('issues(first: 25');
      expect(query2Text).toContain('relations(first: 25)');
      expect(query2Text).toContain('children(first: 25)');

      const t0 = res.tasks.find((t) => t.id === 'ENG-1');
      expect(t0).toBeDefined();
      expect(t0?.blocks).toEqual(['ENG-2', 'ENG-3']);
      expect(t0?.totalChildren).toBe(2);
      expect(t0?.completedChildren).toBe(1);
      expect(t0?.progress).toBe(50);
    });

    it('surfaces non-blocking warnings when Query 2, fetchScheduleSources, or fetchExternalProjectMilestones fails', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const onWarning = vi.fn();

      // Case 1: Query 2 and ScheduleComments fail
      routeByQuery(
        {
          'project(id:': makeProjectPayload({
            name: 'Proj',
            targetDate: '2026-12-31',
            issues: { nodes: [makeIssueNode({ id: 'u-1', identifier: 'ENG-1' })] },
          }),
        },
        { fallback: () => Promise.reject(new Error('HTTP 400')) },
      );

      const res1 = await fetchIssues('proj-1', { onWarning });
      expect(res1.tasks).toHaveLength(1);
      expect(res1.warnings).toHaveLength(2);
      expect(res1.warnings[0]).toMatch(/dependencies and sub-issue progress/i);
      expect(res1.warnings[1]).toMatch(/schedule start dates/i);
      expect(onWarning).toHaveBeenCalledTimes(2);

      // Case 2: ExternalProjectMilestones fails
      linearRequestMock.mockReset();
      routeByQuery(
        {
          'project(id:': makeProjectPayload({
            name: 'Proj',
            targetDate: '2026-12-31',
            issues: { nodes: [makeIssueNode({ id: 'u-1', identifier: 'ENG-1' })] },
          }),
          ExternalProjectMilestones: () => Promise.reject(new Error('milestones down')),
          ScheduleComments: { issues: { nodes: [] } },
        },
        {
          fallback: {
            issues: {
              nodes: [
                {
                  id: 'u-1',
                  identifier: 'ENG-1',
                  relations: {
                    nodes: [
                      {
                        type: 'blocks',
                        relatedIssue: {
                          id: 'ext-1',
                          identifier: 'EXT-1',
                          title: 'External',
                          dueDate: '2026-12-10',
                          state: { name: 'Todo', type: 'unstarted' },
                          project: { id: 'proj-ext', name: 'Ext Proj', startDate: null, targetDate: '2026-12-31' },
                        },
                      },
                    ],
                  },
                  children: { nodes: [] },
                },
              ],
            },
          },
        },
      );

      const res2 = await fetchIssues('proj-1');
      expect(res2.warnings).toHaveLength(1);
      expect(res2.warnings[0]).toMatch(/external project milestones/i);
      warnSpy.mockRestore();
    });
  });

  describe('gql() response validation, Retry-After, RATELIMITED, and retryable: false', () => {
    it('treats errors: [] as non-error and rejects invalid/null data payloads', async () => {
      linearRequestMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { viewer: { id: 'u-1', name: 'Alice' } }, errors: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
      await expect(fetchViewer()).resolves.toEqual({ id: 'u-1', name: 'Alice' });

      linearRequestMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ data: null }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
      await expect(fetchViewer()).rejects.toBeInstanceOf(LinearRequestFailed);

      linearRequestMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ data: 'not-an-object' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
      await expect(fetchViewer()).rejects.toBeInstanceOf(LinearRequestFailed);
    });

    it('parses integer and HTTP-date Retry-After headers clamped to [1s, 30s] with jitter', () => {
      vi.spyOn(Math, 'random').mockReturnValue(0.5); // jitter = 125ms
      expect(parseRetryAfterMs('5')).toBe(5125);
      expect(parseRetryAfterMs('0')).toBe(1125); // clamped up to 1s + jitter
      expect(parseRetryAfterMs('120')).toBe(30000); // clamped down to 30s

      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-07T10:00:00.000Z'));
      expect(parseRetryAfterMs('Mon, 07 Dec 2026 10:00:10 GMT')).toBe(10125);
      expect(parseRetryAfterMs('Mon, 07 Dec 2026 10:05:00 GMT')).toBe(30000);
      expect(parseRetryAfterMs('Mon, 07 Dec 2026 09:59:50 GMT')).toBe(1125);
      expect(parseRetryAfterMs('not-a-date')).toBe(2125);
    });

    it('retries GraphQL RATELIMITED errors and HTTP 429 with clamped Retry-After', async () => {
      vi.useFakeTimers();
      vi.spyOn(Math, 'random').mockReturnValue(0);
      linearRequestMock
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              errors: [{ message: 'Rate limit exceeded', extensions: { code: 'RATELIMITED' } }],
            }),
            { status: 200, headers: { 'content-type': 'application/json', 'retry-after': '1' } },
          ),
        )
        .mockResolvedValueOnce(new Response('Too Many Requests', { status: 429, headers: { 'retry-after': '999' } }))
        .mockResolvedValueOnce(jsonResponse({ viewer: { id: 'u-1', name: 'Alice' } }));

      const promise = fetchViewer();
      await vi.advanceTimersByTimeAsync(1_000);
      await vi.advanceTimersByTimeAsync(30_000);
      await expect(promise).resolves.toEqual({ id: 'u-1', name: 'Alice' });
      expect(linearRequestMock).toHaveBeenCalledTimes(3);
    });

    it('disables retries on non-idempotent create* mutations (commentCreate, issueRelationCreate, issueCreate, entityExternalLinkCreate)', async () => {
      // 1. issueRelationCreate
      linearRequestMock.mockRejectedValueOnce(new TypeError('Load failed'));
      await expect(createIssueRelation('i-1', 'i-2')).rejects.toThrow('Load failed');
      expect(linearRequestMock).toHaveBeenCalledTimes(1);

      // 2. issueCreate (createFeedbackIssue)
      linearRequestMock.mockReset();
      linearRequestMock
        .mockResolvedValueOnce(
          jsonResponse({
            projects: {
              nodes: [
                {
                  id: 'proj-gs',
                  name: 'GanttSmart',
                  url: 'https://linear.app/bluecoreenergy/project/ganttsmart-5114378da6de',
                  slugId: '5114378da6de',
                  teams: { nodes: [{ id: 'team-it', key: 'IT', name: 'IT' }] },
                },
              ],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
            teams: { nodes: [{ id: 'team-it', key: 'IT', name: 'IT' }] },
            issueLabels: { nodes: [] },
          }),
        )
        .mockResolvedValueOnce(new Response('Server Error', { status: 503 }));
      await expect(createFeedbackIssue({ type: 'bug', title: 'Bug', description: 'Details' })).rejects.toBeInstanceOf(
        LinearTransient,
      );
      expect(linearRequestMock).toHaveBeenCalledTimes(2); // 1 resolveFeedbackTarget + 1 non-retried issueCreate

      // 3. entityExternalLinkCreate
      linearRequestMock.mockReset();
      linearRequestMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await expect(
        createEntityExternalLink({ kind: 'project', id: 'p-1' }, 'https://example.com', {
          existingLinks: [],
          projectUrl: 'https://linear.app/p-1',
        }),
      ).rejects.toThrow('Failed to fetch');
      expect(linearRequestMock).toHaveBeenCalledTimes(1);

      // 4. commentCreate
      vi.useFakeTimers();
      linearRequestMock.mockReset();
      linearRequestMock
        .mockResolvedValueOnce(
          jsonResponse({ issue: { description: null, dueDate: null, updatedAt: null, comments: { nodes: [] } } }),
        )
        .mockResolvedValueOnce(new Response('Server Error', { status: 502 }));
      const pComment = updateIssueStartDate('i-1', '2026-12-01');
      const caught = pComment.then(
        () => null,
        (e: unknown) => e,
      );
      await vi.advanceTimersByTimeAsync(350);
      const err = await caught;
      expect(err).toBeInstanceOf(LinearTransient);
      expect((err as LinearTransient).status).toBe(502);
      expect(linearRequestMock).toHaveBeenCalledTimes(2); // 1 read + 1 non-retried commentCreate
    });
  });

  describe('Mutation success checks and removeIssueRelation hardening', () => {
    it('throws when success === false on writeIssueSchedule dueDate updates and updateMilestoneTargetDate', async () => {
      vi.useFakeTimers();
      routeByQuery(
        {
          IssueSchedule: { issue: { description: null, dueDate: '2026-12-10', comments: { nodes: [] } } },
          issueUpdate: { issueUpdate: { success: false } },
          projectMilestoneUpdate: { projectMilestoneUpdate: { success: false } },
        },
        { fallback: {} },
      );

      const pDue = updateIssueDueDate('i-1', '2026-12-20');
      const pDueErr = pDue.then(
        () => null,
        (e: unknown) => e,
      );
      await vi.advanceTimersByTimeAsync(350);
      expect(((await pDueErr) as Error).message).toContain('due date update');

      const pClearDue = updateIssueDueDate('i-1', null);
      const pClearErr = pClearDue.then(
        () => null,
        (e: unknown) => e,
      );
      await vi.advanceTimersByTimeAsync(350);
      expect(((await pClearErr) as Error).message).toContain('due date update');

      const pMs = updateMilestoneTargetDate('ms-1', '2026-12-20');
      const pMsErr = pMs.then(
        () => null,
        (e: unknown) => e,
      );
      await vi.advanceTimersByTimeAsync(350);
      expect(((await pMsErr) as Error).message).toContain('milestone target date');
    });

    it('throws when success === false on createIssueRelation and removeIssueRelation, guards null issue/relatedIssue, and paginates relations', async () => {
      linearRequestMock.mockResolvedValueOnce(jsonResponse({ issueRelationCreate: { success: false } }));
      await expect(createIssueRelation('i-1', 'i-2')).rejects.toThrow('issue relation creation');

      // Null data.issue returns cleanly
      linearRequestMock.mockResolvedValueOnce(jsonResponse({ issue: null }));
      await expect(removeIssueRelation('i-1', 'i-2')).resolves.toBeUndefined();
      expect(linearRequestMock).toHaveBeenCalledTimes(2);

      // Paginates relations, skips null relatedIssue, deletes match on page 2, and checks success === false
      linearRequestMock.mockReset();
      linearRequestMock
        .mockResolvedValueOnce(
          jsonResponse({
            issue: {
              relations: {
                nodes: [{ id: 'rel-null', type: 'blocks', relatedIssue: null }],
                pageInfo: { hasNextPage: true, endCursor: 'cur-1' },
              },
            },
          }),
        )
        .mockResolvedValueOnce(
          jsonResponse({
            issue: {
              relations: {
                nodes: [{ id: 'rel-match', type: 'blocks', relatedIssue: { id: 'i-2' } }],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
            },
          }),
        )
        .mockResolvedValueOnce(jsonResponse({ issueRelationDelete: { success: false } }));

      await expect(removeIssueRelation('i-1', 'i-2')).rejects.toThrow('issue relation deletion');
      expect(linearRequestMock).toHaveBeenCalledTimes(3);
      expect(linearRequestMock.mock.calls[1]?.[0].variables).toEqual({ id: 'i-1', after: 'cur-1' });
      expect(linearRequestMock.mock.calls[2]?.[0].variables).toEqual({ id: 'rel-match' });
    });
  });

  describe('Unified debouncing, schedule block blank lines, fenced code blocks, and calendar date validation', () => {
    it('unifies project:${id} and initiative:${id} debounce keys and merges pending partial patches', async () => {
      vi.useFakeTimers();
      routeByQuery(
        {
          ProjectSchedule: { project: { startDate: '2026-01-01', targetDate: '2026-12-31' } },
          InitiativeSchedule: { initiative: { content: 'Notes', description: '', targetDate: '2027-12-31' } },
        },
        { fallback: { projectUpdate: { success: true }, initiativeUpdate: { success: true } } },
      );

      const p1 = updateProjectSchedule('p-1', { startDate: '2026-04-01' });
      const p1Assertion = expect(p1).rejects.toBeInstanceOf(DebounceCancelled);
      await vi.advanceTimersByTimeAsync(100);
      const p2 = updateProjectSchedule('p-1', { targetDate: '2026-09-01' });
      await p1Assertion;
      await vi.advanceTimersByTimeAsync(350);
      await p2;

      const projUpdateCall = linearRequestMock.mock.calls.find((c) => c[0].query.includes('projectUpdate'));
      expect(projUpdateCall?.[0].variables?.['input']).toEqual({
        startDate: '2026-04-01',
        startDateResolution: null,
        targetDate: '2026-09-01',
        targetDateResolution: null,
      });

      linearRequestMock.mockClear();
      const i1 = updateInitiativeSchedule('init-1', { startDate: '2026-02-01' });
      const i1Assertion = expect(i1).rejects.toBeInstanceOf(DebounceCancelled);
      await vi.advanceTimersByTimeAsync(100);
      const i2 = updateInitiativeSchedule('init-1', { targetDate: '2027-06-30' });
      await i1Assertion;
      await vi.advanceTimersByTimeAsync(350);
      await i2;

      const initUpdateCall = linearRequestMock.mock.calls.find((c) => c[0].query.includes('initiativeUpdate'));
      expect(initUpdateCall?.[0].variables?.['input']).toMatchObject({
        targetDate: '2027-06-30',
        targetDateResolution: null,
        content: 'Notes\n\n**GanttSmart Schedule**\nstart: 2026-02-01',
      });
    });

    it('tolerates blank lines inside GanttSmart Schedule block, skips fenced code blocks, and rejects impossible calendar dates', () => {
      // Blank lines inside schedule block
      const withBlanks = 'Overview\n\n**GanttSmart Schedule**\n\nstart: 2026-04-01\n\nend: 2026-08-01\n\nMore text';
      expect(parseInitiativeStartDate(withBlanks)).toBe('2026-04-01');
      expect(stripScheduleBlockFromMarkdown(withBlanks)).toBe('Overview\n\nMore text');
      expect(upsertScheduleBlockInMarkdown(withBlanks, '2026-05-01')).toBe(
        'Overview\n\nMore text\n\n**GanttSmart Schedule**\nstart: 2026-05-01',
      );

      // Fenced code blocks skipped by parseStartDate and stripStartDateFromDescription
      const withFence = 'Intro\n```yaml\nstart: 2026-01-01\n```\n~~~text\nstart: 2026-02-01\n~~~\nstart: 2026-06-15';
      expect(parseStartDate(withFence)).toBe('2026-06-15');
      expect(stripStartDateFromDescription(withFence)).toBe(
        'Intro\n```yaml\nstart: 2026-01-01\n```\n~~~text\nstart: 2026-02-01\n~~~',
      );
      expect(parseStartDate('```\nstart: 2026-01-01\n```')).toBeNull();

      // Calendar date validation in toIsoDate
      expect(parseStartDate('start: 2026-02-30')).toBeNull();
      expect(parseStartDate('start: 2025-02-29')).toBeNull();
      expect(parseStartDate('start: 2024-02-29')).toBe('2024-02-29');
      expect(parseStartDate('start: 2026-04-31')).toBeNull();
      expect(parseStartDate('start: 30-02-26')).toBeNull();
    });
  });

  describe('writeIssueScheduleImmediate (IT-295)', () => {
    it('executes immediately without 300ms debounce, allows parallel cross-issue writes without DebounceCancelled, and serializes same-issue writes', async () => {
      vi.useFakeTimers();
      const issuesById = new Map<
        string,
        {
          description: string | null;
          dueDate: string | null;
          updatedAt: string;
          comments: Array<{ id: string; body: string; createdAt: string; updatedAt: string }>;
        }
      >([
        ['u-1', { description: null, dueDate: '2026-12-01', updatedAt: '2026-11-01T00:00:00Z', comments: [] }],
        ['u-2', { description: null, dueDate: '2026-12-05', updatedAt: '2026-11-01T00:00:00Z', comments: [] }],
      ]);
      const ops: string[] = [];

      routeByQuery({
        IssueSchedule: (body) => {
          const id = typeof body.variables?.['id'] === 'string' ? body.variables['id'] : '';
          ops.push(`read:${id}`);
          const cur = issuesById.get(id);
          return { issue: cur ? { ...cur, comments: { nodes: cur.comments } } : null };
        },
        issueUpdate: (body) => {
          const id = typeof body.variables?.['id'] === 'string' ? body.variables['id'] : '';
          const rawDue = body.variables?.['dueDate'];
          const due = typeof rawDue === 'string' ? rawDue : body.query.includes('dueDate: null') ? 'null' : 'undefined';
          ops.push(`issueUpdate:${id}:${due}`);
          const cur = issuesById.get(id);
          if (cur) {
            if ('dueDate' in (body.variables ?? {})) {
              cur.dueDate = (body.variables?.['dueDate'] as string | null) ?? null;
            } else if (body.query.includes('dueDate: null')) {
              cur.dueDate = null;
            }
          }
          return { issueUpdate: { success: true } };
        },
        commentCreate: (body) => {
          const id = typeof body.variables?.['issueId'] === 'string' ? body.variables['issueId'] : '';
          const text = typeof body.variables?.['body'] === 'string' ? body.variables['body'] : '';
          ops.push(`commentCreate:${id}`);
          const cur = issuesById.get(id);
          cur?.comments.push({
            id: `c-${id}-${cur.comments.length + 1}`,
            body: text,
            createdAt: '2026-11-02T00:00:00Z',
            updatedAt: '2026-11-02T00:00:00Z',
          });
          return { commentCreate: { success: true } };
        },
        commentUpdate: (body) => {
          const commentId = typeof body.variables?.['commentId'] === 'string' ? body.variables['commentId'] : '';
          const text = typeof body.variables?.['body'] === 'string' ? body.variables['body'] : '';
          ops.push(`commentUpdate:${commentId}`);
          for (const cur of issuesById.values()) {
            const found = cur.comments.find((c) => c.id === commentId);
            if (found) found.body = text;
          }
          return { commentUpdate: { success: true } };
        },
        commentDelete: (body) => {
          const commentId = typeof body.variables?.['id'] === 'string' ? body.variables['id'] : '';
          ops.push(`commentDelete:${commentId}`);
          for (const cur of issuesById.values()) {
            cur.comments = cur.comments.filter((c) => c.id !== commentId);
          }
          return { commentDelete: { success: true } };
        },
      });

      // Concurrent writes across two different issues complete immediately without advancing 300ms timers
      await Promise.all([
        writeIssueScheduleImmediate('u-1', { startDate: '2026-12-02', dueDate: '2026-12-04' }),
        writeIssueScheduleImmediate('u-2', { startDate: '2026-12-06', dueDate: '2026-12-09' }),
      ]);
      expect(vi.getTimerCount()).toBe(0);
      expect(issuesById.get('u-1')?.dueDate).toBe('2026-12-04');
      expect(issuesById.get('u-1')?.comments[0]?.body).toBe(
        '**GanttSmart Schedule**\nstart: 2026-12-02\nend: 2026-12-04',
      );
      expect(issuesById.get('u-2')?.dueDate).toBe('2026-12-09');
      expect(issuesById.get('u-2')?.comments[0]?.body).toBe(
        '**GanttSmart Schedule**\nstart: 2026-12-06\nend: 2026-12-09',
      );

      // Concurrent writes to the same issue serialize via enqueueScheduleWrite without duplicating comments
      await Promise.all([
        writeIssueScheduleImmediate('u-1', { startDate: '2026-12-03', dueDate: '2026-12-05' }),
        writeIssueScheduleImmediate('u-1', { startDate: null, dueDate: null }),
      ]);
      expect(issuesById.get('u-1')?.dueDate).toBeNull();
      expect(issuesById.get('u-1')?.comments).toHaveLength(0);
      expect(ops).toContain('commentDelete:c-u-1-1');
    });
  });
});

describe('fetchProjectRelations (IT-225)', () => {
  beforeEach(() => {
    linearRequestMock.mockReset();
  });

  it('paginates projectRelations(first: 250, after: $after), normalizes fields, filters invalid/archived/non-dependency nodes, and deduplicates by id', async () => {
    const calls: GqlCall[] = [];
    linearRequestMock
      .mockImplementationOnce((body: GqlCall) => {
        calls.push(body);
        return toResponsePromise({
          projectRelations: {
            nodes: [
              {
                id: 'rel-1',
                type: 'dependency',
                archivedAt: null,
                anchorType: 'end',
                relatedAnchorType: 'start',
                project: { id: 'proj-a' },
                relatedProject: { id: 'proj-b' },
                projectMilestone: null,
                relatedProjectMilestone: null,
              },
              {
                id: 'rel-archived',
                type: 'dependency',
                archivedAt: '2026-01-01T00:00:00Z',
                anchorType: 'end',
                relatedAnchorType: 'start',
                project: { id: 'proj-a' },
                relatedProject: { id: 'proj-b' },
              },
              {
                id: 'rel-non-dep',
                type: 'related',
                archivedAt: null,
                anchorType: 'end',
                relatedAnchorType: 'start',
                project: { id: 'proj-a' },
                relatedProject: { id: 'proj-b' },
              },
              {
                id: 'rel-missing-proj',
                type: 'dependency',
                archivedAt: null,
                anchorType: 'end',
                relatedAnchorType: 'start',
                project: null,
                relatedProject: { id: 'proj-b' },
              },
              {
                id: 'rel-missing-rel-proj',
                type: 'dependency',
                archivedAt: null,
                anchorType: 'end',
                relatedAnchorType: 'start',
                project: { id: 'proj-a' },
                relatedProject: { id: '' },
              },
              {
                id: 'rel-bad-anchor',
                type: 'dependency',
                archivedAt: null,
                anchorType: 'middle',
                relatedAnchorType: 'start',
                project: { id: 'proj-a' },
                relatedProject: { id: 'proj-b' },
              },
            ],
            pageInfo: { hasNextPage: true, endCursor: 'cursor-1' },
          },
        });
      })
      .mockImplementationOnce((body: GqlCall) => {
        calls.push(body);
        return toResponsePromise({
          projectRelations: {
            nodes: [
              // Duplicate id from page 1 should be ignored
              {
                id: 'rel-1',
                type: 'dependency',
                archivedAt: null,
                anchorType: 'start',
                relatedAnchorType: 'end',
                project: { id: 'proj-x' },
                relatedProject: { id: 'proj-y' },
              },
              // Absent type is accepted when anchors & projects are valid; milestone IDs preserved
              {
                id: 'rel-2',
                type: null,
                archivedAt: null,
                anchorType: 'milestone',
                relatedAnchorType: 'end',
                project: { id: 'proj-b' },
                relatedProject: { id: 'proj-c' },
                projectMilestone: { id: 'ms-1' },
                relatedProjectMilestone: { id: '' },
              },
            ],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        });
      });

    const relations = await fetchProjectRelations();

    expect(calls).toHaveLength(2);
    expect(calls[0]?.variables).toEqual({ after: null });
    expect(calls[1]?.variables).toEqual({ after: 'cursor-1' });
    expect(calls[0]?.query).toContain('projectRelations(first: 250, after: $after)');
    expect(estimateLinearQueryComplexity(PROJECT_RELATIONS_QUERY)).toBeLessThan(10000);

    expect(relations).toEqual([
      {
        id: 'rel-1',
        projectId: 'proj-a',
        relatedProjectId: 'proj-b',
        anchorType: 'end',
        relatedAnchorType: 'start',
        projectMilestoneId: null,
        relatedProjectMilestoneId: null,
      },
      {
        id: 'rel-2',
        projectId: 'proj-b',
        relatedProjectId: 'proj-c',
        anchorType: 'milestone',
        relatedAnchorType: 'end',
        projectMilestoneId: 'ms-1',
        relatedProjectMilestoneId: null,
      },
    ]);
  });

  it('handles empty or null projectRelations payloads cleanly', async () => {
    linearRequestMock.mockResolvedValueOnce(jsonResponse({ projectRelations: null }));
    await expect(fetchProjectRelations()).resolves.toEqual([]);
  });
});

describe('multi-user schedule comment chain (IT-302)', () => {
  interface MockChainComment {
    id: string;
    body: string;
    createdAt: string;
    updatedAt: string;
    editedAt: string | null;
    parentId: string | null;
    user: { id: string } | null;
    children?: { nodes: Array<{ id: string }> };
  }

  interface MockChainIssue {
    description: string | null;
    dueDate: string | null;
    updatedAt: string;
    comments: MockChainComment[];
  }

  beforeEach(() => {
    linearRequestMock.mockReset();
  });

  it('parses, formats, and resolves schedule: cleared tombstones and editedAt precedence', () => {
    const clearedBody = formatScheduleComment({ startDate: null, dueDate: null });
    expect(clearedBody).toBe('**GanttSmart Schedule**\nschedule: cleared');
    expect(parseScheduleComment(clearedBody)).toEqual({ startDate: null, endDate: null });
    expect(parseScheduleComment('**GanttSmart Schedule**\n- *schedule: cleared*')).toEqual({
      startDate: null,
      endDate: null,
    });
    expect(parseScheduleComment('**GanttSmart Schedule**')).toBeNull();

    // Tombstone overrides older dated comment, and updatedAt-only bump on root (e.g. thread resolve)
    // does not resurrect the root over a newer reply when editedAt is selected.
    const picked = pickScheduleComment([
      {
        id: 'root-1',
        body: '**GanttSmart Schedule**\nstart: 2026-12-01\nend: 2026-12-10',
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-20T00:00:00Z',
        editedAt: null,
        parentId: null,
        user: { id: 'usr-a' },
      },
      {
        id: 'reply-1',
        body: clearedBody,
        createdAt: '2026-12-05T00:00:00Z',
        updatedAt: '2026-12-05T00:00:00Z',
        editedAt: null,
        parentId: 'root-1',
        user: { id: 'usr-b' },
      },
    ]);
    expect(picked).toMatchObject({ id: 'reply-1', startDate: null, endDate: null, parentId: 'root-1' });
    expect(
      parseScheduleComments([
        { id: 'x', body: 'hello' },
        { id: 'y', body: clearedBody },
      ]),
    ).toHaveLength(1);

    // Tombstone yields to any native dueDate (even when issueUpdatedAt is absent or older)
    expect(
      resolveIssueSchedule({
        dueDate: '2026-12-25',
        comment: picked,
      }),
    ).toEqual({ startDate: null, dueDate: '2026-12-25' });
    expect(
      resolveIssueSchedule({
        dueDate: null,
        comment: picked,
      }),
    ).toEqual({ startDate: null, dueDate: null });
  });

  it('classifies Linear comment permission and missing-comment errors accurately', () => {
    expect(isCommentPermissionError(new LinearRequestFailed('Cannot modify Comment', 403, 'FORBIDDEN'))).toBe(true);
    expect(isCommentPermissionError(new LinearRequestFailed('Cannot modify Comment'))).toBe(true);
    expect(isCommentPermissionError(new LinearRequestFailed('Other failure', undefined, 'FORBIDDEN'))).toBe(true);
    // Bare HTTP 403 without GraphQL FORBIDDEN or comment-modify message does not trigger comment fallback
    expect(isCommentPermissionError(new LinearRequestFailed('Linear API error (403): bad origin', 403))).toBe(false);
    expect(isCommentPermissionError(new LinearTransient('Gateway error', 502))).toBe(false);

    expect(isCommentMissingError(new LinearRequestFailed('Entity not found: Comment'))).toBe(true);
    expect(isCommentMissingError(new LinearRequestFailed('Cannot modify Comment'))).toBe(false);
  });

  it('replies in the same thread (parentId = rootId) when another user authored the latest comment, then updates own reply in place', async () => {
    const calls: Array<{ kind: string; variables: Record<string, unknown> }> = [];
    let currentViewer: { id: string } | null = { id: 'usr-nate' };
    const issue: MockChainIssue = {
      description: 'start: 11-12-26',
      dueDate: '2026-12-22',
      updatedAt: '2026-12-02T00:00:00Z',
      comments: [
        {
          id: 'root-andrew',
          body: '**GanttSmart Schedule**\nstart: 2026-12-11\nend: 2026-12-22',
          createdAt: '2026-12-02T00:51:16Z',
          updatedAt: '2026-12-02T00:51:43Z',
          editedAt: '2026-12-02T00:51:43Z',
          parentId: null,
          user: { id: 'usr-andrew' },
          children: { nodes: [] },
        },
      ],
    };

    let clockTick = 0;
    const nextIso = () => `2026-12-15T10:00:${String(++clockTick).padStart(2, '0')}Z`;

    routeByQuery({
      IssueSchedule: () => {
        calls.push({ kind: 'read', variables: {} });
        return { viewer: currentViewer, issue: { ...issue, comments: { nodes: issue.comments } } };
      },
      issueUpdate: (body) => {
        const variables = body.variables ?? {};
        calls.push({ kind: 'issueUpdate', variables });
        if (typeof variables['dueDate'] === 'string') issue.dueDate = variables['dueDate'];
        else if (body.query.includes('dueDate: null')) issue.dueDate = null;
        return { issueUpdate: { success: true } };
      },
      commentCreate: (body) => {
        const variables = body.variables ?? {};
        calls.push({ kind: 'commentCreate', variables });
        const now = nextIso();
        issue.comments.push({
          id: `reply-${issue.comments.length + 1}`,
          body: (variables['body'] as string | undefined) ?? '',
          createdAt: now,
          updatedAt: now,
          editedAt: null,
          parentId: (variables['parentId'] as string | undefined) ?? null,
          user: currentViewer,
          children: { nodes: [] },
        });
        return { commentCreate: { success: true } };
      },
      commentUpdate: (body) => {
        const variables = body.variables ?? {};
        calls.push({ kind: 'commentUpdate', variables });
        const target = issue.comments.find((c) => c.id === variables['commentId']);
        if (!target || target.user?.id !== currentViewer?.id) {
          return new Response(
            JSON.stringify({
              errors: [{ message: 'Cannot modify Comment', extensions: { code: 'FORBIDDEN', statusCode: 403 } }],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        target.body = (variables['body'] as string | undefined) ?? '';
        target.editedAt = nextIso();
        target.updatedAt = target.editedAt;
        return { commentUpdate: { success: true } };
      },
    });

    // 1. Nate moves Andrew's scheduled issue -> skips doomed commentUpdate, creates reply with parentId = root-andrew
    await writeIssueScheduleImmediate('uuid-eng-32', { startDate: '2026-12-16', dueDate: '2027-02-17' });
    expect(calls.map((c) => c.kind)).toEqual(['read', 'issueUpdate', 'commentCreate']);
    expect(calls[2]?.variables).toEqual({
      issueId: 'uuid-eng-32',
      parentId: 'root-andrew',
      body: '**GanttSmart Schedule**\nstart: 2026-12-16\nend: 2027-02-17',
    });

    // 2. Nate nudges again -> Nate owns reply-2, so it updates in place
    calls.length = 0;
    await writeIssueScheduleImmediate('uuid-eng-32', { startDate: '2026-12-17', dueDate: '2027-02-18' });
    expect(calls.map((c) => c.kind)).toEqual(['read', 'issueUpdate', 'commentUpdate']);
    expect(calls[2]?.variables).toEqual({
      commentId: 'reply-2',
      body: '**GanttSmart Schedule**\nstart: 2026-12-17\nend: 2027-02-18',
    });

    // 3. A third user (Alex) edits -> latest comment is reply-2 (parentId: 'root-andrew'), so reply uses root-andrew
    calls.length = 0;
    currentViewer = { id: 'usr-alex' };
    await writeIssueScheduleImmediate('uuid-eng-32', { startDate: '2026-12-18', dueDate: '2027-02-19' });
    expect(calls.map((c) => c.kind)).toEqual(['read', 'issueUpdate', 'commentCreate']);
    expect(calls[2]?.variables).toEqual({
      issueId: 'uuid-eng-32',
      parentId: 'root-andrew',
      body: '**GanttSmart Schedule**\nstart: 2026-12-18\nend: 2027-02-19',
    });

    // 4. Redundant no-op cascade over another user's comment skips commentCreate
    calls.length = 0;
    currentViewer = { id: 'usr-nate' };
    await writeIssueScheduleImmediate('uuid-eng-32', { startDate: '2026-12-18', dueDate: '2027-02-19' });
    expect(calls.map((c) => c.kind)).toEqual(['read', 'issueUpdate']);
  });

  it('falls back to a thread reply on unknown ownership when commentUpdate rejects with Cannot modify Comment, and falls back to root when parentId is rejected', async () => {
    const calls: Array<{ kind: string; variables: Record<string, unknown> }> = [];
    let allowParentReply = true;

    routeByQuery({
      IssueSchedule: () => {
        calls.push({ kind: 'read', variables: {} });
        return {
          // viewer omitted -> unknown ownership
          issue: {
            description: null,
            dueDate: '2026-12-10',
            updatedAt: '2026-12-01T00:00:00Z',
            comments: {
              nodes: [
                {
                  id: 'inline-root',
                  body: '**GanttSmart Schedule**\nstart: 2026-12-01\nend: 2026-12-10',
                  createdAt: '2026-12-01T00:00:00Z',
                  updatedAt: '2026-12-01T00:00:00Z',
                },
              ],
            },
          },
        };
      },
      issueUpdate: (body) => {
        calls.push({ kind: 'issueUpdate', variables: body.variables ?? {} });
        return { issueUpdate: { success: true } };
      },
      commentUpdate: (body) => {
        calls.push({ kind: 'commentUpdate', variables: body.variables ?? {} });
        return new Response(
          JSON.stringify({
            errors: [{ message: 'Cannot modify Comment', extensions: { code: 'FORBIDDEN' } }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
      commentCreate: (body) => {
        const variables = body.variables ?? {};
        calls.push({ kind: 'commentCreate', variables });
        if (!allowParentReply && 'parentId' in variables) {
          return new Response(JSON.stringify({ errors: [{ message: 'Parent comment not found' }] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return { commentCreate: { success: true } };
      },
    });

    await writeIssueScheduleImmediate('u-1', { startDate: '2026-12-02', dueDate: '2026-12-10' });
    expect(calls.map((c) => c.kind)).toEqual(['read', 'issueUpdate', 'commentUpdate', 'commentCreate']);
    expect(calls[3]?.variables).toEqual({
      issueId: 'u-1',
      parentId: 'inline-root',
      body: '**GanttSmart Schedule**\nstart: 2026-12-02\nend: 2026-12-10',
    });

    // When parentId is deleted/inline-invalid, falls back once to root commentCreate without parentId
    calls.length = 0;
    allowParentReply = false;
    await writeIssueScheduleImmediate('u-1', { startDate: '2026-12-03', dueDate: '2026-12-10' });
    expect(calls.map((c) => c.kind)).toEqual([
      'read',
      'issueUpdate',
      'commentUpdate',
      'commentCreate',
      'commentCreate',
    ]);
    expect(calls[4]?.variables).toEqual({
      issueId: 'u-1',
      body: '**GanttSmart Schedule**\nstart: 2026-12-03\nend: 2026-12-10',
    });
  });

  it('writes schedule: cleared in shared or multi-reply threads and protects threads with non-schedule children', async () => {
    const calls: Array<{ kind: string; variables: Record<string, unknown> }> = [];
    const viewer = { id: 'usr-nate' };
    let comments: MockChainComment[] = [
      {
        id: 'root-andrew',
        body: '**GanttSmart Schedule**\nstart: 2026-12-01\nend: 2026-12-10',
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
        editedAt: null,
        parentId: null,
        user: { id: 'usr-andrew' },
        children: { nodes: [] },
      },
    ];
    let dueDate: string | null = '2026-12-10';

    routeByQuery({
      IssueSchedule: () => ({
        viewer,
        issue: { description: null, dueDate, updatedAt: '2026-12-01T00:00:00Z', comments: { nodes: comments } },
      }),
      issueUpdate: (body) => {
        const variables = body.variables ?? {};
        calls.push({ kind: 'issueUpdate', variables });
        dueDate = typeof variables['dueDate'] === 'string' ? variables['dueDate'] : null;
        return { issueUpdate: { success: true } };
      },
      commentCreate: (body) => {
        const variables = body.variables ?? {};
        calls.push({ kind: 'commentCreate', variables });
        comments.push({
          id: `reply-${comments.length + 1}`,
          body: (variables['body'] as string | undefined) ?? '',
          createdAt: '2026-12-15T10:00:00Z',
          updatedAt: '2026-12-15T10:00:00Z',
          editedAt: null,
          parentId: (variables['parentId'] as string | undefined) ?? null,
          user: viewer,
          children: { nodes: [] },
        });
        return { commentCreate: { success: true } };
      },
      commentUpdate: (body) => {
        calls.push({ kind: 'commentUpdate', variables: body.variables ?? {} });
        return { commentUpdate: { success: true } };
      },
      commentDelete: (body) => {
        calls.push({ kind: 'commentDelete', variables: body.variables ?? {} });
        return { commentDelete: { success: true } };
      },
    });

    // Clearing another user's schedule appends schedule: cleared reply instead of failing commentDelete
    await writeIssueScheduleImmediate('u-1', { startDate: null, dueDate: null });
    expect(calls.map((c) => c.kind)).toEqual(['issueUpdate', 'commentCreate']);
    expect(calls[1]?.variables).toEqual({
      issueId: 'u-1',
      parentId: 'root-andrew',
      body: '**GanttSmart Schedule**\nschedule: cleared',
    });

    // Clearing again when already cleared is a comment no-op
    calls.length = 0;
    await writeIssueScheduleImmediate('u-1', { startDate: null, dueDate: null });
    expect(calls.map((c) => c.kind)).toEqual(['issueUpdate']);

    // Single own root comment with non-schedule child discussion updates in place instead of deleting thread
    calls.length = 0;
    dueDate = '2026-12-10';
    comments = [
      {
        id: 'own-root-with-chat',
        body: '**GanttSmart Schedule**\nstart: 2026-12-01\nend: 2026-12-10',
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
        editedAt: null,
        parentId: null,
        user: viewer,
        children: { nodes: [{ id: 'human-reply-1' }] },
      },
    ];
    await writeIssueScheduleImmediate('u-1', { startDate: null, dueDate: null });
    expect(calls.map((c) => c.kind)).toEqual(['issueUpdate', 'commentUpdate']);
    expect(calls[1]?.variables).toEqual({
      commentId: 'own-root-with-chat',
      body: '**GanttSmart Schedule**\nschedule: cleared',
    });
  });

  it('rolls back resolved dueDate and description on deterministic LinearRequestFailed, but skips rollback on transient errors', async () => {
    const issueUpdates: Array<{ dueDate?: unknown; description?: unknown; clearedDue?: boolean }> = [];
    let currentDue: string | null = null;
    let currentDesc = 'Plan notes\nstart: 01-12-26';
    let commentMode: 'reject' | 'transient' = 'reject';

    routeByQuery({
      IssueSchedule: () => ({
        viewer: { id: 'usr-nate' },
        issue: {
          description: currentDesc,
          dueDate: currentDue,
          updatedAt: '2026-12-01T00:00:00Z',
          comments: {
            nodes: [
              {
                id: 'root-andrew',
                // Comment is newer than issueUpdatedAt, so resolved current.dueDate is 2026-12-10 even though raw issue.dueDate is null
                body: '**GanttSmart Schedule**\nstart: 2026-12-01\nend: 2026-12-10',
                createdAt: '2026-12-05T00:00:00Z',
                updatedAt: '2026-12-05T00:00:00Z',
                editedAt: null,
                parentId: null,
                user: { id: 'usr-andrew' },
              },
            ],
          },
        },
      }),
      issueUpdate: (body) => {
        const v = body.variables ?? {};
        if ('dueDate' in v) {
          currentDue = (v['dueDate'] as string | null) ?? null;
          issueUpdates.push({ dueDate: currentDue });
        } else if (body.query.includes('dueDate: null')) {
          currentDue = null;
          issueUpdates.push({ clearedDue: true });
        }
        if ('description' in v) {
          currentDesc = typeof v['description'] === 'string' ? v['description'] : '';
          issueUpdates.push({ description: currentDesc });
        }
        return { issueUpdate: { success: true } };
      },
      commentCreate: () => {
        if (commentMode === 'reject') {
          return new Response(JSON.stringify({ errors: [{ message: 'Permission denied on issue' }] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response('Bad Gateway', { status: 502 });
      },
    });

    // 1. Deterministic LinearRequestFailed rolls back both description and resolved dueDate (2026-12-10)
    await expect(writeIssueScheduleImmediate('u-1', { startDate: null, dueDate: '2026-12-20' })).rejects.toThrow(
      'Permission denied on issue',
    );
    expect(currentDue).toBe('2026-12-10');
    expect(currentDesc).toBe('Plan notes\nstart: 01-12-26');
    expect(issueUpdates).toEqual([
      { dueDate: '2026-12-20' },
      { description: 'Plan notes' },
      { dueDate: '2026-12-10' },
      { description: 'Plan notes\nstart: 01-12-26' },
    ]);

    // 2. Transient 502 does NOT roll back dueDate (commentCreate is non-retryable and may have succeeded)
    issueUpdates.length = 0;
    commentMode = 'transient';
    await expect(
      writeIssueScheduleImmediate('u-1', { startDate: '2026-12-02', dueDate: '2026-12-22' }),
    ).rejects.toThrow(/502/);
    expect(issueUpdates).toEqual([{ dueDate: '2026-12-22' }]);
  });
});
