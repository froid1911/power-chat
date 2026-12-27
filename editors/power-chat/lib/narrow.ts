/**
 * Whether the screen is phone-sized: below Tailwind's `md` breakpoint, where
 * the channel list and the right panel become drawers over the chat.
 */
import { useSyncExternalStore } from "react";

const NARROW_QUERY = "(max-width: 767px)";
/** Room for more of a file in a message, and still for the messages around it. */
const TALL_QUERY = "(min-width: 768px) and (min-height: 760px)";
/** A mouse or the like, which can point at something without pressing it. */
const HOVER_QUERY = "(hover: hover)";
/** Room for a panel beside a page of the settings. */
const ROOMY_QUERY = "(min-width: 1080px)";

function watching(what: string) {
  const query = () =>
    typeof window === "undefined" ? undefined : window.matchMedia?.(what);
  return {
    subscribe: (onChange: () => void): (() => void) => {
      const watched = query();
      watched?.addEventListener("change", onChange);
      return () => watched?.removeEventListener("change", onChange);
    },
    matches: () => !!query()?.matches,
  };
}
const narrow = watching(NARROW_QUERY);
const roomy = watching(ROOMY_QUERY);
const tall = watching(TALL_QUERY);
const hover = watching(HOVER_QUERY);
const no = () => false;

export function useNarrow(): boolean {
  return useSyncExternalStore(narrow.subscribe, narrow.matches, no);
}

export function useRoomy(): boolean {
  return useSyncExternalStore(roomy.subscribe, roomy.matches, no);
}

export function useTall(): boolean {
  return useSyncExternalStore(tall.subscribe, tall.matches, no);
}

export function usePoints(): boolean {
  return useSyncExternalStore(hover.subscribe, hover.matches, no);
}
