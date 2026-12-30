/**
 * Where each person stopped reading, channel by channel, and the unread
 * messages and mentions that follow from it: what the app's channel dots and
 * the drive's badge in Connect show.
 *
 * Read positions live in the API's own namespace, apart from the message
 * index, so rebuilding the index loses nobody's place. A channel the person
 * never opened counts from when they were first seen in the server, so
 * history from before then never shows as unread.
 */
import type {
  IRelationalDb,
  IRelationalQueryBuilder,
} from "@powerhousedao/shared/processors";
import { sql } from "kysely";
import type { Mentioned } from "../../editors/power-chat/lib/mentions.js";
import type { DB } from "../../processors/message-index/schema.js";
import { BOT_CARD, isBotMember } from "./bots/author.js";
import type { MessageDto } from "./core/types.js";
import { mentionsOf } from "./mentioned.js";
import { isWebhookAuthor } from "./webhook-author.js";

export const READS_NAMESPACE = "power-chat-reads";

export interface ReadsDB {
  /** The newest message each person has read in each channel, by its time. */
  channel_reads: {
    user_id: string;
    server_id: string;
    channel_id: string;
    last_read_at: string;
  };
  /**
   * The same for a channel whose id another server's channel has too: whoever
   * makes a server chooses the ids in it. The table above has room for one of
   * them, and older versions on this database need it as it is.
   */
  twin_channel_reads: ReadsDB["channel_reads"];
  /** When each person was first seen in each server. */
  server_reads: {
    user_id: string;
    server_id: string;
    since: string;
  };
}

export type ChannelUnread = {
  channelId: string;
  /** Messages by others since the person's read position. */
  unread: number;
  /** Of those, the ones that @mention them, @everyone or @here, or reply to them. */
  mentions: number;
};

/** Creates the tables that keep read positions, if they aren't there. */
export async function setUpReads(db: IRelationalDb<ReadsDB>): Promise<void> {
  await db.schema
    .createTable("channel_reads")
    .ifNotExists()
    .addColumn("user_id", "varchar(255)", (col) => col.notNull())
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("last_read_at", "varchar(32)", (col) => col.notNull())
    .addPrimaryKeyConstraint("channel_reads_pk", ["user_id", "channel_id"])
    .execute();
  await db.schema
    .createTable("twin_channel_reads")
    .ifNotExists()
    .addColumn("user_id", "varchar(255)", (col) => col.notNull())
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("last_read_at", "varchar(32)", (col) => col.notNull())
    .addPrimaryKeyConstraint("twin_channel_reads_pk", [
      "user_id",
      "server_id",
      "channel_id",
    ])
    .execute();
  await db.schema
    .createTable("server_reads")
    .ifNotExists()
    .addColumn("user_id", "varchar(255)", (col) => col.notNull())
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("since", "varchar(32)", (col) => col.notNull())
    .addPrimaryKeyConstraint("server_reads_pk", ["user_id", "server_id"])
    .execute();
}

/**
 * Moves a person's read position in a channel up to `at`, the time of the
 * newest message they have seen. It never moves back.
 */
export async function markRead(
  reads: IRelationalDb<ReadsDB>,
  args: { serverId: string; channelId: string; userId: string; at: string },
): Promise<void> {
  const { serverId, channelId, userId, at } = args;
  await reads
    .insertInto("channel_reads")
    .values({
      user_id: userId,
      server_id: serverId,
      channel_id: channelId,
      last_read_at: at,
    })
    .onConflict((oc) => oc.columns(["user_id", "channel_id"]).doNothing())
    .execute();
  const moved = await reads
    .updateTable("channel_reads")
    .set({ last_read_at: at })
    .where("user_id", "=", userId)
    .where("server_id", "=", serverId)
    .where("channel_id", "=", channelId)
    .where("last_read_at", "<", at)
    .returning("user_id")
    .executeTakeFirst();
  if (moved) return;
  await reads
    .insertInto("twin_channel_reads")
    .columns(["user_id", "server_id", "channel_id", "last_read_at"])
    .expression((eb) =>
      eb
        .selectFrom("channel_reads")
        .select([
          "user_id",
          sql<string>`${serverId}`.as("server_id"),
          "channel_id",
          sql<string>`${at}`.as("last_read_at"),
        ])
        .where("user_id", "=", userId)
        .where("server_id", "!=", serverId)
        .where("channel_id", "=", channelId),
    )
    .onConflict((oc) =>
      oc
        .columns(["user_id", "server_id", "channel_id"])
        .doUpdateSet({ last_read_at: at })
        .where("twin_channel_reads.last_read_at", "<", at),
    )
    .execute();
}

