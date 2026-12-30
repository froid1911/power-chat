/**
 * The tables of what came in from outside and is to start something, noted
 * before its message is stored, and of the batches that are made of it. Who
 * listens is only a name here: a bot's trigger, or whatever comes later. No
 * text is in here, that is in the messages.
 */
import type { Kysely } from "kysely";

export const EVENTS_NAMESPACE = "power-chat-events";

export interface EventsDB {
  events: {
    /** Made of who listens and the message, so that one is heard once. */
    id: string;
    listener: string;
    message_id: string;
    server_id: string;
    channel_id: string;
    /** `webhook:<id>`: another author's message with this id is no event. */
    author_id: string;
    at: string;
    /** Whether its message is known to be stored; others are looked for. */
    stored: boolean;
    batch_id: string | null;
  };
  event_batches: {
    id: string;
    listener: string;
    server_id: string;
    at: string;
    /** The one thing that follows from it, such as a run, has this id. */
    outcome_id: string;
    /** How many waited for longer than an hour, and are in no batch. */
    left_out: number;
    /** OPEN until what follows has begun, or can't any more. */
    state: "OPEN" | "DONE";
  };
}

type Db = Kysely<EventsDB>;
export type EventRow = EventsDB["events"];
export type BatchRow = EventsDB["event_batches"];

export async function setUpEvents(db: Db): Promise<void> {
  await db.schema
    .createTable("events")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("listener", "varchar(255)", (col) => col.notNull())
    .addColumn("message_id", "varchar(64)", (col) => col.notNull())
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("author_id", "varchar(255)", (col) => col.notNull())
    .addColumn("at", "varchar(32)", (col) => col.notNull())
    .addColumn("stored", "boolean", (col) => col.notNull())
    .addColumn("batch_id", "varchar(64)")
    .execute();
  await db.schema
    .createIndex("events_waiting")
    .ifNotExists()
    .on("events")
    .columns(["batch_id", "listener", "at"])
    .execute();
  await db.schema
    .createTable("event_batches")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("listener", "varchar(255)", (col) => col.notNull())
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("at", "varchar(32)", (col) => col.notNull())
    .addColumn("outcome_id", "varchar(64)", (col) => col.notNull())
    .addColumn("left_out", "integer", (col) => col.notNull())
    .addColumn("state", "varchar(16)", (col) => col.notNull())
    .execute();
  await db.schema
    .createIndex("event_batches_newest")
    .ifNotExists()
    .on("event_batches")
    .columns(["listener", "at"])
    .execute();
}

/**
 * Notes events, all or none, and gives them as they are noted now. One that is
 * known stays as it was, unless it is from before `from` and its message never
 * came: then it counts from now on.
 */
export const addEvents = (
  db: Db,
  rows: readonly EventRow[],
  from: string,
): Promise<EventRow[]> =>
  db
    .insertInto("events")
    .values(rows)
    .onConflict((oc) =>
      oc.column("id").doUpdateSet((eb) => ({
        at: eb
          .case()
          .when(
            eb.and([
              eb("events.stored", "=", false),
              eb("events.batch_id", "is", null),
              eb("events.at", "<", from),
            ]),
          )
          .then(eb.ref("excluded.at"))
          .else(eb.ref("events.at"))
          .end(),
      })),
    )
    .returningAll()
    .execute();

/** Says that a message is stored, and with it the events that it is. */
export async function markStored(
  db: Db,
  ids: readonly string[],
): Promise<void> {
  await db
    .updateTable("events")
    .set({ stored: true })
    .where("id", "in", ids)
    .execute();
}

/** Who has events that wait, and since when the oldest of them does. */
export const listenersWaiting = (
  db: Db,
): Promise<Array<{ listener: string; since: string }>> =>
  db
    .selectFrom("events")
    .select((eb) => ["listener", eb.fn.min<string>("at").as("since")])
    .where("batch_id", "is", null)
    .groupBy("listener")
    .orderBy("since", "asc")
    .execute();

/**
 * What waits for a listener since then or later, the oldest first. Where there
 * is more than `most`, those whose message is known to be stored are among it.
 */
export const waitingFor = (
  db: Db,
  listener: string,
  from: string,
  most: number,
): Promise<EventRow[]> =>
  db
    .selectFrom((eb) =>
      eb
        .selectFrom("events")
        .selectAll()
        .where("batch_id", "is", null)
        .where("listener", "=", listener)
        .where("at", ">=", from)
        .orderBy("stored", "desc")
        .orderBy("at", "asc")
        .orderBy("id", "asc")
        .limit(most)
        .as("some"),
    )
    .selectAll()
    .orderBy("at", "asc")
    .orderBy("id", "asc")
    .execute();

