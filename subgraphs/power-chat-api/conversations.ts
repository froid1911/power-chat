/**
 * Direct conversations and groups. To the rest of the API a conversation is
 * a very small chat server: its people are the members, it has one private
 * text channel and one voice channel, and nobody holds a permission to
 * manage anything. So no admin rule can ever open it to someone else.
 */
import type {
  IRelationalDb,
  IRelationalQueryBuilder,
} from "@powerhousedao/shared/processors";
import type { GlobalStateOf } from "document-model";
import type { Conversation } from "../../document-models/conversation/index.js";
import { callChannelOf } from "../../editors/power-chat/lib/call-note.js";
import type { DB } from "../../processors/message-index/schema.js";
import { isBotMember } from "./bots/author.js";
import type { ServerState } from "./permissions.js";

export type ConversationState = GlobalStateOf<typeof Conversation>;
export const CONVERSATION_TYPE = "powerchat/conversation";
export const MAX_IN_CONVERSATION = 10;

// Its text channel has the conversation's own id.
export { callChannelOf };

/** What a group is called where it has no name: its people, but oneself. */
export function titleOf(
  conversation: Pick<ConversationState, "kind" | "name" | "participants">,
  viewer?: string,
): string {
  if (conversation.name) return conversation.name;
  const isGroup = conversation.kind === "GROUP";
  const others = conversation.participants.filter(
    ({ id }) => id !== viewer && !(isGroup && isBotMember(id)),
  );
  return others.map((p) => p.name).join(", ") || "Just you";
}

/** A conversation as the rest of the API reads a chat server. */
export function asServer(
  id: string,
  conversation: ConversationState,
): ServerState {
  const people = conversation.participants;
  const channel = (channelId: string, kind: "TEXT" | "VOICE") => ({
    id: channelId,
    name: titleOf(conversation),
    kind,
    categoryId: null,
    topic: null,
    private: true,
    access: people.map((p) => ({ memberId: p.id, level: "WRITE" as const })),
  });
  return {
    name: titleOf(conversation),
    description: null,
    iconColor: null,
    iconEmoji: null,
    categories: [],
    channels: [channel(id, "TEXT"), channel(callChannelOf(id), "VOICE")],
    roles: [
      {
        id: "everyone",
        name: "@everyone",
        color: "#a1a8b8",
        permissions: [
          "SEND_MESSAGES",
          "ADD_REACTIONS",
          "CONNECT_VOICE",
          "MENTION_EVERYONE",
        ],
        hoist: false,
      },
    ],
    members: people.map((p) => ({
      id: p.id,
      name: p.name,
      avatarColor: p.avatarColor ?? null,
      roleIds: [],
      joinedAt: p.joinedAt,
    })),
  };
}

// ── what is personal ──────────────────────────────────────────────────────

export const CONVERSATIONS_NAMESPACE = "power-chat-conversations";

/** Nobody else's business, so in no document that others can read. */
export interface PersonalDB {
  blocks: { user_id: string; blocked_id: string; blocked_at: string };
  /** Off someone's list, until something new is written. */
  closed: { user_id: string; conversation_id: string; closed_at: string };
  /** On someone's list though nobody wrote in it yet. */
  opened: { user_id: string; conversation_id: string };
  /** The one direct conversation of each two people. */
  direct_pairs: { pair: string; conversation_id: string };
  /** What this server remembers of itself. */
  kept: { name: string; value: string };
}

export async function setUpPersonal(
  db: IRelationalDb<PersonalDB>,
): Promise<void> {
  await db.schema
    .createTable("blocks")
    .ifNotExists()
    .addColumn("user_id", "varchar(255)", (col) => col.notNull())
    .addColumn("blocked_id", "varchar(255)", (col) => col.notNull())
    .addColumn("blocked_at", "varchar(32)", (col) => col.notNull())
    .addPrimaryKeyConstraint("blocks_pk", ["user_id", "blocked_id"])
    .execute();
  await db.schema
    .createTable("closed")
    .ifNotExists()
    .addColumn("user_id", "varchar(255)", (col) => col.notNull())
    .addColumn("conversation_id", "varchar(255)", (col) => col.notNull())
    .addColumn("closed_at", "varchar(32)", (col) => col.notNull())
    .addPrimaryKeyConstraint("closed_pk", ["user_id", "conversation_id"])
    .execute();
  await db.schema
    .createTable("opened")
    .ifNotExists()
    .addColumn("user_id", "varchar(255)", (col) => col.notNull())
    .addColumn("conversation_id", "varchar(255)", (col) => col.notNull())
    .addPrimaryKeyConstraint("opened_pk", ["user_id", "conversation_id"])
    .execute();
  await db.schema
    .createTable("direct_pairs")
    .ifNotExists()
    .addColumn("pair", "varchar(255)", (col) => col.primaryKey())
    .addColumn("conversation_id", "varchar(255)", (col) => col.notNull())
    .execute();
  await db.schema
    .createTable("kept")
    .ifNotExists()
    .addColumn("name", "varchar(64)", (col) => col.primaryKey())
    .addColumn("value", "varchar(255)", (col) => col.notNull())
    .execute();
}