/** How far people have read, wherever that is written down. */
export function readPositions(reads: IRelationalDb<ReadsDB>) {
  const from = (table: "channel_reads" | "twin_channel_reads") =>
    reads
      .selectFrom(table)
      .select(["user_id", "server_id", "channel_id", "last_read_at"]);
  return reads.selectFrom(
    from("channel_reads").unionAll(from("twin_channel_reads")).as("positions"),
  );
}

/** When the person was first seen in the server; `now` the first time. */
export async function firstSeen(
  reads: IRelationalDb<ReadsDB>,
  userId: string,
  serverId: string,
  now: string,
): Promise<string> {
  const known = await reads
    .selectFrom("server_reads")
    .select("since")
    .where("user_id", "=", userId)
    .where("server_id", "=", serverId)
    .executeTakeFirst();
  if (known) return known.since;
  await reads
    .insertInto("server_reads")
    .values({ user_id: userId, server_id: serverId, since: now })
    .onConflict((oc) => oc.columns(["user_id", "server_id"]).doNothing())
    .execute();
  return now;
}

export type Visit = { serverId: string; userId: string; since: string };

/**
 * Everyone who has been in these servers, or where any of these people have
 * been, and since when.
 * A row here is made by the person's own calls alone, so it tells what a
 * server's members don't: whoever stores a server may put anyone on it.
 */
export async function visitsWith(
  reads: IRelationalDb<ReadsDB>,
  serverIds: string[],
  people: string[],
): Promise<Visit[]> {
  if (serverIds.length === 0 || people.length === 0) return [];
  const rows = await reads
    .selectFrom("server_reads")
    .selectAll()
    .where((eb) =>
      eb.or([
        eb("server_id", "in", serverIds),
        eb(
          "server_id",
          "in",
          eb
            .selectFrom("server_reads")
            .select("server_id")
            .where("user_id", "in", people),
        ),
      ]),
    )
    .execute();
  return rows.map((row) => ({
    serverId: row.server_id,
    userId: row.user_id,
    since: row.since,
  }));
}

/** Every server and conversation where someone has been. */
export async function placesOf(
  reads: IRelationalDb<ReadsDB>,
  userId: string,
): Promise<Set<string>> {
  const rows = await reads
    .selectFrom("server_reads")
    .select("server_id")
    .where("user_id", "=", userId)
    .execute();
  return new Set(rows.map((row) => row.server_id));
}

/**
 * Whoever wrote in a server has been there, also when their app never asked
 * for unread counts, which is what makes the row. From their last message on,
 * so that nothing older turns up as unread.
 */
export async function noteWriters(
  index: IRelationalQueryBuilder<DB>,
  reads: IRelationalDb<ReadsDB>,
  serverId: string,
): Promise<void> {
  const [writers, seen] = await Promise.all([
    index
      .selectFrom("messages")
      .select(["author_id", (eb) => eb.fn.max("created_at").as("last")])
      .where("server_id", "=", serverId)
      .groupBy("author_id")
      .execute(),
    reads
      .selectFrom("server_reads")
      .select("user_id")
      .where("server_id", "=", serverId)
      .execute(),
  ]);
  const known = new Set(seen.map((row) => row.user_id));
  for (const { author_id, last } of writers) {
    if (isWebhookAuthor(author_id) || isBotMember(author_id)) continue;
    if (!known.has(author_id))
      await firstSeen(reads, author_id, serverId, last);
  }
}

/**
 * Those of the messages that the index may not have yet which wait for
 * somebody. They are counted from here, and left out of what the index counts.
 */
