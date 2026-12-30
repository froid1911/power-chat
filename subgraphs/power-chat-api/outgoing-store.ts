/**
 * What webhooks that go out need to remember: their settings, the messages
 * that went out or still wait, and which messages belong to a talk with a
 * service. In the API's own namespace, as {@link file://./webhook-store.ts}
 * says why. Addresses and secrets are only in here sealed.
 */
import { type Kysely, sql } from "kysely";
import {
  type AddressesDB,
  forgetLostAddresses,
  removeAddressesOf,
  setUpAddresses,
} from "./service-bots/addresses-store.js";
import {
  endWaiting,
  forgetOldEvents,
  removeEventsOf,
  type ServiceEventsDB,
  setUpServiceEvents,
} from "./service-bots/events-store.js";
import {
  forgetLostKeys,
  removeKeysOf,
  type ServiceKeysDB,
  setUpServiceKeys,
} from "./service-bots/keys-store.js";
import {
  forgetLostTold,
  removeToldOf,
  setUpTold,
  type ToldDB,
} from "./service-bots/told-store.js";
import {
  forgetOldUses,
  type KeyUsesDB,
  removeUsesOf,
  setUpKeyUses,
} from "./service-bots/uses-store.js";
import { webhookAuthor } from "./webhook-author.js";
import {
  forgetOldRequests,
  removeRequestsOf,
  setUpWriteRequests,
  type WriteRequestsDB,
} from "./write-requests-store.js";

export const OUTGOING_NAMESPACE = "power-chat-outgoing";

export const WHO = ["OWNER", "CHOSEN", "EVERYONE"] as const;
export type Who = (typeof WHO)[number];
export const OUTGOING_RESULTS = ["WAITING", "SENT", "FAILED"] as const;
export type OutgoingResult = (typeof OUTGOING_RESULTS)[number];
/** Whether orders are sent to its address, or its program asks for them. */
export const OUTGOING_VIAS = ["PUSH", "PULL"] as const;
export type OutgoingVia = (typeof OUTGOING_VIAS)[number];

export interface OutgoingDB
  extends
    WriteRequestsDB,
    ServiceKeysDB,
    KeyUsesDB,
    ServiceEventsDB,
    ToldDB,
    AddressesDB {
  outgoing_webhooks: {
    id: string;
    server_id: string;
    name: string;
    color: string | null;
    picture: string | null;
    /** In lower case, without the @. */
    word: string;
    /** JSON, like `people`. */
    channel_ids: string;
    address_sealed: string;
    /** All that is shown of the address. */
    host: string;
    secret_sealed: string | null;
    /** What the addresses for answers are signed with. */
    answers_sealed: string;
    who: Who;
    people: string;
    answers: boolean;
    paused: boolean;
    made_by: string;
    made_by_name: string;
    created_at: string;
    last_at: string | null;
    last_result: OutgoingResult | null;
    /** What it is for, for people. */
    purpose: string | null;
    /** Read it with {@link isPulled}. */
    via: OutgoingVia;
    /** JSON: what it may do with a key beside pulling and answering. */
    scopes: string;
    /** JSON: the channels where somebody told it to be quiet; null for none. */
    quiet_in: string | null;
    /**
     * JSON: which of its channels were private when its owner chose them. Null
     * in rows from before there were keys.
     */
    private_given: string | null;
    /** The administrator who may accept it from its owner. */
    offered_to: string | null;
  };
  outgoing_deliveries: {
    /** What the service gets as x-powerchat-delivery, with each try. */
    id: string;
    webhook_id: string;
    at: string;
    result: OutgoingResult;
    status: number | null;
    reason: string | null;
    tries: number;
    channel_id: string;
    message_id: string | null;
    author_id: string;
    author_name: string;
    /** Whether the author had signed in when they wrote it. */
    proved: boolean;
    /** The message that the talk began with. */
    root_id: string | null;
    /**
     * While it waits: when it is due, or when its sender must have given up;
     * null for one that is to be pulled, so that nothing ever sends it.
     * Once it is over: when to say so in the chat, null when that is done.
     */
    next_at: string | null;
    /** While it waits: what is sent. Sealed, for the address to answer at. */
    body_sealed: string | null;
    /**
     * The id of the note that says it didn't arrive. By chance, so that no
     * member can write a message with it first. Null in rows of 1.18.6.
     */
    note_id: string | null;
    event: "message" | "test";
    /** Pulled: until when whoever has it may say so. `tries` counts how often. */
    lent_until: string | null;
    /** What the last who pulled it proves that with. */
    lease: string | null;
    acked_at: string | null;
  };
  outgoing_talks: {
    message_id: string;
    webhook_id: string;
    root_id: string;
    /** SAID by a person, or an ANSWER of the service. */
    kind: "SAID" | "ANSWER";
    /** How many answers a person's message got. */
    answers: number;
    at: string;
    /** An answer's: the person's message that it counts for. Null in old rows. */
    counts_for: string | null;
  };
}

