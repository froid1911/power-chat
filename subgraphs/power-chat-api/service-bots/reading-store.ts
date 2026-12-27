/**
 * In which channels a service reads along, and what those channels were told
 * of it. A row is there only while its owner wants it, or while the channel
 * has still to hear that it ended.
 *
 * | State    | It reads | Its note in the channel                          |
 * |----------|----------|--------------------------------------------------|
 * | STARTING | no       | that it reads along has still to be written      |
 * | ON       | yes      | is there, and only what came after it is read    |
 * | STOPPING | no       | that it doesn't any more has still to be written |
 * | RESTING  | no       | says that it doesn't, until it can go on again   |
 *
 * So whenever a server stops, no channel is read that wasn't told so. 1.18
 * doesn't know this table, and reads nothing along.
 */
import type { Kysely } from "kysely";
import type { OutgoingDB } from "../outgoing-store.js";
import { endWaiting } from "./events-store.js";

/** Why one doesn't read along any more. */
export type WhyNot =
  | "SWITCHED_OFF"
  | "PAUSED"
  | "NO_SIGN_IN"
  | "MAKER_GONE"
  | "OTHER_OWNER"
  | "CHANNEL_GONE"
  | "QUIET"
  | "TURNED_PRIVATE"
  | "DELETED";

export interface ReadingDB {
  service_reading: {
    webhook_id: string;
    channel_id: string;
    server_id: string;
    state: "STARTING" | "ON" | "STOPPING" | "RESTING";
    /** The owner who switched it on: it ends with another one. */
    by_id: string;
    /** Whether the channel was private then: it ends when it becomes so. */
    was_private: boolean;
    /** Where the channel was told that its messages go; empty: a program. */
    goes_to: string;
    /** While ON: only messages from then on are read. */
    since: string | null;
    /** Of the note that is to be written, by chance as all of them. */
    note_id: string;
    why: WhyNot | null;
  };
}

type Db = Kysely<OutgoingDB>;
export type ReadingRow = ReadingDB["service_reading"];

export async function setUpReading(db: Db): Promise<void> {
  await db.schema
    .createTable("service_reading")
    .ifNotExists()
    .addColumn("webhook_id", "varchar(64)", (col) => col.notNull())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("state", "varchar(16)", (col) => col.notNull())
    .addColumn("by_id", "varchar(255)", (col) => col.notNull())
    .addColumn("was_private", "boolean", (col) => col.notNull())
    .addColumn("goes_to", "varchar(255)", (col) => col.notNull())
    .addColumn("since", "varchar(32)")
    .addColumn("note_id", "varchar(64)", (col) => col.notNull())
    .addColumn("why", "varchar(16)")
    .addPrimaryKeyConstraint("service_reading_key", [
      "webhook_id",
      "channel_id",
    ])
    .execute();
}

/** All there is: a few rows for each chat that has any. */
export function allReading(db: Db): Promise<ReadingRow[]> {
  return db
    .selectFrom("service_reading")
    .selectAll()
    .orderBy("webhook_id")
    .orderBy("channel_id")
    .execute();
}

type Place = Pick<ReadingRow, "webhook_id" | "channel_id">;

export function readingIn(
  db: Db,
  { webhook_id, channel_id }: Place,
): Promise<ReadingRow | undefined> {
  return db
    .selectFrom("service_reading")
    .selectAll()
    .where("webhook_id", "=", webhook_id)
    .where("channel_id", "=", channel_id)
    .executeTakeFirst();
}

/** Switches one on that isn't there, or whose end is still to be told. */
export async function beginReading(db: Db, row: ReadingRow): Promise<void> {
  const { webhook_id, channel_id, ...rest } = row;
  await db
    .insertInto("service_reading")
    .values(row)
    .onConflict((oc) =>
      oc.columns(["webhook_id", "channel_id"]).doUpdateSet(rest),
    )
    .execute();
}

/**
 * One step from the state that somebody saw to the next, null for none. False
 * when it isn't in that state any more. Where it stops reading, what waits
 * from there ends in the same moment, whether the channel was told or not.
 */
export async function moveReading(
  db: Db,
  seen: ReadingRow,
  to: Partial<Omit<ReadingRow, "webhook_id" | "channel_id">> | null,
  why?: { sure: string; unclear: string },
): Promise<boolean> {
  const { webhook_id, channel_id, state, note_id } = seen;
  return db.transaction().execute(async (trx) => {
    const moved = to
      ? await trx
          .updateTable("service_reading")
          .set(to)
          .where("webhook_id", "=", webhook_id)
          .where("channel_id", "=", channel_id)
          .where("state", "=", state)
          .where("note_id", "=", note_id)
          .returning("state")
          .executeTakeFirst()
      : await trx
          .deleteFrom("service_reading")
          .where("webhook_id", "=", webhook_id)
          .where("channel_id", "=", channel_id)
          .where("state", "=", state)
          .where("note_id", "=", note_id)
          .returning("state")
          .executeTakeFirst();
    if (moved && why) await endWaiting(trx, webhook_id, why, channel_id);
    return moved !== undefined;
  });
}

export async function removeReadingOf(
  db: Db,
  webhookId: string,
): Promise<void> {
  await db
    .deleteFrom("service_reading")
    .where("webhook_id", "=", webhookId)
    .execute();
}

/** What belongs to services that are gone, such as those 1.18 deleted. */
export async function forgetLostReading(db: Db): Promise<void> {
  await db
    .deleteFrom("service_reading")
    .where("webhook_id", "not in", (eb) =>
      eb.selectFrom("outgoing_webhooks").select("id"),
    )
    .execute();
}
