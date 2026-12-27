/** The calls that set up webhooks through which services write into channels. */
import { ph } from "document-model";
import type { Entries, Schema } from "./chat-api.js";
import {
  PowerChatWebhook,
  PowerChatWebhookDelivery,
  PowerChatWebhookFace,
  PowerChatWebhookSignature,
} from "./schema.js";

export const webhookEntries = (schema: Schema): Entries => [
  schema.query("powerChatWebhooks", {
    description:
      "A chat's webhooks, with their addresses. For its administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
    },
    type: ph.list(ph.ref(PowerChatWebhook, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const { serverId, userId } = args;
      const { state } = await subgraph.access.moderator(
        request,
        serverId,
        userId,
        "ADMINISTRATOR",
      );
      return subgraph.webhooks.list(serverId, state);
    },
  }),

  schema.query("powerChatWebhookDeliveries", {
    description:
      "What became of the last deliveries to a webhook, the newest first. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      webhookId: ph.String({ required: true }),
    },
    type: ph.list(ph.ref(PowerChatWebhookDelivery, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const { serverId, userId, webhookId } = args;
      await subgraph.access.moderator(
        request,
        serverId,
        userId,
        "ADMINISTRATOR",
      );
      return subgraph.webhooks.deliveries(serverId, webhookId);
    },
  }),

  schema.query("powerChatWebhookFaces", {
    description:
      "The names and pictures of a chat's webhooks, for every member.",
    args: {
      serverId: ph.String({ required: true }),
      viewerId: ph.String({ required: true }),
    },
    type: ph.list(ph.ref(PowerChatWebhookFace, { required: true }), {
      required: true,
    }),
    resolve: async ({ args, request, subgraph }) => {
      const viewer = subgraph.callers.actor(request, args.viewerId);
      await subgraph.access.assertCanUseServer(args.serverId, request, viewer);
      await subgraph.access.requireMember(
        request.clients.read,
        args.serverId,
        viewer,
      );
      const outgoing = await subgraph.outgoing
        .faces(args.serverId)
        .catch(() => []);
      return [...(await subgraph.webhooks.faces(args.serverId)), ...outgoing];
    },
  }),

  schema.mutation("powerChatSaveWebhook", {
    description:
      "Makes a webhook, or changes the one that `webhookId` names. Without `secret` it keeps the one it has. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      webhookId: ph.String(),
      name: ph.String({ required: true }),
      color: ph.String(),
      picture: ph.String({
        description: "A PNG, JPEG or WebP of at most 48 KB, as a data URL.",
      }),
      channelId: ph.String({ required: true }),
      signature: ph.ref(PowerChatWebhookSignature, { required: true }),
      signatureHeader: ph.String(),
      secret: ph.String(),
      mentions: ph.Boolean({ required: true }),
    },
    type: ph.ref(PowerChatWebhook, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const { serverId, userId, webhookId, ...input } = args;
      const { state, actor } = await subgraph.access.moderator(
        request,
        serverId,
        userId,
        "ADMINISTRATOR",
      );
      return subgraph.webhooks.save(
        serverId,
        state,
        actor,
        webhookId ?? null,
        input,
      );
    },
  }),

  schema.mutation("powerChatPauseWebhook", {
    description:
      "Has a webhook write no more, or again. Whoever has it write again is responsible for it from then on. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      webhookId: ph.String({ required: true }),
      paused: ph.Boolean({ required: true }),
    },
    type: ph.ref(PowerChatWebhook, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const { serverId, userId, webhookId, paused } = args;
      const { state, actor } = await subgraph.access.moderator(
        request,
        serverId,
        userId,
        "ADMINISTRATOR",
      );
      return subgraph.webhooks.pause(serverId, state, actor, webhookId, paused);
    },
  }),

  schema.mutation("powerChatRenewWebhook", {
    description:
      "Gives a webhook a new address. The old one leads nowhere from then on. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      webhookId: ph.String({ required: true }),
    },
    type: ph.ref(PowerChatWebhook, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const { serverId, userId, webhookId } = args;
      const { state } = await subgraph.access.moderator(
        request,
        serverId,
        userId,
        "ADMINISTRATOR",
      );
      return subgraph.webhooks.renew(serverId, state, webhookId);
    },
  }),

  schema.mutation("powerChatTestWebhook", {
    description:
      "Has a webhook write a message to try it out, and says what became of it. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      webhookId: ph.String({ required: true }),
    },
    type: ph.ref(PowerChatWebhookDelivery, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const { serverId, userId, webhookId } = args;
      await subgraph.access.moderator(
        request,
        serverId,
        userId,
        "ADMINISTRATOR",
      );
      return subgraph.webhooks.test(serverId, webhookId);
    },
  }),

  schema.mutation("powerChatDeleteWebhook", {
    description:
      "Deletes a webhook, its address and what is known of its deliveries. Its messages stay. For the chat's administrators.",
    args: {
      serverId: ph.String({ required: true }),
      userId: ph.String({ required: true }),
      webhookId: ph.String({ required: true }),
    },
    type: ph.Boolean({ required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const { serverId, userId, webhookId } = args;
      await subgraph.access.moderator(
        request,
        serverId,
        userId,
        "ADMINISTRATOR",
      );
      await subgraph.webhooks.remove(serverId, webhookId);
      return true;
    },
  }),
];
