/**
 * What goes to a service without being an order to it: see events.ts for the
 * kinds. In a table of its own, so that nothing here can push an order off
 * its list, and so that 1.18 knows nothing of it and sends nothing from it.
 *
 * | It is   | And then                       | Becomes                        |
 * |---------|--------------------------------|--------------------------------|
 * | waiting | it is begun: sent, or lent     | begun, which happens once      |
 * | begun   | the service answers, or its    | over                           |
 * |         | lease comes back               |                                |
 * | begun   | a minute passes                | over: nobody knows if it came  |
 * | waiting | 15 minutes pass                | over                           |
 * | waiting | it may not go any more         | over                           |
 *
 * No text and no author is in here: what a service gets is put together from
 * the message at the moment when it goes out.
 */
import { type ExpressionBuilder, type Kysely, sql } from "kysely";
import type { EventKind } from "../outgoing-bodies.js";
import type { OutgoingDB, OutgoingResult } from "../outgoing-store.js";

export interface ServiceEventsDB {
  service_events: {
    /** What the service gets as its `delivery`. */
    id: string;
    webhook_id: string;
    event: EventKind;
    /** What it is about, such as the id of a message. */
    subject: string;
    channel_id: string;
    at: string;
    result: OutgoingResult;
    /** When it was sent or lent, the only time. Null while it waits. */
    begun_at: string | null;
    /** What a program that has it proves that with. Null when it was sent. */
    lease: string | null;
    acked_at: string | null;
    status: number | null;
    /** Why it didn't arrive, for people. */
    reason: string | null;
  };
}

type Db = Kysely<OutgoingDB>;
export type ServiceEventRow = ServiceEventsDB["service_events"];

/** So many of each kind are listed, and kept however old they are. */
export const MOST_LISTED = 50;
/** For so long the same acknowledgement is answered with yes. */
const KNOWN_MS = 60 * 60_000;
const KEEP_MS = 30 * 24 * 60 * 60_000;

const at = (ms: number) => new Date(ms).toISOString();

export async function setUpServiceEvents(db: Db): Promise<void> {
  await db.schema
    .createTable("service_events")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("webhook_id", "varchar(64)", (col) => col.notNull())
    .addColumn("event", "varchar(32)", (col) => col.notNull())
    .addColumn("subject", "varchar(255)", (col) => col.notNull())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("at", "varchar(32)", (col) => col.notNull())
    .addColumn("result", "varchar(16)", (col) => col.notNull())
    .addColumn("begun_at", "varchar(32)")
    .addColumn("lease", "varchar(64)")
    .addColumn("acked_at", "varchar(32)")
    .addColumn("status", "integer")
    .addColumn("reason", "text")
    .execute();
  await db.schema
    .createIndex("service_events_of")
    .ifNotExists()
    .on("service_events")
    .columns(["webhook_id", "result", "at"])
    .execute();
  await db.schema
    .createIndex("service_events_waiting")
    .ifNotExists()
    .on("service_events")
    .columns(["result", "at"])
    .execute();
}

/**
 * Notes some. One that is there already stays as it is, unless it never went
 * out: then it was for a message that is only now being stored.
 */
export async function addEvents(
  db: Db,
  rows: readonly ServiceEventRow[],
): Promise<void> {
  await db
    .insertInto("service_events")
    .values([...rows])
    .onConflict((oc) =>
      oc
        .column("id")
        .doUpdateSet((eb) => ({
          at: eb.ref("excluded.at"),
          result: eb.ref("excluded.result"),
          reason: eb.ref("excluded.reason"),
        }))
        .where("service_events.begun_at", "is", null),
    )
    .execute();
}

/** What waits for one service and may still go out, the oldest first. */
export function waitingEvents(
  db: Db,
  webhookId: string,
  kinds: readonly EventKind[],
  since: number,
  most: number,
): Promise<ServiceEventRow[]> {
  return db
    .selectFrom("service_events")
    .selectAll()
    .where("webhook_id", "=", webhookId)
    .where("event", "in", [...kinds])
    .where("result", "=", "WAITING")
    .where("begun_at", "is", null)
    .where("at", ">=", at(since))
    .orderBy("at", "asc")
    .orderBy("id", "asc")
    .limit(most)
    .execute();
}

/** The services for which something waits. */
export async function servicesWithEvents(db: Db): Promise<string[]> {
  const rows = await db
    .selectFrom("service_events")
    .select("webhook_id")
    .distinct()
    .where("result", "=", "WAITING")
    .execute();
  return rows.map((row) => row.webhook_id);
}

/** Begins with some, and says with which: each is begun with once, ever. */
export async function beginEvents(
  db: Db,
  ids: readonly string[],
  now: number,
  lease: string | null,
): Promise<ServiceEventRow[]> {
  if (ids.length === 0) return [];
  return db
    .updateTable("service_events")
    .set({ begun_at: at(now), lease })
    .where("id", "in", [...ids])
    .where("result", "=", "WAITING")
    .where("begun_at", "is", null)
    .returningAll()
    .execute();
}

