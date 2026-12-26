/**
 * Where a message stands: next to its author's picture, which then has a
 * column of its own, or below the picture and the name, over the whole width.
 *
 * A phone has no width to give away, so messages are wide there. On a larger
 * screen the column shows at a glance who writes. Whoever wants it otherwise
 * chooses, for this device.
 */
import { useSyncExternalStore } from "react";
import { useNarrow } from "./narrow.js";

type Choice = "auto" | "wide" | "beside";
type SmallStorage = Pick<Storage, "getItem" | "setItem">;

const KEY = "power-chat:messages";

export function createWide(storage: SmallStorage) {
  let choice: Choice = "auto";
  try {
    const kept = storage.getItem(KEY);
    if (kept === "wide" || kept === "beside") choice = kept;
  } catch {
    // No storage: what suits the screen.
  }
  const listeners = new Set<() => void>();
  return {
    isWide: (narrow: boolean) =>
      choice === "auto" ? narrow : choice === "wide",
    get: () => choice,
    /** What suits the screen anyway is no choice: it goes on to follow it. */
    set: (wide: boolean, narrow: boolean): void => {
      choice = wide === narrow ? "auto" : wide ? "wide" : "beside";
      try {
        storage.setItem(KEY, choice);
      } catch {
        // It holds until the page closes.
      }
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const messages = createWide({
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
});

/** Whether messages have the whole width here, and how to change that. */
export function useWide(): [boolean, (wide: boolean) => void] {
  const narrow = useNarrow();
  useSyncExternalStore(messages.subscribe, messages.get);
  return [messages.isWide(narrow), (wide) => messages.set(wide, narrow)];
}
