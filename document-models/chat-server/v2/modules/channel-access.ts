/**
 * Private channels. A private channel shows only to the members in its
 * access list and to admins; each member's level works like a drive's
 * sharing: READ sees and reads it, WRITE also posts, ADMIN also manages it.
 */
import { ph } from "document-model";
import { ChatAccessLevel, chatServerModel } from "../definition.js";
import { MissingChannel, MissingMember } from "../errors.js";

export const chatServerChannelAccess = chatServerModel.module(
  "channel-access",
  {
    operations: ({ global }) => ({
      setChannelPrivacy: global({
        input: ph.input({
          fields: {
            channelId: ph.OID({ required: true }),
            private: ph.Boolean({ required: true }),
          },
        }),
        errors: [MissingChannel],
        reduce(state, input, { errors }) {
          const channel = state.channels.find((c) => c.id === input.channelId);
          if (channel === undefined) {
            throw new errors.MissingChannel(
              `No channel has id ${input.channelId}.`,
            );
          }
          channel.private = input.private;
          channel.access ??= [];
        },
      }),

      setChannelAccess: global({
        input: ph.input({
          fields: {
            channelId: ph.OID({ required: true }),
            memberId: ph.String({ required: true }),
            level: ph.ref(ChatAccessLevel, { required: true }),
          },
        }),
        errors: [MissingChannel, MissingMember],
        reduce(state, input, { errors }) {
          const channel = state.channels.find((c) => c.id === input.channelId);
          if (channel === undefined) {
            throw new errors.MissingChannel(
              `No channel has id ${input.channelId}.`,
            );
          }
          if (!state.members.some((m) => m.id === input.memberId)) {
            throw new errors.MissingMember(
              `No member has id ${input.memberId}.`,
            );
          }
          const access = (channel.access ??= []);
          const entry = access.find((a) => a.memberId === input.memberId);
          if (entry) entry.level = input.level;
          else access.push({ memberId: input.memberId, level: input.level });
        },
      }),

      removeChannelAccess: global({
        input: ph.input({
          fields: {
            channelId: ph.OID({ required: true }),
            memberId: ph.String({ required: true }),
          },
        }),
        errors: [MissingChannel],
        reduce(state, input, { errors }) {
          const channel = state.channels.find((c) => c.id === input.channelId);
          if (channel === undefined) {
            throw new errors.MissingChannel(
              `No channel has id ${input.channelId}.`,
            );
          }
          channel.access = (channel.access ?? []).filter(
            (a) => a.memberId !== input.memberId,
          );
        },
      }),
    }),
  },
);
