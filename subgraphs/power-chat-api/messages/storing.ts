/**
 * Writing messages down. Whatever writes a message, a person, a bot, a webhook
 * or a call, comes through {@link MessageStore.storeMessage}.
 */
import { GraphQLError } from "graphql";
import { MessageBucket } from "../../../document-models/message-bucket/index.js";
import { MAX_MESSAGE_LENGTH } from "../../../document-models/message-bucket/v1/modules/messages.js";
import { isDeletedError } from "../archive.js";
import { type parseAttachments, plainName } from "../attachments.js";
import { type ChatEvent, publish } from "../bus.js";
import type { ConversationState } from "../conversations.js";
import { cache, channelKey, remember } from "../core/cache.js";
import {
  isGone,
  once,
  type Outcome,
  outcomesOf,
  rejection,
} from "../core/documents.js";
import type { Tables } from "../core/tables.js";
import { now } from "../core/time.js";
import type {
  Changing,
  Clients,
  MessageDto,
  OpenBucket,
  Reads,
  ReplyDto,
  Storing,
} from "../core/types.js";
import type { Into } from "../write-requests.js";
import type { Buckets } from "./buckets.js";
import { quoted, replyOf } from "./quoting.js";

/** What {@link MessageStore} needs of the rest of the chat. */
export type MessageStoreDeps = {
  readonly tables: Pick<Tables, "catchingUp">;
  readonly buckets: Pick<Buckets, "reserveSlot">;
};

/**
 * Refuses a text that the bucket would refuse, with the same words and code.
 * There it is too late: a refused operation is stored all the same, with all
 * its text.
 */
export function assertFits(content: string, hasFiles: boolean, or = ""): void {
  const { length } = content.trim();
  if (length <= MAX_MESSAGE_LENGTH && (length > 0 || hasFiles)) return;
  throw rejection({
    kind: "rejected",
    message: `A message has 1 to ${MAX_MESSAGE_LENGTH} characters${or}.`,
  });
}

/**
 * Refuses to quote a message of another chat or channel, whoever writes: a
 * private channel's text never shows up elsewhere. A GraphQLError, as it says
 * for sure that nothing was stored (see write-requests.ts).
 */
export function assertQuotesHere(
  reply: Pick<MessageDto, "serverId" | "channelId"> | undefined,
  { serverId, channelId }: { serverId: string; channelId: string },
): void {
  if (!reply) return;
  if (reply.serverId === serverId && reply.channelId === channelId) return;
  throw new GraphQLError(
    "You can only reply to a message in the same channel.",
    { extensions: { code: "REPLY_IN_OTHER_CHANNEL" } },
  );
}

/** Stores messages, and changes stored ones. */
export class MessageStore {
  /** When the newest message of each channel was written. */
  private readonly newest = new Map<string, number>();

  constructor(private readonly deps: MessageStoreDeps) {}

  /**
   * The time a message gets: after every other of its channel. How far someone
   * has read is one time, so two with the same couldn't be told apart, and one
   * that was overtaken would count as read.
   */
  private timeAfterLast(channel: string): string {
    const last = this.newest.get(channel) ?? -Infinity;
    const at = Math.max(Date.now(), last + 1);
    this.newest.set(channel, at);
    return new Date(at).toISOString();
  }

