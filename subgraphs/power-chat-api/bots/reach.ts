/**
 * What a bot may read for one question. Nobody may learn something through a
 * bot that they can't open themselves, and no prompt can see to that: so
 * every message on its way to the AI is measured by this, and all of them
 * once more just before the answer is posted.
 */
import {
  atLeast,
  channelLevel,
  isMember,
  type ServerState,
  visibleChannelIds,
} from "../permissions.js";
import type { ReadMessage } from "./message.js";
import type { BotChannelRow } from "./store.js";

/** By channel: since when it may read there; null for everything. */
export type Reach = ReadonlyMap<string, string | null>;

export const NOTHING: Reach = new Map();

/**
 * The channels on the bot's list that its owner can read and that the bot
 * itself is let into. Asked in a channel, everyone there reads the answer: so
 * only that channel and public ones. Asked directly, those that whoever asks
 * can read.
 */
export function reachOf({
  state,
  memberId,
  owner,
  channels,
  askedIn,
}: {
  state: ServerState;
  memberId: string;
  owner: string;
  channels: readonly BotChannelRow[];
  askedIn: { channelId: string } | { directlyBy: string };
}): Reach {
  // Everyone sees public channels, those who left too. Not through a bot.
  const people = [memberId, owner];
  if ("directlyBy" in askedIn) people.push(askedIn.directlyBy);
  if (!people.every((id) => isMember(state, id))) return NOTHING;
  const seen = people.map((id) => visibleChannelIds(state, id));
  const reach = new Map<string, string | null>();
  for (const { channel_id: id, since } of channels) {
    const channel = state.channels.find((c) => c.id === id);
    if (!channel || channel.kind === "VOICE") continue;
    if (!seen.every((ids) => ids.has(id))) continue;
    if (
      "channelId" in askedIn &&
      channel.private &&
      channel.id !== askedIn.channelId
    ) {
      continue;
    }
    reach.set(id, since);
  }
  // Where it doesn't read, it is asked nothing.
  return "channelId" in askedIn && !reach.has(askedIn.channelId)
    ? NOTHING
    : reach;
}

/** Whether a message of the bot's chat is within its reach. */
export function isWithin(
  reach: Reach,
  serverId: string,
  message: Pick<
    ReadMessage,
    "serverId" | "channelId" | "createdAt" | "deleted"
  >,
): boolean {
  if (message.serverId !== serverId || message.deleted) return false;
  const since = reach.get(message.channelId);
  return since === null || (since !== undefined && message.createdAt > since);
}

/** Whether a bot answers in a channel, for people who see it there. */
export function answersIn(
  state: ServerState,
  memberId: string,
  row: BotChannelRow | undefined,
): boolean {
  if (!row || row.listening !== "MENTIONED" || row.quiet) return false;
  const channel = state.channels.find((c) => c.id === row.channel_id);
  if (!channel || channel.kind === "VOICE") return false;
  // An administrator put it here to answer, so no role has to allow it. But
  // a private channel's own list has the last word.
  return (
    !channel.private || atLeast(channelLevel(state, memberId, channel), "WRITE")
  );
}
