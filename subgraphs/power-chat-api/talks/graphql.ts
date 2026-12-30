/** The calls about conversations. */
import { ForbiddenError } from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { GraphQLError } from "graphql";
import { Conversation } from "../../../document-models/conversation/index.js";
import { personIn } from "../access/addresses.js";
import { isBotMember } from "../bots/index.js";
import type { Entries, Schema } from "../chat-api.js";
import { closeConversation, setBlocked } from "../conversations.js";
import { now } from "../core/time.js";
import { PowerChatConversation } from "../schema.js";

export const talkEntries = (schema: Schema): Entries => [
  schema.query("powerChatConversationsCatchingUp", {
    description:
      "Whether conversations or messages in them are stored and not listed yet, as after an update of the Switchboard. Nothing is lost.",
    args: {
      viewerId: ph.String({ required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: ({ args, request, subgraph }) =>
      subgraph.tables.catchingUp.inConversationsOf(
        subgraph.talks.correspondent(request, args.viewerId),
      ),
  }),

  schema.query("powerChatConversations", {
    description:
      "The caller's direct conversations and groups, the latest first. Their messages are read and posted like a server's, with the conversation's id as serverId and channelId.",
    args: {
      viewerId: ph.String({ required: true }),
    },
    type: ph.list(ph.ref(PowerChatConversation, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const viewer = subgraph.talks.correspondent(request, args.viewerId);
      return subgraph.talkList.listConversations(viewer);
    },
  }),

  schema.mutation("powerChatStartConversation", {
    description:
      "Starts a direct conversation with one person, or a group with several, and returns its id. Two people have one direct conversation: starting it again returns that one.",
    args: {
      serverId: ph.String({
        required: true,
        description: "A chat server that all of them are in.",
      }),
      actorId: ph.String({ required: true }),
      userIds: ph.list(ph.String({ required: true }), { required: true }),
      name: ph.String(),
    },
    type: ph.String({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const actor = subgraph.talks.correspondent(request, args.actorId);
      await subgraph.access.assertCanUseServer(args.serverId, request, actor);
      return subgraph.talks.startConversation(
        request.clients,
        args.serverId,
        actor,
        args.userIds,
        args.name ?? null,
      );
    },
  }),

  schema.mutation("powerChatAddToConversation", {
    description:
      "Adds people to a group. They can read everything written in it before.",
    args: {
      conversationId: ph.String({ required: true }),
      actorId: ph.String({ required: true }),
      serverId: ph.String({
        required: true,
        description: "A chat server that the caller and they are in.",
      }),
      userIds: ph.list(ph.String({ required: true }), { required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const actor = subgraph.talks.correspondent(request, args.actorId);
      await subgraph.access.assertCanUseServer(args.serverId, request, actor);
      await subgraph.talks.addToConversation(
        request.clients,
        args.conversationId,
        args.serverId,
        actor,
        args.userIds,
      );
      return true;
    },
  }),

  schema.mutation("powerChatRemoveFromConversation", {
    description:
      "Leaves a group, or removes someone from a group the caller started. Everybody in a group may remove a bot.",
    args: {
      conversationId: ph.String({ required: true }),
      actorId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const actor = subgraph.talks.correspondent(request, args.actorId);
      const isBot = isBotMember(args.userId);
      const userId = isBot
        ? args.userId
        : subgraph.callers.actorFor(undefined, args.userId) ||
          args.userId.toLowerCase();
      await subgraph.talks.changeConversation(
        request.clients,
        args.conversationId,
        actor,
        (conversation) => {
          const isTheirs = userId === actor || isBot;
          if (!isTheirs && conversation.createdBy !== actor) {
            throw new ForbiddenError(
              "to remove someone from a group you didn't start",
            );
          }
          return Promise.resolve([
            Conversation.actions.removeParticipant({ id: userId }),
          ]);
        },
      );
      await subgraph.bots.leftGroup(args.conversationId, userId);
      return true;
    },
  }),

  schema.mutation("powerChatRenameConversation", {
    description: "Names a group; without a name it shows who is in it.",
    args: {
      conversationId: ph.String({ required: true }),
      actorId: ph.String({ required: true }),
      name: ph.String(),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const actor = subgraph.talks.correspondent(request, args.actorId);
      await subgraph.talks.changeConversation(
        request.clients,
        args.conversationId,
        actor,
        () =>
          Promise.resolve([
            Conversation.actions.renameConversation({ name: args.name }),
          ]),
      );
      return true;
    },
  }),

  schema.mutation("powerChatCloseConversation", {
    description:
      "Takes a conversation off the caller's list until someone writes in it. Nothing is deleted.",
    args: {
      conversationId: ph.String({ required: true }),
      actorId: ph.String({ required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const actor = subgraph.talks.correspondent(request, args.actorId);
      await subgraph.access.assertCanUseServer(
        args.conversationId,
        request,
        actor,
        "ANY",
      );
      await closeConversation(
        await subgraph.tables.personal(),
        actor,
        args.conversationId,
        now(),
      );
      return true;
    },
  }),

  schema.mutation("powerChatBlock", {
    description:
      "Blocks a person, who can then no longer write to or call the caller, or unblocks them.",
    args: {
      actorId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      blocked: ph.Boolean({ required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const actor = subgraph.talks.correspondent(request, args.actorId);
      const userId = personIn(args.userId);
      if (userId === actor) {
        throw new GraphQLError("You can't block yourself.");
      }
      await setBlocked(
        await subgraph.tables.personal(),
        actor,
        userId,
        args.blocked,
        now(),
      );
      // A call they are in ends too.
      void subgraph.voice.checkVoice();
      return true;
    },
  }),
];