const waitingOf = (
  unlisted: MessageDto[],
  userId: string,
  /** Where they stopped reading; undefined where they don't look. */
  readTo: (message: MessageDto) => string | undefined,
): MessageDto[] =>
  unlisted.filter((m) => {
    const to = readTo(m);
    return (
      to !== undefined &&
      m.createdAt > to &&
      !m.deleted &&
      m.authorId !== userId
    );
  });

/**
 * What waits for one person in a server's channels, in the order the
 * channels are given. Pass only the channels they may read: private ones
 * they aren't on stay out.
 */
export async function unreadFor(
  index: IRelationalQueryBuilder<DB>,
  reads: IRelationalDb<ReadsDB>,
  args: {
    serverId: string;
    userId: string;
    /** What they are called, as an @mention reads it. */
    who: Mentioned;
    /** Whether an author may use @everyone and @here. */
    mentionsAll: (authorId: string) => boolean;
    channelIds: string[];
    now: string;
    /** Stored, and maybe not in the index yet. */
    unlisted?: MessageDto[];
  },
): Promise<ChannelUnread[]> {
  const { serverId, userId, who, mentionsAll, channelIds, now } = args;
  const result = channelIds.map((channelId) => ({
    channelId,
    unread: 0,
    mentions: 0,
  }));
  if (channelIds.length === 0) return result;

  const since = await firstSeen(reads, userId, serverId, now);
  const after = new Map(channelIds.map((id) => [id, since]));
  const positions = await readPositions(reads)
    .select(["channel_id", "last_read_at"])
    .where("user_id", "=", userId)
    .where("server_id", "=", serverId)
    .where("channel_id", "in", channelIds)
    .execute();
  for (const { channel_id, last_read_at } of positions) {
    if (last_read_at > (after.get(channel_id) ?? "")) {
      after.set(channel_id, last_read_at);
    }
  }

  const waiting = waitingOf(args.unlisted ?? [], userId, (m) =>
    m.serverId === serverId ? after.get(m.channelId) : undefined,
  );

  // Channel by channel, so that each is read from its own place in the index.
  const read = sql<{ channel_id: string; after: string }>`(values ${sql.join(
    channelIds.map((id) => sql`(${id}, ${after.get(id) ?? since})`),
  )})`.as<"r">(sql`r(channel_id, after)`);
  // Messages by others after the read position of their channel.
  const unseen = sql<boolean>`(m.channel_id = r.channel_id
    and m.created_at > r.after
    and m.server_id = ${serverId}
    and m.deleted = false
    and m.author_id != ${userId})`;

  // Count every candidate. A shared limit lets one busy channel hide the
  // rest. Transfer and memory grow with unread @ messages and replies.
  const [counts, named, replies] = await Promise.all([
    index
      .selectFrom(read)
      .select((eb) => [
        "r.channel_id",
        eb
          .selectFrom("messages as m")
          .select((of) => of.fn.countAll().as("n"))
          .where(unseen)
          .$if(waiting.length > 0, (of) =>
            of.where(
              "m.message_id",
              "not in",
              waiting.map((m) => m.id),
            ),
          )
          .as("n"),
      ])
      .execute(),
    index
      .selectFrom(read)
      .innerJoin("messages as m", (join) => join.on(unseen))
      .select(["m.message_id", "m.channel_id", "m.author_id", "m.content"])
      // As the index "messages_naming" has it.
      .where(sql<boolean>`m.content like '%@%'`)
      .execute(),
    index
      .selectFrom(read)
      .innerJoin("messages as m", (join) => join.on(unseen))
      .innerJoin("messages as p", "p.message_id", "m.reply_to_id")
      .select(["m.message_id", "m.channel_id"])
      // As the index "messages_replies" has it.
      .where("m.reply_to_id", "is not", null)
      .where("p.author_id", "=", userId)
      // The card of a task is no answer yet, and calls nobody.
      .where("m.message_id", "not like", `${BOT_CARD}%`)
      .execute(),
  ]);

  const byChannel = new Map(result.map((row) => [row.channelId, row]));
  for (const { channel_id, n } of counts) {
    const row = byChannel.get(channel_id);
    if (row) row.unread = Number(n);
  }
  const mentioned = new Map<string, Set<string>>();
  const note = (channelId: string, messageId: string) => {
    let ids = mentioned.get(channelId);
    if (!ids) mentioned.set(channelId, (ids = new Set()));
    ids.add(messageId);
  };
  const isMeant = mentionsOf(who);
  const isNamed = mentionsOf({ ...who, all: false });
  for (const { message_id, channel_id, author_id, content } of named) {
    const is = mentionsAll(author_id) ? isMeant : isNamed;
    if (is(content)) note(channel_id, message_id);
  }
  for (const { message_id, channel_id } of replies)
    note(channel_id, message_id);
  for (const { id, channelId, authorId, content, reply } of waiting) {
    const row = byChannel.get(channelId);
    if (row) row.unread += 1;
    const is = mentionsAll(authorId) ? isMeant : isNamed;
    const isReply = reply?.authorId === userId && !id.startsWith(BOT_CARD);
    if (isReply || is(content)) note(channelId, id);
  }
  for (const [channelId, ids] of mentioned) {
    const row = byChannel.get(channelId);
    if (row) row.mentions = ids.size;
  }
  return result;
}

