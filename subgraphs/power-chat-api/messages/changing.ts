/** Editing a message, deleting it, and reacting to it. */
import { type Context, ForbiddenError } from "@powerhousedao/reactor-api";
import { GraphQLError } from "graphql";
import { MessageBucket } from "../../../document-models/message-bucket/index.js";
import { isCallNote } from "../../../editors/power-chat/lib/call-note.js";
import type { Access } from "../access/access.js";
import type { Callers } from "../access/callers.js";
import type { Bots } from "../bots/index.js";
import { once } from "../core/documents.js";
import { now } from "../core/time.js";
import type { LinkPreviews } from "../links/link-previews.js";
import { atLeast, can, channelLevel } from "../permissions.js";
import type { Servers } from "../places/servers.js";
import { isEmoji } from "../voice.js";
import { takeRoom } from "./allowance.js";
import type { Finding } from "./finding.js";
import type { Pinning } from "./pinning.js";
import { assertFits, type MessageStore } from "./storing.js";

/** What {@link MessageChanges} needs of the rest of the chat. */
export type MessageChangesDeps = {
  readonly callers: Pick<Callers, "actor">;
  readonly servers: Pick<Servers, "loadServer">;
  readonly finding: Pick<Finding, "findMessageIn">;
  readonly access: Pick<
    Access,
    | "assertCanReadChannel"
    | "assertCanUseServer"
    | "assertNotBlocked"
    | "requireMember"
  >;
  readonly messages: Pick<MessageStore, "applyToMessage">;
  readonly links: Pick<LinkPreviews, "forgetPreviewsOf">;
  readonly pinning: Pick<Pinning, "pins">;
  readonly bots: () => Pick<Bots, "messageGone">;
};

/** Changes messages that are there. */
export class MessageChanges {
  constructor(private readonly deps: MessageChangesDeps) {}

  /** Writes the caller's own message anew. */
  async edit(
    request: Context,
    args: {
      serverId: string;
      messageId: string;
      content: string;
      actorId: string;
    },
  ) {
    const read = once(request.clients.read);
    await this.deps.access.assertCanUseServer(
      args.serverId,
      request,
      this.deps.callers.actor(request, args.actorId),
      "ANY",
    );
    const actor = this.deps.callers.actor(request, args.actorId);
    await this.deps.access.requireMember(read, args.serverId, actor);
    const { conversation } = await this.deps.servers.loadServer(
      read,
      args.serverId,
    );
    await this.deps.access.assertNotBlocked(conversation, actor);
    const message = await this.deps.finding.findMessageIn(
      args.serverId,
      args.messageId,
    );
    if (message.authorId !== actor) {
      throw new ForbiddenError("to edit someone else's message");
    }
    if (isCallNote(message.id)) {
      throw new ForbiddenError("to edit what became of a call");
    }
    await this.deps.access.assertCanReadChannel(
      read,
      args.serverId,
      message.channelId,
      actor,
    );
    assertFits(args.content, message.attachments.length > 0);
    takeRoom("changes", actor);
    return this.deps.messages.applyToMessage(
      request.clients,
      message,
      MessageBucket.actions.editMessage({
        id: message.id,
        content: args.content,
        editedAt: now(),
      }),
      "MESSAGE_UPDATED",
    );
  }

  /** Deletes a message, and what hangs on it. */
  async remove(
    request: Context,
    args: { serverId: string; messageId: string; actorId: string },
  ) {
    await this.deps.access.assertCanUseServer(
      args.serverId,
      request,
      this.deps.callers.actor(request, args.actorId),
      "ANY",
    );
    const actor = this.deps.callers.actor(request, args.actorId);
    const state = await this.deps.access.requireMember(
      request.clients.read,
      args.serverId,
      actor,
    );
    const message = await this.deps.finding.findMessageIn(
      args.serverId,
      args.messageId,
    );
    const level = channelLevel(
      state,
      actor,
      state.channels.find((c) => c.id === message.channelId),
    );
    const moderates = can(state, actor, "MANAGE_MESSAGES") || level === "ADMIN";
    if (
      message.authorId === actor
        ? !atLeast(level, "READ") && !moderates
        : !moderates || !atLeast(level, "READ")
    ) {
      throw new ForbiddenError("to delete this message");
    }
    takeRoom("changes", actor);
    const deleted = await this.deps.messages.applyToMessage(
      request.clients,
      message,
      MessageBucket.actions.deleteMessage({
        id: message.id,
        deletedAt: now(),
      }),
      "MESSAGE_DELETED",
    );
    await this.deps.links.forgetPreviewsOf(message.id);
    // Its pin is left out from now on; the row is only tidied up.
    await this.deps.pinning.pins.remove(message.id).catch(() => undefined);
    await this.deps
      .bots()
      .messageGone(message.id)
      .catch((error: Error) =>
        console.warn(`[power-chat] couldn't end a task: ${error.message}`),
      );
    return deleted;
  }

  /** Adds a reaction, or takes it back. */
  async react(
    request: Context,
    args: {
      serverId: string;
      messageId: string;
      emoji: string;
      userId: string;
      add: boolean;
    },
  ) {
    const read = once(request.clients.read);
    await this.deps.access.assertCanUseServer(
      args.serverId,
      request,
      this.deps.callers.actor(request, args.userId),
      "ANY",
    );
    const actor = this.deps.callers.actor(request, args.userId);
    await this.deps.access.requireMember(
      read,
      args.serverId,
      actor,
      "ADD_REACTIONS",
    );
    const { conversation } = await this.deps.servers.loadServer(
      read,
      args.serverId,
    );
    await this.deps.access.assertNotBlocked(conversation, actor);
    const message = await this.deps.finding.findMessageIn(
      args.serverId,
      args.messageId,
    );
    await this.deps.access.assertCanReadChannel(
      read,
      args.serverId,
      message.channelId,
      actor,
    );
    if (args.add && !isEmoji(args.emoji)) {
      throw new GraphQLError("A reaction is one emoji.", {
        extensions: { code: "NOT_AN_EMOJI" },
      });
    }
    // Nobody could ever add it, so there is nothing to take back.
    if (
      !isEmoji(args.emoji) &&
      !message.reactions.some((reaction) => reaction.emoji === args.emoji)
    ) {
      return message;
    }
    takeRoom("reactions", actor);
    const input = {
      messageId: message.id,
      emoji: args.emoji,
      userId: actor,
    };
    return this.deps.messages.applyToMessage(
      request.clients,
      message,
      args.add
        ? MessageBucket.actions.addReaction(input)
        : MessageBucket.actions.removeReaction(input),
      "MESSAGE_UPDATED",
    );
  }
}
