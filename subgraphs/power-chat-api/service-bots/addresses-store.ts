/**
 * The addresses of its own that a bot has, at most one for each, and what came
 * in there lately. The address itself is with Switchboard, under the id that a
 * row has here: a new address is a new row, and what is still known by the old
 * id leads nowhere.
 *
 * 1.18 doesn't know these tables. Nothing comes in there while it runs.
 */
import type { Kysely, Transaction } from "kysely";
import { type DeliveryRow, listIn } from "../delivery-list.js";
import type { OutgoingDB } from "../outgoing-store.js";
import { endWaiting } from "./events-store.js";

export interface AddressesDB {
  service_addresses: {
    /** Its name at Switchboard. */
    id: string;
    webhook_id: string;
    server_id: string;
    /** Where what arrives there appears. */
    channel_id: string;
    /** Who made it. For another owner of the bot it isn't there. */
    by_id: string;
    made_at: string;
  };
  /** `webhook_id` is the bot's: the list goes on with a new address. */
  service_arrivals: DeliveryRow;
}

type Db = Kysely<OutgoingDB>;
export type AddressRow = AddressesDB["service_addresses"];

export const arrivalsIn = (db: Db) => listIn(db, "service_arrivals");

export async function setUpAddresses(db: Db): Promise<void> {
  await db.schema
    .createTable("service_addresses")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("webhook_id", "varchar(64)", (col) => col.notNull().unique())
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("by_id", "varchar(255)", (col) => col.notNull())
    .addColumn("made_at", "varchar(32)", (col) => col.notNull())
    .execute();
  await arrivalsIn(db).setUp();
}

export const addressById = (
  db: Db,
  id: string,
): Promise<AddressRow | undefined> =>
  db
    .selectFrom("service_addresses")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();

export const addressOf = (
  db: Db,
  webhookId: string,
): Promise<AddressRow | undefined> =>
  db
    .selectFrom("service_addresses")
    .selectAll()
    .where("webhook_id", "=", webhookId)
    .executeTakeFirst();

export const addressesIn = (db: Db, serverId: string): Promise<AddressRow[]> =>
  db
    .selectFrom("service_addresses")
    .selectAll()
    .where("server_id", "=", serverId)
    .execute();

export async function addressIds(db: Db): Promise<Set<string>> {
  const rows = await db.selectFrom("service_addresses").select("id").execute();
  return new Set(rows.map(({ id }) => id));
}

/**
 * Gives a bot another address, or the same one another channel, or with null
 * takes it away. In the same moment ends what waits of what came in before.
 */
export const putAddress = (
  db: Db,
  ...what: [
    webhookId: string,
    row: AddressRow | null,
    why: { sure: string; unclear: string },
  ]
): Promise<void> =>
  db.transaction().execute((trx) => putAddressIn(trx, ...what));

/** The same as a part of another change. */
export async function putAddressIn(
  trx: Transaction<OutgoingDB>,
  webhookId: string,
  row: AddressRow | null,
  why: { sure: string; unclear: string },
): Promise<void> {
  await trx
    .deleteFrom("service_addresses")
    .where("webhook_id", "=", webhookId)
    .execute();
  if (row) await trx.insertInto("service_addresses").values(row).execute();
  await endWaiting(trx, webhookId, why, { event: "trigger" });
}

export async function removeAddressesOf(
  db: Db,
  webhookId: string,
): Promise<void> {
  await db
    .deleteFrom("service_addresses")
    .where("webhook_id", "=", webhookId)
    .execute();
  await arrivalsIn(db).forget(webhookId);
}

/** What belongs to bots that are gone, such as those 1.18 deleted. */
export async function forgetLostAddresses(db: Db, now: number): Promise<void> {
  await arrivalsIn(db).forgetOld(now);
  for (const table of ["service_addresses", "service_arrivals"] as const) {
    await db
      .deleteFrom(table as "service_addresses")
      .where("webhook_id", "not in", (eb) =>
        eb.selectFrom("outgoing_webhooks").select("id"),
      )
      .execute();
  }
}
