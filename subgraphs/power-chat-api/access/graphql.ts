/** The calls about bans and guests. */
import { ph } from "document-model";
import type { Entries, Schema } from "../chat-api.js";
import { PowerChatBanEffect, PowerChatModeration } from "../schema.js";
import { RENOWN_ADDRESS } from "./addresses.js";

export const accessEntries = (schema: Schema): Entries => [
  schema.query("powerChatBanned", {
    description:
      "Whether a ban keeps the caller out of the chat in a drive: a refusal with the code BANNED if so, false for everyone else. For the app where Connect can't open the drive.",
    args: { driveId: ph.String({ required: true }) },
    type: ph.Boolean({ required: true }),
    // The door in front of every call has refused whom it concerns.
    resolve: () => false,
  }),

  schema.query("powerChatModeration", {
    description:
      "Who is banned from a server, and whether it lets guests in. For who may manage the server.",
    args: {
      serverId: ph.String({ required: true }),
      actorId: ph.String({ required: true }),
    },
    type: ph.ref(PowerChatModeration, { required: true }),
    resolve: ({ args, request, subgraph }) =>
      subgraph.bans.overview(request, args),
  }),

  schema.query("powerChatBanEffect", {
    description:
      "What banning someone would do, before it is done: what becomes of their access to the chat's drive, what stays open to them, and why the caller can't ban them. For who may manage the server.",
    args: {
      serverId: ph.String({ required: true }),
      actorId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
    },
    type: ph.ref(PowerChatBanEffect, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const { actor, state } = await subgraph.access.moderator(
        request,
        args.serverId,
        args.actorId,
      );
      return subgraph.bans.banEffect(
        request.clients.read,
        args.serverId,
        actor,
        RENOWN_ADDRESS.test(args.userId)
          ? args.userId.toLowerCase()
          : args.userId,
        state,
      );
    },
  }),

  schema.mutation("powerChatBan", {
    description:
      "Keeps a person out of a server for good: removes them from its members, takes their access to its drive away, and closes Power Chat to them as far as this chat was their way in. Refused for whoever administers the drive more than the caller.",
    args: {
      serverId: ph.String({ required: true }),
      actorId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      reason: ph.String(),
      keepGuestsOut: ph.Boolean({
        description:
          "Whether to keep guests out of the server from now on as well, so that nobody comes back as one.",
      }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const { actor, state } = await subgraph.access.moderator(
        request,
        args.serverId,
        args.actorId,
      );
      // Both or neither: asked before anyone is banned.
      if (args.keepGuestsOut) {
        subgraph.bans.assertMayCloseToGuests(request, state);
      }
      const userId = RENOWN_ADDRESS.test(args.userId)
        ? args.userId.toLowerCase()
        : args.userId.slice(0, 255);
      await subgraph.bans.ban(
        request.clients,
        args.serverId,
        actor,
        userId,
        args.reason ?? "",
      );
      if (args.keepGuestsOut) {
        await subgraph.bans.setGuests(args.serverId, false);
      }
      return true;
    },
  }),

  schema.mutation("powerChatCloseDrive", {
    description:
      "Takes away the access to the chat's drive that a banned person still has, as after a ban from before 1.17.0. Lifting the ban gives it back.",
    args: {
      serverId: ph.String({ required: true }),
      actorId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const { actor } = await subgraph.access.moderator(
        request,
        args.serverId,
        args.actorId,
      );
      await subgraph.bans.closeDrive(
        request.clients,
        args.serverId,
        actor,
        args.userId,
      );
      return true;
    },
  }),

  schema.mutation("powerChatUnban", {
    description:
      "Lets a banned person in again, and gives back what the ban took: their access to the drive, their roles and their place in private channels.",
    args: {
      serverId: ph.String({ required: true }),
      actorId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const { actor } = await subgraph.access.moderator(
        request,
        args.serverId,
        args.actorId,
      );
      // Their open window tries the door again.
      await subgraph.bans.unban(
        request.clients,
        args.serverId,
        actor,
        args.userId,
      );
      return true;
    },
  }),

  schema.mutation("powerChatAllowGuests", {
    description:
      "Lets people in who aren't signed in with Renown, or keeps them out.",
    args: {
      serverId: ph.String({ required: true }),
      actorId: ph.String({ required: true }),
      allowed: ph.Boolean({ required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const { state } = await subgraph.access.moderator(
        request,
        args.serverId,
        args.actorId,
      );
      if (!args.allowed) subgraph.bans.assertMayCloseToGuests(request, state);
      await subgraph.bans.setGuests(args.serverId, args.allowed);
      return true;
    },
  }),
];
