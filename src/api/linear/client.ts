import { backend } from '@/backend';
import type { AssignableUser } from '@/types';

// ---- Rate limiter: concurrency queue ----
let pendingRequests = 0;
const MAX_CONCURRENT = 4;
const requestQueue: Array<() => void> = [];

function waitForSlot(): Promise<void> {
  if (pendingRequests < MAX_CONCURRENT) {
    pendingRequests++;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    requestQueue.push(() => {
      pendingRequests++;
      resolve();
    });
  });
}

function releaseSlot() {
  pendingRequests--;
  const next = requestQueue.shift();
  if (next) next();
}

/**
 * Fetch rejects with a TypeError on network failures (Chrome: "Failed to fetch",
 * Firefox: "NetworkError when attempting to fetch resource.", Safari: "Load failed").
 * AbortError is explicitly excluded so cancelled requests are never retried.
 */
export function isRetryableNetworkError(error: unknown): boolean {
  if (error == null || typeof error !== 'object') return false;
  if ((error as { name?: unknown }).name === 'AbortError') return false;
  return error instanceof TypeError || (error instanceof Error && error.name === 'TypeError');
}

const RETRY_AFTER_MIN_MS = 1_000;
const RETRY_AFTER_MAX_MS = 30_000;
const RETRY_AFTER_DEFAULT_MS = 2_000;

export function parseRetryAfterMs(header: string | null): number {
  let baseMs = RETRY_AFTER_DEFAULT_MS;
  if (header) {
    const trimmed = header.trim();
    if (/^-?\d+$/.test(trimmed)) {
      const secs = parseInt(trimmed, 10);
      if (Number.isFinite(secs)) baseMs = secs * 1000;
    } else {
      const dateMs = Date.parse(trimmed);
      if (!Number.isNaN(dateMs)) {
        baseMs = dateMs - Date.now();
      }
    }
  }
  const clamped = Math.min(RETRY_AFTER_MAX_MS, Math.max(RETRY_AFTER_MIN_MS, baseMs));
  const jitter = Math.floor(Math.random() * 250);
  return Math.min(RETRY_AFTER_MAX_MS, Math.max(RETRY_AFTER_MIN_MS, clamped + jitter));
}

export interface GqlOptions {
  retries?: number;
  networkRetries?: number;
  retryable?: boolean;
}

interface GraphQLErrorItem {
  message?: string;
  extensions?: { code?: string };
}

