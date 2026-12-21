/**
 * The Power Chat API: history, search, posting, reactions, presence and live
 * events for Power Chat.
 *
 * Writes go to Message Bucket documents through the reactor, so every message
 * is a signed operation. Reads come from the Message Index processor's tables,
 * so a page of history costs the same with a hundred messages as with
 * millions. Typing and presence go through an in-process bus, never into
 * documents.
 */
import {
  ForbiddenError,
  rejectionGraphQLError,
  Subgraph,
  type Context,
  type SchemaBuilder,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { setDriveIcon } from "@powerhousedao/shared/document-drive";
import { generateId, ph, type PHDocument } from "document-model";
import { GraphQLError } from "graphql";
import { sql } from "kysely";
import { ChatServer } from "../../document-models/chat-server/index.js";
import { MessageBucket } from "../../document-models/message-bucket/index.js";
import {
  ARCHIVE_DRIVE_NAME,
  ARCHIVE_DRIVE_SLUG,
  BUCKET_CAPACITY,
} from "../../processors/message-index/config.js";
import { MessageIndex } from "../../processors/message-index/index.js";
import {
  archiveIconToSet,
  driveIconToSet,
} from "../../editors/power-chat/kit/app-icon.js";
import { publish, subscribe, type ChatEvent } from "./bus.js";
import {
  can,
  canPostIn,
  isMember,
  type Permission,
  type ServerState,
} from "./permissions.js";
import {
  PowerChatEvent,
  PowerChatMessage,
  PowerChatMessagePage,
  PowerChatPresenceUser,
  PowerChatSearchResult,
  PowerChatSeedResult,
  PowerChatStats,
} from "./schema.js";
import { CAST, generateMessages } from "./seed-content.js";
import { serverTemplate } from "./template.js";

type Clients = Context["clients"];
type ReadClient = Clients["read"];
type BucketAction = Parameters<Clients["write"]["execute"]>[2][number];

type MessageDto = {
  id: string;
  serverId: string;
  channelId: string;
  bucketId: string;
  authorId: string;
  authorName: string;
  authorColor: string | null;
  content: string;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  replyToId: string | null;
  reply: ReplyDto | null;
  reactions: Array<{ emoji: string; count: number; userIds: string[] }>;
};
type ReplyDto = {
  id: string;
  authorId: string;
  authorName: string;
  authorColor: string | null;
  content: string;
  deleted: boolean;
};
type MessageRow = {
  message_id: string;
  document_id: string;
  server_id: string;
  channel_id: string;
  author_id: string;
  author_name: string;
  author_color: string | null;
  content: string;
  created_at: string;
  edited_at: string | null;
  deleted: boolean;
  reply_to_id: string | null;
};
type OpenBucket = {
  bucketId: string;
  sequence: number;
  count: number;
  capacity: number;
};
type Presence = {
  userId: string;
  userName: string;
  avatarColor: string | null;
  voiceChannelId: string | null;
  muted: boolean;
  lastSeen: string;
};
type ChatCache = {
  archiveDrive?: { slug: string; id: string };
  archiveIconChecked?: boolean;
  open: Map<string, OpenBucket>;
  recent: Map<string, MessageDto>;
  locks: Map<string, Promise<unknown>>;
  presence: Map<string, Map<string, Presence>>;
  floors: Map<string, { minMs: number; minSequence: number }>;
};

const CACHE_KEY = Symbol.for("power-chat.cache");
const RECENT_LIMIT = 5000;
const PRESENCE_TTL_MS = 45_000;
const MAX_SEED_PER_CALL = 25_000;

function cache(): ChatCache {
  const holder = globalThis as { [CACHE_KEY]?: ChatCache };
  holder[CACHE_KEY] ??= {
    open: new Map(),
    recent: new Map(),
    locks: new Map(),
    presence: new Map(),
    floors: new Map(),
  };
  return holder[CACHE_KEY];
}

function remember(message: MessageDto): void {
  const recent = cache().recent;
  recent.delete(message.id);
  recent.set(message.id, message);
  if (recent.size > RECENT_LIMIT) {
    const oldest = recent.keys().next().value;
    if (oldest !== undefined) recent.delete(oldest);
  }
}

/** Runs `task` after every earlier task with the same key. */
async function withLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const locks = cache().locks;
  const previous = locks.get(key) ?? Promise.resolve();
  const run = previous.then(task, task);
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  locks.set(key, settled);
  try {
    return await run;
  } finally {
    if (locks.get(key) === settled) locks.delete(key);
  }
}

const now = () => new Date().toISOString();
const ms = (start: number) =>
  Math.round((performance.now() - start) * 100) / 100;

function encodeCursor(row: { created_at: string; message_id: string }): string {
  return `${row.created_at}|${row.message_id}`;
}
function decodeCursor(cursor: string): [string, string] {
  const at = cursor.indexOf("|");
  if (at < 1) throw new GraphQLError("The cursor is not valid.");
  return [cursor.slice(0, at), cursor.slice(at + 1)];
}

/** Who acts: the signed-in caller when Switchboard knows one, else the client's id. */
function actorOf(request: Context, claimed: string): string {
  // Lower case, as the app spells its own address, so it finds itself.
  return request.user?.address.toLowerCase() ?? claimed;
}

function rejection(outcome: unknown): Error {
  return rejectionGraphQLError(
    outcome as Parameters<typeof rejectionGraphQLError>[0],
  );
}

type Outcome = { kind: string; message?: string };
function outcomesOf(job: unknown): Outcome[] {
  const result = (job as { result?: { actions?: Outcome[] } }).result;
  return result?.actions ?? [];
}

export class PowerChatApiSubgraph extends Subgraph {
  static override readonly subgraphName = "power-chat-api";

  // ── reads from the index ────────────────────────────────────────────────

  index() {
    return MessageIndex.query(ARCHIVE_DRIVE_SLUG, this.relationalDb);
  }

