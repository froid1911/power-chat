/** The calls for what bots do when a webhook writes: for administrators alone. */
import { type Context } from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { botIdOf } from "../bots/author.js";
import type { TriggersBy } from "../bots/triggers.js";
import type { ChatApi, Entries, Schema } from "../chat-api.js";
import { PowerChatBotTrigger } from "../schema.js";

async function keeper(
  subgraph: ChatApi,
  request: Context,
  args: { serverId: string; userId: string },
): Promise<TriggersBy> {
  const by = await subgraph.botCallers.botKeeper(request, args);
  return { ...by, proved: subgraph.callers.vouched(request) };
}

export const botTriggerEntries = (schema: Schema): Entries => [
  schema.query("powerChatBotTriggers", {
    description:
      "What bots do when an incoming webhook writes. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      botId: ph.String({
        description: "As in the settings or among the members.",
      }),
    },
    type: ph.list(ph.ref(PowerChatBotTrigger, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await keeper(subgraph, request, args);
      const { botId } = args;
      return subgraph.bots.triggers.list(
        by,
        botId ? (botIdOf(botId) ?? botId) : null,
      );
    },
  }),

  schema.mutation("powerChatSaveBotTrigger", {
    description:
      "Has a bot do something whenever a webhook writes, or changes what `id` names. It acts for the caller from then on, and only as long as the webhook stays as it is now. Needs a sign-in.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      id: ph.String(),
      botId: ph.String({ required: true }),
      webhookId: ph.String({ required: true }),
      title: ph.String({ required: true }),
      task: ph.String({ required: true }),
      dailyLimitUsd: ph.Float({ required: true }),
    },
    type: ph.ref(PowerChatBotTrigger, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await keeper(subgraph, request, args);
      const botId = botIdOf(args.botId) ?? args.botId;
      return subgraph.bots.triggers.save(by, { ...args, botId });
    },
  }),

  schema.mutation("powerChatPauseBotTrigger", {
    description:
      "Has it stand still, or go on. Whoever has it go on answers for it, and says yes to the webhook as it is now: that needs a sign-in.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      id: ph.String({ required: true }),
      paused: ph.Boolean({ required: true }),
    },
    type: ph.ref(PowerChatBotTrigger, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await keeper(subgraph, request, args);
      return subgraph.bots.triggers.pause(by, args.id, args.paused);
    },
  }),

  schema.mutation("powerChatDeleteBotTrigger", {
    description:
      "Forgets it and stops what it is doing. What the bot wrote stays. False when it was gone already.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      id: ph.String({ required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await keeper(subgraph, request, args);
      return subgraph.bots.triggers.remove(by, args.id);
    },
  }),
];
