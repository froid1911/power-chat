/** Reading a channel's messages: page by page, around one of them, by words, and in numbers. */
import type { Context } from "@powerhousedao/reactor-api";
import { GraphQLError } from "graphql";
import { sql } from "kysely";
import {
  ARCHIVE_DRIVE_SLUG,
  BUCKET_CAPACITY,
} from "../../../processors/message-index/config.js";
import {
  wordsAsked,
  wordsOfContent,
} from "../../../processors/message-index/words.js";
import type { Access } from "../access/access.js";
import type { Callers } from "../access/callers.js";
import { ArchiveDeletedError, isArchiveDeleted } from "../archive.js";
import { cache } from "../core/cache.js";
import type { Tables } from "../core/tables.js";
import { ms } from "../core/time.js";
import type { MessageDto, MessageRow } from "../core/types.js";
import type { ArchiveDrive } from "../places/archive-drive.js";
import { decodeCursor, encodeCursor } from "./cursors.js";
import type { Finding } from "./finding.js";

/** What {@link History} needs of the rest of the chat. */
export type HistoryDeps = {
  readonly tables: Pick<Tables, "catchingUp" | "index">;
  readonly callers: Pick<Callers, "actor">;
  readonly archive: Pick<ArchiveDrive, "archiveReads">;
  readonly finding: Pick<Finding, "channelTotal" | "toDtos">;
  readonly access: Pick<
    Access,
    "assertCanReadChannel" | "assertCanUseServer" | "viewOf"
  >;
};

/**
 * One word of a search, as to_tsquery takes it. Quoted, it is split the way
 * the index splits messages, and its signs mean nothing. Some write it
 * together, "email" for "e-mail", so that is looked for too.
 */
