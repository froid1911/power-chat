/** The calls that set up bots, show them, and stop them. */
import { ph } from "document-model";
import type { Entries, Schema } from "../chat-api.js";
import { isMember } from "../permissions.js";
import {
  PowerChatBot,
  PowerChatBotAskers,
  PowerChatBotDirectAskers,
  PowerChatBotFace,
  PowerChatBotListening,
  PowerChatBotModel,
  PowerChatBotProvider,
  PowerChatBotRun,
  PowerChatBotTrial,
  PowerChatBotWork,
} from "../schema.js";

export const botEntries = (schema: Schema): Entries => [
  schema.query("powerChatBots", {
    description:
      "A chat's bots with their settings. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
    },
    type: ph.list(ph.ref(PowerChatBot, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      return subgraph.bots.list(by);
    },
  }),

  schema.query("powerChatBotRuns", {
    description:
      "The questions to a bot and what became of them, the newest first, 50 at a time: `before` is the `at` of the last one. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      botId: ph.String({ required: true }),
      before: ph.String(),
    },
    type: ph.list(ph.ref(PowerChatBotRun, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      return subgraph.bots.runs(by, args.botId, args.before ?? null);
    },
  }),

  schema.query("powerChatBotModels", {
    description:
      "The models a bot can think with. `botId` names the bot whose key is used where a company only lists them for one. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      provider: ph.ref(PowerChatBotProvider, { required: true }),
      botId: ph.String(),
    },
    type: ph.list(ph.ref(PowerChatBotModel, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      return subgraph.bots.models(by, args.provider, args.botId ?? null);
    },
  }),

  schema.query("powerChatBotFaces", {
    description:
      "What every member may know of a chat's bots: names, pictures, what they are for, and where they read, as far as the viewer sees those channels.",
    args: {
      serverId: ph.String({ required: true }),
      viewerId: ph.String({ required: true }),
    },
    type: ph.list(ph.ref(PowerChatBotFace, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const { serverId } = args;
      const actor = subgraph.callers.actor(request, args.viewerId);
      await subgraph.access.assertCanUseServer(serverId, request, actor);
      const state = await subgraph.access.requireMember(
        request.clients.read,
        serverId,
        actor,
      );
      return subgraph.bots.faces({ serverId, state, actor });
    },
  }),

  schema.query("powerChatBotWork", {
    description:
      "What bots are busy with in the channels the viewer sees, or in a conversation, for an app that just opened. BOT_WORK events tell the rest.",
    args: {
      serverId: ph.String({ required: true }),
      viewerId: ph.String({ required: true }),
    },
    type: ph.list(ph.ref(PowerChatBotWork, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const { serverId } = args;
      const viewer = subgraph.callers.actor(request, args.viewerId);
      await subgraph.access.assertCanUseServer(
        serverId,
        request,
        viewer,
        "ANY",
      );
      const { state, visible } = await subgraph.access.viewOf(
        request.clients.read,
        serverId,
        viewer,
      );
      return isMember(state, viewer)
        ? subgraph.bots.works(serverId, visible)
        : [];
    },
  }),

  schema.mutation("powerChatSaveBot", {
    description:
      "Makes a bot, or changes the one that `botId` names. A new one has no AI yet and reads nothing. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      botId: ph.String(),
      name: ph.String({ required: true }),
      color: ph.String(),
      picture: ph.String({
        description: "A PNG, JPEG or WebP of at most 48 KB, as a data URL.",
      }),
      purpose: ph.String({ required: true }),
      instructions: ph.String({ required: true }),
      examples: ph.list(ph.String({ required: true }), { required: true }),
      model: ph.String(),
      strictPrivacy: ph.Boolean({ required: true }),
      makesPictures: ph.Boolean({ required: true }),
      askers: ph.ref(PowerChatBotAskers, { required: true }),
      askerIds: ph.list(ph.String({ required: true }), { required: true }),
      directAskers: ph.ref(PowerChatBotDirectAskers, { required: true }),
      directAskerIds: ph.list(ph.String({ required: true }), {
        required: true,
      }),
      monthlyLimitUsd: ph.Float({ required: true }),
      dailyLimitUsd: ph.Float({ required: true }),
      questionsPerPerson: ph.Int({ required: true }),
      taskLimitUsd: ph.Float({
        description:
          "What one longer task may cost: $0.10 to $50. Left out, it stays, and is $1 for a new bot.",
      }),
      taskMinutes: ph.Int({
        description:
          "How long one may work: 5 to 120 minutes. Left out, it stays, and is 30 for a new bot.",
      }),
    },
    type: ph.ref(PowerChatBot, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      const { serverId: _, userId: __, botId, ...input } = args;
      return subgraph.bots.save(by, botId ?? null, input);
    },
  }),

  schema.mutation("powerChatSetBotChannel", {
    description:
      "Lets a bot read a channel that the caller sees, from now on or with `olderMessages` everything in it, and says whether it answers there. In a private channel it goes on the access list, where people see it. `channelId` can also be a group that the caller and the bot's owner are in: it joins and says so there. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      botId: ph.String({ required: true }),
      channelId: ph.String({ required: true }),
      listening: ph.ref(PowerChatBotListening, { required: true }),
      olderMessages: ph.Boolean({ required: true }),
    },
    type: ph.ref(PowerChatBot, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      return subgraph.bots.setChannel(
        by,
        args.botId,
        args.channelId,
        args.listening,
        args.olderMessages,
      );
    },
  }),

  schema.mutation("powerChatRemoveBotChannel", {
    description:
      "Has a bot read a channel or a group no more, at once. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      botId: ph.String({ required: true }),
      channelId: ph.String({ required: true }),
    },
    type: ph.ref(PowerChatBot, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      return subgraph.bots.removeChannel(by, args.botId, args.channelId);
    },
  }),

  schema.mutation("powerChatTryBot", {
    description:
      "Asks a bot something to try it out. Nothing of it is posted or kept but what it cost. `before` is the trial so far, as JSON: [{ mine, text }]. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      botId: ph.String({ required: true }),
      text: ph.String({ required: true }),
      before: ph.String(),
    },
    type: ph.ref(PowerChatBotTrial, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      return subgraph.bots.tryOut(
        by,
        args.botId,
        args.text,
        args.before ?? null,
      );
    },
  }),

  schema.mutation("powerChatPauseBot", {
    description:
      "Has a bot answer no more, or again. Whoever has it answer again is its owner from then on. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      botId: ph.String({ required: true }),
      paused: ph.Boolean({ required: true }),
    },
    type: ph.ref(PowerChatBot, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      return subgraph.bots.pause(by, args.botId, args.paused);
    },
  }),

  schema.mutation("powerChatPauseAllBots", {
    description:
      "Pauses all bots of a chat, or brings back those that were paused this way. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      paused: ph.Boolean({ required: true }),
    },
    type: ph.list(ph.ref(PowerChatBot, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      return subgraph.bots.pauseAll(by, args.paused);
    },
  }),

  schema.mutation("powerChatDeleteBot", {
    description:
      "Deletes a bot, its key and what is known of its work. Its messages stay. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      botId: ph.String({ required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      await subgraph.bots.remove(by, args.botId);
      return true;
    },
  }),

  schema.mutation("powerChatStopBot", {
    description:
      "Ends what a bot is doing, a task by its id in any state: for whoever asked, the bot's owner, and whoever may delete other people's messages there. False when it was over already.",
    args: {
      serverId: ph.String({
        required: true,
        description: "The chat, or the conversation it was asked in.",
      }),
      userId: ph.String({ required: true }),
      runId: ph.String({ required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const { serverId, runId } = args;
      const actor = subgraph.callers.actor(request, args.userId);
      await subgraph.access.assertCanUseServer(serverId, request, actor, "ANY");
      const state = await subgraph.access.requireMember(
        request.clients.read,
        serverId,
        actor,
      );
      return subgraph.bots.stopRun({ serverId, state, actor }, runId);
    },
  }),

  schema.mutation("powerChatQuietBot", {
    description:
      "Has a bot answer nobody in a channel, for whoever may write there, or answer again, for the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      botId: ph.String({ required: true }),
      channelId: ph.String({ required: true }),
      quiet: ph.Boolean({ required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const { serverId, botId, channelId, quiet } = args;
      const actor = subgraph.callers.actor(request, args.userId);
      await subgraph.access.assertCanUseServer(serverId, request, actor);
      const state = await subgraph.access.requireMember(
        request.clients.read,
        serverId,
        actor,
      );
      if (!quiet) subgraph.access.assertVouchedFor(request, state);
      return subgraph.bots.quiet(
        { serverId, state, actor },
        botId,
        channelId,
        quiet,
      );
    },
  }),
];
