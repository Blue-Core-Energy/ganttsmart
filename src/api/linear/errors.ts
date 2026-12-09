import { LinearAuthExpired, LinearError } from '@/backend/gcp/api';

export { LinearAuthExpired, LinearError };

export interface GraphQLErrorItem {
  message?: string;
  extensions?: { code?: string };
}

function isRateLimitGraphQLError(errors: GraphQLErrorItem[], firstMsg: string): boolean {
  if (/rate.?limit/i.test(firstMsg)) return true;
  return errors.some((err) => err.extensions?.code?.toUpperCase() === 'RATELIMITED');
}

export class LinearRateLimited extends LinearError {
  constructor(message = 'Rate limited by Linear API. Please wait a moment and try again.') {
    super(message);
  }
}

export class LinearTransient extends LinearError {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    if (status !== undefined) this.status = status;
  }
}

export class LinearRequestFailed extends LinearError {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    if (status !== undefined) this.status = status;
  }
}

export function classifyLinearHttpError(status: number, detail: string): LinearError {
  if (status === 401) return new LinearAuthExpired();
  if (status === 429) return new LinearRateLimited();
  const message = `Linear API error (${status}): ${detail}`;
  if (status >= 500) return new LinearTransient(message, status);
  return new LinearRequestFailed(message, status);
}

export function classifyLinearGraphQLError(errors: GraphQLErrorItem[]): LinearError {
  const msg = errors[0]?.message || 'Unknown GraphQL error';
  if (isRateLimitGraphQLError(errors, msg)) return new LinearRateLimited(msg);
  if (msg.includes('timeout') || msg.includes('unavailable')) return new LinearTransient(msg);
  return new LinearRequestFailed(msg);
}
