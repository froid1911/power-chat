/**
 * What a member may do on a chat server, from the roles in its Chat Server
 * document. Every member holds @everyone; ADMINISTRATOR grants everything.
 */
import type { GlobalStateOf } from "document-model";
import type { ChatServer } from "../../document-models/chat-server/index.js";

export type ServerState = GlobalStateOf<typeof ChatServer>;
export type Permission = ServerState["roles"][number]["permissions"][number];

const EVERYONE = "everyone";

export function isMember(state: ServerState, memberId: string): boolean {
  return state.members.some((member) => member.id === memberId);
}

export function permissionsOf(
  state: ServerState,
  memberId: string,
): Set<Permission> {
  const member = state.members.find((m) => m.id === memberId);
  if (!member) return new Set();
  const roleIds = new Set([EVERYONE, ...member.roleIds]);
  const granted = new Set<Permission>();
  for (const role of state.roles) {
    if (!roleIds.has(role.id)) continue;
    for (const permission of role.permissions) granted.add(permission);
  }
  return granted;
}

export function can(
  state: ServerState,
  memberId: string,
  permission: Permission,
): boolean {
  const granted = permissionsOf(state, memberId);
  return granted.has("ADMINISTRATOR") || granted.has(permission);
}

/** Who may post in a channel: announcements are for message managers only. */
export function canPostIn(
  state: ServerState,
  memberId: string,
  channelId: string,
): boolean {
  const channel = state.channels.find((c) => c.id === channelId);
  if (!channel || channel.kind === "VOICE") return false;
  if (!can(state, memberId, "SEND_MESSAGES")) return false;
  if (channel.kind === "ANNOUNCEMENT") {
    return can(state, memberId, "MANAGE_MESSAGES");
  }
  return true;
}
