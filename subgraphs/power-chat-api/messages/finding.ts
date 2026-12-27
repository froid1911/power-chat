/**
 * Finding messages by their ids, in the index and in what was written just
 * now, and putting them into the shape that the app gets.
 */
import { GraphQLError } from "graphql";
import { attachmentsOf } from "../attachments.js";
import { cache, channelKey } from "../core/cache.js";
import type { Tables } from "../core/tables.js";
import type { MessageDto, MessageRow, ReplyDto } from "../core/types.js";
import { quoted, replyOf } from "./quoting.js";

/** What {@link Finding} needs of the rest of the chat. */
export type FindingDeps = {
  readonly tables: Pick<Tables, "index">;
};

/** Finds messages. */
export class Finding {
  constructor(private readonly deps: FindingDeps) {}

  async toDtos(rows: MessageRow[]): Promise<MessageDto[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.message_id);
    const replyIds = [
      ...new Set(
        rows.map((r) => r.reply_to_id).filter((id): id is string => !!id),
      ),
    ];
    const [reactionRows, replyRows] = await Promise.all([
      this.deps.tables
        .index()
        .selectFrom("reactions")
        .select(["message_id", "emoji", "user_id"])
        .where("message_id", "in", ids)
        .execute(),
      replyIds.length
        ? this.deps.tables
            .index()
            .selectFrom("messages")
            .select([
              "message_id",
              "server_id",
              "channel_id",
              "author_id",
              "author_name",
              "author_color",
              "content",
              "deleted",
              "attachments",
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
    const replyChannels = new Map<string, string>();
    for (const r of replyRows) {
      replyChannels.set(r.message_id, channelKey(r.server_id, r.channel_id));
      replies.set(r.message_id, {
        id: r.message_id,
        authorId: r.author_id,
        authorName: r.author_name,
        authorColor: r.author_color,
        content: quoted(r.content),
        deleted: r.deleted,
        attachmentCount: attachmentsOf(r.attachments).length,
      });
    }
    for (const id of replyIds) {
      const recent = cache().recent.get(id);
      if (!replies.has(id) && recent) {
        replyChannels.set(id, channelKey(recent.serverId, recent.channelId));
        replies.set(id, replyOf(recent));
      }
    }
    // Quote only from the same channel, so no reply carries a private
    // channel's text into another one.
    const quote = (row: MessageRow) =>
      row.reply_to_id &&
      replyChannels.get(row.reply_to_id) ===
        channelKey(row.server_id, row.channel_id)
        ? (replies.get(row.reply_to_id) ?? null)
        : null;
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
      reply: quote(row),
      attachments: row.deleted ? [] : attachmentsOf(row.attachments),
      reactions: [
        ...(
          reactions.get(row.message_id) ?? new Map<string, string[]>()
        ).entries(),
      ].map(([emoji, userIds]) => ({ emoji, count: userIds.length, userIds })),
    }));
  }

  async channelTotal(serverId: string, channelId: string): Promise<number> {
    const row = await this.deps.tables
      .index()
      .selectFrom("buckets")
      .select((eb) => eb.fn.sum<number>("message_count").as("total"))
      .where("server_id", "=", serverId)
      .where("channel_id", "=", channelId)
      .executeTakeFirst();
    return Number(row?.total ?? 0);
  }

  async findMessage(messageId: string): Promise<MessageDto | undefined> {
    return (await this.findMessages([messageId]))[0];
  }

  /** The messages with these ids, in their order; missing ones are left out. */
  async findMessages(messageIds: string[]): Promise<MessageDto[]> {
    const { recent } = cache();
    const found = new Map<string, MessageDto>();
    for (const id of messageIds) {
      const message = recent.get(id);
      if (!message) continue;
      // It quotes what it answers as that was then. Changed or deleted since,
      // that is here too, for longer than the answer to it.
      const answered = message.reply && recent.get(message.reply.id);
      const reply = answered ? replyOf(answered) : message.reply;
      found.set(id, { ...message, reply });
    }
    const others = messageIds.filter((id) => !found.has(id));
    if (others.length > 0) {
      const rows = await this.deps.tables
        .index()
        .selectFrom("messages")
        .selectAll()
        .where("message_id", "in", others)
        .execute();
      for (const dto of await this.toDtos(rows)) found.set(dto.id, dto);
    }
    return messageIds.flatMap((id) => found.get(id) ?? []);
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

  /**
   * The messages with these ids as they are now. The index may lag behind
   * what was changed here a moment ago, and what is remembered here knows
   * nothing of a change made in the document itself: so both are asked, and
   * a message that is deleted in one of them is deleted.
   */
  async messagesNow(messageIds: string[]): Promise<MessageDto[]> {
    if (messageIds.length === 0) return [];
    const rows = await this.deps.tables
      .index()
      .selectFrom("messages")
      .selectAll()
      .where("message_id", "in", messageIds)
      .execute();
    const listed = new Map((await this.toDtos(rows)).map((m) => [m.id, m]));
    return messageIds.flatMap((id) => {
      const known = cache().recent.get(id);
      const row = listed.get(id);
      if (!known || !row) return known ?? row ?? [];
      if (known.deleted || row.deleted) return { ...row, deleted: true };
      return (row.editedAt ?? "") > (known.editedAt ?? "") ? row : known;
    });
  }
}
