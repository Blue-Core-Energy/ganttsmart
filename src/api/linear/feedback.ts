import { LinearRequestFailed, PROJECTS_MAX_PAGES, gql, paginateFrom, type PageConnection } from './client';
import { getFeedbackConfig, type FeedbackEnv, type FeedbackType } from '@/utils/feedback';
import { buildEntityDeepLink } from '@/utils/projectDeepLink';

// ---- Feedback issue creation ----

interface FeedbackLabelNode {
  id: string;
  name: string;
  isGroup?: boolean;
  team?: { id: string } | null;
}

interface FeedbackTeamNode {
  id: string;
  key: string;
  name: string;
  labels?: { nodes: FeedbackLabelNode[] } | null;
}

interface FeedbackWorkflowStateNode {
  id: string;
  type?: string;
  team?: { id: string } | null;
}

interface FeedbackProjectNode {
  id: string;
  name: string;
  url?: string | null;
  slugId?: string | null;
  teams?: { nodes: FeedbackTeamNode[] } | null;
}

export interface FeedbackTarget {
  teamId: string;
  teamKey: string;
  teamName: string;
  projectId: string;
  projectName: string;
  projectUrl: string;
  labelIds: Record<FeedbackType, string | undefined>;
  triageStateId?: string;
}

export interface CreatedLinearIssue {
  id: string;
  identifier: string;
  title: string;
  url: string;
}

export class FeedbackTargetNotFoundError extends LinearRequestFailed {
  override readonly code = 'FEEDBACK_TARGET_NOT_FOUND';
}

function normalizeUrl(url: string | null | undefined): string {
  return (url || '').trim().replace(/\/+$/, '').toLowerCase();
}

export const FEEDBACK_TARGET_QUERY = `query FeedbackTarget {
  projects(first: 100) {
    nodes {
      id
      name
      url
      slugId
      teams(first: 20) {
        nodes {
          id
          key
          name
        }
      }
    }
    pageInfo {
      hasNextPage
      endCursor
    }
  }
  teams(first: 100) {
    nodes {
      id
      key
      name
    }
  }
  issueLabels(
    first: 100
    filter: {
      or: [
        { name: { eqIgnoreCase: "feature" } }
        { name: { eqIgnoreCase: "bug" } }
      ]
    }
  ) {
    nodes {
      id
      name
      isGroup
      team {
        id
      }
    }
  }
  workflowStates(
    first: 100
    filter: { type: { eq: "triage" } }
  ) {
    nodes {
      id
      type
      team {
        id
      }
    }
  }
}`;

const FEEDBACK_PROJECTS_PAGE_QUERY = `query FeedbackProjectsPage($after: String!) {
  projects(first: 100, after: $after) {
    nodes {
      id
      name
      url
      slugId
      teams(first: 20) {
        nodes {
          id
          key
          name
        }
      }
    }
    pageInfo {
      hasNextPage
      endCursor
    }
  }
}`;

type FeedbackProjectConnection = PageConnection<FeedbackProjectNode>;

