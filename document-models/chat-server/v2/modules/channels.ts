/**
 * Categories and channels. The array order is the display order.
 */
import { ph } from "document-model";
import { ChatChannelKind, chatServerModel } from "../definition.js";
import {
  DuplicateId,
  InvalidName,
  MissingCategory,
  MissingChannel,
} from "../errors.js";
import { cleanName } from "../names.js";

export const chatServerChannels = chatServerModel.module("channels", {
  operations: ({ global }) => ({
    addCategory: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          name: ph.String({ required: true }),
        },
      }),
      errors: [DuplicateId, InvalidName],
      reduce(state, input, { errors }) {
        if (state.categories.some((category) => category.id === input.id)) {
          throw new errors.DuplicateId(`Category ${input.id} exists.`);
        }
        const name = cleanName(input.name);
        if (name === undefined) {
          throw new errors.InvalidName(
            "A category needs a name of at most 100 characters.",
          );
        }
        state.categories.push({ id: input.id, name });
      },
    }),

    renameCategory: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          name: ph.String({ required: true }),
        },
      }),
      errors: [MissingCategory, InvalidName],
      reduce(state, input, { errors }) {
        const category = state.categories.find((c) => c.id === input.id);
        if (category === undefined) {
          throw new errors.MissingCategory(`No category has id ${input.id}.`);
        }
        const name = cleanName(input.name);
        if (name === undefined) {
          throw new errors.InvalidName(
            "A category needs a name of at most 100 characters.",
          );
        }
        category.name = name;
      },
    }),

    removeCategory: global({
      input: ph.input({ fields: { id: ph.OID({ required: true }) } }),
      errors: [MissingCategory],
      reduce(state, input, { errors }) {
        const index = state.categories.findIndex((c) => c.id === input.id);
        if (index === -1) {
          throw new errors.MissingCategory(`No category has id ${input.id}.`);
        }
        state.categories.splice(index, 1);
        for (const channel of state.channels) {
          if (channel.categoryId === input.id) channel.categoryId = null;
        }
      },
    }),

    addChannel: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          name: ph.String({ required: true }),
          kind: ph.ref(ChatChannelKind, { required: true }),
          categoryId: ph.OID(),
          topic: ph.String(),
        },
      }),
      errors: [DuplicateId, InvalidName, MissingCategory],
      reduce(state, input, { errors }) {
        if (state.channels.some((channel) => channel.id === input.id)) {
          throw new errors.DuplicateId(`Channel ${input.id} exists.`);
        }
        const name = cleanName(input.name);
        if (name === undefined) {
          throw new errors.InvalidName(
            "A channel needs a name of at most 100 characters.",
          );
        }
        const categoryId = input.categoryId ?? null;
        if (
          categoryId !== null &&
          !state.categories.some((category) => category.id === categoryId)
        ) {
          throw new errors.MissingCategory(`No category has id ${categoryId}.`);
        }
        state.channels.push({
          id: input.id,
          name,
          kind: input.kind,
          categoryId,
          topic: input.topic?.trim() || null,
          private: false,
          access: [],
        });
      },
    }),

    updateChannel: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          name: ph.String(),
          topic: ph.String(),
          categoryId: ph.OID(),
        },
      }),
      errors: [MissingChannel, InvalidName, MissingCategory],
      reduce(state, input, { errors }) {
        const channel = state.channels.find((c) => c.id === input.id);
        if (channel === undefined) {
          throw new errors.MissingChannel(`No channel has id ${input.id}.`);
        }
        if (input.name != null) {
          const name = cleanName(input.name);
          if (name === undefined) {
            throw new errors.InvalidName(
              "A channel needs a name of at most 100 characters.",
            );
          }
          channel.name = name;
        }
        if (input.topic != null) channel.topic = input.topic.trim() || null;
        if (input.categoryId != null) {
          const categoryId = input.categoryId;
          if (
            !state.categories.some((category) => category.id === categoryId)
          ) {
            throw new errors.MissingCategory(
              `No category has id ${categoryId}.`,
            );
          }
          channel.categoryId = categoryId;
        }
      },
    }),

    removeChannel: global({
      input: ph.input({ fields: { id: ph.OID({ required: true }) } }),
      errors: [MissingChannel],
      reduce(state, input, { errors }) {
        const index = state.channels.findIndex((c) => c.id === input.id);
        if (index === -1) {
          throw new errors.MissingChannel(`No channel has id ${input.id}.`);
        }
        state.channels.splice(index, 1);
      },
    }),
  }),
});