/** What became of one. What is over stays as it is. */
export async function endEvent(
  db: Db,
  id: string,
  end: Pick<ServiceEventRow, "result" | "status" | "reason">,
): Promise<void> {
  await db
    .updateTable("service_events")
    .set(end)
    .where("id", "=", id)
    .where("result", "=", "WAITING")
    .execute();
}

/** Ends all that waits for a service, or only one kind, or from one channel. */
export async function endWaiting(
  db: Db,
  webhookId: string,
  why: { sure: string; unclear: string },
  only: Partial<Pick<ServiceEventRow, "event" | "channel_id">> = {},
): Promise<void> {
  await db
    .updateTable("service_events")
    .set((eb) => ({
      result: "FAILED",
      reason: eb
        .case()
        .when("begun_at", "is", null)
        .then(why.sure)
        .else(why.unclear)
        .end(),
    }))
    .where("webhook_id", "=", webhookId)
    .where("result", "=", "WAITING")
    .where((eb) => eb.and(only))
    .execute();
}

/** Ends what was begun with too long ago, and what waited for too long. */
export async function endLateEvents(
  db: Db,
  { begunBefore, notedBefore }: Record<"begunBefore" | "notedBefore", number>,
  why: { lent: string; sent: string; waited: string },
): Promise<void> {
  await db
    .updateTable("service_events")
    .set((eb) => ({
      result: "FAILED",
      reason: eb
        .case()
        .when("lease", "is not", null)
        .then(why.lent)
        .else(why.sent)
        .end(),
    }))
    .where("result", "=", "WAITING")
    .where("begun_at", "<=", at(begunBefore))
    .execute();
  await db
    .updateTable("service_events")
    .set({ result: "FAILED", reason: why.waited })
    .where("result", "=", "WAITING")
    .where("begun_at", "is", null)
    .where("at", "<", at(notedBefore))
    .execute();
}

/** What a program says that it has, by its lease. Says which it named. */
export async function acknowledgeEvents(
  db: Db,
  webhookId: string,
  leases: ReadonlyArray<{ delivery: string; lease: string }>,
  now: number,
  /** Lent before this, it is too late. */
  lentSince: number,
): Promise<string[]> {
  if (leases.length === 0) return [];
  const named = sql<boolean>`(id, lease) in (${sql.join(
    leases.map(({ delivery, lease }) => sql`(${delivery}, ${lease})`),
  )})`;
  await db
    .updateTable("service_events")
    .set({ result: "SENT", acked_at: at(now) })
    .where("webhook_id", "=", webhookId)
    .where("result", "=", "WAITING")
    .where("begun_at", ">", at(lentSince))
    .where(named)
    .execute();
  const known = await db
    .selectFrom("service_events")
    .select("id")
    .where("webhook_id", "=", webhookId)
    .where("acked_at", ">=", at(now - KNOWN_MS))
    .where(named)
    .execute();
  return known.map(({ id }) => id);
}

/** Each kind by itself: one that comes often would push the others out. */
const placed = (of: ExpressionBuilder<OutgoingDB, "service_events">) =>
  of
    .selectFrom("service_events")
    .select([
      "id",
      "webhook_id",
      sql<number>`row_number() over (partition by webhook_id, event order by at desc, id desc)`.as(
        "place",
      ),
    ]);

/** The newest first. */
export function eventsOf(
  db: Db,
  webhookId: string,
  now: number,
): Promise<ServiceEventRow[]> {
  return db
    .selectFrom("service_events")
    .selectAll()
    .where("webhook_id", "=", webhookId)
    .where("at", ">=", at(now - KEEP_MS))
    .where("id", "in", (of) =>
      of
        .selectFrom(placed(of).where("webhook_id", "=", webhookId).as("newest"))
        .select("newest.id")
        .where("newest.place", "<=", MOST_LISTED),
    )
    .orderBy("at", "desc")
    .orderBy("id", "desc")
    .execute();
}

export async function removeEventsOf(db: Db, webhookId: string): Promise<void> {
  await db
    .deleteFrom("service_events")
    .where("webhook_id", "=", webhookId)
    .execute();
}

/** Keeps the newest of each service, and what a program may name again. */
export async function forgetOldEvents(db: Db, now: number): Promise<void> {
  await db
    .deleteFrom("service_events")
    .where((eb) =>
      eb.or([
        eb("at", "<", at(now - KEEP_MS)),
        eb(
          "webhook_id",
          "not in",
          eb.selectFrom("outgoing_webhooks").select("id"),
        ),
        eb.and([
          eb("result", "!=", "WAITING"),
          eb("at", "<", at(now - KNOWN_MS)),
          eb("id", "in", (of) =>
            of
              .selectFrom(placed(of).as("newest"))
              .select("newest.id")
              .where("newest.place", ">", MOST_LISTED),
          ),
        ]),
      ]),
    )
    .execute();
}