  /**
   * Writes a message into its channel's open bucket and tells everyone who is
   * looking. `posted` is false for one that was there already.
   */
  async storeMessage(
    clients: Storing,
    given: {
      id: string;
      serverId: string;
      channelId: string;
      channelName: string;
      authorId: string;
      authorName: string;
      authorColor: string | null;
      content: string;
      reply?: MessageDto;
      files?: ReturnType<typeof parseAttachments>;
      mayBeThere?: boolean;
      /** Where an earlier try may have written it, and notes where this does. */
      into?: Into;
    },
    conversation: ConversationState | null,
  ): Promise<{ message: MessageDto; posted: boolean }> {
    const { id, serverId, channelId, authorId, reply } = given;
    const { into } = given;
    const { authorName, authorColor, content, files = [] } = given;
    assertFits(content, files.length > 0, ", or files");
    assertQuotesHere(reply, given);
    const before = await this.triedBefore(clients.read, given);
    if (before?.message?.authorId === authorId) {
      return { message: before.message, posted: false };
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const again = attempt === 0 ? before?.room : undefined;
      const slot =
        again ??
        (await this.deps.buckets.reserveSlot(
          clients,
          serverId,
          channelId,
          given.channelName,
        ));
      if (into && !again) {
        try {
          await into.note(slot.bucketId);
        } catch (error) {
          slot.count = Math.max(0, slot.count - 1);
          throw error;
        }
      }
      // Only now: finding the room may take seconds, and who reads the channel
      // meanwhile hasn't seen this one.
      const createdAt = this.timeAfterLast(channelKey(serverId, channelId));
      let outcome: Outcome | undefined;
      try {
        const handle = await clients.write.execute(slot.bucketId, "main", [
          MessageBucket.actions.postMessage({
            id,
            authorId,
            authorName,
            authorColor,
            content,
            createdAt,
            replyToId: reply?.id,
            ...(files.length > 0 ? { attachments: files } : {}),
          }),
        ]);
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
        if (!isDeletedError(error)) throw error;
        // Deleted meanwhile: see where messages go now, if anywhere.
        cache().open.delete(channelKey(serverId, channelId));
        cache().archived?.delete(slot.bucketId);
        continue;
      }
      if (!outcome || outcome.kind === "applied") {
        const message: MessageDto = {
          id,
          serverId,
          channelId,
          bucketId: slot.bucketId,
          authorId,
          authorName,
          authorColor,
          content: content.trim(),
          createdAt,
          editedAt: null,
          deleted: false,
          replyToId: reply?.id ?? null,
          reply: reply ? replyOf(reply) : null,
          reactions: [],
          attachments: files.map((f) => ({
            id: f.id,
            ref: f.file,
            fileName: f.fileName,
            mimeType: f.mimeType,
            sizeBytes: f.sizeBytes,
            width: f.width ?? null,
            height: f.height ?? null,
          })),
        };
        remember(message);
        this.deps.tables.catchingUp.stored({
          id,
          channelId,
          people: conversation?.participants.map((p) => p.id) ?? null,
          ...(outcome?.index === undefined
            ? {}
            : { at: { documentId: slot.bucketId, position: outcome.index } }),
        });
        publish({
          kind: "MESSAGE_CREATED",
          serverId,
          channelId,
          messageId: id,
          message,
          at: createdAt,
        });
        return { message, posted: true };
      }
      if (/holds \d+ messages|is sealed/.test(outcome.message ?? "")) {
        // Another writer filled the bucket first: roll over and retry.
        slot.count = slot.capacity;
        continue;
      }
      // The slot was reserved for a post that didn't land: give it back.
      slot.count = Math.max(0, slot.count - 1);
      // Sent twice at once, say by two tabs: the other one landed.
      const twin =
        given.mayBeThere || into
          ? await this.messageFromBucket(clients.read, slot.bucketId, id)
          : undefined;
      if (twin?.authorId === authorId) return { message: twin, posted: false };
      throw rejection(outcome);
    }
    throw new GraphQLError("The channel is too busy, try again.");
  }

  /**
   * The bucket that an earlier try was for: with the message, if it got there,
   * or else the room there is left. That try may still be on its way, and only
   * the same bucket takes the message once. One that is full or sealed doesn't
   * take it any more, so then the message can go to another.
   */
  private async triedBefore(
    read: Reads,
    {
      id,
      serverId,
      channelId,
      into,
    }: { id: string; serverId: string; channelId: string; into?: Into },
  ): Promise<{ message?: MessageDto; room?: OpenBucket } | null> {
    const bucketId = into?.bucketId;
    if (!bucketId) return null;
    // Read once: it may arrive between two looks, and fill the bucket.
    const look = once(read);
    try {
      const message = await this.messageFromBucket(look, bucketId, id);
      if (message) return { message };
      const doc = await look.get(bucketId);
      if (!MessageBucket.utils.isDocumentOfType(doc)) return null;
      const { sealed, messages, capacity, sequence } = doc.state.global;
      if (sealed || messages.length >= capacity) return null;
      const open = cache().open.get(channelKey(serverId, channelId));
      if (open?.bucketId === bucketId) {
        open.count += 1;
        return { room: open };
      }
      const count = messages.length + 1;
      return { room: { bucketId, sequence: sequence ?? 0, count, capacity } };
    } catch (error) {
      if (isGone(error)) return null;
      throw error;
    }
  }

  /** Reads a message back from its bucket, the source of truth. */
  async messageFromBucket(
    read: Reads,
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
      if (
        recent?.serverId === state.serverId &&
        recent.channelId === state.channelId
      ) {
        reply = replyOf(recent);
      } else if (sibling) {
        reply = {
          id: sibling.id,
          authorId: sibling.authorId,
          authorName: sibling.authorName,
          authorColor: sibling.authorColor ?? null,
          content: quoted(sibling.content),
          deleted: sibling.deleted,
          attachmentCount: sibling.attachments?.length ?? 0,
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
      attachments: m.deleted
        ? []
        : (m.attachments ?? []).map((a) => ({
            id: a.id,
            ref: a.file,
            fileName: plainName(a.fileName),
            mimeType: a.mimeType,
            sizeBytes: a.sizeBytes,
            width: a.width ?? null,
            height: a.height ?? null,
          })),
    };
  }

  async applyToMessage(
    clients: Changing,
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
    const stored = await this.messageFromBucket(
      clients.read,
      message.bucketId,
      message.id,
    );
    // The bucket can't quote an original that lies in an earlier one.
    const updated = stored
      ? { ...stored, reply: stored.reply ?? message.reply }
      : message;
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
}
