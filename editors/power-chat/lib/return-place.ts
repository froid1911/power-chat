/**
 * Someone follows a source into another app and comes back: the chat is drawn
 * anew then, and would show its newest messages. So where they were is written
 * into the entry of the history they leave, and read there once.
 */
import type { RouterHistory } from "@tanstack/react-router";

const PLACE = "powerChatPlace";
/** None of this leaves the page, so nobody has to be asked about it. */
const UNASKED = { ignoreBlocker: true };

type Entries = Pick<RouterHistory, "location" | "replace" | "flush">;

/** A message, and how far below the list's upper edge it stood. */
export type ReturnPlace = {
  /** The channel or conversation. */
  chat: string;
  messageId: string;
  offset: number;
};

function createWatch() {
  let look: (() => ReturnPlace | null) | null = null;
  return {
    /** The list that shows tells where it is, until the returned call. */
    listen(next: () => ReturnPlace | null): () => void {
      look = next;
      return () => {
        if (look === next) look = null;
      };
    },
    now: (): ReturnPlace | null => look?.() ?? null,
  };
}
export const placeWatch = createWatch();

function write(history: Entries, place: ReturnPlace | null): void {
  const { href, state } = history.location;
  history.flush();
  history.replace(href, { ...state, [PLACE]: place ?? undefined }, UNASKED);
  // The router writes a moment later, and with a new entry after it, only
  // that one.
  history.flush();
}

/** Remembers it for whoever comes back to this entry. */
export function rememberPlace(
  history: Entries,
  place: ReturnPlace | null,
): void {
  if (place) write(history, place);
}

/** Where this entry was left; null where nobody left it for a source. */
export function placeLeft(
  history: Pick<Entries, "location">,
): ReturnPlace | null {
  const { state } = history.location as { state: object };
  const place = PLACE in state ? state[PLACE] : null;
  if (!place || typeof place !== "object") return null;
  const { chat, messageId, offset } = place as Partial<ReturnPlace>;
  return typeof chat === "string" &&
    typeof messageId === "string" &&
    typeof offset === "number"
    ? { chat, messageId, offset }
    : null;
}

/** They are back. Later, the same entry begins with the newest again. */
export function forgetPlace(history: Entries): void {
  if (placeLeft(history)) write(history, null);
}
