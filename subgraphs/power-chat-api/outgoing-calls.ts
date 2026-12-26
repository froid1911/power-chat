/** The calls for webhooks that go out; index.ts has all others. */
import {
  type Context,
  ForbiddenError,
  type SchemaBuilder,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import type { PowerChatApiSubgraph } from "./index.js";
import type { OutgoingBy } from "./outgoing.js";
import { visibleChannelIds } from "./permissions.js";
import {
  PowerChatOutgoingDelivery,
  PowerChatOutgoingHere,
  PowerChatOutgoingInput,
  PowerChatOutgoingSettings,
  PowerChatOutgoingWebhook,
} from "./schema.js";

/** Whose call it is, who must be an administrator. */
async function keeper(
  subgraph: PowerChatApiSubgraph,
  request: Context,
  { serverId, userId }: { serverId: string; userId: string },
): Promise<OutgoingBy> {
  const { state, actor } = await subgraph.moderator(
    request,
    serverId,
    userId,
    "ADMINISTRATOR",
  );
  return { serverId, state, actor, proved: subgraph.vouched(request) };
}

const chat = {
  serverId: ph.String({ required: true }),
  userId: ph.String({ required: true }),
};
const one = { ...chat, webhookId: ph.String({ required: true }) };
const input = ph.ref(PowerChatOutgoingInput, { required: true });

export const outgoingCalls = (
  schema: Pick<SchemaBuilder<PowerChatApiSubgraph>, "query" | "mutation">,
): SubgraphSchemaEntry<PowerChatApiSubgraph>[] => [
  schema.query("powerChatOutgoingWebhooks", {
    description:
      "The webhooks of a chat that send messages to services. For its administrators.",
    args: chat,
    type: ph.ref(PowerChatOutgoingSettings, { required: true }),
    resolve: async ({ args, request, subgraph }) =>
      subgraph.outgoing.list(await keeper(subgraph, request, args)),
  }),

  schema.query("powerChatOutgoingDeliveries", {
    description:
      "What became of the last messages to a service, the newest first. For the chat's administrators.",
    args: one,
    type: ph.list(ph.ref(PowerChatOutgoingDelivery, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const { serverId } = await keeper(subgraph, request, args);
      return subgraph.outgoing.deliveries(serverId, args.webhookId);
    },
  }),

  schema.query("powerChatOutgoingHere", {
    description:
      "Which services listen in a channel, for whoever sees it. Without those that are paused or silent.",
    args: {
      serverId: ph.String({ required: true }),
      channelId: ph.String({ required: true }),
      viewerId: ph.String({ required: true }),
    },
    type: ph.list(ph.ref(PowerChatOutgoingHere, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const { serverId, channelId } = args;
      const actor = subgraph.actor(request, args.viewerId);
      await subgraph.assertCanUseServer(serverId, request, actor);
      const { read } = request.clients;
      const state = await subgraph.requireMember(read, serverId, actor);
      if (!visibleChannelIds(state, actor).has(channelId)) {
        throw new ForbiddenError("to see this channel");
      }
      const proved = subgraph.vouched(request);
      return subgraph.outgoing.here(
        { serverId, state, actor, proved },
        channelId,
      );
    },
  }),

  schema.mutation("powerChatCreateOutgoingWebhook", {
    description:
      "Makes a webhook that sends messages to a service. It needs a name, a word, channels and an address. For the chat's administrators.",
    args: { ...chat, input },
    type: ph.ref(PowerChatOutgoingWebhook, { required: true }),
    resolve: async ({ args, request, subgraph }) =>
      subgraph.outgoing.create(
        await keeper(subgraph, request, args),
        args.input,
      ),
  }),

  schema.mutation("powerChatUpdateOutgoingWebhook", {
    description:
      "Changes a webhook that goes out; what is left out stays. For whoever made it. Other administrators can only pause it.",
    args: { ...one, input },
    type: ph.ref(PowerChatOutgoingWebhook, { required: true }),
    resolve: async ({ args, request, subgraph }) =>
      subgraph.outgoing.update(
        await keeper(subgraph, request, args),
        args.webhookId,
        args.input,
      ),
  }),

  schema.mutation("powerChatDeleteOutgoingWebhook", {
    description:
      "Deletes a webhook that goes out, with its address and its deliveries. Its messages stay. For the chat's administrators.",
    args: one,
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const { serverId } = await keeper(subgraph, request, args);
      await subgraph.outgoing.remove(serverId, args.webhookId);
      return true;
    },
  }),

  schema.mutation("powerChatTestOutgoingWebhook", {
    description:
      "Sends a test to the service and says how it went. Nothing is written in the chat. For whoever made the webhook.",
    args: one,
    type: ph.ref(PowerChatOutgoingDelivery, { required: true }),
    resolve: async ({ args, request, subgraph }) =>
      subgraph.outgoing.test(
        await keeper(subgraph, request, args),
        args.webhookId,
      ),
  }),
];
