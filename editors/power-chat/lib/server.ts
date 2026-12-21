/**
 * Reading a Chat Server document in the UI: roles, colors and permissions.
 * The Power Chat API enforces the same rules; the UI only hides what the
 * user can't do.
 */
import type { DocumentOf, GlobalStateOf } from "document-model";
import type { ChatServer } from "document-models/chat-server";

export type ServerDoc = DocumentOf<typeof ChatServer>;
export type ServerState = GlobalStateOf<typeof ChatServer>;
export type Channel = ServerState["channels"][number];
export type Member = ServerState["members"][number];
export type Role = ServerState["roles"][number];
export type Permission = Role["permissions"][number];

export function permissionsOf(
  state: ServerState,
  memberId: string,
): Set<Permission> {
  const member = state.members.find((m) => m.id === memberId);
  if (!member) return new Set();
  const ids = new Set(["everyone", ...member.roleIds]);
  const out = new Set<Permission>();
  for (const role of state.roles) {
    if (ids.has(role.id)) for (const p of role.permissions) out.add(p);
  }
  return out;
}

export function can(
  state: ServerState,
  memberId: string,
  permission: Permission,
): boolean {
  const granted = permissionsOf(state, memberId);
  return granted.has("ADMINISTRATOR") || granted.has(permission);
}

export function canPostIn(
  state: ServerState,
  memberId: string,
  channel: Channel,
): boolean {
  if (channel.kind === "VOICE") return false;
  if (!can(state, memberId, "SEND_MESSAGES")) return false;
  return (
    channel.kind !== "ANNOUNCEMENT" || can(state, memberId, "MANAGE_MESSAGES")
  );
}

/** The highest-ranked role a member holds, other than @everyone. */
export function topRole(
  state: ServerState,
  member: Member | undefined,
): Role | undefined {
  if (!member) return undefined;
  return state.roles.find(
    (role) => role.id !== "everyone" && member.roleIds.includes(role.id),
  );
}

export function nameColor(
  state: ServerState,
  memberId: string,
): string | undefined {
  const member = state.members.find((m) => m.id === memberId);
  return topRole(state, member)?.color;
}
