/**
 * What bots propose to change in other apps, and what came of it. It stays
 * for as long as its chat, also without its bot: who asked, who let it
 * happen, when, and what it was. Whatever must not happen twice names the
 * state it expects: two servers with one database agree on that alone.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import type { BotsDB } from "./store.js";

/** Nobody knows of an UNKNOWN one whether it happened. */
export const CHANGE_STATES = [
  "PROPOSED",
  "RUNNING",
  "DONE",
  "DECLINED",
  "FAILED",
  "UNKNOWN",
  "EXPIRED",
] as const;
export type ChangeState = (typeof CHANGE_STATES)[number];
/** How far the app got that goes on by itself after a change that is DONE. */
export type Reached = "WAITING" | "WELL" | "STUCK";

export type BotChangeRow = {
  id: string;
  bot_id: string;
  bot_name: string;
  /** In whose name it is planned and done. */
  owner: string;
  /** The bot's chat. */
  server_id: string;
  /** That chat, or the conversation it belongs to. */
  place_id: string;
  channel_id: string;
  /** The message with its card. */
  message_id: string;
  asker_id: string;
  asker_name: string;
  drive_id: string;
  app_name: string;
  /** What the app calls this kind of change. */
  name: string;
  label: string;
  careful: boolean;
  needs_signature?: boolean;
  title: string;
  /** As JSON, like all of the plan. */
  lines: string;
  touches: string;
  /** What the AI gave for it. */
  args: string;
  basis: string;
  todo: string;
  /** Says that nobody changed any of it here: see `sealOf` in changes.ts. */
  seal: string;
  state: ChangeState;
  at: string;
  ends_at: string;
  decided_by: string | null;
  decided_by_name: string | null;
  decided_at: string | null;
  /** A plain sentence. */
  result: string | null;
  /** The documents that came of it, as JSON. */
  documents: string;
  /** Null where the app doesn't go on after it, or nobody knows of that. */
  reached: Reached | null;
  /** What the app needs to say how it goes on, as JSON, and when to ask next. */
  follow: string | null;
  follow_at: string | null;
};

type Db = IRelationalDb<BotsDB>;

/** What only a plan that can still be done needs; `todo` also while its app is asked how it goes on. */
export const PLAN_GONE = {
  args: "{}",
  basis: "",
  todo: "null",
  seal: "",
} as const;

export async function setUpChanges(db: Db): Promise<void> {
  await db.schema
    .createTable("bot_changes")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("bot_id", "varchar(64)", (col) => col.notNull())
    .addColumn("bot_name", "varchar(255)", (col) => col.notNull())
    .addColumn("owner", "varchar(255)", (col) => col.notNull())
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("place_id", "varchar(255)", (col) => col.notNull())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("message_id", "varchar(64)", (col) => col.notNull())
    .addColumn("asker_id", "varchar(255)", (col) => col.notNull())
    .addColumn("asker_name", "varchar(255)", (col) => col.notNull())
    .addColumn("drive_id", "varchar(255)", (col) => col.notNull())
    .addColumn("app_name", "varchar(255)", (col) => col.notNull())
    .addColumn("name", "varchar(64)", (col) => col.notNull())
    .addColumn("label", "varchar(255)", (col) => col.notNull())
    .addColumn("careful", "boolean", (col) => col.notNull())
    .addColumn("title", "varchar(255)", (col) => col.notNull())
    .addColumn("lines", "text", (col) => col.notNull())
    .addColumn("touches", "text", (col) => col.notNull())
    .addColumn("args", "text", (col) => col.notNull())
    .addColumn("basis", "text", (col) => col.notNull())
    .addColumn("todo", "text", (col) => col.notNull())
    .addColumn("seal", "text", (col) => col.notNull())
    .addColumn("state", "varchar(16)", (col) => col.notNull())
    .addColumn("at", "varchar(32)", (col) => col.notNull())
    .addColumn("ends_at", "varchar(32)", (col) => col.notNull())
    .addColumn("decided_by", "varchar(255)")
    .addColumn("decided_by_name", "varchar(255)")
    .addColumn("decided_at", "varchar(32)")
    .addColumn("result", "text")
    .addColumn("documents", "text", (col) => col.notNull())
    .execute();
  // These came later: the table may be there without them.
  await db.schema
    .alterTable("bot_changes")
    .addColumn("needs_signature", "boolean", (col) =>
      col.ifNotExists().notNull().defaultTo(false),
    )
    .execute();
  await db.schema
    .alterTable("bot_changes")
    .addColumn("reached", "varchar(16)", (col) => col.ifNotExists())
    .execute();
  await db.schema
    .alterTable("bot_changes")
    .addColumn("follow", "text", (col) => col.ifNotExists())
    .execute();
  await db.schema
    .alterTable("bot_changes")
    .addColumn("follow_at", "varchar(32)", (col) => col.ifNotExists())
    .execute();
  await db.schema
    .createIndex("bot_changes_state")
    .ifNotExists()
    .on("bot_changes")
    .columns(["state", "at"])
    .execute();
  await db.schema
    .createIndex("bot_changes_place")
    .ifNotExists()
    .on("bot_changes")
    .columns(["place_id", "channel_id"])
    .execute();
}

