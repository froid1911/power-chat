/** Whether a webhook that goes out works right now, and how it writes. */
import { listIn } from "./bots/input.js";
import type { OutgoingDeps } from "./outgoing.js";
import { isPulled, type OutgoingRow } from "./outgoing-store.js";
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
    "Whoever made this webhook is no longer an administrator of the chat, or can't open it any more.",
  CHANNEL_GONE: "This webhook has no such channel any more.",
};

/** The same as people read it beside the bot that it is for them. */
export const ASLEEP: Record<Exclude<Standing, "ON">, string> = {
  PAUSED: "It is paused.",
  MAKER_GONE:
    "Whoever runs it is no longer an administrator, or can't open this chat any more.",
  CHANNEL_GONE: "It has no channel any more.",
};

/** Beside {@link Standing}: what holds only in one channel. */
const OFF_HERE = {
  QUIET: "It was told to be quiet in this channel.",
  TURNED_PRIVATE:
    "This channel became private. Whoever runs this bot has to allow it here again.",
};

/** Why it doesn't work: a code for programs, and a sentence. */
export type Off = {
  code: Exclude<Standing, "ON"> | keyof typeof OFF_HERE;
  why: string;
};

/** Its channels that are still there. */
export const channelsOf = (row: OutgoingRow, state: ServerState): string[] =>
  listIn(row.channel_ids).filter((id) => channelFor(state, id));

export const quietIn = (row: Pick<OutgoingRow, "quiet_in">) =>
  listIn(row.quiet_in ?? "[]");

/**
 * Its private channels that were public when its owner chose them. Its
 * program gets nothing from there and writes nothing until they choose again:
 * who is on a channel's list was decided without it.
 */
export function turnedPrivate(row: OutgoingRow, state: ServerState): string[] {
  const given = listIn(row.private_given ?? "[]");
  return channelsOf(row, state).filter(
    (id) => channelFor(state, id)?.private && !given.includes(id),
  );
}

/** Where it takes no orders, although it is one of its channels. */
export const closedIn = (row: OutgoingRow, state: ServerState): string[] => [
  ...quietIn(row),
  ...(isPulled(row) ? turnedPrivate(row, state) : []),
];

/** What {@link OutgoingRow.private_given} is for channels chosen now. */
export const privateAmong = (
  ids: readonly string[],
  state: ServerState,
  /** Those that whoever chose them knew to be private; left out, all. */
  known: readonly string[] = ids,
) =>
  JSON.stringify(
    ids.filter((id) => channelFor(state, id)?.private && known.includes(id)),
  );

/** Whether whoever made it may still run one here. */
export const hasOwner = async (
  deps: Pick<OutgoingDeps, "isShutOut">,
  row: OutgoingRow,
  state: ServerState,
): Promise<boolean> =>
  isMember(state, row.made_by) &&
  can(state, row.made_by, "ADMINISTRATOR") &&
  !(await deps.isShutOut(row.server_id, row.made_by));

/**
 * Why it doesn't work in a channel as things are now, or nowhere at all; null
 * when it does. `withKey` is for what its program asks for by itself.
 */
export async function offIn(
  deps: Pick<OutgoingDeps, "isShutOut">,
  row: OutgoingRow,
  state: ServerState,
  channelId?: string,
  withKey = isPulled(row),
): Promise<Off | null> {
  const standing = await standingOf(deps, row, state, channelId);
  if (standing !== "ON") return { code: standing, why: NOT_ON[standing] };
  if (channelId === undefined) return null;
  const code = quietIn(row).includes(channelId)
    ? "QUIET"
    : withKey && turnedPrivate(row, state).includes(channelId)
      ? "TURNED_PRIVATE"
      : null;
  return code && { code, why: OFF_HERE[code] };
}

/** Whether it works, in one channel or at all, and if not, why. */
export async function standingOf(
  deps: Pick<OutgoingDeps, "isShutOut">,
  row: OutgoingRow,
  state: ServerState,
  channelId?: string,
): Promise<Standing> {
  if (row.paused) return "PAUSED";
  if (!(await hasOwner(deps, row, state))) return "MAKER_GONE";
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
