/**
 * The table of the keys that services call the chat with. Of a key only its
 * hash is kept, and its last letters, to tell two of them apart.
 */
import type { Kysely } from "kysely";
import type { OutgoingDB, OutgoingRow } from "../outgoing-store.js";

export interface ServiceKeysDB {
  service_keys: {
    id: string;
    webhook_id: string;
    hash: string;
    hint: string;
    /** It works only as long as the service is theirs. */
    made_by: string;
    made_at: string;
    /** To a few minutes. */
    last_used_at: string | null;
  };
}

type Db = Kysely<OutgoingDB>;
export type ServiceKeyRow = ServiceKeysDB["service_keys"];

export async function setUpServiceKeys(db: Db): Promise<void> {
  await db.schema
    .createTable("service_keys")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("webhook_id", "varchar(64)", (col) => col.notNull())
    .addColumn("hash", "varchar(64)", (col) => col.notNull())
    .addColumn("hint", "varchar(16)", (col) => col.notNull())
    .addColumn("made_by", "varchar(255)", (col) => col.notNull())
    .addColumn("made_at", "varchar(32)", (col) => col.notNull())
    .addColumn("last_used_at", "varchar(32)")
    .execute();
  await db.schema
    .createIndex("service_keys_hash")
    .ifNotExists()
    .unique()
    .on("service_keys")
    .column("hash")
    .execute();
  await db.schema
    .createIndex("service_keys_webhook")
    .ifNotExists()
    .on("service_keys")
    .column("webhook_id")
    .execute();
}

export type KeyUse = {
  row: OutgoingRow;
  key: Pick<ServiceKeyRow, "id" | "hint" | "last_used_at">;
};

/** The service that a key belongs to, if whoever made it still runs it. */
export async function serviceByKey(
  db: Db,
  hash: string,
): Promise<KeyUse | undefined> {
  const found = await db
    .selectFrom("service_keys as key")
    .innerJoin("outgoing_webhooks as hook", (join) =>
      join
        .onRef("hook.id", "=", "key.webhook_id")
        .onRef("hook.made_by", "=", "key.made_by"),
    )
    .selectAll("hook")
    .select([
      "key.id as key_id",
      "key.hint as key_hint",
      "key.last_used_at as key_used",
    ])
    .where("key.hash", "=", hash)
    .executeTakeFirst();
  if (!found) return undefined;
  const { key_id: id, key_hint: hint, key_used, ...row } = found;
  return { row, key: { id, hint, last_used_at: key_used } };
}

/** The keys of some services, the oldest first. */
export async function keysOf(
  db: Db,
  webhookIds: readonly string[],
): Promise<ServiceKeyRow[]> {
  if (webhookIds.length === 0) return [];
  return db
    .selectFrom("service_keys")
    .selectAll()
    .where("webhook_id", "in", [...webhookIds])
    .orderBy("made_at", "asc")
    .orderBy("id", "asc")
    .execute();
}

export async function addKey(db: Db, row: ServiceKeyRow): Promise<void> {
  await db.insertInto("service_keys").values(row).execute();
}

export async function noteUse(db: Db, id: string, at: string): Promise<void> {
  await db
    .updateTable("service_keys")
    .set({ last_used_at: at })
    .where("id", "=", id)
    .execute();
}

/** False when it isn't there. */
export async function removeKey(
  db: Db,
  webhookId: string,
  id: string,
): Promise<boolean> {
  const gone = await db
    .deleteFrom("service_keys")
    .where("id", "=", id)
    .where("webhook_id", "=", webhookId)
    .returning("id")
    .executeTakeFirst();
  return gone !== undefined;
}

export async function removeKeysOf(db: Db, webhookId: string): Promise<void> {
  await db
    .deleteFrom("service_keys")
    .where("webhook_id", "=", webhookId)
    .execute();
}

/** Those of services that a server without this table took away. */
export async function forgetLostKeys(db: Db): Promise<void> {
  await db
    .deleteFrom("service_keys")
    .where((eb) =>
      eb(
        "webhook_id",
        "not in",
        eb.selectFrom("outgoing_webhooks").select("id"),
      ),
    )
    .execute();
}