  async toDtos(rows: MessageRow[]): Promise<MessageDto[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.message_id);
    const replyIds = [
      ...new Set(
        rows.map((r) => r.reply_to_id).filter((id): id is string => !!id),
      ),
    ];
    const [reactionRows, replyRows] = await Promise.all([
      this.index()
        .selectFrom("reactions")
        .select(["message_id", "emoji", "user_id"])
        .where("message_id", "in", ids)
        .execute(),
      replyIds.length
        ? this.index()
            .selectFrom("messages")
            .select([
              "message_id",
              "author_id",
              "author_name",
              "author_color",
              "content",
              "deleted",
            ])
            .where("message_id", "in", replyIds)
            .execute()
        : Promise.resolve([]),
    ]);
    const reactions = new Map<string, Map<string, string[]>>();
    for (const r of reactionRows) {
      const byEmoji =
        reactions.get(r.message_id) ?? new Map<string, string[]>();
      byEmoji.set(r.emoji, [...(byEmoji.get(r.emoji) ?? []), r.user_id]);
      reactions.set(r.message_id, byEmoji);
    }
    const replies = new Map<string, ReplyDto>();
    for (const r of replyRows) {
      replies.set(r.message_id, {
        id: r.message_id,
        authorId: r.author_id,
        authorName: r.author_name,
        authorColor: r.author_color,
        content: r.content.slice(0, 200),
        deleted: r.deleted,
      });
    }
    for (const id of replyIds) {
      const recent = cache().recent.get(id);
      if (!replies.has(id) && recent) replies.set(id, replyOf(recent));
    }
    return rows.map((row) => ({
      id: row.message_id,
      serverId: row.server_id,
      channelId: row.channel_id,
      bucketId: row.document_id,
      authorId: row.author_id,
      authorName: row.author_name,
      authorColor: row.author_color,
      content: row.content,
      createdAt: row.created_at,
      editedAt: row.edited_at,
      deleted: row.deleted,
      replyToId: row.reply_to_id,
      reply: row.reply_to_id ? (replies.get(row.reply_to_id) ?? null) : null,
      reactions: [
        ...(
          reactions.get(row.message_id) ?? new Map<string, string[]>()
        ).entries(),
      ].map(([emoji, userIds]) => ({ emoji, count: userIds.length, userIds })),
    }));
  }

  async channelTotal(channelId: string): Promise<number> {
    const row = await this.index()
      .selectFrom("buckets")
      .select((eb) => eb.fn.sum<number>("message_count").as("total"))
      .where("channel_id", "=", channelId)
      .executeTakeFirst();
    return Number(row?.total ?? 0);
  }

  async findMessage(messageId: string): Promise<MessageDto | undefined> {
    const recent = cache().recent.get(messageId);
    if (recent) return recent;
    const row = await this.index()
      .selectFrom("messages")
      .selectAll()
      .where("message_id", "=", messageId)
      .executeTakeFirst();
    if (!row) return undefined;
    const [dto] = await this.toDtos([row]);
    return dto;
  }

  /** A message of this server, or an error: a server's rights never reach another's messages. */
  async findMessageIn(
    serverId: string,
    messageId: string,
  ): Promise<MessageDto> {
    const message = await this.findMessage(messageId);
    if (!message || message.serverId !== serverId) {
      throw new GraphQLError("No message of this server has this id.", {
        extensions: { code: "MESSAGE_NOT_FOUND" },
      });
    }
    return message;
  }

  // ── documents ───────────────────────────────────────────────────────────

  async loadServer(
    read: ReadClient,
    serverId: string,
  ): Promise<{ id: string; state: ServerState }> {
    const document = await read.get(serverId);
    if (!ChatServer.utils.isDocumentOfType(document)) {
      throw new GraphQLError("The document is not a chat server.", {
        extensions: { code: "NOT_A_CHAT_SERVER" },
      });
    }
    return { id: document.header.id, state: document.state.global };
  }

  /**
   * The archive drive that holds every Message Bucket. A project that
   * installs this package doesn't declare it, so the first write creates it;
   * the Message Index processor attaches to it by its slug.
   */
  async archiveDriveId(clients: Clients): Promise<string> {
    const id = await this.resolveArchive(clients);
    // Once per process, so an archive made before icons existed gets one too.
    if (!cache().archiveIconChecked) {
      cache().archiveIconChecked = true;
      try {
        await this.giveIcon(
          clients,
          await clients.read.get(id),
          archiveIconToSet,
        );
      } catch {
        // The tile keeps Connect's default.
      }
    }
    return id;
  }

  /** Finds the archive drive by its slug, creating it when there is none. */
  private async resolveArchive(clients: Clients): Promise<string> {
    const cached = cache().archiveDrive;
    if (cached?.slug === ARCHIVE_DRIVE_SLUG) return cached.id;
    return withLock("archive-drive", async () => {
      const known = cache().archiveDrive;
      if (known?.slug === ARCHIVE_DRIVE_SLUG) return known.id;
      let id: string;
      try {
        id = await clients.read.resolveIdOrSlug(ARCHIVE_DRIVE_SLUG);
      } catch {
        // The slug goes in the header before the drive is created: the
        // processor host reads a drive's header once, when the drive appears.
        const drive = await clients.read.newDocument(
          "powerhouse/document-drive",
          { name: ARCHIVE_DRIVE_NAME },
        );
        drive.header.slug = ARCHIVE_DRIVE_SLUG;
        const created = await clients.write.create(drive);
        await created.readable;
        id = created.documentId;
      }
      cache().archiveDrive = { slug: ARCHIVE_DRIVE_SLUG, id };
      return id;
    });
  }

  /**
   * Gives a drive an icon when `pick` returns one. Only document drives carry
   * an icon; a refusal leaves the default tile, which isn't worth failing for.
   */
  async giveIcon(
    clients: Clients,
    drive: PHDocument,
    pick: (current: string | null | undefined) => string | null,
  ): Promise<void> {
    if (drive.header.documentType !== "powerhouse/document-drive") return;
    const state = drive.state as { global?: { icon?: string | null } };
    const icon = pick(state.global?.icon);
    if (!icon) return;
    try {
      const handle = await clients.write.execute(drive.header.id, "main", [
        setDriveIcon({ icon }),
      ]);
      await handle.written;
    } catch {
      // The tile keeps Connect's default.
    }
  }

  async createBucket(
    clients: Clients,
    serverId: string,
    channelId: string,
    channelName: string,
    sequence: number,
  ): Promise<string> {
    const archive = await this.archiveDriveId(clients);
    const document = await clients.read.newDocument(
      "powerchat/message-bucket",
      { name: `#${channelName} · bucket ${sequence}` },
    );
    const created = await clients.write.create(document, archive);
    await created.written;
    return created.documentId;
  }

  /** The bucket the next message of a channel goes to, opening one when needed. */
  async reserveSlot(
    clients: Clients,
    serverId: string,
    channelId: string,
    channelName: string,
  ): Promise<OpenBucket> {
    return withLock(`channel:${channelId}`, async () => {
      const open = cache().open.get(channelId);
      if (open && open.count < open.capacity) {
        open.count += 1;
        return open;
      }
      let sequence = 0;
      if (open) {
        sequence = open.sequence + 1;
      } else {
        const latest = await this.index()
          .selectFrom("buckets")
          .selectAll()
          .where("channel_id", "=", channelId)
          .orderBy("sequence", "desc")
          .limit(1)
          .executeTakeFirst();
        if (latest && !latest.sealed) {
          const doc = await clients.read.get(latest.document_id);
          if (MessageBucket.utils.isDocumentOfType(doc)) {
            const state = doc.state.global;
            if (!state.sealed && state.messages.length < state.capacity) {
              const resumed = {
                bucketId: latest.document_id,
                sequence: latest.sequence,
                count: state.messages.length + 1,
                capacity: state.capacity,
              };
              cache().open.set(channelId, resumed);
              return resumed;
            }
          }
        }
        sequence = latest ? Math.max(latest.sequence + 1, 0) : 0;
      }
      if (open) {
        // Seal the full bucket; nothing waits on it.
        void clients.write
          .execute(open.bucketId, "main", [
            MessageBucket.actions.sealBucket({ sealedAt: now() }),
          ])
          .catch(() => undefined);
      }
      const bucketId = await this.createBucket(
        clients,
        serverId,
        channelId,
        channelName,
        sequence,
      );
      const opening = await clients.write.execute(bucketId, "main", [
        MessageBucket.actions.initBucket({
          serverId,
          channelId,
          sequence,
          capacity: BUCKET_CAPACITY,
          openedAt: now(),
        }),
      ]);
      await opening.written;
      const fresh = {
        bucketId,
        sequence,
        count: 1,
        capacity: BUCKET_CAPACITY,
      };
      cache().open.set(channelId, fresh);
      return fresh;
    });
  }

  /** Reads a message back from its bucket, the source of truth. */
  async messageFromBucket(
    read: ReadClient,
    bucketId: string,
    messageId: string,
  ): Promise<MessageDto | undefined> {
    const doc = await read.get(bucketId);
    if (!MessageBucket.utils.isDocumentOfType(doc)) return undefined;
    const state = doc.state.global;
    const m = state.messages.find((candidate) => candidate.id === messageId);
    if (!m || !state.serverId || !state.channelId) return undefined;
    const previous = cache().recent.get(messageId);
    let reply: ReplyDto | null = previous?.reply ?? null;
    if (m.replyToId) {
      const recent = cache().recent.get(m.replyToId);
      const sibling = state.messages.find((c) => c.id === m.replyToId);
      if (recent) {
        reply = replyOf(recent);
      } else if (sibling) {
        reply = {
          id: sibling.id,
          authorId: sibling.authorId,
          authorName: sibling.authorName,
          authorColor: sibling.authorColor ?? null,
          content: sibling.content.slice(0, 200),
          deleted: sibling.deleted,
        };
      }
    }
    return {
      id: m.id,
      serverId: state.serverId,
      channelId: state.channelId,
      bucketId,
      authorId: m.authorId,
      authorName: m.authorName,
      authorColor: m.authorColor ?? null,
      content: m.content,
      createdAt: m.createdAt,
      editedAt: m.editedAt ?? null,
      deleted: m.deleted,
      replyToId: m.replyToId ?? null,
      reply,
      reactions: m.reactions.map((r) => ({
        emoji: r.emoji,
        count: r.userIds.length,
        userIds: [...r.userIds],
      })),
    };
  }

  async requireMember(
    read: ReadClient,
    serverId: string,
    actor: string,
    permission?: Permission,
  ): Promise<ServerState> {
    const { state } = await this.loadServer(read, serverId);
    if (!isMember(state, actor)) {
      throw new ForbiddenError("to act on a server you haven't joined");
    }
    if (permission && !can(state, actor, permission)) {
      throw new ForbiddenError(`without the ${permission} permission`);
    }
    return state;
  }

  async applyToMessage(
    clients: Clients,
    message: MessageDto,
    action: Parameters<Clients["write"]["execute"]>[2][number],
    kind: ChatEvent["kind"],
  ): Promise<MessageDto> {
    const write = await clients.write.execute(message.bucketId, "main", [
      action,
    ]);
    const { job } = await write.readable;
    const outcome = outcomesOf(job)[0];
    if (outcome && outcome.kind !== "applied") throw rejection(outcome);
    const updated =
      (await this.messageFromBucket(
        clients.read,
        message.bucketId,
        message.id,
      )) ?? message;
    remember(updated);
    publish({
      kind,
      serverId: updated.serverId,
      channelId: updated.channelId,
      messageId: updated.id,
      message: updated,
      at: now(),
    });
    return updated;
  }

  // ── schema ──────────────────────────────────────────────────────────────

  static override getSchema(
    schema: SchemaBuilder<PowerChatApiSubgraph>,
  ): readonly SubgraphSchemaEntry<PowerChatApiSubgraph>[] {
    return [
      schema.query("powerChatMessages", {
        description:
          "A page of a channel's history, newest last. Pass `before` for older messages or `after` for newer ones.",
        args: {
          serverId: ph.String({ required: true }),
          channelId: ph.String({ required: true }),
          before: ph.String(),
          after: ph.String(),
          limit: ph.Int(),
        },
        type: ph.ref(PowerChatMessagePage, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanRead(args.serverId, request);
          const start = performance.now();
          const limit = Math.min(Math.max(args.limit ?? 50, 1), 200);
          let query = subgraph
            .index()
            .selectFrom("messages")
            .selectAll()
            .where("channel_id", "=", args.channelId);
          let rows: MessageRow[];
          let hasMore = false;
          let hasNewer = false;
          if (args.after) {
            const [at, id] = decodeCursor(args.after);
            query = query.where((eb) =>
              eb(
                eb.refTuple("created_at", "message_id"),
                ">",
                eb.tuple(at, id),
              ),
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
                eb(
                  eb.refTuple("created_at", "message_id"),
                  "<",
                  eb.tuple(at, id),
                ),
              );
            }
            rows = await query
              .orderBy("created_at", "desc")
              .orderBy("message_id", "desc")
              .limit(limit + 1)
              .execute();
            hasMore = rows.length > limit;
            rows = rows.slice(0, limit).reverse();
          }
          // A channel's rows all belong to one server; checking them here keeps
          // the query on the (channel, time, id) index.
          if (rows.some((row) => row.server_id !== args.serverId)) {
            throw new GraphQLError("No channel of this server has this id.");
          }
          const [messages, totalInChannel] = await Promise.all([
            subgraph.toDtos(rows),
            subgraph.channelTotal(args.channelId),
          ]);
          return {
            messages,
            hasMore,
            hasNewer,
            cursor: rows[0] ? encodeCursor(rows[0]) : null,
            totalInChannel,
            tookMs: ms(start),
          };
        },
      }),

      schema.query("powerChatAround", {
        description: "The messages around one message, to jump to it.",
        args: {
          serverId: ph.String({ required: true }),
          messageId: ph.String({ required: true }),
          limit: ph.Int(),
        },
        type: ph.ref(PowerChatMessagePage, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanRead(args.serverId, request);
          const start = performance.now();
          const half = Math.min(Math.max(args.limit ?? 25, 1), 100);
          const target = await subgraph
            .index()
            .selectFrom("messages")
            .selectAll()
            .where("message_id", "=", args.messageId)
            .executeTakeFirst();
          if (!target || target.server_id !== args.serverId) {
            throw new GraphQLError("No message of this server has this id.");
          }
          const tuple = [target.created_at, target.message_id] as const;
          const [older, newer] = await Promise.all([
            subgraph
              .index()
              .selectFrom("messages")
              .selectAll()
              .where("channel_id", "=", target.channel_id)
              .where((eb) =>
                eb(
                  eb.refTuple("created_at", "message_id"),
                  "<",
                  eb.tuple(...tuple),
                ),
              )
              .orderBy("created_at", "desc")
              .orderBy("message_id", "desc")
              .limit(half + 1)
              .execute(),
            subgraph
              .index()
              .selectFrom("messages")
              .selectAll()
              .where("channel_id", "=", target.channel_id)
              .where((eb) =>
                eb(
                  eb.refTuple("created_at", "message_id"),
                  ">",
                  eb.tuple(...tuple),
                ),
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
            subgraph.toDtos(rows),
            subgraph.channelTotal(target.channel_id),
          ]);
          return {
            messages,
            hasMore: older.length > half,
            hasNewer: newer.length > half,
            cursor: rows[0] ? encodeCursor(rows[0]) : null,
            totalInChannel,
            tookMs: ms(start),
          };
        },
      }),

      schema.query("powerChatSearch", {
        description:
          "Full-text search over every message of a server. Supports `from:name`.",
        args: {
          serverId: ph.String({ required: true }),
          query: ph.String({ required: true }),
          channelId: ph.String(),
          limit: ph.Int(),
        },
        type: ph.ref(PowerChatSearchResult, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanRead(args.serverId, request);
          const start = performance.now();
          const limit = Math.min(Math.max(args.limit ?? 25, 1), 100);
          let from: string | undefined;
          const words: string[] = [];
          for (const token of args.query.trim().split(/\s+/)) {
            if (token.toLowerCase().startsWith("from:")) {
              from = token.slice(5);
              continue;
            }
            const word = token.replace(/[^\p{L}\p{N}_]/gu, "");
            if (word) words.push(word.toLowerCase());
          }
          if (words.length === 0 && !from) {
            return {
              messages: [],
              total: 0,
              totalCapped: false,
              tookMs: ms(start),
            };
          }
          let base = subgraph
            .index()
            .selectFrom("messages")
            .where("server_id", "=", args.serverId)
            .where("deleted", "=", false);
          if (args.channelId)
            base = base.where("channel_id", "=", args.channelId);
          if (from) base = base.where("author_name", "ilike", `${from}%`);
          if (words.length) {
            const tsquery = words.map((w) => `${w}:*`).join(" & ");
            base = base.where(
              sql<boolean>`to_tsvector('simple', content) @@ to_tsquery('simple', ${tsquery})`,
            );
          }
          const CAP = 10_000;
          const [rows, counted] = await Promise.all([
            base
              .selectAll()
              .orderBy("created_at", "desc")
              .limit(limit)
              .execute(),
            base
              .select("message_id")
              .limit(CAP + 1)
              .execute(),
          ]);
          return {
            messages: await subgraph.toDtos(rows),
            total: Math.min(counted.length, CAP),
            totalCapped: counted.length > CAP,
            tookMs: ms(start),
          };
        },
      }),

      schema.query("powerChatStats", {
        description: "How much a server holds, and how its buckets fill.",
        args: {
          serverId: ph.String({ required: true }),
          channelId: ph.String(),
        },
        type: ph.ref(PowerChatStats, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanRead(args.serverId, request);
          const start = performance.now();
          const [perChannel, sealed, reactions, recent] = await Promise.all([
            subgraph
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
            subgraph
              .index()
              .selectFrom("buckets")
              .select((eb) => eb.fn.countAll<number>().as("count"))
              .where("server_id", "=", args.serverId)
              .where("sealed", "=", true)
              .executeTakeFirst(),
            subgraph
              .index()
              .selectFrom("reactions")
              .select((eb) => eb.fn.countAll<number>().as("count"))
              .executeTakeFirst(),
            (args.channelId
              ? subgraph
                  .index()
                  .selectFrom("buckets")
                  .selectAll()
                  .where("server_id", "=", args.serverId)
                  .where("channel_id", "=", args.channelId)
                  .orderBy("sequence", "desc")
                  .limit(72)
              : subgraph
                  .index()
                  .selectFrom("buckets")
                  .selectAll()
                  .where("server_id", "=", args.serverId)
                  .orderBy("opened_at", "desc")
                  .orderBy("sequence", "desc")
                  .limit(160)
            ).execute(),
          ]);
          const channels = perChannel.map((row) => ({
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
            recentBuckets: recent.map((b) => ({
              id: b.document_id,
              channelId: b.channel_id,
              sequence: b.sequence,
              messageCount: b.message_count,
              capacity: b.capacity,
              sealed: b.sealed,
            })),
            tookMs: ms(start),
          };
        },
      }),

      schema.query("powerChatPresence", {
        description:
          "Who is online on a server, and who sits in which voice channel.",
        args: { serverId: ph.String({ required: true }) },
        type: ph.list(ph.ref(PowerChatPresenceUser, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanRead(args.serverId, request);
          return livePresence(args.serverId);
        },
      }),

      schema.mutation("powerChatEnsureServer", {
        description:
          "Every drive is one chat server. Returns the drive's server, creating it the first time, named after the drive, with the caller as its admin. Gives the drive the Power Chat icon unless it has one someone chose.",
        args: {
          driveId: ph.String({ required: true }),
          ownerId: ph.String({ required: true }),
          ownerName: ph.String({ required: true }),
          ownerColor: ph.String(),
        },
        type: ph.String({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const drive = await subgraph.assertCanWrite(args.driveId, request);
          const { read, write } = request.clients;
          const driveId = await read.resolveIdOrSlug(drive.fetchIdentifier);
          // One lock per drive, so two people opening a new drive at once
          // still get one server.
          return withLock(`drive:${driveId}`, async () => {
            const driveDoc = await read.get(driveId);
            // Every open gives the drive the app's tile, unless someone chose
            // one, and makes sure the archive for its history exists.
            await subgraph.giveIcon(request.clients, driveDoc, driveIconToSet);
            await subgraph
              .archiveDriveId(request.clients)
              .catch(() => undefined);
            const existing = await read.find({
              parentId: driveId,
              type: "powerchat/chat-server",
            });
            const first = existing.results
              .slice()
              .sort((a, b) =>
                a.header.createdAtUtcIso.localeCompare(
                  b.header.createdAtUtcIso,
                ),
              )[0];
            if (first) return first.header.id;

            const driveState = driveDoc.state as { global?: { name?: string } };
            const name =
              driveDoc.header.name || driveState.global?.name || "Chat";
            const document = await read.newDocument("powerchat/chat-server", {
              name,
            });
            const added = await write.drives.addFile(
              drive.fetchIdentifier,
              document,
            );
            await added.readable;
            const setup = await write.execute(
              added.documentId,
              "main",
              serverTemplate(name, {
                id: actorOf(request, args.ownerId),
                name: args.ownerName,
                color: args.ownerColor,
              }),
            );
            await setup.readable;
            return added.documentId;
          });
        },
      }),

      schema.mutation("powerChatJoin", {
        description: "Adds the caller to a server's members.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          userName: ph.String({ required: true }),
          avatarColor: ph.String(),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanWrite(args.serverId, request);
          const { read, write } = request.clients;
          const actor = actorOf(request, args.userId);
          const { state } = await subgraph.loadServer(read, args.serverId);
          const action = isMember(state, actor)
            ? ChatServer.actions.updateMember({
                id: actor,
                name: args.userName,
                avatarColor: args.avatarColor ?? undefined,
              })
            : ChatServer.actions.addMember({
                id: actor,
                name: args.userName,
                avatarColor: args.avatarColor ?? null,
                joinedAt: now(),
              });
          const handle = await write.execute(args.serverId, "main", [action]);
          const { job } = await handle.readable;
          const outcome = outcomesOf(job)[0];
          if (outcome && outcome.kind !== "applied") throw rejection(outcome);
          serverUpdated(args.serverId);
          return true;
        },
      }),

      schema.mutation("powerChatManage", {
        description:
          "Applies Chat Server actions (channels, roles, profile) after checking the caller's permissions. `actions` is a JSON list of { type, input }.",
        args: {
          serverId: ph.String({ required: true }),
          actorId: ph.String({ required: true }),
          actions: ph.String({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanWrite(args.serverId, request);
          const { read, write } = request.clients;
          const actor = actorOf(request, args.actorId);
          const state = await subgraph.requireMember(
            read,
            args.serverId,
            actor,
          );
          const parsed = parseManageActions(args.actions);
          const built = parsed.map(({ type, input }) => {
            const rule = MANAGE_RULES[type];
            if (!rule) throw new GraphQLError(`${type} can't be managed here.`);
            const self = rule === "self" && input.id === actor;
            if (!self) {
              const permission = rule === "self" ? "MANAGE_SERVER" : rule;
              if (!can(state, actor, permission)) {
                throw new ForbiddenError(
                  `without the ${permission} permission`,
                );
              }
            }
            assertNoEscalation(state, actor, type, input);
            const creatorName = type
              .toLowerCase()
              .replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
            const creator = (
              ChatServer.actions as unknown as Record<
                string,
                (input: unknown) => Parameters<typeof write.execute>[2][number]
              >
            )[creatorName];
            return creator(input);
          });
          const handle = await write.execute(args.serverId, "main", built);
          const { job } = await handle.readable;
          const failed = outcomesOf(job).find((o) => o.kind !== "applied");
          if (failed) throw rejection(failed);
          serverUpdated(args.serverId);
          return true;
        },
      }),

      schema.mutation("powerChatPost", {
        description:
          "Posts a message. It becomes an operation in the channel's open bucket; a full bucket is sealed and the next one opened.",
        args: {
          serverId: ph.String({ required: true }),
          channelId: ph.String({ required: true }),
          content: ph.String({ required: true }),
          authorId: ph.String({ required: true }),
          authorName: ph.String({ required: true }),
          authorColor: ph.String(),
          replyToId: ph.String(),
          id: ph.String(),
        },
        type: ph.ref(PowerChatMessage, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanRead(args.serverId, request);
          const clients = request.clients;
          const actor = actorOf(request, args.authorId);
          const { state } = await subgraph.loadServer(
            clients.read,
            args.serverId,
          );
          if (!isMember(state, actor)) {
            throw new ForbiddenError("to post on a server you haven't joined");
          }
          if (!canPostIn(state, actor, args.channelId)) {
            throw new ForbiddenError("to post in this channel");
          }
          const channel = state.channels.find((c) => c.id === args.channelId);
          const member = state.members.find((m) => m.id === actor);
          if (args.id !== null && args.id !== undefined) {
            if (!/^[\w-]{8,64}$/.test(args.id)) {
              throw new GraphQLError(
                "A message id has 8 to 64 letters, digits, - or _.",
              );
            }
            if (await subgraph.findMessage(args.id)) {
              throw new GraphQLError("A message with this id exists.");
            }
          }
          const reply = args.replyToId
            ? await subgraph.findMessageIn(args.serverId, args.replyToId)
            : undefined;
          const id = args.id ?? generateId();
          const createdAt = now();
          const authorName = member?.name ?? args.authorName;
          const authorColor = member?.avatarColor ?? args.authorColor ?? null;
          for (let attempt = 0; attempt < 3; attempt++) {
            const slot = await subgraph.reserveSlot(
              clients,
              args.serverId,
              args.channelId,
              channel?.name ?? "channel",
            );
            let outcome: Outcome | undefined;
            try {
              const handle = await clients.write.execute(
                slot.bucketId,
                "main",
                [
                  MessageBucket.actions.postMessage({
                    id,
                    authorId: actor,
                    authorName,
                    authorColor,
                    content: args.content,
                    createdAt,
                    replyToId: args.replyToId ?? undefined,
                  }),
                ],
              );
              // Return once the operation is stored: the read models may lag
              // under load, and the outcome is known as soon as the job has run.
              const receipt = await handle.written;
              let job: unknown = (receipt as { job?: unknown }).job;
              if (outcomesOf(job).length === 0) {
                job = await clients.read.getJobStatus(handle.jobId);
              }
              outcome = outcomesOf(job)[0];
            } catch (error) {
              slot.count = Math.max(0, slot.count - 1);
              throw error;
            }
            if (!outcome || outcome.kind === "applied") {
              const message: MessageDto = {
                id,
                serverId: args.serverId,
                channelId: args.channelId,
                bucketId: slot.bucketId,
                authorId: actor,
                authorName,
                authorColor,
                content: args.content.trim(),
                createdAt,
                editedAt: null,
                deleted: false,
                replyToId: args.replyToId ?? null,
                reply: reply ? replyOf(reply) : null,
                reactions: [],
              };
              remember(message);
              publish({
                kind: "MESSAGE_CREATED",
                serverId: args.serverId,
                channelId: args.channelId,
                messageId: id,
                message,
                at: createdAt,
              });
              return message;
            }
            if (/holds \d+ messages|is sealed/.test(outcome.message ?? "")) {
              // Another writer filled the bucket first: roll over and retry.
              slot.count = slot.capacity;
              continue;
            }
            // The slot was reserved for a post that didn't land: give it back.
            slot.count = Math.max(0, slot.count - 1);
            throw rejection(outcome);
          }
          throw new GraphQLError("The channel is too busy, try again.");
        },
      }),

      schema.mutation("powerChatEdit", {
        args: {
          serverId: ph.String({ required: true }),
          messageId: ph.String({ required: true }),
          content: ph.String({ required: true }),
          actorId: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatMessage, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanRead(args.serverId, request);
          const actor = actorOf(request, args.actorId);
          await subgraph.requireMember(
            request.clients.read,
            args.serverId,
            actor,
          );
          const message = await subgraph.findMessageIn(
            args.serverId,
            args.messageId,
          );
          if (message.authorId !== actor) {
            throw new ForbiddenError("to edit someone else's message");
          }
          return subgraph.applyToMessage(
            request.clients,
            message,
            MessageBucket.actions.editMessage({
              id: message.id,
              content: args.content,
              editedAt: now(),
            }),
            "MESSAGE_UPDATED",
          );
        },
      }),

      schema.mutation("powerChatDelete", {
        args: {
          serverId: ph.String({ required: true }),
          messageId: ph.String({ required: true }),
          actorId: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatMessage, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanRead(args.serverId, request);
          const actor = actorOf(request, args.actorId);
          const state = await subgraph.requireMember(
            request.clients.read,
            args.serverId,
            actor,
          );
          const message = await subgraph.findMessageIn(
            args.serverId,
            args.messageId,
          );
          if (
            message.authorId !== actor &&
            !can(state, actor, "MANAGE_MESSAGES")
          ) {
            throw new ForbiddenError("to delete someone else's message");
          }
          return subgraph.applyToMessage(
            request.clients,
            message,
            MessageBucket.actions.deleteMessage({
              id: message.id,
              deletedAt: now(),
            }),
            "MESSAGE_DELETED",
          );
        },
      }),

      schema.mutation("powerChatReact", {
        args: {
          serverId: ph.String({ required: true }),
          messageId: ph.String({ required: true }),
          emoji: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          add: ph.Boolean({ required: true }),
        },
        type: ph.ref(PowerChatMessage, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanRead(args.serverId, request);
          const actor = actorOf(request, args.userId);
          await subgraph.requireMember(
            request.clients.read,
            args.serverId,
            actor,
            "ADD_REACTIONS",
          );
          const message = await subgraph.findMessageIn(
            args.serverId,
            args.messageId,
          );
          const input = {
            messageId: message.id,
            emoji: args.emoji,
            userId: actor,
          };
          return subgraph.applyToMessage(
            request.clients,
            message,
            args.add
              ? MessageBucket.actions.addReaction(input)
              : MessageBucket.actions.removeReaction(input),
            "MESSAGE_UPDATED",
          );
        },
      }),

      schema.mutation("powerChatTyping", {
        description:
          "Tells the channel the caller is typing. Nothing is stored.",
        args: {
          serverId: ph.String({ required: true }),
          channelId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          userName: ph.String({ required: true }),
        },
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanRead(args.serverId, request);
          publish({
            kind: "TYPING",
            serverId: args.serverId,
            channelId: args.channelId,
            user: {
              userId: actorOf(request, args.userId),
              userName: args.userName,
              avatarColor: null,
              voiceChannelId: null,
              muted: false,
              lastSeen: now(),
            },
            at: now(),
          });
          return true;
        },
      }),

      schema.mutation("powerChatHeartbeat", {
        description:
          "Keeps the caller online and in a voice channel. Nothing is stored; presence expires after 45 seconds.",
        args: {
          serverId: ph.String({ required: true }),
          userId: ph.String({ required: true }),
          userName: ph.String({ required: true }),
          avatarColor: ph.String(),
          voiceChannelId: ph.String(),
          muted: ph.Boolean(),
          leaving: ph.Boolean(),
        },
        type: ph.list(ph.ref(PowerChatPresenceUser, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanRead(args.serverId, request);
          const users = presenceOf(args.serverId);
          const userId = actorOf(request, args.userId);
          const before = users.get(userId);
          if (args.leaving) {
            users.delete(userId);
          } else {
            users.set(userId, {
              userId,
              userName: args.userName,
              avatarColor: args.avatarColor ?? null,
              voiceChannelId: args.voiceChannelId ?? null,
              muted: args.muted ?? false,
              lastSeen: now(),
            });
          }
          const after = users.get(userId);
          if (
            !before ||
            !after ||
            before.voiceChannelId !== after.voiceChannelId ||
            before.muted !== after.muted ||
            before.userName !== after.userName
          ) {
            publish({
              kind: "PRESENCE",
              serverId: args.serverId,
              user: after ?? { ...before, voiceChannelId: null, lastSeen: "" },
              at: now(),
            });
          }
          return livePresence(args.serverId);
        },
      }),

      schema.mutation("powerChatSeed", {
        description:
          "Writes `count` messages of synthetic history into sealed buckets, older than anything in each channel. For the scale demo.",
        args: {
          serverId: ph.String({ required: true }),
          count: ph.Int({ required: true }),
          actorId: ph.String({ required: true }),
        },
        type: ph.ref(PowerChatSeedResult, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          await subgraph.assertCanWrite(args.serverId, request);
          const start = performance.now();
          const clients = request.clients;
          const actor = actorOf(request, args.actorId);
          const { state } = await subgraph.loadServer(
            clients.read,
            args.serverId,
          );
          if (!can(state, actor, "MANAGE_SERVER")) {
            throw new ForbiddenError("to seed history without MANAGE_SERVER");
          }
          await subgraph.ensureCast(clients, args.serverId, state);
          const channels = state.channels.filter((c) => c.kind !== "VOICE");
          if (channels.length === 0) {
            return { written: 0, buckets: 0, tookMs: ms(start) };
          }
          const total = Math.min(Math.max(args.count, 0), MAX_SEED_PER_CALL);
          // Seed the template's channels only, so channels people add stay
          // theirs; a server without them gets every text channel seeded.
          const known = channels.map((c) => SEED_WEIGHTS[c.name] ?? 0);
          const weights = known.some((w) => w > 0)
            ? known
            : channels.map(() => 1);
          const weightSum = weights.reduce((a, b) => a + b, 0);
          const plan = channels.map((channel, i) => ({
            channel,
            count: Math.floor((total * weights[i]) / weightSum),
          }));
          // Rounding leftovers go to the busiest channel, never to one
          // that gets no history.
          const leftover = total - plan.reduce((sum, p) => sum + p.count, 0);
          const busiest = weights.indexOf(Math.max(...weights));
          plan[busiest].count += leftover;
          let buckets = 0;
          const jobs: Array<() => Promise<void>> = [];
          for (const { channel, count } of plan) {
            if (count <= 0) continue;
            const floor = await subgraph.channelFloor(channel.id);
            const messages = generateMessages(
              channel.name,
              count,
              floor.minMs - 60_000,
              generateId,
            );
            const chunks: (typeof messages)[] = [];
            for (let end = messages.length; end > 0; end -= BUCKET_CAPACITY) {
              chunks.push(
                messages.slice(Math.max(0, end - BUCKET_CAPACITY), end),
              );
            }
            let sequence = floor.minSequence;
            for (const chunk of chunks) {
              sequence -= 1;
              const seq = sequence;
              buckets += 1;
              jobs.push(() =>
                subgraph.writeSealedBucket(
                  clients,
                  args.serverId,
                  channel,
                  seq,
                  chunk,
                ),
              );
            }
            cache().floors.set(channel.id, {
              minMs: Date.parse(messages[0].createdAt),
              minSequence: sequence,
            });
          }
          await runPool(jobs, 2);
          return { written: total, buckets, tookMs: ms(start) };
        },
      }),

      schema.subscription("powerChatEvents", {
        description:
          "Live events of one server: messages created, edited and deleted, reactions, typing and presence.",
        args: { serverId: ph.String({ required: true }) },
        type: ph.ref(PowerChatEvent, { required: true }),
        subscribe: async ({ args, request, subgraph }) => {
          await subgraph.assertCanRead(args.serverId, request);
          return wrapEvents(subscribe(args.serverId));
        },
      }),
    ];
  }

  // ── seeding ─────────────────────────────────────────────────────────────

  async ensureCast(clients: Clients, serverId: string, state: ServerState) {
    const roleIds = new Set(state.roles.map((r) => r.id));
    const missing = CAST.filter((c) => !isMember(state, c.id));
    if (missing.length === 0) return;
    const at = now();
    const handle = await clients.write.execute(
      serverId,
      "main",
      missing.map((c) =>
        ChatServer.actions.addMember({
          id: c.id,
          name: c.name,
          avatarColor: c.color,
          roleIds: c.roleIds.filter((id) => roleIds.has(id)),
          joinedAt: at,
        }),
      ),
    );
    await handle.readable;
    serverUpdated(serverId);
  }

  /** The oldest message time and lowest bucket sequence of a channel. */
  async channelFloor(
    channelId: string,
  ): Promise<{ minMs: number; minSequence: number }> {
    const known = cache().floors.get(channelId);
    if (known) return known;
    const [oldest, lowest] = await Promise.all([
      this.index()
        .selectFrom("messages")
        .select("created_at")
        .where("channel_id", "=", channelId)
        .orderBy("created_at", "asc")
        .limit(1)
        .executeTakeFirst(),
      this.index()
        .selectFrom("buckets")
        .select("sequence")
        .where("channel_id", "=", channelId)
        .orderBy("sequence", "asc")
        .limit(1)
        .executeTakeFirst(),
    ]);
    return {
      minMs: oldest ? Date.parse(oldest.created_at) : Date.now(),
      minSequence: Math.min(lowest?.sequence ?? 0, 0),
    };
  }

  async writeSealedBucket(
    clients: Clients,
    serverId: string,
    channel: { id: string; name: string },
    sequence: number,
    messages: ReturnType<typeof generateMessages>,
  ): Promise<void> {
    const bucketId = await this.createBucket(
      clients,
      serverId,
      channel.id,
      channel.name,
      sequence,
    );
    const { actions } = MessageBucket;
    // The reactor orders a job's actions by the time each action was created,
    // so the bucket's opening action must be created before its posts.
    const open = actions.initBucket({
      serverId,
      channelId: channel.id,
      sequence,
      capacity: BUCKET_CAPACITY,
      openedAt: messages[0]?.createdAt ?? now(),
    });
    const list: BucketAction[] = [open];
    for (const m of messages) {
      list.push(
        actions.postMessage({
          id: m.id,
          authorId: m.authorId,
          authorName: m.authorName,
          authorColor: m.authorColor,
          content: m.content,
          createdAt: m.createdAt,
          replyToId: m.replyToId ?? undefined,
        }),
      );
      for (const r of m.reactions) {
        list.push(
          actions.addReaction({
            messageId: m.id,
            emoji: r.emoji,
            userId: r.userId,
          }),
        );
      }
    }
    list.push(
      actions.sealBucket({ sealedAt: messages.at(-1)?.createdAt ?? now() }),
    );
    const handle = await clients.write.execute(bucketId, "main", list);
    // Wait until the read models hold the bucket: without this backpressure
    // a long seed outruns indexing and the backlog grows in memory.
    await handle.readable;
  }
}

const SEED_WEIGHTS: Record<string, number> = {
  general: 9,
  "reactor-dev": 6,
  random: 5,
  design: 3,
  announcements: 0.5,
};

const MANAGE_RULES: Record<string, Permission | "self"> = {
  SET_SERVER_PROFILE: "MANAGE_SERVER",
  ADD_CATEGORY: "MANAGE_CHANNELS",
  RENAME_CATEGORY: "MANAGE_CHANNELS",
  REMOVE_CATEGORY: "MANAGE_CHANNELS",
  ADD_CHANNEL: "MANAGE_CHANNELS",
  UPDATE_CHANNEL: "MANAGE_CHANNELS",
  REMOVE_CHANNEL: "MANAGE_CHANNELS",
  ADD_ROLE: "MANAGE_ROLES",
  UPDATE_ROLE: "MANAGE_ROLES",
  REMOVE_ROLE: "MANAGE_ROLES",
  ASSIGN_ROLE: "MANAGE_ROLES",
  UNASSIGN_ROLE: "MANAGE_ROLES",
  UPDATE_MEMBER: "self",
  REMOVE_MEMBER: "self",
};

/**
 * Wraps each bus event as `{ powerChatEvents: event }`, as GraphQL expects.
 * `return` reaches the bus at once, even before the first event, so a client
 * that leaves early never leaves a listener behind.
 */
function wrapEvents(events: AsyncIterableIterator<ChatEvent>) {
  const iterator = {
    async next(): Promise<IteratorResult<{ powerChatEvents: never }>> {
      const result = await events.next();
      if (result.done) return { value: undefined, done: true };
      return { value: { powerChatEvents: result.value as never }, done: false };
    },
    async return(): Promise<IteratorResult<{ powerChatEvents: never }>> {
      await events.return?.();
      return { value: undefined, done: true };
    },
    [Symbol.asyncIterator]() {
      return iterator;
    },
  };
  return iterator;
}

/** Parses the `actions` argument of powerChatManage, or says what's wrong with it. */
function parseManageActions(
  raw: string,
): Array<{ type: string; input: Record<string, unknown> }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new GraphQLError("`actions` must be JSON.");
  }
  if (
    !Array.isArray(parsed) ||
    !parsed.every(
      (a: unknown) =>
        typeof a === "object" &&
        a !== null &&
        typeof (a as { type?: unknown }).type === "string" &&
        typeof (a as { input?: unknown }).input === "object" &&
        (a as { input?: unknown }).input !== null,
    )
  ) {
    throw new GraphQLError("`actions` must be a list of { type, input }.");
  }
  return parsed as Array<{ type: string; input: Record<string, unknown> }>;
}

/**
 * Role changes can't hand out more than the actor holds: granting, assigning,
 * changing or removing a role needs every permission that role carries.
 */
function assertNoEscalation(
  state: ServerState,
  actor: string,
  type: string,
  input: Record<string, unknown>,
): void {
  const needs: Permission[] = [];
  if (
    (type === "ADD_ROLE" || type === "UPDATE_ROLE") &&
    Array.isArray(input.permissions)
  ) {
    needs.push(...(input.permissions as Permission[]));
  }
  const roleId =
    type === "ASSIGN_ROLE" || type === "UNASSIGN_ROLE"
      ? input.roleId
      : type === "UPDATE_ROLE" || type === "REMOVE_ROLE"
        ? input.id
        : undefined;
  if (typeof roleId === "string") {
    const role = state.roles.find((r) => r.id === roleId);
    if (role) needs.push(...role.permissions);
  }
  for (const permission of needs) {
    if (!can(state, actor, permission)) {
      throw new ForbiddenError(
        `to hand out ${permission}, which you don't hold`,
      );
    }
  }
}

/** Tells open clients to read the server document again. */
function serverUpdated(serverId: string): void {
  publish({ kind: "SERVER_UPDATED", serverId, at: now() });
}

function replyOf(message: MessageDto): ReplyDto {
  return {
    id: message.id,
    authorId: message.authorId,
    authorName: message.authorName,
    authorColor: message.authorColor,
    content: message.content.slice(0, 200),
    deleted: message.deleted,
  };
}

function presenceOf(serverId: string): Map<string, Presence> {
  const all = cache().presence;
  let users = all.get(serverId);
  if (!users) {
    users = new Map();
    all.set(serverId, users);
  }
  return users;
}

function livePresence(serverId: string): Presence[] {
  const users = presenceOf(serverId);
  const cutoff = Date.now() - PRESENCE_TTL_MS;
  for (const [id, user] of users) {
    if (Date.parse(user.lastSeen) < cutoff) users.delete(id);
  }
  return [...users.values()];
}

async function runPool(
  jobs: Array<() => Promise<void>>,
  size: number,
): Promise<void> {
  let next = 0;
  const workers = Array.from(
    { length: Math.min(size, jobs.length) },
    async () => {
      while (next < jobs.length) {
        const job = jobs[next++];
        await job();
      }
    },
  );
  await Promise.all(workers);
}