export const changeById = (
  db: Db,
  id: string,
): Promise<BotChangeRow | undefined> =>
  db
    .selectFrom("bot_changes")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();

/** Those of a chat with these ids. */
export const changesNamed = (
  db: Db,
  serverId: string,
  ids: readonly string[],
): Promise<BotChangeRow[]> =>
  ids.length === 0
    ? Promise.resolve([])
    : db
        .selectFrom("bot_changes")
        .selectAll()
        .where("server_id", "=", serverId)
        .where("id", "in", [...ids])
        .execute();

export async function addChange(db: Db, row: BotChangeRow): Promise<void> {
  await db
    .insertInto("bot_changes")
    .values(row)
    .onConflict((oc) => oc.column("id").doNothing())
    .execute();
}

/** Moves one on; false when it isn't in one of these states any more. */
export async function moveChange(
  db: Db,
  id: string,
  change: Partial<Omit<BotChangeRow, "id">>,
  from: readonly ChangeState[],
): Promise<boolean> {
  const moved = await db
    .updateTable("bot_changes")
    .set(change)
    .where("id", "=", id)
    .where("state", "in", [...from])
    .returning("id")
    .execute();
  return moved.length > 0;
}

/** Takes one away that nobody got to see. */
export async function dropProposal(db: Db, id: string): Promise<void> {
  await db
    .deleteFrom("bot_changes")
    .where("id", "=", id)
    .where("state", "=", "PROPOSED")
    .execute();
}

/** The same for all that this message was to have cards for. */
export async function dropProposalsOf(
  db: Db,
  messageId: string,
): Promise<void> {
  await db
    .deleteFrom("bot_changes")
    .where("message_id", "=", messageId)
    .where("state", "=", "PROPOSED")
    .execute();
}

/** Those that were proposed with a message. */
export const changesWith = (
  db: Db,
  at: Pick<BotChangeRow, "place_id" | "channel_id" | "message_id">,
): Promise<BotChangeRow[]> =>
  db
    .selectFrom("bot_changes")
    .selectAll()
    .where("place_id", "=", at.place_id)
    .where("channel_id", "=", at.channel_id)
    .where("message_id", "=", at.message_id)
    .execute();

/** Those of a bot that wait in a channel. */
export const waitingIn = (
  db: Db,
  { bot_id, channel_id }: Pick<BotChangeRow, "bot_id" | "channel_id">,
): Promise<BotChangeRow[]> =>
  db
    .selectFrom("bot_changes")
    .selectAll()
    .where("bot_id", "=", bot_id)
    .where("channel_id", "=", channel_id)
    .where("state", "=", "PROPOSED")
    .execute();

/** Proposals whose time is over, and what has been under way since before. */
export const overdue = (
  db: Db,
  { now, since }: { now: string; since: string },
): Promise<BotChangeRow[]> =>
  db
    .selectFrom("bot_changes")
    .selectAll()
    .where((eb) =>
      eb.or([
        eb.and([eb("state", "=", "PROPOSED"), eb("ends_at", "<=", now)]),
        eb.and([eb("state", "=", "RUNNING"), eb("decided_at", "<", since)]),
      ]),
    )
    .execute();

// ── what an app goes on with ──────────────────────────────────────────────

/** Those whose app is to be asked again, the first to come first. */
export const followed = (db: Db): Promise<BotChangeRow[]> =>
  db
    .selectFrom("bot_changes")
    .selectAll()
    .where("follow_at", "is not", null)
    .orderBy("follow_at", "asc")
    .execute();

/** Changes one that is still followed as it was; false when another server was faster. */
export async function moveFollowed(
  db: Db,
  { id, follow_at }: Pick<BotChangeRow, "id" | "follow_at">,
  change: Partial<Omit<BotChangeRow, "id">>,
): Promise<boolean> {
  const moved = await db
    .updateTable("bot_changes")
    .set(change)
    .where("id", "=", id)
    .where("follow_at", "=", follow_at)
    .returning("id")
    .execute();
  return moved.length > 0;
}

/** The bot is deleted: what waits can't happen any more, the rest stays. */
export async function endChangesOf(db: Db, botId: string): Promise<void> {
  await db
    .updateTable("bot_changes")
    .set({ ...PLAN_GONE, state: "EXPIRED", result: "The bot was deleted." })
    .where("bot_id", "=", botId)
    .where("state", "=", "PROPOSED")
    .execute();
}

export async function serversWithChanges(db: Db): Promise<string[]> {
  const rows = await db
    .selectFrom("bot_changes")
    .select("server_id")
    .distinct()
    .execute();
  return rows.map((row) => row.server_id);
}

export async function dropChangesOf(db: Db, serverId: string): Promise<void> {
  await db
    .deleteFrom("bot_changes")
    .where("server_id", "=", serverId)
    .execute();
}
