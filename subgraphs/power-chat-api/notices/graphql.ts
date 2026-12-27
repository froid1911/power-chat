/** The calls about notifications, and about what was read. */
import { ForbiddenError } from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { GraphQLError } from "graphql";
import type { Entries, Schema } from "../chat-api.js";
import { now } from "../core/time.js";
import { muteUntil, parseSubscription } from "../push-input.js";
import {
  type Level,
  LEVELS,
  removeSubscription,
  saveSubscription,
  setPreference,
} from "../push-store.js";
import {
  PowerChatPushSettings,
  PowerChatPushTest,
  PowerChatUnread,
} from "../schema.js";

export const noticeEntries = (schema: Schema): Entries => [
  schema.query("powerChatUnread", {
    description:
      "What waits for the caller in a server: unread messages and mentions since they last read each channel they may read.",
    args: {
      serverId: ph.String({ required: true }),
      viewerId: ph.String({
        description:
          "Who is looking. Ignored when the request carries a signed-in caller.",
      }),
    },
    type: ph.ref(PowerChatUnread, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      await subgraph.access.assertCanUseServer(
        args.serverId,
        request,
        subgraph.callers.actor(request, args.viewerId ?? ""),
        "ANY",
      );
      return subgraph.unread.unreadOf(
        request.clients.read,
        args.serverId,
        subgraph.callers.actor(request, args.viewerId ?? ""),
      );
    },
  }),

  schema.query("powerChatPushSettings", {
    description:
      "What the signed-in caller wants to be notified of in a server.",
    args: { serverId: ph.String({ required: true }) },
    type: ph.ref(PowerChatPushSettings, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const user = await subgraph.devices.pushMember(
        request,
        args.serverId,
        "ANY",
      );
      return subgraph.devices.pushSettings(user, args.serverId);
    },
  }),

  schema.mutation("powerChatPushSubscribe", {
    description:
      "Sends the signed-in caller's notifications of a server to this browser. Call it again to renew it. False when the push service has ended this address: the browser needs a new one.",
    args: {
      serverId: ph.String({ required: true }),
      endpoint: ph.String({ required: true }),
      p256dh: ph.String({ required: true }),
      auth: ph.String({ required: true }),
      drivePath: ph.String({
        required: true,
        description: "Where the drive is in this browser's Connect.",
      }),
      hideText: ph.Boolean({
        description: "Leave author and text out of notifications.",
      }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const user = await subgraph.devices.pushMember(request, args.serverId);
      return saveSubscription(
        await subgraph.tables.pushes(),
        {
          ...parseSubscription(args),
          userId: user,
          serverId: args.serverId,
          hideText: args.hideText ?? false,
        },
        now(),
      );
    },
  }),

  schema.mutation("powerChatMayTell", {
    description:
      "An open page asks before it tells the signed-in caller of a new message, with a notification, a note in the app or a sound. True for the first page of a browser, whose push is left out then; false when the message was read, was told of there already, or shows in a window that the caller uses.",
    args: {
      messageId: ph.String({ required: true }),
      device: ph.String({
        required: true,
        description:
          "This browser's push endpoint, or any text that stands for it without one.",
      }),
      windowId: ph.String({ required: true }),
      inFront: ph.Boolean({
        description:
          "Whether the window is in front of the caller. Otherwise it is no longer taken for in use.",
      }),
    },
    type: ph.Boolean({ required: true }),
    resolve: ({ args, request, subgraph }) =>
      subgraph.telling.mayTell(subgraph.devices.pushUser(request), {
        messageId: args.messageId,
        device: args.device,
        windowId: args.windowId,
        inFront: !!args.inFront,
      }),
  }),

  schema.mutation("powerChatPushTest", {
    description:
      "Sends one of the signed-in caller's own devices a notification, to see whether it arrives there.",
    args: {
      serverId: ph.String({ required: true }),
      endpoint: ph.String({ required: true }),
    },
    type: ph.ref(PowerChatPushTest, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const user = await subgraph.devices.pushMember(request, args.serverId);
      return subgraph.devices.testPush(user, args.serverId, args.endpoint);
    },
  }),

  schema.mutation("powerChatPushUnsubscribe", {
    description:
      "Stops the signed-in caller's notifications in a browser: of one server, or of all.",
    args: {
      endpoint: ph.String({ required: true }),
      serverId: ph.String(),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      await removeSubscription(
        await subgraph.tables.pushes(),
        args.endpoint,
        subgraph.devices.pushUser(request),
        args.serverId ?? undefined,
      );
      return true;
    },
  }),

  schema.mutation("powerChatPushLevel", {
    description:
      "Sets what the signed-in caller is notified of in a server: ALL, MENTIONS or NOTHING.",
    args: {
      serverId: ph.String({ required: true }),
      level: ph.String({ required: true }),
    },
    type: ph.ref(PowerChatPushSettings, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const user = await subgraph.devices.pushMember(
        request,
        args.serverId,
        "ANY",
      );
      if (!LEVELS.includes(args.level as Level)) {
        throw new GraphQLError("The level is ALL, MENTIONS or NOTHING.");
      }
      await setPreference(
        await subgraph.tables.pushes(),
        user,
        args.serverId,
        "",
        { level: args.level as Level },
      );
      return subgraph.devices.pushSettings(user, args.serverId);
    },
  }),

  schema.mutation("powerChatMute", {
    description:
      "Mutes a server, or one of its channels, for the signed-in caller on all their devices.",
    args: {
      serverId: ph.String({ required: true }),
      channelId: ph.String(),
      minutes: ph.Int({
        required: true,
        description: "How long; -1 until it is unmuted, 0 to unmute.",
      }),
    },
    type: ph.ref(PowerChatPushSettings, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const user = await subgraph.devices.pushMember(
        request,
        args.serverId,
        "ANY",
      );
      if (args.channelId) {
        const { visible } = await subgraph.access.viewOf(
          request.clients.read,
          args.serverId,
          user,
        );
        if (!visible.has(args.channelId)) {
          throw new ForbiddenError("to mute this channel");
        }
      }
      await setPreference(
        await subgraph.tables.pushes(),
        user,
        args.serverId,
        args.channelId ?? "",
        { mutedUntil: muteUntil(args.minutes, Date.now()) },
      );
      return subgraph.devices.pushSettings(user, args.serverId);
    },
  }),

  schema.mutation("powerChatMarkRead", {
    description:
      "Moves the caller's read position in a channel up to `at`, the time of the newest message they have seen (now by default). It never moves back.",
    args: {
      serverId: ph.String({ required: true }),
      channelId: ph.String({ required: true }),
      at: ph.String(),
      viewerId: ph.String({
        description:
          "Who is reading. Ignored when the request carries a signed-in caller.",
      }),
    },
    type: ph.Boolean({ required: true }),
    resolve: ({ args, request, subgraph }) =>
      subgraph.unread.markSeen(request, args),
  }),
];
