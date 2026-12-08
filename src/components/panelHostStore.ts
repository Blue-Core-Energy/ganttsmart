export interface PanelHost<TArgs extends unknown[]> {
  mountHost: () => () => void;
  resetHost: (options?: { failed?: boolean }) => void;
  setHostErrorHandler: (handler: (() => void) | null) => void;
  registerHandlers: (open: ((...args: TArgs) => void) | null, close: (() => void) | null) => void;
  open: (...args: TArgs) => void;
  close: () => void;
}

export interface ContextSubscriptions {
  subscribe: (listener: () => void) => () => void;
  notify: () => void;
}

export function createContextSubscriptions(): ContextSubscriptions {
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notify(): void {
      for (const listener of listeners) listener();
    },
  };
}

const hostPendingClearers = new Set<() => void>();
const preOpenHooks = new Set<() => void>();

export function registerPanelPreOpenHook(hook: () => void): () => void {
  preOpenHooks.add(hook);
  return () => {
    preOpenHooks.delete(hook);
  };
}

export function createPanelHost<TArgs extends unknown[]>(options?: { onBeforeClose?: () => void }): PanelHost<TArgs> {
  let globalOpenPanel: ((...args: TArgs) => void) | null = null;
  let globalClosePanel: (() => void) | null = null;
  let hostCount = 0;
  let hostFailed = false;
  let globalHostErrorHandler: (() => void) | null = null;
  let pendingArgs: TArgs | null = null;

  hostPendingClearers.add(() => {
    pendingArgs = null;
  });

  return {
    mountHost(): () => void {
      hostCount += 1;
      hostFailed = false;
      let mounted = true;
      return () => {
        if (!mounted) return;
        mounted = false;
        hostCount = Math.max(0, hostCount - 1);
        if (hostCount === 0) {
          pendingArgs = null;
        }
      };
    },

    resetHost(resetOptions?: { failed?: boolean }): void {
      hostCount = 0;
      pendingArgs = null;
      globalOpenPanel = null;
      globalClosePanel = null;
      hostFailed = Boolean(resetOptions?.failed);
    },

    setHostErrorHandler(handler: (() => void) | null): void {
      globalHostErrorHandler = handler;
    },

    registerHandlers(open: ((...args: TArgs) => void) | null, close: (() => void) | null): void {
      globalOpenPanel = open;
      globalClosePanel = close;
      if (open) {
        hostFailed = false;
      }
      if (open && pendingArgs) {
        const queued = pendingArgs;
        pendingArgs = null;
        open(...queued);
      }
    },

    open(...args: TArgs): void {
      for (const clearPending of hostPendingClearers) clearPending();
      for (const hook of preOpenHooks) hook();
      if (globalOpenPanel) {
        globalOpenPanel(...args);
      } else if (hostCount > 0) {
        pendingArgs = args;
      } else if (hostFailed) {
        globalHostErrorHandler?.();
      }
    },

    close(): void {
      pendingArgs = null;
      options?.onBeforeClose?.();
      globalClosePanel?.();
    },
  };
}
