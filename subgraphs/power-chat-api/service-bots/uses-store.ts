/**
 * Which messages were written or changed with a key, so that whoever runs a
 * bot sees what was done with one lately. Never what is in them. Beside the
 * webhooks' own tables, because it goes when they go.
 */
import { type Kysely, sql } from "kysely";
import type { OutgoingDB } from "../outgoing-store.js";

export interface KeyUsesDB {
  service_key_uses: {
    message_id: string;
    webhook_id: string;
    channel_id: string;
    /** Of the key that was used last: the key itself may be gone. */
    hint: string;
    wrote_at: string | null;
    changed_at: string | null;
    /** The later of the two. */
    at: string;
  };
}

type Db = Kysely<OutgoingDB>;
export type KeyUseRow = KeyUsesDB["service_key_uses"];

export async function setUpKeyUses(db: Db): Promise<void> {
  await db.schema
    .createTable("service_key_uses")
    .ifNotExists()
    .addColumn("message_id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("webhook_id", "varchar(64)", (col) => col.notNull())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("hint", "varchar(16)", (col) => col.notNull())
    .addColumn("wrote_at", "varchar(32)")
    .addColumn("changed_at", "varchar(32)")
    .addColumn("at", "varchar(32)", (col) => col.notNull())
    .execute();
  await db.schema
    .createIndex("service_key_uses_newest")
    .ifNotExists()
    .on("service_key_uses")
    .columns(["webhook_id", "at"])
    .execute();
}

/** Notes many at once. One message has one row, whatever is done to it. */
export async function addUses(
  db: Db,
  rows: readonly KeyUseRow[],
): Promise<void> {
  await db
    .insertInto("service_key_uses")
    .values([...rows])
    .onConflict((oc) =>
      oc.column("message_id").doUpdateSet((eb) => ({
        hint: eb.ref("excluded.hint"),
        at: eb.ref("excluded.at"),
        wrote_at: eb.fn.coalesce(
          "service_key_uses.wrote_at",
          "excluded.wrote_at",
        ),
        changed_at: eb.fn.coalesce(
          "excluded.changed_at",
          "service_key_uses.changed_at",
        ),
      })),
    )
    .execute();
}

/** The newest first. */
export function usesOf(
  db: Db,
  webhookId: string,
  since: string,
  most: number,
): Promise<KeyUseRow[]> {
  return db
    .selectFrom("service_key_uses")
    .selectAll()
    .where("webhook_id", "=", webhookId)
    .where("at", ">=", since)
    .orderBy("at", "desc")
    .orderBy("message_id", "desc")
    .limit(most)
    .execute();
}

export async function removeUsesOf(db: Db, webhookId: string): Promise<void> {
  await db
    .deleteFrom("service_key_uses")
    .where("webhook_id", "=", webhookId)
    .execute();
}

/** Keeps the newest of each bot, and none of bots that are gone. */
export async function forgetOldUses(
  db: Db,
  before: string,
  most: number,
): Promise<void> {
  await db
    .deleteFrom("service_key_uses")
    .where((eb) =>
      eb.or([
        eb("at", "<", before),
        eb(
          "webhook_id",
          "not in",
          eb.selectFrom("outgoing_webhooks").select("id"),
        ),
        eb("message_id", "in", (of) =>
          of
            .selectFrom((inner) =>
              inner
                .selectFrom("service_key_uses")
                .select([
                  "message_id",
                  sql<number>`row_number() over (partition by webhook_id order by at desc)`.as(
                    "place",
                  ),
                ])
                .as("newest"),
            )
            .select("newest.message_id")
            .where("newest.place", ">", most),
        ),
      ]),
    )
    .execute();
}