export async function resolveFeedbackTarget(env?: FeedbackEnv): Promise<FeedbackTarget> {
  const config = getFeedbackConfig(env);
  const data = await gql<{
    projects?: FeedbackProjectConnection;
    teams?: { nodes?: FeedbackTeamNode[] };
    issueLabels?: { nodes?: FeedbackLabelNode[] };
    workflowStates?: { nodes?: FeedbackWorkflowStateNode[] };
  }>(FEEDBACK_TARGET_QUERY);

  const projectsById = new Map<string, FeedbackProjectNode>();
  await paginateFrom<FeedbackProjectNode>(
    data.projects,
    PROJECTS_MAX_PAGES,
    async (after) => {
      const pageData = await gql<{ projects?: FeedbackProjectConnection }>(FEEDBACK_PROJECTS_PAGE_QUERY, {
        after,
      });
      return pageData.projects;
    },
    (p) => {
      if (p.id && !projectsById.has(p.id)) projectsById.set(p.id, p);
    },
  );

  const projects = [...projectsById.values()];
  const allTeams = data.teams?.nodes ?? [];
  const issueLabels = data.issueLabels?.nodes ?? [];

  const targetUrlNorm = normalizeUrl(config.projectUrl);
  const targetNameNorm = config.projectName.trim().toLowerCase();

  const findByName = (name: string) =>
    projects.find((p) => p.name.trim().toLowerCase() === name) ??
    projects.find((p) => p.name.trim().toLowerCase() === 'ganttsmart');

  let project: FeedbackProjectNode | undefined;
  const projectSlug = config.projectSlug;
  if (config.hasCustomProjectUrl) {
    project =
      projects.find((p) => p.url && normalizeUrl(p.url) === targetUrlNorm) ??
      (config.projectSlugId ? projects.find((p) => p.slugId === config.projectSlugId) : undefined) ??
      (projectSlug ? projects.find((p) => normalizeUrl(p.url).endsWith(`/${projectSlug.toLowerCase()}`)) : undefined) ??
      findByName(targetNameNorm);
  } else {
    project =
      projects.find((p) => p.name.trim().toLowerCase() === 'ganttsmart') ??
      (config.projectSlugId ? projects.find((p) => p.slugId === config.projectSlugId) : undefined) ??
      projects.find((p) => normalizeUrl(p.url) === targetUrlNorm);
  }

  if (!project) {
    throw new FeedbackTargetNotFoundError(
      `Could not find the "${config.projectName}" project in your connected Linear workspace.`,
    );
  }

  const projectTeams: FeedbackTeamNode[] = project.teams?.nodes ?? [];
  const targetTeamKey = config.teamKey.trim().toUpperCase();

  const team =
    projectTeams.find((t) => t.key.trim().toUpperCase() === targetTeamKey) ??
    allTeams.find((t) => t.key.trim().toUpperCase() === targetTeamKey) ??
    projectTeams[0];

  if (!team) {
    throw new FeedbackTargetNotFoundError(`Could not find team "${config.teamKey}" for project "${project.name}".`);
  }

  // Prefer team-scoped labels over workspace-wide labels, excluding label groups
  const fullTeam = allTeams.find((t) => t.id === team.id);
  const teamLabels = [
    ...(team.labels?.nodes ?? []),
    ...(fullTeam?.labels?.nodes ?? []),
    ...issueLabels.filter((l) => l.team?.id === team.id),
    ...issueLabels.filter((l) => !l.team),
  ].filter((l) => !l.isGroup);

  const findLabelId = (name: string): string | undefined =>
    teamLabels.find((l) => l.name.trim().toLowerCase() === name)?.id;

  const triageStateId = (data.workflowStates?.nodes ?? []).find(
    (s) => s.team?.id === team.id && (!s.type || s.type.trim().toLowerCase() === 'triage'),
  )?.id;

  return {
    teamId: team.id,
    teamKey: team.key,
    teamName: team.name,
    projectId: project.id,
    projectName: project.name,
    projectUrl: project.url || config.projectUrl,
    labelIds: {
      feature: findLabelId('feature'),
      bug: findLabelId('bug'),
    },
    ...(triageStateId ? { triageStateId } : {}),
  };
}

export async function createFeedbackIssue({
  type,
  title,
  description,
  env,
}: {
  type: FeedbackType;
  title: string;
  description: string;
  env?: FeedbackEnv;
}): Promise<CreatedLinearIssue> {
  const trimmedTitle = title.trim();
  if (!trimmedTitle) {
    throw new Error('Title is required');
  }

  const target = await resolveFeedbackTarget(env);
  const labelId = target.labelIds[type];

  const input: {
    teamId: string;
    title: string;
    projectId: string;
    description?: string;
    labelIds?: string[];
    stateId?: string;
  } = {
    teamId: target.teamId,
    title: trimmedTitle,
    projectId: target.projectId,
  };

  const trimmedDesc = description.trim();
  if (trimmedDesc) {
    input.description = trimmedDesc;
  }
  if (labelId) {
    input.labelIds = [labelId];
  }
  if (target.triageStateId) {
    input.stateId = target.triageStateId;
  }

  const data = await gql<{
    issueCreate?: {
      success?: boolean;
      issue?: CreatedLinearIssue | null;
    };
  }>(
    `mutation CreateFeedbackIssue($input: IssueCreateInput!) {
      issueCreate(input: $input) {
        success
        issue {
          id
          identifier
          title
          url
        }
      }
    }`,
    { input },
    { retryable: false },
  );

  const payload = data.issueCreate;

  if (!payload?.success || !payload.issue) {
    throw new LinearRequestFailed('Linear did not confirm issue creation.');
  }

  return payload.issue;
}

