/**
 * What waits in this chat beside what is open. On a phone the list that shows
 * it is out of sight, so the button that brings the list in has a mark.
 */
import { createContext } from "react";
import type { Talk, Unread } from "./api.js";
import type { Channel } from "./server.js";

export type Waiting = { mentions: number; direct: number; unread: boolean };

export const WaitingElsewhere = createContext<Waiting>({
  mentions: 0,
  direct: 0,
  unread: false,
});

/** Counted as the list and the drive's badge do, of what the list shows. */
export function waitingElsewhere(
  counts: Unread | null,
  talks: Talk[] | null,
  listed: Channel[],
  open: { channelId: string | null; talkId: string | null },
): Waiting {
  const channels = (counts?.channels ?? []).filter(
    ({ channelId }) =>
      channelId !== open.channelId && listed.some((c) => c.id === channelId),
  );
  return {
    mentions: channels.reduce((sum, c) => sum + c.mentions, 0),
    direct: (talks ?? [])
      .filter((t) => t.id !== open.talkId && !t.muted)
      .reduce((sum, t) => sum + t.unread, 0),
    // A muted channel shows its mentions only.
    unread: channels.some((c) => c.unread > 0 && !c.muted),
  };
}

/** "2 mentions, 1 direct message" */
export function waitingWords(mentions: number, direct: number): string {
  const said = [
    mentions > 0 && `${mentions} ${mentions === 1 ? "mention" : "mentions"}`,
    direct > 0 && `${direct} direct ${direct === 1 ? "message" : "messages"}`,
  ].filter(Boolean);
  return said.join(", ") || "unread messages";
}
