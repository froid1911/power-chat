/** The subscriptions through which open apps hear what happens. */
import { ph } from "document-model";
import { subscribe } from "../bus.js";
import type { Entries, Schema } from "../chat-api.js";
import { PowerChatEvent } from "../schema.js";
import { wrapEvents } from "./live-events.js";

export const liveEntries = (schema: Schema): Entries => [
  schema.subscription("powerChatMyEvents", {
    description:
      "Live events of all the caller's direct conversations and groups.",
    args: { viewerId: ph.String({ required: true }) },
    type: ph.ref(PowerChatEvent, { required: true }),
    subscribe: ({ args, request, subgraph }) => {
      const viewer = subgraph.talks.correspondent(request, args.viewerId);
      return Promise.resolve(
        wrapEvents(
          "powerChatMyEvents",
          subscribe(null, viewer),
          subgraph.live.ownEvents(viewer),
        ),
      );
    },
  }),

  schema.subscription("powerChatEvents", {
    description:
      "Live events of one server: messages created, edited and deleted, reactions, typing and presence.",
    args: {
      serverId: ph.String({ required: true }),
      viewerId: ph.String({
        description:
          "Who is looking. Ignored when the request carries a signed-in caller.",
      }),
    },
    type: ph.ref(PowerChatEvent, { required: true }),
    subscribe: async ({ args, request, subgraph }) => {
      await subgraph.access.assertCanUseServer(
        args.serverId,
        request,
        subgraph.callers.actor(request, args.viewerId ?? ""),
        "ANY",
      );
      const viewer = subgraph.callers.actor(request, args.viewerId ?? "");
      return wrapEvents(
        "powerChatEvents",
        subscribe(args.serverId, viewer),
        subgraph.live.eventFilter(args.serverId, viewer),
      );
    },
  }),
];