// ---- Linear project external resource links ----

export const GANTT_LINK_LABEL = 'Open in GanttSmart';

export interface ProjectExternalLink {
  id: string;
  label: string;
  url: string;
  archivedAt: string | null;
}

export interface ProjectLinearMetadata {
  url: string | null;
  externalLinks: ProjectExternalLink[];
}

function normalizeLinkUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  try {
    return new URL(trimmed).toString();
  } catch {
    return trimmed;
  }
}

/** Find an active (non-archived) external link pointing to the same URL. */
export function findActiveExternalLink(
  links: ProjectExternalLink[],
  targetUrl: string,
): ProjectExternalLink | undefined {
  const normalizedTarget = normalizeLinkUrl(targetUrl);
  return links.find((link) => link.archivedAt == null && normalizeLinkUrl(link.url) === normalizedTarget);
}

/** Fetch a Linear project or initiative's URL and active external resource links. */
export async function fetchEntityExternalLinks(target: {
  kind: 'project' | 'initiative';
  id: string;
}): Promise<ProjectLinearMetadata> {
  const field = target.kind === 'initiative' ? 'initiative' : 'project';
  const queryName = target.kind === 'initiative' ? 'InitiativeExternalLinks' : 'ProjectExternalLinks';
  interface ExternalLinksEntity {
    url?: string | null;
    externalLinks?: { nodes?: Array<ProjectExternalLink | null> } | null;
  }
  const data = await gql<Record<string, ExternalLinksEntity | null | undefined>>(
    `query ${queryName}($id: String!) {
      ${field}(id: $id) {
        url
        externalLinks {
          nodes {
            id
            label
            url
            archivedAt
          }
        }
      }
    }`,
    { id: target.id },
  );

  const entity = data[field] ?? null;

  const nodes = entity?.externalLinks?.nodes ?? [];
  return {
    url: typeof entity?.url === 'string' && entity.url ? entity.url : null,
    externalLinks: nodes.filter((link): link is ProjectExternalLink => link !== null && link.archivedAt == null),
  };
}

/**
 * Create an "Open in GanttSmart" external link on a Linear project or initiative pointing to
 * `${origin}/app?project=${id}` or `${origin}/app?initiative=${id}`.
 */
export async function createEntityExternalLink(
  target: { kind: 'project' | 'initiative'; id: string },
  origin: string,
  options?: { label?: string; existingLinks?: ProjectExternalLink[]; projectUrl?: string | null },
): Promise<{ link: ProjectExternalLink; created: boolean; projectUrl: string | null }> {
  const label = options?.label ?? GANTT_LINK_LABEL;
  const targetUrl = buildEntityDeepLink(origin, target);

  let projectUrl: string | null = options?.projectUrl ?? null;
  let linksToCheck = options?.existingLinks;

  if (!linksToCheck) {
    const meta = await fetchEntityExternalLinks(target);
    projectUrl = meta.url;
    linksToCheck = meta.externalLinks;
  }

  const existing = findActiveExternalLink(linksToCheck, targetUrl);
  if (existing) {
    return { link: existing, created: false, projectUrl };
  }

  const input =
    target.kind === 'initiative'
      ? { initiativeId: target.id, url: targetUrl, label }
      : { projectId: target.id, url: targetUrl, label };

  const data = await gql<{
    entityExternalLinkCreate?: {
      success?: boolean;
      entityExternalLink?: { id: string; label: string; url: string } | null;
    } | null;
  }>(
    `mutation($input: EntityExternalLinkCreateInput!) {
      entityExternalLinkCreate(input: $input) {
        success
        entityExternalLink {
          id
          label
          url
        }
      }
    }`,
    { input },
    { retryable: false },
  );

  const res = data.entityExternalLinkCreate;

  if (!res?.success || !res.entityExternalLink) {
    throw new LinearRequestFailed(`Could not create external link on Linear ${target.kind}`);
  }

  return {
    link: {
      id: res.entityExternalLink.id,
      label: res.entityExternalLink.label,
      url: res.entityExternalLink.url,
      archivedAt: null,
    },
    created: true,
    projectUrl,
  };
}
