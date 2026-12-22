/**
 * The Chat Server profile: its display name, description and icon.
 */
import { ph } from "document-model";
import { chatServerModel } from "../definition.js";
import { InvalidName } from "../errors.js";

export const MAX_NAME_LENGTH = 100;

export const chatServerProfile = chatServerModel.module("profile", {
  operations: ({ global }) => ({
    setServerProfile: global({
      input: ph.input({
        fields: {
          name: ph.String(),
          description: ph.String(),
          iconColor: ph.String(),
          iconEmoji: ph.String(),
        },
      }),
      errors: [InvalidName],
      reduce(state, input, { errors }) {
        if (input.name != null) {
          const name = input.name.trim();
          if (name.length === 0 || name.length > MAX_NAME_LENGTH) {
            throw new errors.InvalidName(
              `A server name has 1 to ${MAX_NAME_LENGTH} characters.`,
            );
          }
          state.name = name;
        }
        if (input.description != null) {
          state.description = input.description.trim() || null;
        }
        if (input.iconColor != null) state.iconColor = input.iconColor;
        if (input.iconEmoji != null) {
          state.iconEmoji = input.iconEmoji.trim() || null;
        }
      },
    }),
  }),
});
