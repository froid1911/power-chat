/**
 * Taking a message that somebody writes in the app. {@link Posting.post} checks
 * who writes it and where, stores it, and at its end tells whoever is to hear
 * of it: people, bots and outgoing webhooks. What bots and webhooks write
 * comes another way; see hosting/.
 */
import { type Context, ForbiddenError } from "@powerhousedao/reactor-api";
import { generateId } from "document-model";
import { GraphQLError } from "graphql";
import { isCallNote } from "../../../editors/power-chat/lib/call-note.js";
import type { Access } from "../access/access.js";
import type { Callers } from "../access/callers.js";
import { AttachmentInputError, parseAttachments } from "../attachments.js";
import { isBotMessageId } from "../bots/index.js";
import { now } from "../core/time.js";
import type { Names } from "../members/names.js";
import type { Telling } from "../notices/telling.js";
import { canPostIn, isMember } from "../permissions.js";
import type { Servers } from "../places/servers.js";
import type { Finding } from "./finding.js";
import type { ReadingAlong } from "../service-bots/reading.js";
import type { Hearing } from "../spoken/hearing.js";
import type { Said } from "../spoken/todo.js";
import { isHookMessageId } from "../webhook-author.js";
import { takeRoom } from "./allowance.js";
import { replyOf } from "./quoting.js";
import { assertFits, type MessageStore } from "./storing.js";

/** What {@link Posting} needs of the rest of the chat. */
export type PostingDeps = {
  readonly callers: Pick<Callers, "actor" | "vouched">;
  readonly servers: Pick<Servers, "loadServer">;
  readonly finding: Pick<Finding, "findMessage" | "findMessageIn">;
  readonly access: Pick<Access, "assertCanUseServer" | "assertNotBlocked">;
  readonly names: Pick<Names, "shownAs">;
  readonly messages: Pick<MessageStore, "storeMessage">;
  readonly telling: Pick<Telling, "notifyOf">;
  readonly hearing: () => Pick<Hearing, "note">;
  /** The services that read along. */
  readonly reading: () => Pick<ReadingAlong, "heard">;
};

/** Takes what people write. */
export class Posting {
  constructor(private readonly deps: PostingDeps) {}

  /** Takes a message, stores it, and tells whoever is to hear of it. */
  async post(
    request: Context,
    args: {
      serverId: string;
      channelId: string;
      content: string;
      authorId: string;
      authorName: string;
      authorColor?: string | null | undefined;
      replyToId?: string | null | undefined;
      id?: string | null | undefined;
      attachments?: string | null | undefined;
    },
  ) {
    await this.deps.access.assertCanUseServer(
      args.serverId,
      request,
      this.deps.callers.actor(request, args.authorId),
      "ANY",
    );
    const clients = request.clients;
    const actor = this.deps.callers.actor(request, args.authorId);
    const place = await this.deps.servers.loadServer(
      clients.read,
      args.serverId,
    );
    const { state, conversation } = place;
    if (!isMember(state, actor)) {
      throw new ForbiddenError("to post on a server you haven't joined");
    }
    if (!canPostIn(state, actor, args.channelId)) {
      throw new ForbiddenError("to post in this channel");
    }
    await this.deps.access.assertNotBlocked(conversation, actor);
    const channel = state.channels.find((c) => c.id === args.channelId);
    const member = state.members.find((m) => m.id === actor);
    if (args.id !== null && args.id !== undefined) {
      if (!/^[\w-]{8,64}$/.test(args.id)) {
        throw new GraphQLError(
          "A message id has 8 to 64 letters, digits, - or _.",
        );
      }
      if (isCallNote(args.id)) {
        throw new GraphQLError("Only a call can have such an id.");
      }
      if (isBotMessageId(args.id) || isHookMessageId(args.id)) {
        throw new GraphQLError("Only a bot can write with such an id.");
      }
      const known = await this.deps.finding.findMessage(args.id);
      // Sent again because the answer got lost: it arrived before.
      if (
        known &&
        known.authorId === actor &&
        known.serverId === args.serverId &&
        known.channelId === args.channelId
      ) {
        return known;
      }
      if (known) throw new GraphQLError("A message with this id exists.");
    }
    const reply = args.replyToId
      ? await this.deps.finding.findMessageIn(args.serverId, args.replyToId)
      : undefined;
    // A reply quotes its message, so it stays in that message's
    // channel: a private channel's text never shows up elsewhere.
    if (reply && reply.channelId !== args.channelId) {
      throw new GraphQLError(
        "You can only reply to a message in the same channel.",
        { extensions: { code: "REPLY_IN_OTHER_CHANNEL" } },
      );
    }
    let files: ReturnType<typeof parseAttachments>;
    try {
      files = parseAttachments(args.attachments);
    } catch (error) {
      if (error instanceof AttachmentInputError) {
        throw new GraphQLError(error.message, {
          extensions: { code: "INVALID_ATTACHMENT" },
        });
      }
      throw error;
    }
    const id = args.id ?? generateId();
    const shown = member
      ? null
      : await this.deps.names.shownAs(request, args.serverId, actor, {
          name: args.authorName,
        });
    const authorName = member?.name ?? shown?.name ?? args.authorName;
    const authorColor = member?.avatarColor ?? args.authorColor ?? null;
    assertFits(args.content, files.length > 0, ", or files");
    takeRoom("posts", actor);
    // Before it is stored, so that nobody it is for can miss it from then on.
    const said: Said = {
      message: {
        ...{ id, serverId: args.serverId, channelId: args.channelId },
        ...{ bucketId: "", authorId: actor, authorName, deleted: false },
        content: args.content.trim(),
        createdAt: now(),
        replyToId: reply?.id ?? null,
        reply: reply ? replyOf(reply) : null,
        attachments: files.map(({ file: ref, ...file }) => ({ ...file, ref })),
      },
      state,
      conversation,
      proved: this.deps.callers.vouched(request),
    };
    const heard = await this.deps.hearing().note(said);
    const read = await this.deps.reading().heard(said, heard?.to ?? []);
    const { message, posted } = await this.deps.messages.storeMessage(
      clients,
      {
        id,
        serverId: args.serverId,
        channelId: args.channelId,
        channelName: channel?.name ?? "channel",
        authorId: actor,
        authorName,
        authorColor,
        content: args.content,
        reply,
        files,
        // One with an id of the app's own may have been sent twice.
        mayBeThere: !!args.id,
        into: heard?.into,
      },
      conversation,
    );
    if (posted) this.deps.telling.notifyOf(message, place);
    heard?.stored(message);
    read();
    return message;
  }
}
