/** The calls for what bots do at set times. */
import { ph } from "document-model";
import { botIdOf } from "../bots/author.js";
import { isNoJob } from "../bots/jobs.js";
import type { Entries, Schema } from "../chat-api.js";
import { PowerChatBotJob, PowerChatBotJobWhenInput } from "../schema.js";

export const botJobEntries = (schema: Schema): Entries => [
  schema.query("powerChatBotJobs", {
    description:
      "What bots do by themselves in the channels the viewer sees, or in a conversation: what stands, and what is only proposed.",
    args: {
      serverId: ph.String({ required: true }),
      viewerId: ph.String({ required: true }),
      channelId: ph.String(),
      botId: ph.String({
        description: "As in the settings or among the members.",
      }),
      zone: ph.String({
        description:
          "Where the viewer is, as Europe/Berlin: a job that is only proposed shows its times for there.",
      }),
    },
    type: ph.list(ph.ref(PowerChatBotJob, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const { serverId, channelId, botId, zone } = args;
      const actor = subgraph.callers.actor(request, args.viewerId);
      await subgraph.access.assertCanUseServer(serverId, request, actor, "ANY");
      const { state } = await subgraph.access.viewOf(
        request.clients.read,
        serverId,
        actor,
      );
      return subgraph.bots.jobs.list(
        { serverId, state, actor },
        { channelId, botId: botId && (botIdOf(botId) ?? botId) },
        zone ?? null,
      );
    },
  }),

  schema.query("powerChatBotJob", {
    description:
      "One standing job, for the card that proposes it. Null once it is gone, and where the viewer can't see its channel.",
    args: {
      id: ph.String({ required: true }),
      viewerId: ph.String({ required: true }),
      zone: ph.String({
        description:
          "Where the viewer is, as Europe/Berlin: a job that is only proposed shows its times for there.",
      }),
    },
    type: ph.ref(PowerChatBotJob),
    resolve: async ({ args, request, subgraph }) => {
      const { id, viewerId: userId, zone } = args;
      const by = await subgraph.botCallers
        .jobsCaller(request, { id, userId })
        .catch((error: unknown) => {
          if (isNoJob(error)) return null;
          throw error;
        });
      return by && subgraph.bots.jobs.one(by, id, zone ?? null);
    },
  }),

  schema.mutation("powerChatSaveBotJob", {
    description:
      "Has a bot do something by itself in a channel, at a time; or changes the job that `id` names. It acts for the caller from then on. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      id: ph.String(),
      botId: ph.String({ required: true }),
      channelId: ph.String({ required: true }),
      title: ph.String({ required: true }),
      task: ph.String({ required: true }),
      when: ph.ref(PowerChatBotJobWhenInput, { required: true }),
    },
    type: ph.ref(PowerChatBotJob, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      const botId = botIdOf(args.botId) ?? args.botId;
      return subgraph.bots.jobs.save(by, { ...args, botId });
    },
  }),

  schema.mutation("powerChatDecideBotJob", {
    description:
      "Sets a proposed job up, or turns it down. One that repeats is for the chat's administrators, and one that comes once for whoever asked, too.",
    args: {
      id: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      yes: ph.Boolean({ required: true }),
      zone: ph.String({
        required: true,
        description:
          "Where the caller is, as Europe/Berlin: its time is on the clocks there.",
      }),
    },
    type: ph.ref(PowerChatBotJob, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.jobsCaller(request, args);
      return subgraph.bots.jobs.decide(by, args.id, args.yes, args.zone);
    },
  }),

  schema.mutation("powerChatPauseBotJob", {
    description:
      "Has a job stand still, or go on: for whoever set it up, the bot's owner and the chat's administrators, as the two below.",
    args: {
      id: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      paused: ph.Boolean({ required: true }),
    },
    type: ph.ref(PowerChatBotJob, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.jobsCaller(request, args);
      return subgraph.bots.jobs.pause(by, args.id, args.paused);
    },
  }),

  schema.mutation("powerChatRunBotJob", {
    description: "Has a bot do a job now, beside the times that it has.",
    args: {
      id: ph.String({ required: true }),
      userId: ph.String({ required: true }),
    },
    type: ph.ref(PowerChatBotJob, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.jobsCaller(request, args);
      return subgraph.bots.jobs.runNow(by, args.id);
    },
  }),

  schema.mutation("powerChatDeleteBotJob", {
    description:
      "Forgets a job and stops what it is doing. What it wrote stays. False when it was gone already.",
    args: {
      id: ph.String({ required: true }),
      userId: ph.String({ required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers
        .jobsCaller(request, args)
        .catch((error: unknown) => {
          if (isNoJob(error)) return null;
          throw error;
        });
      return !!by && subgraph.bots.jobs.remove(by, args.id);
    },
  }),
];
