/** The calls for what bots think with: keys, logins and linked computers. */
import { ph } from "document-model";
import type { Entries, Schema } from "../chat-api.js";
import {
  PowerChatBot,
  PowerChatBotProvider,
  PowerChatComputer,
  PowerChatComputerCode,
} from "../schema.js";

export const botKeyEntries = (schema: Schema): Entries => [
  schema.mutation("powerChatSetBotKey", {
    description:
      "Gives a bot the key it thinks with. Its company is asked first, and a key that it refuses isn't kept. The key is never given out again. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      botId: ph.String({ required: true }),
      provider: ph.ref(PowerChatBotProvider, { required: true }),
      key: ph.String({ required: true }),
    },
    type: ph.ref(PowerChatBot, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      return subgraph.bots.setKey(by, args.botId, args.provider, args.key);
    },
  }),

  schema.mutation("powerChatRemoveBotKey", {
    description:
      "Forgets a bot's key, or takes it off the computer that it thinks on. Without an AI it doesn't answer. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      botId: ph.String({ required: true }),
    },
    type: ph.ref(PowerChatBot, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      return subgraph.bots.removeKey(by, args.botId);
    },
  }),

  schema.query("powerChatComputers", {
    description:
      "The caller's own computers that are linked with a chat, also those that wait for their yes. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
    },
    type: ph.list(ph.ref(PowerChatComputer, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      return subgraph.bots.computers.list(by);
    },
  }),

  schema.mutation("powerChatLinkComputer", {
    description:
      "A code that links the caller's computer, for a bot that they run. It is good once and for ten minutes, and ends the one before. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      botId: ph.String({ required: true }),
    },
    type: ph.ref(PowerChatComputerCode, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      return subgraph.bots.linkComputer(by, args.botId);
    },
  }),

  schema.mutation("powerChatAllowComputer", {
    description:
      "The caller's yes or no to a computer of theirs that waits for it. Null after a no.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      computerId: ph.String({ required: true }),
      allowed: ph.Boolean({ required: true }),
    },
    type: ph.ref(PowerChatComputer),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      const { computerId, allowed } = args;
      return subgraph.bots.computers.allow(by, computerId, allowed);
    },
  }),

  schema.mutation("powerChatRemoveComputer", {
    description:
      "Unlinks a computer of the caller's. The bots that thought on it need another AI.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      computerId: ph.String({ required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      await subgraph.bots.computers.remove(by, args.computerId);
      return true;
    },
  }),

  schema.mutation("powerChatSetBotComputer", {
    description:
      "Has a bot that the caller runs think on a computer of theirs. A key that it had is removed, and at first it answers its owner alone. The model is chosen as with a key.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      botId: ph.String({ required: true }),
      computerId: ph.String({ required: true }),
      offerId: ph.String({ required: true }),
    },
    type: ph.ref(PowerChatBot, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      const { botId, computerId, offerId } = args;
      return subgraph.bots.setComputer(by, botId, computerId, offerId);
    },
  }),

  schema.mutation("powerChatBeginBotLogin", {
    description:
      "The address at OpenRouter where the caller makes a key for a bot. It sends them back to `returnTo` with a code for powerChatFinishBotLogin. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      botId: ph.String({ required: true }),
      returnTo: ph.String({ required: true }),
    },
    type: ph.String({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      return subgraph.bots.beginLogin(by, args.botId, args.returnTo);
    },
  }),

  schema.mutation("powerChatFinishBotLogin", {
    description:
      "Fetches the key that the caller made at OpenRouter, for the bot they began with. Once, and within ten minutes.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      state: ph.String({ required: true }),
      code: ph.String({ required: true }),
    },
    type: ph.ref(PowerChatBot, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      return subgraph.bots.finishLogin(by, args.state, args.code);
    },
  }),
];
