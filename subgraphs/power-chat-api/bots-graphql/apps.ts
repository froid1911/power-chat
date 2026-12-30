/** The calls for the other apps that bots are let into, and the changes they propose there. */
import { ph } from "document-model";
import { noChange } from "../bots/changes.js";
import type { Entries, Schema } from "../chat-api.js";
import {
  PowerChatBotApp,
  PowerChatBotAppChangeInput,
  PowerChatBotAppChoice,
  PowerChatBotChange,
} from "../schema.js";

const ONE_CHOICE =
  "One of powerChatBotAppChoices, without waiting for all the others. Null for a drive that isn't one of them. For the chat's administrators.";

export const botAppEntries = (schema: Schema): Entries => [
  schema.query("powerChatBotApps", {
    description:
      "The other apps on this Switchboard that a bot reads. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      botId: ph.String({ required: true }),
    },
    type: ph.list(ph.ref(PowerChatBotApp, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      return subgraph.bots.appsOf(by, args.botId);
    },
  }),

  schema.query("powerChatBotAppChoices", {
    description:
      "The apps that a bot can be let into: drives here that both its owner and the caller can open, connected ones too. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      botId: ph.String({ required: true }),
    },
    type: ph.list(ph.ref(PowerChatBotAppChoice, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      return subgraph.bots.appChoices(by, args.botId);
    },
  }),

  schema.query("powerChatBotAppChoice", {
    description: ONE_CHOICE,
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      botId: ph.String({ required: true }),
      driveId: ph.String({ required: true }),
    },
    type: ph.ref(PowerChatBotAppChoice),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      return subgraph.bots.appChoice(by, args.botId, args.driveId);
    },
  }),

  schema.mutation("powerChatSetBotApp", {
    description:
      "Lets a bot read another app that both its owner and the caller can open, or changes what it reads there: a vault's `topics` (without them everything), or the document `types` of any other app (without them those whose private fields are known). In a channel it uses an app only while everybody there can open it. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      botId: ph.String({ required: true }),
      driveId: ph.String({ required: true }),
      topics: ph.list(ph.String({ required: true })),
      types: ph.list(ph.String({ required: true })),
    },
    type: ph.list(ph.ref(PowerChatBotApp, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      const { driveId, topics, types } = args;
      return subgraph.bots.setApp(by, args.botId, {
        driveId,
        topics: topics ?? null,
        types: types ?? null,
      });
    },
  }),

  schema.mutation("powerChatSetBotAppChanges", {
    description:
      "Says what a bot may change in an app that it reads: a mode for each kind of change named here, the others stay. Whatever is set, nothing happens that the bot's owner and whoever says yes couldn't do themselves. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      botId: ph.String({ required: true }),
      driveId: ph.String({ required: true }),
      changes: ph.list(ph.ref(PowerChatBotAppChangeInput, { required: true }), {
        required: true,
      }),
    },
    type: ph.list(ph.ref(PowerChatBotApp, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      const { botId, driveId, changes } = args;
      return subgraph.bots.setAppChanges(by, botId, driveId, changes);
    },
  }),

  schema.mutation("powerChatRemoveBotApp", {
    description:
      "Has a bot read another app no more, at once. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      botId: ph.String({ required: true }),
      driveId: ph.String({ required: true }),
    },
    type: ph.list(ph.ref(PowerChatBotApp, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.botKeeper(request, args);
      return subgraph.bots.removeApp(by, args.botId, args.driveId);
    },
  }),

  schema.query("powerChatBotChange", {
    description:
      "What a bot proposed to change in another app, as its card shows it. Null when it is gone, or was proposed where the viewer can't look. BOT_CHANGE events tell the rest.",
    args: {
      id: ph.String({ required: true }),
      viewerId: ph.String({ required: true }),
    },
    type: ph.ref(PowerChatBotChange),
    resolve: async ({ args, request, subgraph }) => {
      const { id, viewerId: userId } = args;
      const by = await subgraph.botCallers.changesCaller(request, {
        id,
        userId,
      });
      return by && subgraph.bots.changes.one(by, id);
    },
  }),

  schema.query("powerChatBotChangeToSign", {
    args: {
      id: ph.String({ required: true }),
      userId: ph.String({ required: true }),
    },
    type: ph.Unknown({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.changesCaller(request, args);
      if (!by) throw noChange();
      return subgraph.bots.changes.toSign(by, args.id);
    },
  }),

  schema.mutation("powerChatDecideBotChange", {
    description:
      "Has a proposed change happen, or turns it down: for whoever may change all of it in the app themselves. Whoever comes second gets what came of the first.",
    args: {
      id: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      yes: ph.Boolean({ required: true }),
      signed: ph.Unknown(),
    },
    type: ph.ref(PowerChatBotChange, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await subgraph.botCallers.changesCaller(request, args);
      if (!by) throw noChange();
      return subgraph.bots.changes.decide(by, args.id, args.yes, args.signed);
    },
  }),
];