function isRateLimitGraphQLError(errors: GraphQLErrorItem[], firstMsg: string): boolean {
  if (/rate.?limit/i.test(firstMsg)) return true;
  return errors.some((err) => err.extensions?.code?.toUpperCase() === 'RATELIMITED');
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---- Core GraphQL with retry + rate limit awareness ----
export async function gql<T = Record<string, unknown>>(
  query: string,
  variables?: Record<string, unknown>,
  options: GqlOptions = {},
): Promise<T> {
  const retryable = options.retryable ?? true;
  const retries = retryable ? (options.retries ?? 2) : 0;
  const networkRetries = retryable ? (options.networkRetries ?? 1) : 0;

  await waitForSlot();
  let slotReleased = false;
  const releaseOnce = () => {
    if (!slotReleased) {
      slotReleased = true;
      releaseSlot();
    }
  };

  let nextRetry: { waitMs: number; options: GqlOptions };

  try {
    const res = await backend.linearRequest(variables !== undefined ? { query, variables } : { query });

    // Rate limited — retry after delay
    if (res.status === 429) {
      if (retries > 0) {
        nextRetry = {
          waitMs: parseRetryAfterMs(res.headers.get('retry-after')),
          options: { retries: retries - 1, networkRetries, retryable },
        };
      } else {
        throw new Error('Rate limited by Linear API. Please wait a moment and try again.');
      }
    } else if (!res.ok) {
      const text = await res.text().catch(() => '');
      if (res.status === 401) throw new Error('Linear authentication expired. Please reconnect.');
      if (res.status >= 500 && retries > 0) {
        nextRetry = {
          waitMs: 1000,
          options: { retries: retries - 1, networkRetries, retryable },
        };
      } else {
        throw new Error(`Linear API error (${String(res.status)}): ${text || res.statusText}`);
      }
    } else {
      const data: unknown = await res.json();
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new Error('Invalid GraphQL response');
      }

      const rawErrors = (data as { errors?: unknown }).errors;
      const hasErrors = Array.isArray(rawErrors) ? rawErrors.length > 0 : Boolean(rawErrors);
      if (hasErrors) {
        const errorList: GraphQLErrorItem[] = Array.isArray(rawErrors)
          ? (rawErrors as GraphQLErrorItem[])
          : [rawErrors as GraphQLErrorItem];
        const msg = errorList[0]?.message || 'Unknown GraphQL error';
        if (retries > 0 && isRateLimitGraphQLError(errorList, msg)) {
          nextRetry = {
            waitMs: parseRetryAfterMs(res.headers.get('retry-after')),
            options: { retries: retries - 1, networkRetries, retryable },
          };
        } else if (retries > 0 && (msg.includes('timeout') || msg.includes('unavailable'))) {
          // Retry on transient errors
          nextRetry = {
            waitMs: 1000,
            options: { retries: retries - 1, networkRetries, retryable },
          };
        } else {
          throw new Error(msg);
        }
      } else {
        const payload = (data as { data?: unknown }).data;
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          throw new Error('Invalid GraphQL response');
        }
        return payload as T;
      }
    }
  } catch (e) {
    // Network errors — retry once (for retryable calls)
    if (networkRetries > 0 && isRetryableNetworkError(e)) {
      nextRetry = {
        waitMs: 1000,
        options: { retries, networkRetries: networkRetries - 1, retryable },
      };
    } else {
      throw e;
    }
  } finally {
    releaseOnce();
  }

  // Run the recursive retry outside try/catch so errors from the retry aren't re-caught here.
  await delay(nextRetry.waitMs);
  return gql<T>(query, variables, nextRetry.options);
}

// ---- Debounce + serialized schedule-write + user-cache state ----
const debounceTimers = new Map<string, { timer: ReturnType<typeof setTimeout>; reject: (reason: unknown) => void }>();

export class DebounceCancelled extends Error {
  constructor() {
    super('Debounced call was superseded');
    this.name = 'DebounceCancelled';
  }
}

export function debouncedApiCall<T>(key: string, fn: () => Promise<T>, delayMs = 300): Promise<T> {
  return new Promise((resolve, reject) => {
    const existing = debounceTimers.get(key);
    if (existing) {
      clearTimeout(existing.timer);
      existing.reject(new DebounceCancelled()); // resolve the orphaned promise
    }

    debounceTimers.set(key, {
      timer: setTimeout(() => {
        debounceTimers.delete(key);
        fn().then(resolve, (e: unknown) => {
          reject(e instanceof Error ? e : new Error(String(e)));
        });
      }, delayMs),
      reject,
    });
  });
}

export function createDebouncedPatchFlusher<TPatch>(
  prefix: string,
  merge: (prev: TPatch | undefined, next: TPatch) => TPatch,
  write: (id: string, merged: TPatch) => Promise<void>,
): (id: string, patch: TPatch) => Promise<void> {
  const pending = new Map<string, TPatch>();
  return async (id: string, patch: TPatch): Promise<void> => {
    const key = `${prefix}:${id}`;
    const prev = debounceTimers.has(key) ? pending.get(id) : undefined;
    const mergedPatch = merge(prev, patch);
    pending.set(id, mergedPatch);
    await debouncedApiCall(key, () => {
      const toWrite = pending.get(id) ?? mergedPatch;
      pending.delete(id);
      return write(id, toWrite);
    });
  };
}

// Schedule writes for the same entity are chained so concurrent updates (e.g. moving a bar changes both
// start and due date) each read the comment/entity written by the previous one instead of creating duplicates.
const scheduleWriteQueues = new Map<string, Promise<unknown>>();

