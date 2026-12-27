/** Whether a webhook that goes out works right now, and how it writes. */
import { listIn } from "./bots/input.js";
import type { OutgoingDeps } from "./outgoing.js";
import type { OutgoingRow } from "./outgoing-store.js";
import {
  can,
  isMember,
  type ServerState,
  visibleChannelIds,
} from "./permissions.js";
import { webhookAuthor } from "./webhook-author.js";
import { channelFor } from "./webhook-input.js";
import type { Standing } from "./webhooks.js";

export const NOT_ON: Record<Exclude<Standing, "ON">, string> = {
  PAUSED: "This webhook is paused.",
  MAKER_GONE:
    "Whoever made this webhook is no longer an administrator of the chat.",
  CHANNEL_GONE: "This webhook has no such channel any more.",
};

/** The same as people read it beside the bot that it is for them. */
export const ASLEEP: Record<Exclude<Standing, "ON">, string> = {
  PAUSED: "It is paused.",
  MAKER_GONE: "Whoever runs it is no longer an administrator.",
  CHANNEL_GONE: "It has no channel any more.",
};

/** Its channels that are still there. */
export const channelsOf = (row: OutgoingRow, state: ServerState): string[] =>
  listIn(row.channel_ids).filter((id) => channelFor(state, id));

/** Whether it works, in one channel or at all, and if not, why. */
export async function standingOf(
  deps: Pick<OutgoingDeps, "isShutOut">,
  row: OutgoingRow,
  state: ServerState,
  channelId?: string,
): Promise<Standing> {
  if (row.paused) return "PAUSED";
  if (
    !isMember(state, row.made_by) ||
    !can(state, row.made_by, "ADMINISTRATOR") ||
    (await deps.isShutOut(row.server_id, row.made_by))
  ) {
    return "MAKER_GONE";
  }
  const seen = visibleChannelIds(state, row.made_by);
  const open = channelsOf(row, state).filter((id) => seen.has(id));
  const isThere = channelId ? open.includes(channelId) : open.length > 0;
  return isThere ? "ON" : "CHANNEL_GONE";
}

/** Who writes its messages. */
export const writerOf = (row: OutgoingRow) => ({
  serverId: row.server_id,
  authorId: webhookAuthor(row.id),
  authorName: row.name,
  authorColor: row.color,
});

export const messageBy = (
  row: OutgoingRow,
  state: ServerState,
  channelId: string,
) => ({
  ...writerOf(row),
  channelId,
  channelName: channelFor(state, channelId)?.name ?? "channel",
});
