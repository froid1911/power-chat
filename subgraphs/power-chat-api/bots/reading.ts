/** What bots read of the message index: ids only, so that the API makes messages of them as it always does, and times. */
import type { IRelationalQueryBuilder } from "@powerhousedao/shared/processors";
import { sql } from "kysely";
import type { DB } from "../../../processors/message-index/schema.js";
import {
  wordsAsked,
  wordsOfContent as text,
} from "../../../processors/message-index/words.js";
import type { PageOf, TurnDeps } from "./turn.js";

type Index = IRelationalQueryBuilder<DB>;
type Placed = { id: string; createdAt: string };

/** Whether a message lies within a page, wherever it was found. */
export const isOnPage = (
  { since, before, after }: PageOf,
  { id, createdAt }: Placed,
): boolean =>
  (since === null || createdAt > since) &&
  (!before || isBefore({ id, createdAt }, before)) &&
  (!after || isBefore(after, { id, createdAt }));

export const isBefore = (one: Placed, other: Placed): boolean =>
  one.createdAt === other.createdAt
    ? one.id < other.id
    : one.createdAt < other.createdAt;

/** The ids of a page, those nearest to where it begins. */
export async function pageOf(
  index: Index,
  { serverId, channelId, since, before, after, limit }: PageOf,
): Promise<string[]> {
  let query = index
    .selectFrom("messages")
    .select("message_id")
    .where("server_id", "=", serverId)
    .where("channel_id", "=", channelId)
    .where("deleted", "=", false);
  if (since) query = query.where("created_at", ">", since);
  for (const [message, sign] of [
    [before, "<"],
    [after, ">"],
  ] as const) {
    if (!message) continue;
    query = query.where((eb) =>
      eb(
        eb.refTuple("created_at", "message_id"),
        sign,
        eb.tuple(message.createdAt, message.id),
      ),
    );
  }
  const order = after ? "asc" : "desc";
  const rows = await query
    .orderBy("created_at", order)
    .orderBy("message_id", order)
    .limit(limit)
    .execute();
  return rows.map((row) => row.message_id);
}

type Times = Parameters<TurnDeps["times"]>[0];
function readable(index: Index, serverId: string, channels: Times["channels"]) {
  return index
    .selectFrom("messages")
    .where("server_id", "=", serverId)
    .where("deleted", "=", false)
    .where((eb) =>
      eb.or(
        [...channels].map(([id, since]) =>
          since === null
            ? eb("channel_id", "=", id)
            : eb.and([eb("channel_id", "=", id), eb("created_at", ">", since)]),
        ),
      ),
    );
}

/** With more than these without a break, somebody never was away. */
export const MOST_TIMES = 500;

/** When somebody wrote in these channels, the newest first. */
export async function timesOf(
  index: Index,
  { serverId, channels, authorId, since, before }: Times,
) {
  const rows = await readable(index, serverId, channels)
    .select("created_at")
    .where("author_id", "=", authorId)
    // Of somebody quiet, this would read each channel from its beginning.
    .where("created_at", ">", since)
    .where("created_at", "<", before)
    .orderBy("created_at", "desc")
    .limit(MOST_TIMES)
    .execute();
  return rows.map((row) => row.created_at);
}

/** With fewer than these, what has only some of the words counts too. */
const ENOUGH = 5;

/**
 * The ids of what has all these words, the newest first, in each channel from
 * its day on. If that is little, what has some of them follows, the best
 * first: nobody writes "tea" who buys oolong.
 */
export async function searchOf(
  index: Index,
  { serverId, channels, words, from, limit }: Parameters<TurnDeps["search"]>[0],
): Promise<string[]> {
  let within = readable(index, serverId, channels).select("message_id");
  if (from) {
    const name = from.replace(/[\\%_]/g, "\\$&");
    within = within.where("author_name", "ilike", `${name}%`);
  }
  // Only letters and digits get here, which mean nothing else in a search.
  const asked = (sign: "&" | "|") =>
    wordsAsked(words.map((word) => `${word}:*`).join(` ${sign} `));
  const all = await (
    words.length > 0
      ? within.where(sql<boolean>`${text} @@ ${asked("&")}`)
      : within
  )
    .orderBy("created_at", "desc")
    .orderBy("message_id", "desc")
    .limit(limit)
    .execute();
  const some =
    all.length < ENOUGH && words.length > 1
      ? await within
          .where(sql<boolean>`${text} @@ ${asked("|")}`)
          .orderBy(sql`ts_rank(${text}, ${asked("|")})`, "desc")
          .orderBy("created_at", "desc")
          .limit(limit)
          .execute()
      : [];
  const ids = [...all, ...some].map((row) => row.message_id);
  return [...new Set(ids)].slice(0, limit);
}
