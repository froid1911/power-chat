/** The calls about who is here, voice rooms, and ringing people. */
import { ph } from "document-model";
import { publish } from "../bus.js";
import type { Entries, Schema } from "../chat-api.js";
import { cache, online } from "../core/cache.js";
import { now } from "../core/time.js";
import {
  PowerChatConversationCall,
  PowerChatPresenceUser,
  PowerChatVoicePass,
} from "../schema.js";
import { isEmoji, Pace } from "../voice.js";

export const roomEntries = (schema: Schema): Entries => [
  schema.query("powerChatPresence", {
    description:
      "Who is online on a server, and who sits in which voice channel.",
    args: {
      serverId: ph.String({ required: true }),
      viewerId: ph.String({
        description:
          "Who is looking. Ignored when the request carries a signed-in caller.",
      }),
    },
    type: ph.list(ph.ref(PowerChatPresenceUser, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      await subgraph.access.assertCanUseServer(
        args.serverId,
        request,
        subgraph.callers.actor(request, args.viewerId ?? ""),
        "ANY",
      );
      return subgraph.here.presenceFor(
        request.clients.read,
        args.serverId,
        subgraph.callers.actor(request, args.viewerId ?? ""),
      );
    },
  }),

  schema.mutation("powerChatTyping", {
    description: "Tells the channel the caller is typing. Nothing is stored.",
    args: {
      serverId: ph.String({ required: true }),
      channelId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      userName: ph.String({ required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: ({ args, request, subgraph }) =>
      subgraph.here.typing(request, args),
  }),

  schema.mutation("powerChatHeartbeat", {
    description:
      "Keeps the caller online and in a voice channel. Nothing is stored; presence expires after 75 seconds.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      userName: ph.String({ required: true }),
      avatarColor: ph.String(),
      voiceChannelId: ph.String(),
      muted: ph.Boolean(),
      hand: ph.Boolean({
        description: "Whether the caller's hand is up in the voice room.",
      }),
      leaving: ph.Boolean(),
      windowId: ph.String({
        description: "Tells the caller's open windows apart.",
      }),
      active: ph.Boolean({
        description:
          "Whether the caller is using this window now. While one is, their devices get no push notifications.",
      }),
      chimes: ph.String({
        description:
          "Sent while this window makes its own sounds: this browser's push endpoint, which gets no notification of a call that rings here, or any other text without one.",
      }),
    },
    type: ph.list(ph.ref(PowerChatPresenceUser, { required: true }), {
      required: true,
    }),
    resolve: ({ args, request, subgraph }) =>
      subgraph.here.heartbeat(request, args),
  }),

  schema.mutation("powerChatCallReact", {
    description:
      "Shows an emoji to everyone in the voice room the caller is in. Nothing is stored. False when the caller isn't in that room, or reacts too fast.",
    args: {
      serverId: ph.String({ required: true }),
      channelId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      emoji: ph.String({ required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      await subgraph.access.assertCanUseServer(
        args.serverId,
        request,
        subgraph.callers.actor(request, args.userId),
        "ANY",
      );
      if (!isEmoji(args.emoji)) return false;
      const userId = subgraph.voice.voiceUser(request, args.userId);
      // Only who may be there shows up there; see the heartbeat.
      const person = online().of(args.serverId, userId, Date.now());
      if (person?.voiceChannelId !== args.channelId) return false;
      const pace = (cache().callReactions ??= new Pace(10, 3000));
      if (!pace.allows(userId, Date.now())) return false;
      publish({
        kind: "CALL_REACTION",
        serverId: args.serverId,
        channelId: args.channelId,
        user: person,
        emoji: args.emoji,
        at: now(),
      });
      return true;
    },
  }),

  schema.mutation("powerChatJoinVoice", {
    description:
      "Lets the caller into a voice channel: where to connect, and a pass for its room that is good for five minutes. Ends a call they are in elsewhere. Needs LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET on Switchboard.",
    args: {
      serverId: ph.String({ required: true }),
      channelId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      userName: ph.String({ required: true }),
      windowId: ph.String({
        required: true,
        description: "The caller's window, which the call runs in.",
      }),
      rejoin: ph.Boolean({
        description:
          "Whether the window lost this call and comes back by itself. Refused when the caller has joined elsewhere since.",
      }),
    },
    type: ph.ref(PowerChatVoicePass, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      await subgraph.access.assertCanUseServer(
        args.serverId,
        request,
        subgraph.callers.actor(request, args.userId),
        "ANY",
      );
      const id = subgraph.voice.voiceUser(request, args.userId);
      const shown = await subgraph.names.shownAs(request, args.serverId, id, {
        name: args.userName,
      });
      return subgraph.voice.joinVoice(
        request.clients.read,
        args.serverId,
        args.channelId,
        {
          id,
          name: shown.name.slice(0, 100),
          windowId: args.windowId.slice(0, 64),
          rejoin: args.rejoin ?? false,
        },
      );
    },
  }),

  schema.query("powerChatCalls", {
    description:
      "The calls in the caller's direct conversations and groups that ring or run now. Nothing is stored but a message in the conversation. Asking counts as showing the ones that ring for the caller: those in the call are told so.",
    args: {
      viewerId: ph.String({ required: true }),
      windowId: ph.String({
        description:
          "Tells the caller's open windows apart: each that comes to a call late has time to take it.",
      }),
    },
    type: ph.list(ph.ref(PowerChatConversationCall, { required: true }), {
      required: true,
    }),
    resolve: ({ args, request, subgraph }) =>
      subgraph.ringing.callsOf(
        subgraph.talks.correspondent(request, args.viewerId),
        args.windowId,
      ),
  }),

  schema.mutation("powerChatRing", {
    description:
      "Rings the others in a conversation whose voice channel the caller has joined, for 45 seconds, on their devices too.",
    args: {
      serverId: ph.String({
        required: true,
        description: "The conversation.",
      }),
      userId: ph.String({ required: true }),
      video: ph.Boolean({
        description: "Whether the caller has their camera on.",
      }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      await subgraph.access.assertCanUseServer(
        args.serverId,
        request,
        subgraph.callers.actor(request, args.userId),
        "ANY",
      );
      await subgraph.ringing.ringOthers(
        request.clients,
        args.serverId,
        subgraph.voice.voiceUser(request, args.userId),
        args.video ?? false,
      );
      return true;
    },
  }),

  schema.mutation("powerChatAnswer", {
    description:
      "Takes a call that rings for the caller, or declines it, on all their devices. Whoever takes it joins its voice channel next. False when the call is over.",
    args: {
      serverId: ph.String({
        required: true,
        description: "The conversation.",
      }),
      userId: ph.String({ required: true }),
      accept: ph.Boolean({ required: true }),
      windowId: ph.String({
        required: true,
        description: "The caller's window, which the call will run in.",
      }),
      endpoint: ph.String({
        description:
          "The push endpoint of this browser, which needs no word of it.",
      }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      await subgraph.access.assertCanUseServer(
        args.serverId,
        request,
        subgraph.callers.actor(request, args.userId),
        "ANY",
      );
      return subgraph.ringing.calls.answer(
        args.serverId,
        subgraph.voice.voiceUser(request, args.userId),
        args.accept,
        args.windowId.slice(0, 64),
        args.endpoint?.slice(0, 1024),
      );
    },
  }),
];
