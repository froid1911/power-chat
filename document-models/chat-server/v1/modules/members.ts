/**
 * Members and the roles they hold. Every member holds @everyone implicitly,
 * so `roleIds` lists only the other roles.
 */
import { ph } from "document-model";
import { chatServerModel, EVERYONE_ROLE_ID } from "../definition.js";
import {
  DuplicateId,
  InvalidName,
  MissingMember,
  MissingRole,
  ProtectedRole,
} from "../errors.js";
import { cleanName } from "../names.js";

export const chatServerMembers = chatServerModel.module("members", {
  operations: ({ global }) => ({
    addMember: global({
      input: ph.input({
        fields: {
          id: ph.String({ required: true }),
          name: ph.String({ required: true }),
          avatarColor: ph.String(),
          roleIds: ph.list(ph.OID({ required: true })),
          joinedAt: ph.DateTime({ required: true }),
        },
      }),
      errors: [DuplicateId, InvalidName, MissingRole],
      reduce(state, input, { errors }) {
        if (state.members.some((member) => member.id === input.id)) {
          throw new errors.DuplicateId(`Member ${input.id} exists.`);
        }
        const name = cleanName(input.name, 64);
        if (name === undefined) {
          throw new errors.InvalidName("A member needs a name.");
        }
        const roleIds = [...new Set(input.roleIds ?? [])].filter(
          (id) => id !== EVERYONE_ROLE_ID,
        );
        const missing = roleIds.find(
          (id) => !state.roles.some((role) => role.id === id),
        );
        if (missing !== undefined) {
          throw new errors.MissingRole(`No role has id ${missing}.`);
        }
        state.members.push({
          id: input.id,
          name,
          avatarColor: input.avatarColor ?? null,
          roleIds,
          joinedAt: input.joinedAt,
        });
      },
    }),

    updateMember: global({
      input: ph.input({
        fields: {
          id: ph.String({ required: true }),
          name: ph.String(),
          avatarColor: ph.String(),
        },
      }),
      errors: [MissingMember, InvalidName],
      reduce(state, input, { errors }) {
        const member = state.members.find((m) => m.id === input.id);
        if (member === undefined) {
          throw new errors.MissingMember(`No member has id ${input.id}.`);
        }
        if (input.name != null) {
          const name = cleanName(input.name, 64);
          if (name === undefined) {
            throw new errors.InvalidName("A member needs a name.");
          }
          member.name = name;
        }
        if (input.avatarColor != null) member.avatarColor = input.avatarColor;
      },
    }),

    removeMember: global({
      input: ph.input({ fields: { id: ph.String({ required: true }) } }),
      errors: [MissingMember],
      reduce(state, input, { errors }) {
        const index = state.members.findIndex((m) => m.id === input.id);
        if (index === -1) {
          throw new errors.MissingMember(`No member has id ${input.id}.`);
        }
        state.members.splice(index, 1);
        for (const channel of state.channels) {
          if (channel.access) {
            channel.access = channel.access.filter(
              (a) => a.memberId !== input.id,
            );
          }
        }
      },
    }),

    assignRole: global({
      input: ph.input({
        fields: {
          memberId: ph.String({ required: true }),
          roleId: ph.OID({ required: true }),
        },
      }),
      errors: [MissingMember, MissingRole],
      reduce(state, input, { errors }) {
        const member = state.members.find((m) => m.id === input.memberId);
        if (member === undefined) {
          throw new errors.MissingMember(`No member has id ${input.memberId}.`);
        }
        if (!state.roles.some((role) => role.id === input.roleId)) {
          throw new errors.MissingRole(`No role has id ${input.roleId}.`);
        }
        if (
          input.roleId !== EVERYONE_ROLE_ID &&
          !member.roleIds.includes(input.roleId)
        ) {
          member.roleIds.push(input.roleId);
        }
      },
    }),

    unassignRole: global({
      input: ph.input({
        fields: {
          memberId: ph.String({ required: true }),
          roleId: ph.OID({ required: true }),
        },
      }),
      errors: [MissingMember, ProtectedRole],
      reduce(state, input, { errors }) {
        if (input.roleId === EVERYONE_ROLE_ID) {
          throw new errors.ProtectedRole("Every member holds @everyone.");
        }
        const member = state.members.find((m) => m.id === input.memberId);
        if (member === undefined) {
          throw new errors.MissingMember(`No member has id ${input.memberId}.`);
        }
        member.roleIds = member.roleIds.filter((id) => id !== input.roleId);
      },
    }),
  }),
});
