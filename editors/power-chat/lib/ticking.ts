/**
 * One clock for everything that says how long it takes: however many cards
 * show a time, there is one timer, and none while nobody looks.
 */
import { useSyncExternalStore } from "react";

export function createTicking(everyMs: number) {
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setInterval> | null = null;
  const tick = () => {
    if (typeof document !== "undefined" && document.hidden) return;
    for (const listener of [...listeners]) listener();
  };
  return {
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      timer ??= setInterval(tick, everyMs);
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0 || !timer) return;
        clearInterval(timer);
        timer = null;
      };
    },
    /** Whether its timer runs. */
    runs: (): boolean => timer !== null,
  };
}

/** Often enough for minutes. */
const ticking = createTicking(5000);
const still = () => () => undefined;

/** What `read` says of the time now; drawn again only when that changes. */
export function useTicking(goesOn: boolean, read: () => string): string {
  return useSyncExternalStore(goesOn ? ticking.subscribe : still, read, read);
}
