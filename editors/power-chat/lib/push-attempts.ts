/**
 * How the browser's part of switching notifications on went. Apart from
 * push-problem.ts, whose words only the settings need: this one loads with
 * every page of Connect.
 */

/** What the browser, Connect or the server threw. */
export type PushFailure = {
  name: string;
  message: string;
  /** What is behind it: Connect has one sentence for a worker that won't start. */
  cause?: { name: string; message: string };
  /** The device had no connection then. */
  offline?: boolean;
};

export type PushAttempt = {
  /** The browser is being asked right now. */
  pending: boolean;
  /** When it was asked. */
  since: number;
  /** How the last try ended, if badly. */
  failure: PushFailure | null;
};

function failureOf(error: unknown): PushFailure {
  const offline = typeof navigator !== "undefined" &&
    navigator.onLine === false && { offline: true };
  if (!(error instanceof Error)) {
    return { name: "Error", message: String(error), ...offline };
  }
  const { name, message, cause } = error;
  return {
    name,
    message,
    ...offline,
    ...(cause instanceof Error && {
      cause: { name: cause.name, message: cause.message },
    }),
  };
}

/** Remembers how the browser's part of switching on went. */
export function createPushAttempts(now: () => number = Date.now) {
  let state: PushAttempt = { pending: false, since: 0, failure: null };
  const listeners = new Set<() => void>();
  const set = (next: PushAttempt) => {
    state = next;
    for (const listener of listeners) listener();
  };
  return {
    get: (): PushAttempt => state,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Wraps the browser's part, so that its failure is known as one. */
    watch<A extends unknown[], T>(
      step: (...args: A) => Promise<T>,
    ): (...args: A) => Promise<T> {
      return async (...args) => {
        set({ pending: true, since: now(), failure: null });
        try {
          const result = await step(...args);
          set({ pending: false, since: 0, failure: null });
          return result;
        } catch (error) {
          set({ pending: false, since: 0, failure: failureOf(error) });
          throw error;
        }
      };
    },
  };
}
export const pushAttempts = createPushAttempts();