/** The tables, or the same inside a transaction. */
type Db = Kysely<OutgoingDB>;
export type OutgoingRow = OutgoingDB["outgoing_webhooks"];
export type OutgoingDeliveryRow = OutgoingDB["outgoing_deliveries"];
export type TalkRow = OutgoingDB["outgoing_talks"];

export const MAX_DELIVERIES = 50;
const DAY = 24 * 60 * 60 * 1000;
/** For so long an order may still be begun with. */
const FRESH_MS = 15 * 60 * 1000;
const KEEP_DELIVERIES_MS = 30 * DAY;
const KEEP_TALKS_MS = 90 * DAY;

export async function setUpOutgoing(db: Db): Promise<void> {
  await db.schema
    .createTable("outgoing_webhooks")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("name", "varchar(255)", (col) => col.notNull())
    .addColumn("color", "varchar(32)")
    .addColumn("picture", "text")
    .addColumn("word", "varchar(24)", (col) => col.notNull())
    .addColumn("channel_ids", "text", (col) => col.notNull())
    .addColumn("address_sealed", "text", (col) => col.notNull())
    .addColumn("host", "varchar(255)", (col) => col.notNull())
    .addColumn("secret_sealed", "text")
    .addColumn("answers_sealed", "text", (col) => col.notNull())
    .addColumn("who", "varchar(16)", (col) => col.notNull())
    .addColumn("people", "text", (col) => col.notNull())
    .addColumn("answers", "boolean", (col) => col.notNull())
    .addColumn("paused", "boolean", (col) => col.notNull())
    .addColumn("made_by", "varchar(255)", (col) => col.notNull())
    .addColumn("made_by_name", "varchar(255)", (col) => col.notNull())
    .addColumn("created_at", "varchar(32)", (col) => col.notNull())
    .addColumn("last_at", "varchar(32)")
    .addColumn("last_result", "varchar(16)")
    .execute();
  await db.schema
    .createIndex("outgoing_webhooks_word")
    .ifNotExists()
    .unique()
    .on("outgoing_webhooks")
    .columns(["server_id", "word"])
    .execute();
  await db.schema
    .createTable("outgoing_deliveries")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("webhook_id", "varchar(64)", (col) => col.notNull())
    .addColumn("at", "varchar(32)", (col) => col.notNull())
    .addColumn("result", "varchar(16)", (col) => col.notNull())
    .addColumn("status", "integer")
    .addColumn("reason", "text")
    .addColumn("tries", "integer", (col) => col.notNull())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("message_id", "varchar(64)")
    .addColumn("author_id", "varchar(255)", (col) => col.notNull())
    .addColumn("author_name", "varchar(255)", (col) => col.notNull())
    .addColumn("proved", "boolean", (col) => col.notNull())
    .addColumn("root_id", "varchar(64)")
    .addColumn("next_at", "varchar(32)")
    .addColumn("body_sealed", "text")
    .execute();
  await db.schema
    .createIndex("outgoing_deliveries_newest")
    .ifNotExists()
    .on("outgoing_deliveries")
    .columns(["webhook_id", "at"])
    .execute();
  await db.schema
    .createIndex("outgoing_deliveries_due")
    .ifNotExists()
    .on("outgoing_deliveries")
    .columns(["result", "next_at"])
    .execute();
  await db.schema
    .createTable("outgoing_talks")
    .ifNotExists()
    .addColumn("message_id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("webhook_id", "varchar(64)", (col) => col.notNull())
    .addColumn("root_id", "varchar(64)", (col) => col.notNull())
    .addColumn("kind", "varchar(16)", (col) => col.notNull())
    .addColumn("answers", "integer", (col) => col.notNull())
    .addColumn("at", "varchar(32)", (col) => col.notNull())
    .execute();
  // These came later: the tables may be there without them.
  await db.schema
    .alterTable("outgoing_webhooks")
    .addColumn("purpose", "text", (col) => col.ifNotExists())
    .execute();
  await db.schema
    .alterTable("outgoing_talks")
    .addColumn("counts_for", "varchar(64)", (col) => col.ifNotExists())
    .execute();
  await db.schema
    .alterTable("outgoing_deliveries")
    .addColumn("note_id", "varchar(64)", (col) => col.ifNotExists())
    .execute();
  await db.schema
    .alterTable("outgoing_webhooks")
    .addColumn("via", "varchar(8)", (col) =>
      col.ifNotExists().notNull().defaultTo("PUSH"),
    )
    .execute();
  await db.schema
    .alterTable("outgoing_webhooks")
    .addColumn("scopes", "text", (col) =>
      col.ifNotExists().notNull().defaultTo("[]"),
    )
    .execute();
  for (const [column, type] of [
    ["quiet_in", "text"],
    ["private_given", "text"],
    ["offered_to", "varchar(255)"],
  ] as const) {
    await db.schema
      .alterTable("outgoing_webhooks")
      .addColumn(column, type, (col) => col.ifNotExists())
      .execute();
  }
  await db.schema
    .alterTable("outgoing_deliveries")
    .addColumn("event", "varchar(32)", (col) =>
      col.ifNotExists().notNull().defaultTo("message"),
    )
    .execute();
  for (const [column, type] of [
    ["lent_until", "varchar(32)"],
    ["lease", "varchar(64)"],
    ["acked_at", "varchar(32)"],
  ] as const) {
    await db.schema
      .alterTable("outgoing_deliveries")
      .addColumn(column, type, (col) => col.ifNotExists())
      .execute();
  }
  await setUpServiceKeys(db);
  await setUpKeyUses(db);
  await setUpServiceEvents(db);
  await setUpTold(db, "service_reading");
  await setUpTold(db, "service_passing");
  await setUpAddresses(db);
  await setUpWriteRequests(db);
}

/**
 * Whether its program asks for the orders. One that got an address in 1.18
 * after going back is sent to: whoever entered that meant it.
 */
export const isPulled = ({ via, host }: Pick<OutgoingRow, "via" | "host">) =>
  via === "PULL" && host === "";

// ── webhooks ──────────────────────────────────────────────────────────────

/** A chat's outgoing webhooks, the oldest first. */
export function outgoingOf(db: Db, serverId: string): Promise<OutgoingRow[]> {
  return db
    .selectFrom("outgoing_webhooks")
    .selectAll()
    .where("server_id", "=", serverId)
    .orderBy("created_at", "asc")
    .orderBy("id", "asc")
    .execute();
}

export function outgoingById(
  db: Db,
  id: string,
): Promise<OutgoingRow | undefined> {
  return db
    .selectFrom("outgoing_webhooks")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();
}

export async function addOutgoing(db: Db, row: OutgoingRow): Promise<void> {
  await db.insertInto("outgoing_webhooks").values(row).execute();
}

export async function changeOutgoing(
  db: Db,
  id: string,
  change: Partial<Omit<OutgoingRow, "id" | "server_id">>,
): Promise<void> {
  if (Object.keys(change).length === 0) return;
  await db
    .updateTable("outgoing_webhooks")
    .set(change)
    .where("id", "=", id)
    .execute();
}

/** Takes a webhook away, and all that is known of its messages. */
export async function removeOutgoing(db: Db, id: string): Promise<void> {
  // Its keys mean nothing from here on, whatever becomes of the rest.
  await db.deleteFrom("outgoing_webhooks").where("id", "=", id).execute();
  await db
    .deleteFrom("outgoing_deliveries")
    .where("webhook_id", "=", id)
    .execute();
  await db.deleteFrom("outgoing_talks").where("webhook_id", "=", id).execute();
  await removeKeysOf(db, id);
  await removeUsesOf(db, id);
  await removeToldOf(db, "service_reading", id);
  await removeToldOf(db, "service_passing", id);
  await removeAddressesOf(db, id);
  await removeEventsOf(db, id);
  await removeRequestsOf(db, webhookAuthor(id));
}

export async function serversWithOutgoing(db: Db): Promise<string[]> {
  const rows = await db
    .selectFrom("outgoing_webhooks")
    .select("server_id")
    .distinct()
    .execute();
  return rows.map((row) => row.server_id);
}

// ── deliveries ────────────────────────────────────────────────────────────

/** The way a webhook's orders go changed while one was being made. */
export class WayChanged extends Error {}

/**
 * Writes a delivery down, false when it is there already, and with it what
 * was said in the talk. With `way`, only while the orders of its webhook
 * still go that way: whoever changes it ends all that waits. Those that wait, or that the chat has still to hear
 * of, are never pushed off the list. Nor are those of a short while ago:
 * they say that a message was sent, to whoever asks after a restart.
 */
export async function addDelivery(
  db: Db,
  row: OutgoingDeliveryRow,
  talk?: TalkRow,
  way?: Pick<OutgoingRow, "via" | "address_sealed">,
): Promise<boolean> {
  const added = await db.transaction().execute(async (trx) => {
    if (way) {
      const now = await trx
        .selectFrom("outgoing_webhooks")
        .select(["via", "address_sealed"])
        .where("id", "=", row.webhook_id)
        .forUpdate()
        .executeTakeFirst();
      if (now?.via !== way.via || now.address_sealed !== way.address_sealed) {
        throw new WayChanged("its orders go another way now");
      }
    }
    const isNew = await trx
      .insertInto("outgoing_deliveries")
      .values(row)
      .onConflict((oc) => oc.column("id").doNothing())
      .returning("id")
      .executeTakeFirst();
    if (!isNew) return false;
    if (talk) await addToTalk(trx, talk);
    await noteLast(trx, row);
    return true;
  });
  if (!added) return false;
  const newest = await db
    .selectFrom("outgoing_deliveries")
    .select("id")
    .where("webhook_id", "=", row.webhook_id)
    .orderBy("at", "desc")
    .orderBy("id", "desc")
    .limit(MAX_DELIVERIES)
    .execute();
  if (newest.length < MAX_DELIVERIES) return true;
  await db
    .deleteFrom("outgoing_deliveries")
    .where("webhook_id", "=", row.webhook_id)
    .where("result", "!=", "WAITING")
    .where("next_at", "is", null)
    .where("at", "<", new Date(Date.parse(row.at) - FRESH_MS).toISOString())
    // Whoever says for a day that they have it gets the same answer.
    .where((eb) =>
      eb.or([
        eb("acked_at", "is", null),
        eb("acked_at", "<", new Date(Date.parse(row.at) - DAY).toISOString()),
      ]),
    )
    .where(
      "id",
      "not in",
      newest.map(({ id }) => id),
    )
    .execute();
  return true;
}

export async function isDelivery(db: Db, id: string): Promise<boolean> {
  const row = await db
    .selectFrom("outgoing_deliveries")
    .select("id")
    .where("id", "=", id)
    .executeTakeFirst();
  return row !== undefined;
}

const noteLast = (
  db: Db,
  row: Pick<OutgoingDeliveryRow, "webhook_id" | "at" | "result">,
) =>
  db
    .updateTable("outgoing_webhooks")
    .set({ last_at: row.at, last_result: row.result })
    .where("id", "=", row.webhook_id)
    .where((eb) =>
      eb.or([eb("last_at", "is", null), eb("last_at", "<=", row.at)]),
    )
    .execute();

export function outgoingDeliveriesOf(
  db: Db,
  webhookId: string,
  now: number,
): Promise<OutgoingDeliveryRow[]> {
  return db
    .selectFrom("outgoing_deliveries")
    .selectAll()
    .where("webhook_id", "=", webhookId)
    .where("at", ">=", new Date(now - KEEP_DELIVERIES_MS).toISOString())
    .orderBy("at", "desc")
    .orderBy("id", "desc")
    .limit(MAX_DELIVERIES)
    .execute();
}

/** What is over, and the chat has still to hear of. */
export function untoldOf(
  db: Db,
  webhookId: string,
): Promise<OutgoingDeliveryRow[]> {
  return db
    .selectFrom("outgoing_deliveries")
    .selectAll()
    .where("webhook_id", "=", webhookId)
    .where("result", "!=", "WAITING")
    .where("next_at", "is not", null)
    .execute();
}

/** At most so many of one webhook in each round, so that the others go on. */
const MOST_OF_ONE = 5;

/**
 * Those that are due, the longest first: to be sent, or, when they are over,
 * to be told of in the chat. Also those that nobody pulled in time, which have
 * no `next_at`.
 */
export function dueDeliveries(
  db: Db,
  now: number,
  most: number,
): Promise<OutgoingDeliveryRow[]> {
  const at = new Date(now).toISOString();
  const tooLate = new Date(now - FRESH_MS).toISOString();
  return db
    .selectFrom("outgoing_deliveries")
    .selectAll()
    .where("id", "in", (eb) =>
      eb
        .selectFrom((inner) =>
          inner
            .selectFrom("outgoing_deliveries")
            .select([
              "id",
              sql<number>`row_number() over (partition by webhook_id order by coalesce(next_at, at))`.as(
                "place",
              ),
            ])
            .where("result", "in", OUTGOING_RESULTS)
            .where((or) =>
              or.or([
                or("next_at", "<=", at),
                or.and([
                  or("next_at", "is", null),
                  or("result", "=", "WAITING"),
                  or("at", "<", tooLate),
                  or.or([
                    or("lent_until", "is", null),
                    or("lent_until", "<=", at),
                  ]),
                ]),
              ]),
            )
            .as("due"),
        )
        .select("due.id")
        .where("due.place", "<=", MOST_OF_ONE),
    )
    .orderBy(sql`coalesce(next_at, at)`, "asc")
    .limit(most)
    .execute();
}

/**
 * Changes which way a webhook's orders go, and ends all that waits, in one go.
 * What was ended is due to be told of at once.
 */
export async function changeWay(
  db: Db,
  id: string,
  change: Parameters<typeof changeOutgoing>[2],
  why: { sure: string; unclear: string },
  now: number,
): Promise<void> {
  await db.transaction().execute(async (trx) => {
    // Before the webhook's own row, as whoever ends a try takes them.
    await trx
      .selectFrom("outgoing_deliveries")
      .select("id")
      .where("webhook_id", "=", id)
      .where("result", "=", "WAITING")
      .forUpdate()
      .execute();
    await changeOutgoing(trx, id, change);
    await trx
      .updateTable("outgoing_webhooks")
      .set({ last_result: "FAILED" })
      .where("id", "=", id)
      .where("last_result", "=", "WAITING")
      .execute();
    await trx
      .updateTable("outgoing_deliveries")
      .set((eb) => ({
        ...{ result: "FAILED" as const, body_sealed: null },
        // One that was lent, or that is being sent right now, may be there.
        reason: eb
          .case()
          .when(
            eb.or([
              eb("lease", "is not", null),
              eb.and([
                eb("next_at", "is not", null),
                eb("tries", ">", 0),
                eb("reason", "is", null),
              ]),
            ]),
          )
          .then(why.unclear)
          .else(why.sure)
          .end(),
        next_at: new Date(now).toISOString(),
      }))
      .where("webhook_id", "=", id)
      .where("result", "=", "WAITING")
      .execute();
    await endWaiting(trx, id, why);
  });
}

/**
 * Takes one that is due for one more try, before it is sent. Undefined when
 * another server was faster. Should this one stop in the middle, it is due
 * again after `until`.
 */
export function claimDelivery(
  db: Db,
  row: OutgoingDeliveryRow,
  until: number,
): Promise<OutgoingDeliveryRow | undefined> {
  return db
    .updateTable("outgoing_deliveries")
    .set({
      tries: row.tries + 1,
      next_at: new Date(until).toISOString(),
      // Not known until this one is over, and it may never be.
      ...{ status: null, reason: null },
    })
    .where("id", "=", row.id)
    .where("result", "=", "WAITING")
    .where("tries", "=", row.tries)
    .where("next_at", "=", row.next_at)
    .returningAll()
    .executeTakeFirst();
}

/**
 * What a try came to. Undefined when it is over already, when it is gone, or
 * when a later try has begun: this one took too long, and what it says
 * doesn't count any more.
 */
export async function endTry(
  db: Db,
  row: OutgoingDeliveryRow,
  change: Pick<OutgoingDeliveryRow, "result" | "status" | "reason" | "next_at">,
): Promise<OutgoingDeliveryRow | undefined> {
  const isOver = change.result !== "WAITING";
  return db.transaction().execute(async (trx) => {
    const changed = await trx
      .updateTable("outgoing_deliveries")
      .set({ ...change, ...(isOver && { body_sealed: null }) })
      .where("id", "=", row.id)
      .where("result", "=", "WAITING")
      .where("tries", "=", row.tries)
      .returningAll()
      .executeTakeFirst();
    if (changed) await noteLast(trx, changed);
    return changed;
  });
}

/**
 * Takes one that is over, to say so in the chat. Undefined when another
 * server was faster. Should this one stop first, it is due again after `until`.
 */
export function claimTelling(
  db: Db,
  row: OutgoingDeliveryRow,
  until: number,
): Promise<OutgoingDeliveryRow | undefined> {
  return db
    .updateTable("outgoing_deliveries")
    .set({ next_at: new Date(until).toISOString() })
    .where("id", "=", row.id)
    .where("result", "!=", "WAITING")
    .where("next_at", "=", row.next_at)
    .returningAll()
    .executeTakeFirst();
}

/** The chat knows what became of it. */
export async function endTelling(
  db: Db,
  { id }: OutgoingDeliveryRow,
): Promise<void> {
  await db
    .updateTable("outgoing_deliveries")
    .set({ next_at: null })
    .where("id", "=", id)
    .where("result", "!=", "WAITING")
    .execute();
}

// ── talks ─────────────────────────────────────────────────────────────────

export function talkOf(
  db: Db,
  messageId: string,
): Promise<TalkRow | undefined> {
  return db
    .selectFrom("outgoing_talks")
    .selectAll()
    .where("message_id", "=", messageId)
    .executeTakeFirst();
}

export async function addToTalk(db: Db, row: TalkRow): Promise<void> {
  await db
    .insertInto("outgoing_talks")
    .values(row)
    .onConflict((oc) => oc.column("message_id").doNothing())
    .execute();
}

/** Counts one more answer to a message; false when it had `most`. */
export async function countAnswer(
  db: Db,
  { message_id, webhook_id }: Pick<TalkRow, "message_id" | "webhook_id">,
  most: number,
): Promise<boolean> {
  const counted = await db
    .updateTable("outgoing_talks")
    .set((eb) => ({ answers: eb("answers", "+", 1) }))
    .where("message_id", "=", message_id)
    .where("webhook_id", "=", webhook_id)
    .where("answers", "<", most)
    .returning("answers")
    .executeTakeFirst();
  return counted !== undefined;
}

/** Gives a place among the answers to a message back. */
export async function uncountAnswer(
  db: Db,
  { message_id }: Pick<TalkRow, "message_id">,
): Promise<void> {
  await db
    .updateTable("outgoing_talks")
    .set((eb) => ({ answers: eb("answers", "-", 1) }))
    .where("message_id", "=", message_id)
    .where("answers", ">", 0)
    .execute();
}

/** Takes an answer that surely wasn't stored out of the talk, and its count. */
export async function removeAnswer(
  db: Db,
  answerId: string,
  said: Pick<TalkRow, "message_id">,
): Promise<void> {
  await db
    .deleteFrom("outgoing_talks")
    .where("message_id", "=", answerId)
    .where("kind", "=", "ANSWER")
    .execute();
  await uncountAnswer(db, said);
}

/** Forgets what is from long ago, and what belongs to webhooks that are gone. */
export async function forgetOldOutgoing(db: Db, now: number): Promise<void> {
  const before = (ms: number) => new Date(now - ms).toISOString();
  await db
    .deleteFrom("outgoing_deliveries")
    .where((eb) =>
      eb.or([
        eb("at", "<", before(KEEP_DELIVERIES_MS)),
        eb(
          "webhook_id",
          "not in",
          eb.selectFrom("outgoing_webhooks").select("id"),
        ),
      ]),
    )
    .execute();
  await db
    .deleteFrom("outgoing_talks")
    .where((eb) =>
      eb.or([
        eb("at", "<", before(KEEP_TALKS_MS)),
        eb(
          "webhook_id",
          "not in",
          eb.selectFrom("outgoing_webhooks").select("id"),
        ),
      ]),
    )
    .execute();
  await forgetLostKeys(db);
  await forgetLostTold(db, "service_reading");
  await forgetLostTold(db, "service_passing");
  await forgetLostAddresses(db, now);
  await forgetOldEvents(db, now);
  await forgetOldUses(db, before(KEEP_DELIVERIES_MS), MAX_DELIVERIES);
  await forgetOldRequests(db, now);
}