export async function keptValue(
  db: IRelationalDb<PersonalDB>,
  name: string,
): Promise<string | null> {
  const row = await db
    .selectFrom("kept")
    .select("value")
    .where("name", "=", name)
    .executeTakeFirst();
  return row?.value ?? null;
}

export async function keepValue(
  db: IRelationalDb<PersonalDB>,
  name: string,
  value: string,
): Promise<void> {
  await db
    .insertInto("kept")
    .values({ name, value })
    .onConflict((oc) => oc.column("name").doUpdateSet({ value }))
    .execute();
}

export async function setBlocked(
  db: IRelationalDb<PersonalDB>,
  userId: string,
  blockedId: string,
  blocked: boolean,
  now: string,
): Promise<void> {
  if (blocked) {
    await db
      .insertInto("blocks")
      .values({ user_id: userId, blocked_id: blockedId, blocked_at: now })
      .onConflict((oc) => oc.columns(["user_id", "blocked_id"]).doNothing())
      .execute();
  } else {
    await db
      .deleteFrom("blocks")
      .where("user_id", "=", userId)
      .where("blocked_id", "=", blockedId)
      .execute();
  }
}

/** Whom someone blocked, and who blocked them. */
export async function blocksOf(
  db: IRelationalDb<PersonalDB>,
  userId: string,
): Promise<{ byThem: Set<string>; ofThem: Set<string> }> {
  const rows = await db
    .selectFrom("blocks")
    .select(["user_id", "blocked_id"])
    .where((eb) =>
      eb.or([eb("user_id", "=", userId), eb("blocked_id", "=", userId)]),
    )
    .execute();
  return {
    byThem: new Set(
      rows.filter((r) => r.user_id === userId).map((r) => r.blocked_id),
    ),
    ofThem: new Set(
      rows.filter((r) => r.blocked_id === userId).map((r) => r.user_id),
    ),
  };
}

/** Takes a conversation off someone's list until something new is written. */
export async function closeConversation(
  db: IRelationalDb<PersonalDB>,
  userId: string,
  conversationId: string,
  now: string,
): Promise<void> {
  await db
    .deleteFrom("opened")
    .where("user_id", "=", userId)
    .where("conversation_id", "=", conversationId)
    .execute();
  await db
    .insertInto("closed")
    .values({
      user_id: userId,
      conversation_id: conversationId,
      closed_at: now,
    })
    .onConflict((oc) =>
      oc
        .columns(["user_id", "conversation_id"])
        .doUpdateSet({ closed_at: now }),
    )
    .execute();
}

/** Puts a conversation on someone's list, written in or not. */
export async function openConversation(
  db: IRelationalDb<PersonalDB>,
  userId: string,
  conversationId: string,
): Promise<void> {
  await db
    .deleteFrom("closed")
    .where("user_id", "=", userId)
    .where("conversation_id", "=", conversationId)
    .execute();
  await db
    .insertInto("opened")
    .values({ user_id: userId, conversation_id: conversationId })
    .onConflict((oc) => oc.columns(["user_id", "conversation_id"]).doNothing())
    .execute();
}

export async function openedBy(
  db: IRelationalDb<PersonalDB>,
  userId: string,
): Promise<Set<string>> {
  const rows = await db
    .selectFrom("opened")
    .select("conversation_id")
    .where("user_id", "=", userId)
    .execute();
  return new Set(rows.map((r) => r.conversation_id));
}

/** The conversation of two people, by their sorted ids; the index may lag. */
export async function directPair(
  db: IRelationalDb<PersonalDB>,
  pair: string,
): Promise<string | null> {
  const row = await db
    .selectFrom("direct_pairs")
    .select("conversation_id")
    .where("pair", "=", pair)
    .executeTakeFirst();
  return row?.conversation_id ?? null;
}