/**
 * How many messages by others wait for one person in each of their
 * conversations, since they joined it or last read it. A conversation is a
 * server of its own, with one channel of the same id.
 */
export async function unreadInEach(
  index: IRelationalQueryBuilder<DB>,
  reads: IRelationalDb<ReadsDB>,
  userId: string,
  conversations: Array<{ id: string; joinedAt: string }>,
  /** Stored, and maybe not in the index yet. */
  unlisted: MessageDto[] = [],
): Promise<Map<string, number>> {
  if (conversations.length === 0) return new Map();
  const ids = conversations.map((c) => c.id);
  const [seen, positions] = await Promise.all([
    reads
      .selectFrom("server_reads")
      .select(["server_id", "since"])
      .where("user_id", "=", userId)
      .where("server_id", "in", ids)
      .execute(),
    readPositions(reads)
      .select(["channel_id", "last_read_at"])
      .where("user_id", "=", userId)
      .whereRef("server_id", "=", "channel_id")
      .where("channel_id", "in", ids)
      .execute(),
  ]);
  const since = new Map(seen.map((row) => [row.server_id, row.since]));
  const unseen = conversations.filter((c) => !since.has(c.id));
  if (unseen.length > 0) {
    await reads
      .insertInto("server_reads")
      .values(
        unseen.map((c) => ({
          user_id: userId,
          server_id: c.id,
          since: c.joinedAt,
        })),
      )
      .onConflict((oc) => oc.columns(["user_id", "server_id"]).doNothing())
      .execute();
  }
  const readTo = new Map(positions.map((p) => [p.channel_id, p.last_read_at]));
  const after = new Map(
    conversations.map(({ id, joinedAt }) => {
      const from = since.get(id) ?? joinedAt;
      const read = readTo.get(id) ?? "";
      return [id, read > from ? read : from];
    }),
  );
  const waiting = waitingOf(unlisted, userId, (m) =>
    m.serverId === m.channelId ? after.get(m.channelId) : undefined,
  );
  const counts = await index
    .selectFrom("messages as m")
    .select(["m.channel_id", (eb) => eb.fn.countAll().as("n")])
    .whereRef("m.server_id", "=", "m.channel_id")
    .where("m.deleted", "=", false)
    .where("m.author_id", "!=", userId)
    .where((eb) =>
      eb.or(
        [...after].map(([id, from]) =>
          eb.and([eb("m.channel_id", "=", id), eb("m.created_at", ">", from)]),
        ),
      ),
    )
    .$if(waiting.length > 0, (query) =>
      query.where(
        "m.message_id",
        "not in",
        waiting.map((m) => m.id),
      ),
    )
    .groupBy("m.channel_id")
    .execute();
  const result = new Map(
    counts.map(({ channel_id, n }) => [channel_id, Number(n)]),
  );
  for (const { channelId } of waiting) {
    result.set(channelId, (result.get(channelId) ?? 0) + 1);
  }
  return result;
}