function searchedAs(token: string): string {
  const word = /^.*[\p{L}\p{N}_]/su.exec(token)?.[0] ?? "";
  // An apostrophe splits a word: only the last part may go on, or "don't"
  // would find "done to". A short one doesn't, or "can't" would find "can take".
  const parts = word
    .split(/['’\\\p{Cc}]/u)
    .filter((part) => /[\p{L}\p{N}_]/u.test(part));
  if (!parts.length) return "";
  const end = /[\p{L}\p{N}_]['’][\p{L}\p{N}_]{1,2}$/u.test(word) ? "" : ":*";
  const split = `'${parts.join("' <-> '")}'${end}`;
  const together = word.replace(/[^\p{L}\p{N}_]/gu, "");
  return together === word ? split : `(${split} | '${together}'${end})`;
}

const byTime = (a: MessageDto, b: MessageDto) =>
  a.createdAt < b.createdAt || (a.createdAt === b.createdAt && a.id < b.id)
    ? -1
    : 1;

/** Reads what was written. */
export class History {
  constructor(private readonly deps: HistoryDeps) {}

  /** A page of a channel, as the caller may see it. */
  async page(
    request: Context,
    args: {
      serverId: string;
      channelId: string;
      before?: string | null | undefined;
      after?: string | null | undefined;
      limit?: number | null | undefined;
      viewerId?: string | null | undefined;
    },
  ) {
    await this.deps.access.assertCanUseServer(
      args.serverId,
      request,
      this.deps.callers.actor(request, args.viewerId ?? ""),
      "ANY",
    );
    await this.deps.access.assertCanReadChannel(
      request.clients.read,
      args.serverId,
      args.channelId,
      this.deps.callers.actor(request, args.viewerId ?? ""),
    );
    const start = performance.now();
    const limit = Math.min(Math.max(args.limit ?? 50, 1), 200);
    let query = this.deps.tables
      .index()
      .selectFrom("messages")
      .selectAll()
      .where("server_id", "=", args.serverId)
      .where("channel_id", "=", args.channelId);
    let rows: MessageRow[];
    let hasMore = false;
    let hasNewer = false;
    if (args.after) {
      const [at, id] = decodeCursor(args.after);
      query = query.where((eb) =>
        eb(eb.refTuple("created_at", "message_id"), ">", eb.tuple(at, id)),
      );
      rows = await query
        .orderBy("created_at", "asc")
        .orderBy("message_id", "asc")
        .limit(limit + 1)
        .execute();
      hasNewer = rows.length > limit;
      rows = rows.slice(0, limit);
      hasMore = true;
    } else {
      if (args.before) {
        const [at, id] = decodeCursor(args.before);
        query = query.where((eb) =>
          eb(eb.refTuple("created_at", "message_id"), "<", eb.tuple(at, id)),
        );
      }
      rows = await query
        .orderBy("created_at", "desc")
        .orderBy("message_id", "desc")
        .limit(limit + 1)
        .execute();
      // Nothing written yet, or everything lost: not the same.
      if (
        rows.length === 0 &&
        !args.before &&
        (await isArchiveDeleted(
          this.deps.archive.archiveReads(request.clients.read),
        ))
      ) {
        throw new ArchiveDeletedError(ARCHIVE_DRIVE_SLUG);
      }
      hasMore = rows.length > limit;
      rows = rows.slice(0, limit).reverse();
    }
    // Older pages lack nothing.
    const isLatest = !args.before && !hasNewer;
    const [listed, totalInChannel, catchingUp] = await Promise.all([
      this.deps.finding.toDtos(rows),
      this.deps.finding.channelTotal(args.serverId, args.channelId),
      isLatest ? this.deps.tables.catchingUp.inChannel(args.channelId) : false,
    ]);
    const unlisted = isLatest ? this.unlisted(args, listed) : [];
    return {
      messages: unlisted.length ? [...listed, ...unlisted] : listed,
      hasMore,
      hasNewer,
      cursor: rows[0] ? encodeCursor(rows[0]) : null,
      totalInChannel: totalInChannel + unlisted.length,
      tookMs: ms(start),
      catchingUp,
    };
  }

  /**
   * What was stored just now, after what is listed: the index takes a moment,
   * and whoever opens the channel meanwhile would miss it until the next page.
   */
  private unlisted(
    of: {
      serverId: string;
      channelId: string;
      after?: string | null | undefined;
    },
    listed: MessageDto[],
  ): MessageDto[] {
    const last = listed.at(-1);
    const [at, id] = last
      ? [last.createdAt, last.id]
      : of.after
        ? decodeCursor(of.after)
        : ["", ""];
    return (
      this.deps.tables.catchingUp
        .justStored(of.channelId)
        .map((stored) => cache().recent.get(stored))
        // Two chats may have a channel of the same id.
        .filter(
          (m): m is MessageDto =>
            m?.serverId === of.serverId && m.channelId === of.channelId,
        )
        .filter((m) => m.createdAt > at || (m.createdAt === at && m.id > id))
        .sort(byTime)
    );
  }

  /** The page of a channel that a message stands on. */
  async around(
    request: Context,
    args: {
      serverId: string;
      messageId: string;
      limit?: number | null | undefined;
      viewerId?: string | null | undefined;
    },
  ) {
    await this.deps.access.assertCanUseServer(
      args.serverId,
      request,
      this.deps.callers.actor(request, args.viewerId ?? ""),
      "ANY",
    );
    const start = performance.now();
    const half = Math.min(Math.max(args.limit ?? 25, 1), 100);
    const target = await this.deps.tables
      .index()
      .selectFrom("messages")
      .selectAll()
      .where("message_id", "=", args.messageId)
      .executeTakeFirst();
    if (!target || target.server_id !== args.serverId) {
      throw new GraphQLError("No message of this server has this id.", {
        extensions: { code: "MESSAGE_NOT_FOUND" },
      });
    }
    await this.deps.access.assertCanReadChannel(
      request.clients.read,
      args.serverId,
      target.channel_id,
      this.deps.callers.actor(request, args.viewerId ?? ""),
    );
    const tuple = [target.created_at, target.message_id] as const;
    const [older, newer] = await Promise.all([
      this.deps.tables
        .index()
        .selectFrom("messages")
        .selectAll()
        .where("server_id", "=", args.serverId)
        .where("channel_id", "=", target.channel_id)
        .where((eb) =>
          eb(eb.refTuple("created_at", "message_id"), "<", eb.tuple(...tuple)),
        )
        .orderBy("created_at", "desc")
        .orderBy("message_id", "desc")
        .limit(half + 1)
        .execute(),
      this.deps.tables
        .index()
        .selectFrom("messages")
        .selectAll()
        .where("server_id", "=", args.serverId)
        .where("channel_id", "=", target.channel_id)
        .where((eb) =>
          eb(eb.refTuple("created_at", "message_id"), ">", eb.tuple(...tuple)),
        )
        .orderBy("created_at", "asc")
        .orderBy("message_id", "asc")
        .limit(half + 1)
        .execute(),
    ]);
    const rows = [
      ...older.slice(0, half).reverse(),
      target,
      ...newer.slice(0, half),
    ];
    const [messages, totalInChannel] = await Promise.all([
      this.deps.finding.toDtos(rows),
      this.deps.finding.channelTotal(args.serverId, target.channel_id),
    ]);
    return {
      messages,
      hasMore: older.length > half,
      hasNewer: newer.length > half,
      cursor: rows[0] ? encodeCursor(rows[0]) : null,
      totalInChannel,
      tookMs: ms(start),
      catchingUp: null,
    };
  }

  /** Messages with these words, in what the caller may read. */
  async search(
    request: Context,
    args: {
      serverId: string;
      query: string;
      channelId?: string | null | undefined;
      limit?: number | null | undefined;
      viewerId?: string | null | undefined;
    },
  ) {
    await this.deps.access.assertCanUseServer(
      args.serverId,
      request,
      this.deps.callers.actor(request, args.viewerId ?? ""),
      "ANY",
    );
    const start = performance.now();
    const limit = Math.min(Math.max(args.limit ?? 25, 1), 100);
    let from: string | undefined;
    const words: string[] = [];
    for (const token of args.query.trim().split(/\s+/)) {
      if (token.toLowerCase().startsWith("from:")) {
        from = token.slice(5);
        continue;
      }
      const word = searchedAs(token);
      if (word) words.push(word);
    }
    // Only what they may see is searched.
    const { visible } = await this.deps.access.viewOf(
      request.clients.read,
      args.serverId,
      this.deps.callers.actor(request, args.viewerId ?? ""),
    );
    const channelIds = args.channelId
      ? [args.channelId].filter((id) => visible.has(id))
      : [...visible];
    if ((words.length === 0 && !from) || channelIds.length === 0) {
      return {
        messages: [],
        total: 0,
        totalCapped: false,
        tookMs: ms(start),
      };
    }
    let base = this.deps.tables
      .index()
      .selectFrom("messages")
      .where("server_id", "=", args.serverId)
      .where("channel_id", "in", channelIds)
      .where("deleted", "=", false);
    if (from) base = base.where("author_name", "ilike", `${from}%`);
    if (words.length) {
      const tsquery = words.join(" & ");
      base = base.where(
        sql<boolean>`${wordsOfContent} @@ ${wordsAsked(tsquery)}`,
      );
    }
    const CAP = 10_000;
    const [rows, counted] = await Promise.all([
      base.selectAll().orderBy("created_at", "desc").limit(limit).execute(),
      this.deps.tables
        .index()
        .selectFrom(
          base
            .select("message_id")
            .limit(CAP + 1)
            .as("found"),
        )
        .select((eb) => eb.fn.countAll<number>().as("count"))
        .executeTakeFirst(),
    ]);
    const found = Number(counted?.count ?? 0);
    return {
      messages: await this.deps.finding.toDtos(rows),
      total: Math.min(found, CAP),
      totalCapped: found > CAP,
      tookMs: ms(start),
    };
  }

  /** How much a server holds, for its overview. */
  async stats(
    request: Context,
    args: {
      serverId: string;
      channelId?: string | null | undefined;
      viewerId?: string | null | undefined;
    },
  ) {
    await this.deps.access.assertCanUseServer(
      args.serverId,
      request,
      this.deps.callers.actor(request, args.viewerId ?? ""),
      "ANY",
    );
    const { visible } = await this.deps.access.viewOf(
      request.clients.read,
      args.serverId,
      this.deps.callers.actor(request, args.viewerId ?? ""),
    );
    const start = performance.now();
    const ids = [...visible];
    const [perChannel, sealed, reactions, recent] = await Promise.all([
      this.deps.tables
        .index()
        .selectFrom("buckets")
        .select((eb) => [
          "channel_id",
          eb.fn.countAll<number>().as("buckets"),
          eb.fn.sum<number>("message_count").as("messages"),
        ])
        .where("server_id", "=", args.serverId)
        .groupBy("channel_id")
        .execute(),
      this.deps.tables
        .index()
        .selectFrom("buckets")
        .select((eb) => eb.fn.countAll<number>().as("count"))
        .where("server_id", "=", args.serverId)
        .where((eb) => (ids.length ? eb("channel_id", "in", ids) : eb.or([])))
        .where("sealed", "=", true)
        .executeTakeFirst(),
      this.deps.tables
        .index()
        .selectFrom("reactions as r")
        .innerJoin("buckets as b", "b.document_id", "r.document_id")
        .select((eb) => eb.fn.countAll<number>().as("count"))
        .where("b.server_id", "=", args.serverId)
        .where((eb) => (ids.length ? eb("b.channel_id", "in", ids) : eb.or([])))
        .executeTakeFirst(),
      (args.channelId
        ? this.deps.tables
            .index()
            .selectFrom("buckets")
            .selectAll()
            .where("server_id", "=", args.serverId)
            .where("channel_id", "=", args.channelId)
            .orderBy("sequence", "desc")
            .limit(72)
        : this.deps.tables
            .index()
            .selectFrom("buckets")
            .selectAll()
            .where("server_id", "=", args.serverId)
            .orderBy("opened_at", "desc")
            .orderBy("sequence", "desc")
            .limit(160)
      ).execute(),
    ]);
    const channels = perChannel
      .filter((row) => visible.has(row.channel_id))
      .map((row) => ({
        channelId: row.channel_id,
        buckets: Number(row.buckets),
        messages: Number(row.messages ?? 0),
      }));
    return {
      serverId: args.serverId,
      messages: channels.reduce((sum, c) => sum + c.messages, 0),
      buckets: channels.reduce((sum, c) => sum + c.buckets, 0),
      sealedBuckets: Number(sealed?.count ?? 0),
      reactions: Number(reactions?.count ?? 0),
      bucketCapacity: BUCKET_CAPACITY,
      channels,
      recentBuckets: recent
        .filter((b) => visible.has(b.channel_id))
        .map((b) => ({
          id: b.document_id,
          channelId: b.channel_id,
          sequence: b.sequence,
          messageCount: b.message_count,
          capacity: b.capacity,
          sealed: b.sealed,
        })),
      tookMs: ms(start),
    };
  }
}