/** Remembers it, unless another one is known. `gone` is one that was deleted. */
export async function keepDirectPair(
  db: IRelationalDb<PersonalDB>,
  pair: string,
  conversationId: string,
  gone: string | null = null,
): Promise<void> {
  if (gone !== null) {
    await db
      .deleteFrom("direct_pairs")
      .where("pair", "=", pair)
      .where("conversation_id", "=", gone)
      .execute();
  }
  await db
    .insertInto("direct_pairs")
    .values({ pair, conversation_id: conversationId })
    .onConflict((oc) => oc.column("pair").doNothing())
    .execute();
}

export async function closedBy(
  db: IRelationalDb<PersonalDB>,
  userId: string,
): Promise<Map<string, string>> {
  const rows = await db
    .selectFrom("closed")
    .select(["conversation_id", "closed_at"])
    .where("user_id", "=", userId)
    .execute();
  return new Map(rows.map((r) => [r.conversation_id, r.closed_at]));
}

// ── finding conversations ─────────────────────────────────────────────────

export type Listed = {
  id: string;
  kind: "DIRECT" | "GROUP";
  name: string | null;
  createdBy: string;
  createdAt: string;
  lastMessageAt: string | null;
  participants: Array<{
    id: string;
    name: string;
    avatarColor: string | null;
    joinedAt: string;
  }>;
};

/** At most this many are listed, the latest ones. */
const MOST_LISTED = 200;

/** The conversations someone is in, the latest first. */
export async function conversationsOf(
  index: IRelationalQueryBuilder<DB>,
  userId: string,
  most = MOST_LISTED,
): Promise<Listed[]> {
  const mine = await index
    .selectFrom("participants")
    .select("document_id")
    .where("user_id", "=", userId)
    .execute();
  const ids = mine.map((row) => row.document_id);
  if (ids.length === 0) return [];
  const [conversations, people] = await Promise.all([
    index
      .selectFrom("conversations")
      .selectAll()
      .select((eb) =>
        eb
          .selectFrom("messages")
          .select("messages.created_at")
          .whereRef("messages.channel_id", "=", "conversations.document_id")
          .orderBy("messages.created_at", "desc")
          .orderBy("messages.message_id", "desc")
          .limit(1)
          .as("last_message_at"),
      )
      .where("document_id", "in", ids)
      .execute(),
    index
      .selectFrom("participants")
      .selectAll()
      .where("document_id", "in", ids)
      .orderBy("joined_at")
      .execute(),
  ]);
  return conversations
    .map((row) => ({
      id: row.document_id,
      kind: row.kind,
      name: row.name,
      createdBy: row.created_by,
      createdAt: row.created_at,
      lastMessageAt: row.last_message_at,
      participants: people
        .filter((p) => p.document_id === row.document_id)
        .map((p) => ({
          id: p.user_id,
          name: p.name,
          avatarColor: p.avatar_color,
          joinedAt: p.joined_at,
        })),
    }))
    .sort((a, b) =>
      (b.lastMessageAt ?? b.createdAt).localeCompare(
        a.lastMessageAt ?? a.createdAt,
      ),
    )
    .slice(0, most);
}

/** The direct conversation of two people, if they have one. */
export async function directBetween(
  index: IRelationalQueryBuilder<DB>,
  one: string,
  other: string,
): Promise<string | null> {
  const row = await index
    .selectFrom("conversations")
    .innerJoin(
      "participants as a",
      "a.document_id",
      "conversations.document_id",
    )
    .innerJoin(
      "participants as b",
      "b.document_id",
      "conversations.document_id",
    )
    .select("conversations.document_id as id")
    .where("conversations.kind", "=", "DIRECT")
    .where("a.user_id", "=", one)
    .where("b.user_id", "=", other)
    .orderBy("conversations.created_at")
    .limit(1)
    .executeTakeFirst();
  return row?.id ?? null;
}

/**
 * Whether a conversation is on someone's list. A direct one nobody wrote in
 * shows only to who opened it: that is no message yet.
 */
export function isListed(
  { kind, lastMessageAt }: Pick<Listed, "kind" | "lastMessageAt">,
  opened: boolean,
  closedAt: string | undefined,
): boolean {
  if (opened) return true;
  if (kind === "DIRECT" && !lastMessageAt) return false;
  return !closedAt || (lastMessageAt !== null && lastMessageAt > closedAt);
}
