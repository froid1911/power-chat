/**
 * What a member may do on a chat server, from the roles in its Chat Server
 * document. Every member holds @everyone; ADMINISTRATOR grants everything.
 */
import type { GlobalStateOf } from "document-model";
import type { ChatServer } from "../../document-models/chat-server/index.js";
import { isBotMember } from "./bots/author.js";
import { isWebhookAuthor } from "./webhook-author.js";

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

/**
 * Tells of an author whether their @everyone and @here count. What a bot or a
 * webhook may not mention was made harmless before it was stored.
 */
export function mentionsAll(state: ServerState): (authorId: string) => boolean {
  const known = new Map<string, boolean>();
  return (authorId) => {
    let may = known.get(authorId);
    if (may === undefined) {
      may =
        isBotMember(authorId) ||
        isWebhookAuthor(authorId) ||
        can(state, authorId, "MENTION_EVERYONE");
      known.set(authorId, may);
    }
    return may;
  };
}

/** Who may post in a channel: WRITE on it, and never in a voice channel. */
export function canPostIn(
  state: ServerState,
  memberId: string,
  channelId: string,
): boolean {
  const channel = state.channels.find((c) => c.id === channelId);
  if (!channel || channel.kind === "VOICE") return false;
  return atLeast(channelLevel(state, memberId, channel), "WRITE");
}

export type Channel = ServerState["channels"][number];
/** A member's access to one channel, ordered like a drive's sharing levels. */
export type ChannelLevel = "NONE" | "READ" | "WRITE" | "ADMIN";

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
 * What a member may do in a channel. Admins (ADMINISTRATOR or MANAGE_CHANNELS)
 * manage every channel. A public channel lets every member read, and post
 * when they may send messages (announcements: when they manage messages). A
 * private channel lets in only the members on its access list, at their level.
 */
export function channelLevel(
  state: ServerState,
  memberId: string,
  channel: Channel | undefined,
): ChannelLevel {
  if (!channel || !isMember(state, memberId)) return "NONE";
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

/**
 * The channels whose messages a member may see: not the private ones they
 * aren't on, nor deleted ones, which may have been private.
 */
export function visibleChannelIds(
  state: ServerState,
  memberId: string,
): Set<string> {
  return new Set(
    state.channels
      .filter((c) => !c.private || channelLevel(state, memberId, c) !== "NONE")
      .map((c) => c.id),
  );
}

/** One entry of a document's permission list, as the permission service gives it. */
export type DocumentGrant = { userAddress: string; permission: string };

/** What to do to one bucket document so the reactor serves it to the right people. */
export type BucketAccessPlan = {
  /** Protect the bucket (private channel) or lift its own protection (public). */
  protect: boolean;
  revoke: string[];
  grant: string[];
};

const ADDRESS = /^0x[0-9a-f]{40}$/;

/**
 * Who should read a channel's bucket documents straight from the reactor:
 * for a private channel, the members who can see it and sign in with Renown
 * (only an address can hold a grant); for a public channel, nobody, since the
 * archive drive's protection covers its buckets and the API serves them.
 */
export function bucketReaders(
  state: ServerState,
  channel: Channel | undefined,
): Set<string> {
  if (!channel?.private) return new Set();
  return new Set(
    state.members
      .filter((m) => channelLevel(state, m.id, channel) !== "NONE")
      .map((m) => m.id.toLowerCase())
      .filter((id) => ADDRESS.test(id)),
  );
}

/** Brings a bucket's grants in line with its channel: READ for readers, nothing else. */
export function planBucketAccess(
  state: ServerState,
  channel: Channel | undefined,
  current: DocumentGrant[],
): BucketAccessPlan {
  const readers = bucketReaders(state, channel);
  const held = new Map(
    current.map((g) => [g.userAddress.toLowerCase(), g.permission]),
  );
  return {
    protect: channel?.private === true,
    revoke: current
      .filter((g) => !readers.has(g.userAddress.toLowerCase()))
      .map((g) => g.userAddress),
    grant: [...readers].filter((address) => held.get(address) !== "READ"),
  };
}
