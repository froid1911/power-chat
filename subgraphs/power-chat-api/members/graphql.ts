/** The calls about a server's members and their names, and about its settings. */
import { ph } from "document-model";
import { GraphQLError } from "graphql";
import type { Entries, Schema } from "../chat-api.js";
import {
  PowerChatChannelPicture,
  PowerChatNameKind,
  PowerChatOwnProfile,
  PowerChatProfiles,
} from "../schema.js";

export const memberEntries = (schema: Schema): Entries => [
  schema.query("powerChatProfiles", {
    description:
      "The signed-in members of a server or conversation, with their names from Renown as last known. Asks Renown again in the background when that is old.",
    args: {
      serverId: ph.String({ required: true }),
      viewerId: ph.String(),
      fresh: ph.Boolean({
        description:
          "Whether to wait a moment for the caller's own newest profile.",
      }),
    },
    type: ph.ref(PowerChatProfiles, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const viewer = subgraph.callers.actor(request, args.viewerId ?? "");
      await subgraph.access.assertCanUseServer(
        args.serverId,
        request,
        viewer,
        "ANY",
      );
      const { read } = request.clients;
      if (args.fresh && subgraph.callers.vouched(request)) {
        await subgraph.names.book.latest(viewer);
        if (!(await subgraph.servers.isConversation(read, args.serverId))) {
          // The names known so far do, should this fail.
          await subgraph.names
            .takeRenownNames(args.serverId)
            .catch(() => undefined);
        }
      }
      subgraph.names.tendProfiles(args.serverId);
      return subgraph.names.profilesIn(read, args.serverId, viewer);
    },
  }),

  schema.query("powerChatOwnProfile", {
    description:
      "The signed-in caller's name at Renown. Null for guests, and on a Switchboard that doesn't check identity.",
    args: {},
    type: ph.ref(PowerChatOwnProfile),
    resolve: async ({ request, subgraph }) => {
      const address = request.user?.address;
      if (!address || !subgraph.callers.vouched(request)) return null;
      const profile = await subgraph.names.book.latest(address.toLowerCase());
      return {
        known: profile !== undefined,
        name: profile?.name ?? null,
        names: [...(profile?.names ?? [])],
        hasPicture: false,
      };
    },
  }),

  schema.mutation("powerChatJoin", {
    description: "Adds the caller to a server's members.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      userName: ph.String({ required: true }),
      avatarColor: ph.String(),
      update: ph.Boolean({
        description:
          "Whether to change the name and color of a caller who is a member already. A device that only opens the chat says false.",
      }),
    },
    type: ph.Boolean({ required: true }),
    resolve: ({ args, request, subgraph }) =>
      subgraph.joining.join(request, args),
  }),

  schema.mutation("powerChatChooseName", {
    description:
      "Has the signed-in caller go by another of the names Renown has for them, in every chat of this Switchboard.",
    args: {
      serverId: ph.String({ required: true }),
      kind: ph.ref(PowerChatNameKind, { required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      await subgraph.access.assertCanUseServer(args.serverId, request);
      const address = request.user?.address;
      if (!address || !subgraph.callers.vouched(request)) {
        throw new GraphQLError("Sign in with Renown to choose a name.", {
          extensions: { code: "SIGN_IN" },
        });
      }
      if (
        !(await subgraph.names.book.choose(address.toLowerCase(), args.kind))
      ) {
        throw new GraphQLError("Renown has no such name for you now.", {
          extensions: { code: "NO_SUCH_NAME" },
        });
      }
      // The person's other chats follow the next time someone is there.
      await subgraph.names.takeRenownNames(args.serverId, request.clients);
      return true;
    },
  }),

  schema.query("powerChatChannelPictures", {
    args: { serverId: ph.String({ required: true }), viewerId: ph.String() },
    type: ph.list(ph.ref(PowerChatChannelPicture, { required: true }), {
      required: true,
    }),
    resolve: ({ args, request, subgraph }) =>
      subgraph.managing.pictures(request, args.serverId, args.viewerId ?? ""),
  }),

  schema.mutation("powerChatSetChannelPicture", {
    description: "Sets a channel's picture. Null removes it.",
    args: {
      serverId: ph.String({ required: true }),
      actorId: ph.String({ required: true }),
      channelId: ph.String({ required: true }),
      picture: ph.String(),
    },
    type: ph.Boolean({ required: true }),
    resolve: ({ args, request, subgraph }) =>
      subgraph.managing.setChannelPicture(request, args),
  }),

  schema.mutation("powerChatManage", {
    description:
      "Applies Chat Server actions (channels, roles, profile) after checking the caller's permissions. `actions` is a JSON list of { type, input }.",
    args: {
      serverId: ph.String({ required: true }),
      actorId: ph.String({ required: true }),
      actions: ph.String({ required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: ({ args, request, subgraph }) =>
      subgraph.managing.manage(request, args),
  }),
];