/**
 * Makes a batch of events that wait, with the id of what follows from it, and
 * leaves out what waited since before `from`: all of it, or nothing. Null when
 * another server took one of them meanwhile.
 */
export async function addBatch(
  db: Db,
  row: Omit<BatchRow, "left_out" | "state">,
  eventIds: readonly string[],
  from: string,
): Promise<BatchRow | null> {
  try {
    return await db.transaction().execute(async (trx) => {
      const taken = await trx
        .updateTable("events")
        .set({ batch_id: row.id })
        .where("id", "in", eventIds)
        .where("batch_id", "is", null)
        .returning("id")
        .execute();
      if (taken.length !== eventIds.length) throw new Taken();
      const old = await trx
        .deleteFrom("events")
        .where("listener", "=", row.listener)
        .where("batch_id", "is", null)
        .where("at", "<", from)
        .returning("stored")
        .execute();
      // One that never became a message was never there for anybody.
      const left_out = old.filter(({ stored }) => stored).length;
      const batch: BatchRow = { ...row, left_out, state: "OPEN" };
      await trx.insertInto("event_batches").values(batch).execute();
      return batch;
    });
  } catch (error) {
    if (error instanceof Taken) return null;
    throw error;
  }
}
class Taken extends Error {}

export const batchById = (db: Db, id: string): Promise<BatchRow | undefined> =>
  db
    .selectFrom("event_batches")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();

export const eventsOf = (db: Db, batchId: string): Promise<EventRow[]> =>
  db
    .selectFrom("events")
    .selectAll()
    .where("batch_id", "=", batchId)
    .orderBy("at", "asc")
    .orderBy("id", "asc")
    .execute();

export const openBatches = (db: Db): Promise<BatchRow[]> =>
  db
    .selectFrom("event_batches")
    .selectAll()
    .where("state", "=", "OPEN")
    .orderBy("at", "asc")
    .orderBy("id", "asc")
    .execute();

/** The batches of a listener since then, the oldest first. */
export const batchesSince = (
  db: Db,
  listener: string,
  since: string,
): Promise<BatchRow[]> =>
  db
    .selectFrom("event_batches")
    .selectAll()
    .where("listener", "=", listener)
    .where("at", ">=", since)
    .orderBy("at", "asc")
    .orderBy("id", "asc")
    .execute();

export async function closeBatch(db: Db, id: string): Promise<void> {
  await db
    .updateTable("event_batches")
    .set({ state: "DONE" })
    .where("id", "=", id)
    .execute();
}

/** Takes away what waits for a listener; with `all`, its batches as well. */
export async function dropEvents(
  db: Db,
  listener: string,
  all: boolean,
): Promise<void> {
  let events = db.deleteFrom("events").where("listener", "=", listener);
  if (!all) events = events.where("batch_id", "is", null);
  await events.execute();
  if (!all) return;
  await db
    .deleteFrom("event_batches")
    .where("listener", "=", listener)
    .execute();
}

/** Takes away the batches that nothing has begun with, and their events. */
export async function dropOpenBatches(db: Db, listener: string): Promise<void> {
  await db.transaction().execute(async (trx) => {
    const gone = await trx
      .deleteFrom("event_batches")
      .where("listener", "=", listener)
      .where("state", "=", "OPEN")
      .returning("id")
      .execute();
    if (gone.length === 0) return;
    const ids = gone.map(({ id }) => id);
    await trx.deleteFrom("events").where("batch_id", "in", ids).execute();
  });
}

/** Forgets what is long over, and events that nobody took. */
export async function forgetOldEvents(
  db: Db,
  before: { waiting: string; batches: string },
): Promise<void> {
  await db
    .deleteFrom("events")
    .where("batch_id", "is", null)
    .where("at", "<", before.waiting)
    .execute();
  await db
    .deleteFrom("event_batches")
    .where("at", "<", before.batches)
    .where("state", "=", "DONE")
    .execute();
  await db
    .deleteFrom("events")
    .where("batch_id", "is not", null)
    .where("batch_id", "not in", (eb) =>
      eb.selectFrom("event_batches").select("id"),
    )
    .execute();
}
