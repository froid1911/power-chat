/**
 * What a service gets from which channels beside its orders, and what those
 * channels were told of it. A row is there only while its owner wants it, or
 * while the channel has still to hear that it ended.
 *
 * | State    | It gets  | Its note in the channel                          |
 * |----------|----------|--------------------------------------------------|
 * | STARTING | no       | that it gets something has still to be written   |
 * | ON       | yes      | is there, and only what came after it goes out   |
 * | STOPPING | no       | that it doesn't any more has still to be written |
 * | RESTING  | no       | says that it doesn't, until it can go on again   |
 *
 * So whenever a server stops, nothing goes out from a channel that wasn't told
 * so. 1.18 doesn't know these tables, and lets a service read nothing along.
 */
import type { Kysely } from "kysely";
import type { EventKind } from "../outgoing-bodies.js";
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
  | "DELETED"
  | "NO_ADDRESS";

export type ToldRow = {
  webhook_id: string;
  channel_id: string;
  server_id: string;
  state: "STARTING" | "ON" | "STOPPING" | "RESTING";
  /** The owner who switched it on: it ends with another one. */
  by_id: string;
  /** Whether the channel was private then: it ends when it becomes so. */
  was_private: boolean;
  /** Where the channel was told that it goes; empty: a program. */
  goes_to: string;
  /**
   * While ON: only what comes from then on goes out. While STARTING: it was on
   * before, and the channel wasn't told yet that this ended or changed.
   */
  since: string | null;
  /** Of the note that is to be written, by chance as all of them. */
  note_id: string;
  why: WhyNot | null;
};

export interface ToldDB {
  /** All that people write in a channel: see reading.ts. */
  service_reading: ToldRow;
  /** What arrives at a bot's own address: see passing.ts. */
  service_passing: ToldRow;
}
export type ToldTable = keyof ToldDB;

/** What waits, for each table. */
const EVENTS = {
  service_reading: "channel_message",
  service_passing: "trigger",
} as const satisfies Record<ToldTable, EventKind>;

type Db = Kysely<OutgoingDB>;
/** They are alike, and a query is written for one. */
const of = (table: ToldTable) => table as "service_reading";

export async function setUpTold(db: Db, table: ToldTable): Promise<void> {
  await db.schema
    .createTable(table)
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
    .addPrimaryKeyConstraint(`${table}_key`, ["webhook_id", "channel_id"])
    .execute();
}

/** All there is: a few rows for each chat that has any. */
export function allTold(db: Db, table: ToldTable): Promise<ToldRow[]> {
  return db
    .selectFrom(of(table))
    .selectAll()
    .orderBy("webhook_id")
    .orderBy("channel_id")
    .execute();
}

type Place = Pick<ToldRow, "webhook_id" | "channel_id">;

export function toldIn(
  db: Db,
  table: ToldTable,
  { webhook_id, channel_id }: Place,
): Promise<ToldRow | undefined> {
  return db
    .selectFrom(of(table))
    .selectAll()
    .where("webhook_id", "=", webhook_id)
    .where("channel_id", "=", channel_id)
    .executeTakeFirst();
}

/** Switches one on that isn't there, or whose end is still to be told. */
export async function beginTold(
  db: Db,
  table: ToldTable,
  row: ToldRow,
): Promise<void> {
  await db
    .insertInto(of(table))
    .values(row)
    .onConflict((oc) =>
      oc.columns(["webhook_id", "channel_id"]).doUpdateSet(row),
    )
    .execute();
}

/**
 * One step from the state that somebody saw to the next, null for none. False
 * when it isn't in that state any more. Where it stops reading, what waits
 * from there ends in the same moment, whether the channel was told or not.
 */
export async function moveTold(
  db: Db,
  table: ToldTable,
  seen: ToldRow,
  to: Partial<Omit<ToldRow, "webhook_id" | "channel_id">> | null,
  why?: { sure: string; unclear: string },
): Promise<boolean> {
  const { webhook_id, channel_id, state, note_id } = seen;
  return db.transaction().execute(async (trx) => {
    const moved = to
      ? await trx
          .updateTable(of(table))
          .set(to)
          .where("webhook_id", "=", webhook_id)
          .where("channel_id", "=", channel_id)
          .where("state", "=", state)
          .where("note_id", "=", note_id)
          .returning("state")
          .executeTakeFirst()
      : await trx
          .deleteFrom(of(table))
          .where("webhook_id", "=", webhook_id)
          .where("channel_id", "=", channel_id)
          .where("state", "=", state)
          .where("note_id", "=", note_id)
          .returning("state")
          .executeTakeFirst();
    if (moved && why)
      await endWaiting(trx, webhook_id, why, {
        event: EVENTS[table],
        channel_id,
      });
    return moved !== undefined;
  });
}

export async function removeToldOf(
  db: Db,
  table: ToldTable,
  webhookId: string,
): Promise<void> {
  await db.deleteFrom(of(table)).where("webhook_id", "=", webhookId).execute();
}

/** What belongs to services that are gone, such as those 1.18 deleted. */
export async function forgetLostTold(db: Db, table: ToldTable): Promise<void> {
  await db
    .deleteFrom(of(table))
    .where("webhook_id", "not in", (eb) =>
      eb.selectFrom("outgoing_webhooks").select("id"),
    )
    .execute();
}