export function enqueueScheduleWrite<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = scheduleWriteQueues.get(key) ?? Promise.resolve();
  const result = previous.then(fn, fn);
  const tail = result.catch(() => {});
  scheduleWriteQueues.set(key, tail);
  void tail.then(() => {
    if (scheduleWriteQueues.get(key) === tail) scheduleWriteQueues.delete(key);
  });
  return result;
}

const assignableUsersCache = new Map<string, Promise<AssignableUser[]>>();

export function getOrLoadAssignableUsers(
  key: string,
  loader: () => Promise<AssignableUser[]>,
): Promise<AssignableUser[]> {
  const cached = assignableUsersCache.get(key);
  if (cached) return cached;
  const request: Promise<AssignableUser[]> = loader().catch((e: unknown) => {
    if (assignableUsersCache.get(key) === request) assignableUsersCache.delete(key);
    throw e;
  });
  assignableUsersCache.set(key, request);
  return request;
}

export function clearAssignableUsersCache(): void {
  assignableUsersCache.clear();
}

// ---- Pagination helpers ----
export const PROJECTS_MAX_PAGES = 20;

interface PageInfo {
  hasNextPage?: boolean;
  endCursor?: string | null;
}

export interface PageConnection<TNode> {
  nodes?: readonly (TNode | null | undefined)[] | null;
  pageInfo?: PageInfo | null;
}

export async function paginateFrom<TNode>(
  initial: PageConnection<TNode> | null | undefined,
  maxPages: number,
  fetchPage: (after: string) => Promise<PageConnection<TNode> | null | undefined>,
  onNode: (node: TNode) => void,
): Promise<void> {
  const ingest = (conn: PageConnection<TNode> | null | undefined) => {
    for (const node of conn?.nodes ?? []) {
      if (node !== null && node !== undefined) onNode(node);
    }
  };
  ingest(initial);
  let hasNext = Boolean(initial?.pageInfo?.hasNextPage);
  let after = initial?.pageInfo?.endCursor ?? null;
  for (let page = 1; hasNext && after && page < maxPages; page++) {
    const conn = await fetchPage(after);
    ingest(conn);
    hasNext = Boolean(conn?.pageInfo?.hasNextPage);
    after = conn?.pageInfo?.endCursor ?? null;
  }
}

export async function paginateCursor<TNode>(
  maxPages: number,
  fetchPage: (after: string | null) => Promise<PageConnection<TNode> | null | undefined>,
  onNode: (node: TNode) => void,
): Promise<void> {
  if (maxPages <= 0) return;
  const first = await fetchPage(null);
  await paginateFrom(first, maxPages, (after) => fetchPage(after), onNode);
}

// ---- Mutation confirmation helpers ----
export async function confirmMutation(
  mutationName: string,
  query: string,
  variables: Record<string, unknown>,
  failureMessage: string,
  options?: GqlOptions,
): Promise<void> {
  const data = await gql<Record<string, { success?: boolean } | null | undefined>>(query, variables, options);
  if (data[mutationName]?.success === false) {
    throw new Error(failureMessage);
  }
}

export function scalarUpdate(
  mutationName: 'issueUpdate' | 'projectUpdate' | 'initiativeUpdate' | 'projectMilestoneUpdate',
  id: string,
  field: string,
  gqlType: string,
  value: unknown,
  label: string,
): Promise<void> {
  return confirmMutation(
    mutationName,
    `mutation($id: String!, $${field}: ${gqlType}) {
      ${mutationName}(id: $id, input: { ${field}: $${field} }) {
        success
      }
    }`,
    { id, [field]: value },
    `Linear did not confirm ${label}.`,
  );
}

export function requireNonEmpty(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new Error(`${label} cannot be empty.`);
  return trimmed;
}

export function requirePriority(priority: number): number {
  if (!Number.isInteger(priority) || priority < 0 || priority > 4) {
    throw new Error('Priority must be an integer between 0 and 4.');
  }
  return priority;
}
