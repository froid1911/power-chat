/**
 * Roles and their permissions. The array order is the rank: the first role is
 * the highest. The @everyone role is always there.
 */
import { ph } from "document-model";
import {
  ChatPermission,
  chatServerModel,
  EVERYONE_ROLE_ID,
} from "../definition.js";
import {
  DuplicateId,
  InvalidName,
  MissingRole,
  ProtectedRole,
} from "../errors.js";
import { cleanName } from "../names.js";

export const chatServerRoles = chatServerModel.module("roles", {
  operations: ({ global }) => ({
    addRole: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          name: ph.String({ required: true }),
          color: ph.String({ required: true }),
          permissions: ph.list(ph.ref(ChatPermission, { required: true }), {
            required: true,
          }),
          hoist: ph.Boolean({ required: true }),
        },
      }),
      errors: [DuplicateId, InvalidName],
      reduce(state, input, { errors }) {
        if (state.roles.some((role) => role.id === input.id)) {
          throw new errors.DuplicateId(`Role ${input.id} exists.`);
        }
        const name = cleanName(input.name);
        if (name === undefined) {
          throw new errors.InvalidName(
            "A role needs a name of at most 100 characters.",
          );
        }
        // New roles rank just above @everyone, which stays last.
        const everyone = state.roles.findIndex(
          (r) => r.id === EVERYONE_ROLE_ID,
        );
        const role = {
          id: input.id,
          name,
          color: input.color,
          permissions: [...new Set(input.permissions)],
          hoist: input.hoist,
        };
        if (everyone === -1) state.roles.push(role);
        else state.roles.splice(everyone, 0, role);
      },
    }),

    updateRole: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          name: ph.String(),
          color: ph.String(),
          permissions: ph.list(ph.ref(ChatPermission, { required: true })),
          hoist: ph.Boolean(),
        },
      }),
      errors: [MissingRole, InvalidName],
      reduce(state, input, { errors }) {
        const role = state.roles.find((r) => r.id === input.id);
        if (role === undefined) {
          throw new errors.MissingRole(`No role has id ${input.id}.`);
        }
        if (input.name != null) {
          const name = cleanName(input.name);
          if (name === undefined) {
            throw new errors.InvalidName(
              "A role needs a name of at most 100 characters.",
            );
          }
          role.name = name;
        }
        if (input.color != null) role.color = input.color;
        if (input.permissions != null) {
          role.permissions = [...new Set(input.permissions)];
        }
        if (input.hoist != null) role.hoist = input.hoist;
      },
    }),

    removeRole: global({
      input: ph.input({ fields: { id: ph.OID({ required: true }) } }),
      errors: [MissingRole, ProtectedRole],
      reduce(state, input, { errors }) {
        if (input.id === EVERYONE_ROLE_ID) {
          throw new errors.ProtectedRole("The @everyone role stays.");
        }
        const index = state.roles.findIndex((r) => r.id === input.id);
        if (index === -1) {
          throw new errors.MissingRole(`No role has id ${input.id}.`);
        }
        state.roles.splice(index, 1);
        for (const member of state.members) {
          member.roleIds = member.roleIds.filter((id) => id !== input.id);
        }
      },
    }),
  }),
});
