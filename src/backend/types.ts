import type { NewDayOff, DayOff } from '@/types';

export interface AuthState {
  user: { id: string; email: string } | null;
  loading: boolean;
  linearConnected: boolean;
  linearError: string | null;
  /** Why the user is signed out, if not an expired session (null = the default message). */
  signedOutMessage?: string | null;
  connectLinear: () => void;
  refreshLinearConnection: () => Promise<boolean>;
  disconnectLinear: () => Promise<void>;
  signOut: () => Promise<void>;
}

/**
 * The team's shared calendar of days off: company closures and one person's time off.
 * All methods throw on failure.
 */
export interface DaysOffApi {
  list(): Promise<DayOff[]>;
  add(entry: NewDayOff): Promise<DayOff>;
  remove(id: string): Promise<void>;
}

export interface Backend {
  useAuth(): AuthState;
  linearRequest(
    body: { query: string; variables?: Record<string, unknown> },
    options?: { signal?: AbortSignal },
  ): Promise<Response>;
  daysOff: DaysOffApi;
}
