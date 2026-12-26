/**
 * The computers that people linked: who they belong to and how to tell them
 * again. Of a computer's secret only the hash is kept. What it offers and
 * whether it is on is known only while it says so.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import type { BotRow, BotsDB } from "../bots/store.js";

export type BotComputerRow = {
  id: string;
  /** The one chat that it is for. */
  server_id: string;
  /** Whose it is. Only bots that they run think on it. */
  owner: string;
  owner_name: string;
  name: string;
  system: string;
  version: string;
  secret_hash: string;
  linked_at: string;
  last_seen_at: string | null;
};

type Db = IRelationalDb<BotsDB>;

export async function setUpComputers(db: Db): Promise<void> {
  await db.schema
    .createTable("bot_computers")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("owner", "varchar(255)", (col) => col.notNull())
    .addColumn("owner_name", "varchar(255)", (col) => col.notNull())
    .addColumn("name", "varchar(255)", (col) => col.notNull())
    .addColumn("system", "varchar(255)", (col) => col.notNull())
    .addColumn("version", "varchar(64)", (col) => col.notNull())
    .addColumn("secret_hash", "varchar(64)", (col) => col.notNull())
    .addColumn("linked_at", "varchar(32)", (col) => col.notNull())
    .addColumn("last_seen_at", "varchar(32)")
    .execute();
  await db.schema
    .createIndex("bot_computers_server")
    .ifNotExists()
    .on("bot_computers")
    .columns(["server_id", "owner"])
    .execute();
  for (const [column, type] of [
    ["computer_id", "varchar(64)"],
    ["offer_id", "varchar(64)"],
    ["offer_title", "varchar(255)"],
  ] as const) {
    await db.schema
      .alterTable("bots")
      .addColumn(column, type, (col) => col.ifNotExists())
      .execute();
  }
  await db.schema
    .alterTable("bots")
    .addColumn("uses_tools", "boolean", (col) =>
      col.ifNotExists().notNull().defaultTo(true),
    )
    .execute();
}

export const computerById = (
  db: Db,
  id: string,
): Promise<BotComputerRow | undefined> =>
  db
    .selectFrom("bot_computers")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();

export async function computersWhere(
  db: Db,
  of: { ids?: readonly string[]; serverId?: string; owner?: string },
): Promise<BotComputerRow[]> {
  if (of.ids?.length === 0) return [];
  let query = db.selectFrom("bot_computers").selectAll();
  if (of.ids) query = query.where("id", "in", [...of.ids]);
  if (of.serverId) query = query.where("server_id", "=", of.serverId);
  if (of.owner) query = query.where("owner", "=", of.owner);
  return query.orderBy("linked_at", "asc").orderBy("id", "asc").execute();
}

export async function addComputer(db: Db, row: BotComputerRow): Promise<void> {
  await db.insertInto("bot_computers").values(row).execute();
}

export async function changeComputer(
  db: Db,
  id: string,
  change: Partial<Pick<BotComputerRow, "version" | "last_seen_at">>,
): Promise<void> {
  await db
    .updateTable("bot_computers")
    .set(change)
    .where("id", "=", id)
    .execute();
}

export async function dropComputer(db: Db, id: string): Promise<void> {
  await db.deleteFrom("bot_computers").where("id", "=", id).execute();
}

/** The bots that think on one of these computers, the oldest first. */
export async function botsOn(
  db: Db,
  computerIds: readonly string[],
): Promise<BotRow[]> {
  if (computerIds.length === 0) return [];
  return db
    .selectFrom("bots")
    .selectAll()
    .where("computer_id", "in", [...computerIds])
    .orderBy("created_at", "asc")
    .execute();
}
