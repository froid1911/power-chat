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
  PowerChatNewOutgoingKey,
  PowerChatOutgoingKeyUse,
  PowerChatOutgoingDelivery,
  PowerChatOutgoingEvent,
  PowerChatOutgoingHere,
  PowerChatOutgoingInput,
  PowerChatOutgoingSettings,
  PowerChatOutgoingWebhook,
  PowerChatWebhookDelivery,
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

  schema.query("powerChatOutgoingEvents", {
    description:
      "What a service got lately that was no order to it, the newest first: the messages of channels where it reads along, and what arrived at its own address. For the chat's administrators.",
    args: one,
    type: ph.list(ph.ref(PowerChatOutgoingEvent, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const { serverId } = await keeper(subgraph, request, args);
      return subgraph.outgoing.eventsOf(serverId, args.webhookId);
    },
  }),

  schema.query("powerChatOutgoingArrivals", {
    description:
      "What became of the last things that others sent to a bot's own address, the newest first. For the chat's administrators.",
    args: one,
    type: ph.list(ph.ref(PowerChatWebhookDelivery, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const { serverId } = await keeper(subgraph, request, args);
      return subgraph.outgoing.arrivals(serverId, args.webhookId);
    },
  }),

  schema.query("powerChatOutgoingKeyUses", {
    description:
      "The last messages that a bot's program wrote or changed with a key, the newest first. Not what it answered over the addresses for answers. For the chat's administrators.",
    args: one,
    type: ph.list(ph.ref(PowerChatOutgoingKeyUse, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const { serverId } = await keeper(subgraph, request, args);
      return subgraph.outgoing.keyUses(serverId, args.webhookId);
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

  schema.mutation("powerChatMakeOutgoingKey", {
    description:
      "Makes a key for a bot's program and shows it, this once. A bot has two at most, so that one can take the other's place. For whoever runs the bot.",
    args: one,
    type: ph.ref(PowerChatNewOutgoingKey, { required: true }),
    resolve: async ({ args, request, subgraph }) =>
      subgraph.outgoing.keeping.makeKey(
        await keeper(subgraph, request, args),
        args.webhookId,
      ),
  }),

  schema.mutation("powerChatRevokeOutgoingKey", {
    description:
      "Takes a key away: from now on it is good for nothing. With `endAnswers`, neither is any address for answers that the bot has got, and what waits ends with a note: for a key that somebody else may have. False when it was gone already. For whoever runs the bot.",
    args: {
      ...one,
      keyId: ph.String({ required: true }),
      endAnswers: ph.Boolean(),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) =>
      subgraph.outgoing.keeping.revokeKey(
        await keeper(subgraph, request, args),
        args.webhookId,
        args.keyId,
        args.endAnswers ?? false,
      ),
  }),

  schema.mutation("powerChatHandOverOutgoingWebhook", {
    description:
      "Offers a bot to another administrator, who becomes its owner by accepting; without `toId`, takes the offer back. A change of the bot takes it back, too. For whoever runs the bot, and without `toId` also for whom it is offered to, who declines it.",
    args: { ...one, toId: ph.String() },
    type: ph.ref(PowerChatOutgoingWebhook, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await keeper(subgraph, request, args);
      const { webhookId, toId } = args;
      await subgraph.outgoing.keeping.offer(by, webhookId, toId ?? null);
      return subgraph.outgoing.show(by, webhookId);
    },
  }),

  schema.mutation("powerChatAcceptOutgoingWebhook", {
    description:
      "Accepts a bot that its owner offers to the caller. Address, secret and settings stay; its keys go. What a program has still to pick up or to acknowledge ends, and the chat is told. `mark` is the one that the caller saw with its settings: it is refused if they changed since.",
    args: { ...one, mark: ph.String({ required: true }) },
    type: ph.ref(PowerChatOutgoingWebhook, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await keeper(subgraph, request, args);
      await subgraph.outgoing.keeping.accept(by, args.webhookId, args.mark);
      return subgraph.outgoing.show(by, args.webhookId);
    },
  }),

  schema.mutation("powerChatTakeOverOutgoingWebhook", {
    description:
      "Takes over a bot whose owner is no administrator any more. Its address, secret, keys and scopes are wiped, and it is paused. For the chat's administrators.",
    args: one,
    type: ph.ref(PowerChatOutgoingWebhook, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await keeper(subgraph, request, args);
      await subgraph.outgoing.keeping.takeOver(by, args.webhookId);
      return subgraph.outgoing.show(by, args.webhookId);
    },
  }),

  schema.mutation("powerChatReadAlongOutgoingWebhook", {
    description:
      "Lets a bot read along in one of its channels, or ends that: it then gets every message that people write there from now on, and the channel is told. `isPrivate` is how the caller saw the channel; it is refused if that changed. It ends by itself with another owner, when the channel becomes private and when somebody tells the bot to be quiet there. For whoever runs the bot.",
    args: {
      ...one,
      channelId: ph.String({ required: true }),
      on: ph.Boolean({ required: true }),
      isPrivate: ph.Boolean({ required: true }),
    },
    type: ph.ref(PowerChatOutgoingWebhook, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await keeper(subgraph, request, args);
      const { webhookId, channelId, on, isPrivate } = args;
      const how = { on, isPrivate };
      await subgraph.outgoing.reading.change(by, webhookId, channelId, how);
      return subgraph.outgoing.show(by, webhookId);
    },
  }),

  schema.mutation("powerChatPutOutgoingAddress", {
    description:
      "Gives a bot an address of its own, always a new one, or lets what arrives at the one it has appear in another of its channels. What GitHub sends there, or anything in the format of Discord or Slack, becomes a message of the bot. `isPrivate` is how the caller saw the channel; it is refused if that changed. The address ends when somebody else gets the bot. For whoever runs the bot, signed in.",
    args: {
      ...one,
      channelId: ph.String({ required: true }),
      isPrivate: ph.Boolean({ required: true }),
    },
    type: ph.ref(PowerChatOutgoingWebhook, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await keeper(subgraph, request, args);
      const { webhookId, channelId, isPrivate } = args;
      const { addresses } = subgraph.outgoing;
      await addresses.put(by, webhookId, channelId, isPrivate);
      return subgraph.outgoing.show(by, webhookId);
    },
  }),

  schema.mutation("powerChatRenewOutgoingAddress", {
    description:
      "Gives a bot another address of its own. The old one is dead at once, and what came in there and still waits doesn't go to the service. For whoever runs the bot, signed in.",
    args: one,
    type: ph.ref(PowerChatOutgoingWebhook, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await keeper(subgraph, request, args);
      await subgraph.outgoing.addresses.renew(by, args.webhookId);
      return subgraph.outgoing.show(by, args.webhookId);
    },
  }),

  schema.mutation("powerChatDeleteOutgoingAddress", {
    description:
      "Takes a bot's own address away. What appeared through it stays. For whoever runs the bot.",
    args: one,
    type: ph.ref(PowerChatOutgoingWebhook, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await keeper(subgraph, request, args);
      await subgraph.outgoing.addresses.remove(by, args.webhookId);
      return subgraph.outgoing.show(by, args.webhookId);
    },
  }),

  schema.mutation("powerChatPassOnOutgoingWebhook", {
    description:
      "Has what arrives at a bot's own address go to its service, too, or ends that: as `trigger`, at most 6 times an hour, with up to 10 messages each. The channel is told. Strangers may have written it. `isPrivate` is how the caller saw the channel where it appears. It ends by itself for the same reasons as reading along. For whoever runs the bot.",
    args: {
      ...one,
      on: ph.Boolean({ required: true }),
      isPrivate: ph.Boolean({ required: true }),
    },
    type: ph.ref(PowerChatOutgoingWebhook, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const by = await keeper(subgraph, request, args);
      const { webhookId, on, isPrivate } = args;
      await subgraph.outgoing.passing.switch(by, webhookId, { on, isPrivate });
      return subgraph.outgoing.show(by, webhookId);
    },
  }),

  schema.mutation("powerChatQuietOutgoingWebhook", {
    description:
      "Has a bot of a service hear and write nothing in a channel, for whoever may write there, or again, for the chat's administrators. As powerChatQuietBot does for one of an AI.",
    args: {
      ...one,
      channelId: ph.String({ required: true }),
      quiet: ph.Boolean({ required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const { serverId, webhookId, channelId, quiet } = args;
      if (!quiet) await keeper(subgraph, request, args);
      const actor = subgraph.actor(request, args.userId);
      await subgraph.assertCanUseServer(serverId, request, actor);
      const { read } = request.clients;
      const state = await subgraph.requireMember(read, serverId, actor);
      const by = { serverId, state, actor };
      await subgraph.outgoing.keeping.quiet(by, webhookId, channelId, quiet);
      return true;
    },
  }),
];
