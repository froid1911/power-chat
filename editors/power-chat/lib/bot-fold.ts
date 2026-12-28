import { useSyncExternalStore } from "react";
import { keep } from "./where.js";

const KEY = "power-chat:bot-fold";
const LIMIT = 200;

export function createBotFolds(
  storage: () => Pick<Storage, "getItem" | "setItem">,
) {
  let enabled = true;
  const choices = new Map<string, boolean>();
  const listeners = new Set<() => void>();
  try {
    const saved = JSON.parse(storage().getItem(KEY) ?? "{}");
    enabled = saved.enabled !== false;
    if (Array.isArray(saved.choices)) {
      for (const pair of saved.choices.slice(-LIMIT))
        if (
          Array.isArray(pair) &&
          typeof pair[0] === "string" &&
          typeof pair[1] === "boolean"
        )
          choices.set(pair[0], pair[1]);
    }
  } catch {
    // Storage can be refused.
  }
  const save = () => keep(storage, KEY, { enabled, choices: [...choices] });
  return {
    enabled: () => enabled,
    setEnabled(value: boolean) {
      enabled = value;
      save();
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    open: (id: string) => choices.get(id),
    remember(id: string, open: boolean) {
      choices.delete(id);
      choices.set(id, open);
      if (choices.size > LIMIT) choices.delete(choices.keys().next().value!);
      save();
    },
  };
}

export const botFolds = createBotFolds(() => localStorage);
export const useBotFolding = () =>
  useSyncExternalStore(botFolds.subscribe, botFolds.enabled, () => true);

export function startsOpen(
  saved: boolean | undefined,
  newest: boolean,
  highlighted: boolean,
) {
  return highlighted || (saved ?? newest);
}

export function worthFolding(height: number, saved: number, narrow: boolean) {
  return height > (narrow ? 260 : 320) && saved >= 80;
}

export const PREVIEW = 92;

/** Measure the same full answer on both sides of a toggle. */
export function foldFor(node: HTMLElement, narrow: boolean) {
  let full = node.getBoundingClientRect().height;
  let saved = 0;
  let clipsText = false;
  for (const part of node.querySelectorAll<HTMLElement>("[data-fold-limit]")) {
    const height = part.firstElementChild!.getBoundingClientRect().height;
    // A line more than fits isn't worth cutting.
    if (Number(part.dataset.foldLimit) === PREVIEW && height > PREVIEW + 24)
      clipsText = true;
    full += height - part.getBoundingClientRect().height;
    saved += Math.max(0, height - Number(part.dataset.foldLimit));
  }

  return (
    worthFolding(full, saved, narrow) && (clipsText ? "preview" : "details")
  );
}
