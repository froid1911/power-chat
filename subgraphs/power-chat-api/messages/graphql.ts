/** The calls that read and write messages. */
import { ph } from "document-model";
import type { Entries, Schema } from "../chat-api.js";
import { once } from "../core/documents.js";
import {
  PowerChatMessage,
  PowerChatMessagePage,
  PowerChatPin,
  PowerChatSearchResult,
  PowerChatSeedResult,
  PowerChatStats,
} from "../schema.js";

export const messageEntries = (schema: Schema): Entries => [
  schema.query("powerChatMessages", {
    description:
      "A page of a channel's history, newest last. Pass `before` for older messages or `after` for newer ones.",
    args: {
      serverId: ph.String({ required: true }),
      channelId: ph.String({ required: true }),
      before: ph.String(),
      after: ph.String(),
      limit: ph.Int(),
      viewerId: ph.String({
        description:
          "Who is looking. Ignored when the request carries a signed-in caller.",
      }),
    },
    type: ph.ref(PowerChatMessagePage, { required: true }),
    resolve: ({ args, request, subgraph }) =>
      subgraph.history.page(request, args),
  }),

  schema.query("powerChatIndexStopped", {
    description:
      "Whether the list that messages are read from has stopped taking new ones, so that some may not show until somebody looks into it. Asked while a page says that it is catching up. Nothing is lost.",
    type: ph.Boolean({ required: true }),
    resolve: ({ subgraph }) => subgraph.tables.catchingUp.hasStopped(),
  }),

  schema.query("powerChatAround", {
    description: "The messages around one message, to jump to it.",
    args: {
      serverId: ph.String({ required: true }),
      messageId: ph.String({ required: true }),
      limit: ph.Int(),
      viewerId: ph.String({
        description:
          "Who is looking. Ignored when the request carries a signed-in caller.",
      }),
    },
    type: ph.ref(PowerChatMessagePage, { required: true }),
    resolve: ({ args, request, subgraph }) =>
      subgraph.history.around(request, args),
  }),

  schema.query("powerChatSearch", {
    description:
      "Full-text search over every message of a server. Supports `from:name`.",
    args: {
      serverId: ph.String({ required: true }),
      query: ph.String({ required: true }),
      channelId: ph.String(),
      limit: ph.Int(),
      viewerId: ph.String({
        description:
          "Who is looking. Ignored when the request carries a signed-in caller.",
      }),
    },
    type: ph.ref(PowerChatSearchResult, { required: true }),
    resolve: ({ args, request, subgraph }) =>
      subgraph.history.search(request, args),
  }),

  schema.query("powerChatStats", {
    description: "How much a server holds, and how its buckets fill.",
    args: {
      serverId: ph.String({ required: true }),
      channelId: ph.String(),
      viewerId: ph.String({
        description:
          "Who is looking. Ignored when the request carries a signed-in caller.",
      }),
    },
    type: ph.ref(PowerChatStats, { required: true }),
    resolve: ({ args, request, subgraph }) =>
      subgraph.history.stats(request, args),
  }),

  schema.query("powerChatPins", {
    description:
      "What is pinned in a channel or a conversation, the newest pin first, for whoever may read it.",
    args: {
      serverId: ph.String({ required: true }),
      channelId: ph.String({ required: true }),
      messages: ph.Boolean({
        description:
          "Whether to bring the messages too, and not only which ones they are.",
      }),
      viewerId: ph.String({
        description:
          "Who is looking. Ignored when the request carries a signed-in caller.",
      }),
    },
    type: ph.list(ph.ref(PowerChatPin, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const read = once(request.clients.read);
      const viewer = subgraph.callers.actor(request, args.viewerId ?? "");
      await subgraph.access.assertCanUseServer(
        args.serverId,
        request,
        viewer,
        "ANY",
      );
      await subgraph.access.assertCanReadChannel(
        read,
        args.serverId,
        args.channelId,
        viewer,
      );
      return subgraph.pinning.pinsIn(read, args, args.messages ?? false);
    },
  }),

  schema.mutation("powerChatPin", {
    description:
      "Pins a message in its channel, or takes its pin away: for whoever may manage messages, and for everyone in a conversation. Says whether that changed anything.",
    args: {
      serverId: ph.String({ required: true }),
      messageId: ph.String({ required: true }),
      pinned: ph.Boolean({ required: true }),
      actorId: ph.String({ required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const actor = subgraph.callers.actor(request, args.actorId);
      await subgraph.access.assertCanUseServer(
        args.serverId,
        request,
        actor,
        "ANY",
      );
      return subgraph.pinning.setPin(
        once(request.clients.read),
        args.serverId,
        args.messageId,
        args.pinned,
        actor,
      );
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
      attachments: ph.String({
        description:
          "Files to send, as JSON: [{ id, ref, fileName, mimeType, sizeBytes, width?, height? }]. Upload each file's bytes first.",
      }),
    },
    type: ph.ref(PowerChatMessage, { required: true }),
    resolve: ({ args, request, subgraph }) =>
      subgraph.posting.post(request, args),
  }),

  schema.mutation("powerChatEdit", {
    args: {
      serverId: ph.String({ required: true }),
      messageId: ph.String({ required: true }),
      content: ph.String({ required: true }),
      actorId: ph.String({ required: true }),
    },
    type: ph.ref(PowerChatMessage, { required: true }),
    resolve: ({ args, request, subgraph }) =>
      subgraph.changing.edit(request, args),
  }),

  schema.mutation("powerChatDelete", {
    args: {
      serverId: ph.String({ required: true }),
      messageId: ph.String({ required: true }),
      actorId: ph.String({ required: true }),
    },
    type: ph.ref(PowerChatMessage, { required: true }),
    resolve: ({ args, request, subgraph }) =>
      subgraph.changing.remove(request, args),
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
    resolve: ({ args, request, subgraph }) =>
      subgraph.changing.react(request, args),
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
    resolve: ({ args, request, subgraph }) =>
      subgraph.seeding.seed(request, args),
  }),
];
