/** The calls for the longer work of a bot, and for what it asks meanwhile. */
import { ph } from "document-model";
import { OPEN } from "../bots/task-store.js";
import type { Entries, Schema } from "../chat-api.js";
import { isMember } from "../permissions.js";
import { PowerChatBotRoom, PowerChatBotTask } from "../schema.js";

export const botTaskEntries = (schema: Schema): Entries => [
  schema.query("powerChatBotTasks", {
    description:
      "Longer work of bots, as its cards show it: by `ids`, or what is under way in a channel, or without either in all that the viewer sees. What isn't there any more, or not for them, is left out. BOT_TASK events tell the rest.",
    args: {
      serverId: ph.String({
        required: true,
        description: "The chat, or the conversation.",
      }),
      viewerId: ph.String({ required: true }),
      ids: ph.list(ph.String({ required: true }), {
        description: "At most 100.",
      }),
      channelId: ph.String(),
    },
    type: ph.list(ph.ref(PowerChatBotTask, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const { serverId, ids, channelId } = args;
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
      if (!isMember(state, viewer)) return [];
      return subgraph.bots.tasksFor(
        {
          placeId: serverId,
          ...(channelId ? { channelId } : {}),
          ...(ids ? { ids: ids.slice(0, 100) } : { states: OPEN }),
        },
        (task) => visible.has(task.channel_id),
      );
    },
  }),

  schema.query("powerChatBotRoom", {
    description:
      "A task with its notes, questions, additions and files. Null when it isn't there any more, or not for the viewer.",
    args: {
      taskId: ph.String({ required: true }),
      viewerId: ph.String({ required: true }),
    },
    type: ph.ref(PowerChatBotRoom),
    resolve: async ({ args, request, subgraph }) => {
      const { taskId, viewerId } = args;
      const at = await subgraph.botCallers.taskFor(request, taskId, viewerId);
      return at && subgraph.bots.room(at.task);
    },
  }),

  schema.mutation("powerChatAnswerBotAsk", {
    description:
      "Answers what a task asks, with one of its options, counted from 0, or in own words. For whoever asked the bot and the chat's administrators, or everybody there if the question says so. False when somebody else was faster, or it is over.",
    args: {
      taskId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      askId: ph.String({ required: true }),
      option: ph.Int(),
      text: ph.String({ description: "At most 1,000 characters." }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const { taskId, userId, askId, option, text } = args;
      const at = await subgraph.botCallers.writerFor(request, taskId, userId);
      return subgraph.bots.answerAsk(
        at.task,
        at.person,
        at.conversation ? null : at.state,
        askId,
        { option: option ?? null, text: text ?? null },
      );
    },
  }),

  schema.mutation("powerChatAddToBotTask", {
    description:
      "Adds something to a task under way, which the bot reads before its next step. For whoever may ask the bot and write there. False when it is over.",
    args: {
      taskId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      text: ph.String({
        required: true,
        description: "At most 1,000 characters.",
      }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const { taskId, userId, text } = args;
      const at = await subgraph.botCallers.writerFor(request, taskId, userId);
      return subgraph.bots.addTo(at.task, at.person, text);
    },
  }),
];
