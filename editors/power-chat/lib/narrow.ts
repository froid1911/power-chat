/**
 * Whether the screen is phone-sized: below Tailwind's `md` breakpoint, where
 * the channel list and the right panel become drawers over the chat.
 */
import { useSyncExternalStore } from "react";

export const NARROW_QUERY = "(max-width: 767px)";

function subscribe(onChange: () => void): () => void {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const query = window.matchMedia(NARROW_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

const isNarrow = () =>
  typeof window !== "undefined" && !!window.matchMedia?.(NARROW_QUERY).matches;

export function useNarrow(): boolean {
  return useSyncExternalStore(subscribe, isNarrow, () => false);
}
