/**
 * Reading a Chat Server document in the UI: roles, colors and permissions.
 * The Power Chat API enforces the same rules; the UI only hides what the
 * user can't do.
 */
import type { DocumentOf, GlobalStateOf } from "document-model";
import type { ChatServer } from "document-models/chat-server";
import { isBot } from "./bot-ids.js";
import { isWebhook } from "./webhooks.js";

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

/** Tells of an author whether their @everyone and @here count. */
export function mentionsAll(state: ServerState): (authorId: string) => boolean {
  const known = new Map<string, boolean>();
  return (authorId) => {
    let may = known.get(authorId);
    if (may === undefined) {
      may =
        isBot(authorId) ||
        isWebhook(authorId) ||
        can(state, authorId, "MENTION_EVERYONE");
      known.set(authorId, may);
    }
    return may;
  };
}

/** Whether someone may act on another member: nobody does on who is above them. */
export function outranks(
  state: ServerState,
  actor: string,
  target: string,
): boolean {
  return [...permissionsOf(state, target)].every((permission) =>
    can(state, actor, permission),
  );
}

/** A wallet address as people compare it, or "guest", or "bot". */
export function shortId(id: string): string {
  if (id.startsWith("bot:")) return "bot";
  return /^0x[0-9a-f]{40}$/i.test(id)
    ? `${id.slice(0, 6)}…${id.slice(-4)}`
    : "guest";
}

/** A member's access to one channel, ordered like a drive's sharing levels. */
export type ChannelLevel = "NONE" | "READ" | "WRITE" | "ADMIN";
export type AccessLevel = Exclude<ChannelLevel, "NONE">;

const RANK: Record<ChannelLevel, number> = {
  NONE: 0,
  READ: 1,
  WRITE: 2,
  ADMIN: 3,
};

export function atLeast(level: ChannelLevel, needed: ChannelLevel): boolean {
  return RANK[level] >= RANK[needed];
}

/**
 * What a member may do in a channel; the Power Chat API applies the same
 * rule. Admins manage every channel; a public channel lets members read, and
 * post when they may; a private one lets in only its access list.
 */
export function channelLevel(
  state: ServerState,
  memberId: string,
  channel: Channel | undefined,
): ChannelLevel {
  if (!channel || !state.members.some((m) => m.id === memberId)) return "NONE";
  if (can(state, memberId, "MANAGE_CHANNELS")) return "ADMIN";
  if (channel.private) {
    return (
      channel.access?.find((a) => a.memberId === memberId)?.level ?? "NONE"
    );
  }
  const posts =
    channel.kind === "ANNOUNCEMENT"
      ? can(state, memberId, "MANAGE_MESSAGES")
      : can(state, memberId, "SEND_MESSAGES");
  return posts ? "WRITE" : "READ";
}

export function canPostIn(
  state: ServerState,
  memberId: string,
  channel: Channel,
): boolean {
  return (
    channel.kind !== "VOICE" &&
    atLeast(channelLevel(state, memberId, channel), "WRITE")
  );
}

/**
 * The channels a member sees: every public one, and the private ones they're
 * on. Voice channels only where the Switchboard has a voice server.
 */
export function visibleChannels(
  state: ServerState,
  memberId: string,
  withVoice: boolean,
): Channel[] {
  return state.channels.filter(
    (c) =>
      (withVoice || c.kind !== "VOICE") &&
      (!c.private || channelLevel(state, memberId, c) !== "NONE"),
  );
}

/** The headings to show: not one whose channels are all hidden voice channels. */
export function visibleCategories(
  state: ServerState,
  withVoice: boolean,
): ServerState["categories"] {
  if (withVoice) return state.categories;
  return state.categories.filter((category) => {
    const inside = state.channels.filter((c) => c.categoryId === category.id);
    return inside.length === 0 || inside.some((c) => c.kind !== "VOICE");
  });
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
