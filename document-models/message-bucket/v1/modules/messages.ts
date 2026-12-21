/**
 * The Message Bucket operations: open the bucket for a channel, post, edit,
 * delete and react to messages, and seal the bucket when it is full.
 *
 * Edits, deletions and reactions still apply after the bucket is sealed:
 * sealing only stops new messages.
 */
import { ph } from "document-model";
import { messageBucketModel } from "../definition.js";
import {
  AlreadyInitialized,
  BucketFull,
  BucketSealed,
  DuplicateMessage,
  EmptyMessage,
  InvalidCapacity,
  MessageDeleted,
  MissingMessage,
  NotInitialized,
} from "../errors.js";

export const MAX_CAPACITY = 10_000;
export const MAX_MESSAGE_LENGTH = 4000;

function cleanContent(content: string): string | undefined {
  const trimmed = content.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_MESSAGE_LENGTH) {
    return undefined;
  }
  return trimmed;
}

export const messageBucketMessages = messageBucketModel.module("messages", {
  operations: ({ global }) => ({
    initBucket: global({
      input: ph.input({
        fields: {
          serverId: ph.PHID({ required: true }),
          channelId: ph.OID({ required: true }),
          sequence: ph.Int({ required: true }),
          capacity: ph.Int({ required: true }),
          openedAt: ph.DateTime({ required: true }),
        },
      }),
      errors: [AlreadyInitialized, InvalidCapacity],
      reduce(state, input, { errors }) {
        if (state.channelId !== null) {
          throw new errors.AlreadyInitialized(
            `The bucket belongs to channel ${state.channelId}.`,
          );
        }
        if (
          !Number.isInteger(input.capacity) ||
          input.capacity < 1 ||
          input.capacity > MAX_CAPACITY
        ) {
          throw new errors.InvalidCapacity(
            `Capacity ${input.capacity} is outside 1 to ${MAX_CAPACITY}.`,
          );
        }
        state.serverId = input.serverId;
        state.channelId = input.channelId;
        state.sequence = input.sequence;
        state.capacity = input.capacity;
        state.openedAt = input.openedAt;
      },
    }),

    postMessage: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          authorId: ph.String({ required: true }),
          authorName: ph.String({ required: true }),
          authorColor: ph.String(),
          content: ph.String({ required: true }),
          createdAt: ph.DateTime({ required: true }),
          replyToId: ph.OID(),
        },
      }),
      errors: [
        NotInitialized,
        BucketSealed,
        BucketFull,
        DuplicateMessage,
        EmptyMessage,
      ],
      reduce(state, input, { errors }) {
        if (state.channelId === null) {
          throw new errors.NotInitialized("Open the bucket first.");
        }
        if (state.sealed) {
          throw new errors.BucketSealed("The bucket is sealed.");
        }
        if (state.messages.length >= state.capacity) {
          throw new errors.BucketFull(
            `The bucket holds ${state.capacity} messages.`,
          );
        }
        if (state.messages.some((message) => message.id === input.id)) {
          throw new errors.DuplicateMessage(`Message ${input.id} exists.`);
        }
        const content = cleanContent(input.content);
        if (content === undefined) {
          throw new errors.EmptyMessage(
            `A message has 1 to ${MAX_MESSAGE_LENGTH} characters.`,
          );
        }
        state.messages.push({
          id: input.id,
          authorId: input.authorId,
          authorName: input.authorName,
          authorColor: input.authorColor ?? null,
          content,
          createdAt: input.createdAt,
          editedAt: null,
          deleted: false,
          replyToId: input.replyToId ?? null,
          reactions: [],
        });
      },
    }),

    editMessage: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          content: ph.String({ required: true }),
          editedAt: ph.DateTime({ required: true }),
        },
      }),
      errors: [MissingMessage, MessageDeleted, EmptyMessage],
      reduce(state, input, { errors }) {
        const message = state.messages.find((m) => m.id === input.id);
        if (message === undefined) {
          throw new errors.MissingMessage(`No message has id ${input.id}.`);
        }
        if (message.deleted) {
          throw new errors.MessageDeleted(`Message ${input.id} was deleted.`);
        }
        const content = cleanContent(input.content);
        if (content === undefined) {
          throw new errors.EmptyMessage(
            `A message has 1 to ${MAX_MESSAGE_LENGTH} characters.`,
          );
        }
        message.content = content;
        message.editedAt = input.editedAt;
      },
    }),

    deleteMessage: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          deletedAt: ph.DateTime({ required: true }),
        },
      }),
      errors: [MissingMessage],
      reduce(state, input, { errors }) {
        const message = state.messages.find((m) => m.id === input.id);
        if (message === undefined) {
          throw new errors.MissingMessage(`No message has id ${input.id}.`);
        }
        message.deleted = true;
        message.content = "";
        message.reactions = [];
        message.editedAt = input.deletedAt;
      },
    }),

    addReaction: global({
      input: ph.input({
        fields: {
          messageId: ph.OID({ required: true }),
          emoji: ph.String({ required: true }),
          userId: ph.String({ required: true }),
        },
      }),
      errors: [MissingMessage, MessageDeleted],
      reduce(state, input, { errors }) {
        const message = state.messages.find((m) => m.id === input.messageId);
        if (message === undefined) {
          throw new errors.MissingMessage(
            `No message has id ${input.messageId}.`,
          );
        }
        if (message.deleted) {
          throw new errors.MessageDeleted(
            `Message ${input.messageId} was deleted.`,
          );
        }
        const reaction = message.reactions.find((r) => r.emoji === input.emoji);
        if (reaction === undefined) {
          message.reactions.push({
            emoji: input.emoji,
            userIds: [input.userId],
          });
        } else if (!reaction.userIds.includes(input.userId)) {
          reaction.userIds.push(input.userId);
        }
      },
    }),

    removeReaction: global({
      input: ph.input({
        fields: {
          messageId: ph.OID({ required: true }),
          emoji: ph.String({ required: true }),
          userId: ph.String({ required: true }),
        },
      }),
      errors: [MissingMessage],
      reduce(state, input, { errors }) {
        const message = state.messages.find((m) => m.id === input.messageId);
        if (message === undefined) {
          throw new errors.MissingMessage(
            `No message has id ${input.messageId}.`,
          );
        }
        const reaction = message.reactions.find((r) => r.emoji === input.emoji);
        if (reaction === undefined) return;
        reaction.userIds = reaction.userIds.filter((id) => id !== input.userId);
        if (reaction.userIds.length === 0) {
          message.reactions = message.reactions.filter(
            (r) => r.emoji !== input.emoji,
          );
        }
      },
    }),

    sealBucket: global({
      input: ph.input({
        fields: { sealedAt: ph.DateTime({ required: true }) },
      }),
      errors: [NotInitialized],
      reduce(state, input, { errors }) {
        if (state.channelId === null) {
          throw new errors.NotInitialized("Open the bucket first.");
        }
        if (state.sealed) return;
        state.sealed = true;
        state.sealedAt = input.sealedAt;
      },
    }),
  }),
});
