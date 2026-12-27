/**
 * The table of what somebody asked to have written, so that asking twice
 * writes once. Beside the outgoing webhooks' own tables, because a request, a
 * service's place among its answers and the talk are noted in one go.
 */
import type { Kysely } from "kysely";
import type { OutgoingDB } from "./outgoing-store.js";

export interface WriteRequestsDB {
  write_requests: {
    /** Who writes, as the message's author: `webhook:<id>`. */
    writer: string;
    /** A digest of the sender's key, or {@link KEYLESS} and something new. */
    request_key: string;
    /** What it was for. The same key for something else is refused. */
    fingerprint: string;
    /** The id its message has, from the first try to the last. */
    message_id: string;
    /** The document it was written to, once that is noted before the write. */
    bucket_id: string | null;
    /**
     * The person's message among whose answers it has a place. Null for one
     * that had to give it back, because its message wasn't there.
     */
    counts_for: string | null;
    /**
     * WRITING from before the write until it is known to be there. One that
     * nobody works on is not known: the write may have been cut off before it
     * or after it.
     */
    state: "WRITING" | "DONE";
    /** What its sender was told. Sealed: it can have the text in it. */
    reply_sealed: string | null;
    at: string;
  };
}

type Db = Kysely<OutgoingDB>;
export type WriteRequestRow = WriteRequestsDB["write_requests"];

/** What the key of a request without one begins with. A digest never does. */
export const KEYLESS = "none:";

const DAY = 24 * 60 * 60 * 1000;
/** For so long the same key gets the first reply again. */
const KEEP_DONE_MS = DAY;
/** Longer than any address for answers is good. */
const KEEP_WRITING_MS = 8 * DAY;

export async function setUpWriteRequests(db: Db): Promise<void> {
  await db.schema
    .createTable("write_requests")
    .ifNotExists()
    .addColumn("writer", "varchar(255)", (col) => col.notNull())
    .addColumn("request_key", "varchar(64)", (col) => col.notNull())
    .addColumn("fingerprint", "varchar(64)", (col) => col.notNull())
    .addColumn("message_id", "varchar(64)", (col) => col.notNull())
    .addColumn("bucket_id", "varchar(255)")
    .addColumn("counts_for", "varchar(64)")
    .addColumn("state", "varchar(16)", (col) => col.notNull())
    .addColumn("reply_sealed", "text")
    .addColumn("at", "varchar(32)", (col) => col.notNull())
    .addPrimaryKeyConstraint("write_requests_key", ["writer", "request_key"])
    .execute();
}

/** Notes a request. False when its key is there already. */
export async function addRequest(
  db: Db,
  row: WriteRequestRow,
): Promise<boolean> {
  const added = await db
    .insertInto("write_requests")
    .values(row)
    .onConflict((oc) => oc.columns(["writer", "request_key"]).doNothing())
    .returning("request_key")
    .executeTakeFirst();
  return added !== undefined;
}

const one = ({
  writer,
  request_key,
}: Pick<WriteRequestRow, "writer" | "request_key">) => ({
  writer,
  request_key,
});

export function requestOf(
  db: Db,
  key: Pick<WriteRequestRow, "writer" | "request_key">,
): Promise<WriteRequestRow | undefined> {
  return db
    .selectFrom("write_requests")
    .selectAll()
    .where((eb) => eb.and(one(key)))
    .executeTakeFirst();
}

/** Those without a key for the same thing that aren't known to be there. */
export function keylessLike(
  db: Db,
  { writer, fingerprint }: Pick<WriteRequestRow, "writer" | "fingerprint">,
  since: string,
): Promise<WriteRequestRow[]> {
  return db
    .selectFrom("write_requests")
    .selectAll()
    .where("writer", "=", writer)
    .where("fingerprint", "=", fingerprint)
    .where("request_key", "like", `${KEYLESS}%`)
    .where("state", "=", "WRITING")
    .where("at", ">=", since)
    .orderBy("at", "asc")
    .execute();
}

/** Says where a message goes, before it is written there. */
export async function noteBucket(
  db: Db,
  row: WriteRequestRow,
  bucketId: string,
): Promise<void> {
  await db
    .updateTable("write_requests")
    .set({ bucket_id: bucketId })
    .where((eb) => eb.and(one(row)))
    .execute();
}

/** Those that have a place among the answers to a message, and may be lost. */
export function placesInDoubt(
  db: Db,
  { writer, counts_for }: Pick<WriteRequestRow, "writer" | "counts_for">,
): Promise<WriteRequestRow[]> {
  return db
    .selectFrom("write_requests")
    .selectAll()
    .where("writer", "=", writer)
    .where("state", "=", "WRITING")
    .where("counts_for", "=", counts_for)
    .execute();
}

/** Notes that it has no place any more. False when that changed meanwhile. */
export async function leavePlace(
  db: Db,
  row: WriteRequestRow,
): Promise<boolean> {
  const left = await db
    .updateTable("write_requests")
    .set({ counts_for: null })
    .where((eb) => eb.and(one(row)))
    .where("state", "=", "WRITING")
    .where("counts_for", "=", row.counts_for)
    .returning("request_key")
    .executeTakeFirst();
  return left !== undefined;
}

/** Notes that it has one again. False when another server was faster. */
export async function takePlace(
  db: Db,
  row: WriteRequestRow,
  countsFor: string,
): Promise<boolean> {
  const took = await db
    .updateTable("write_requests")
    .set({ counts_for: countsFor })
    .where((eb) => eb.and(one(row)))
    .where("state", "=", "WRITING")
    .where("counts_for", "is", null)
    .returning("request_key")
    .executeTakeFirst();
  return took !== undefined;
}

export async function finishRequest(
  db: Db,
  row: WriteRequestRow,
  replySealed: string | null,
): Promise<void> {
  await db
    .updateTable("write_requests")
    .set({ state: "DONE", reply_sealed: replySealed })
    .where((eb) => eb.and(one(row)))
    .execute();
}

export async function removeRequest(
  db: Db,
  row: WriteRequestRow,
): Promise<void> {
  await db
    .deleteFrom("write_requests")
    .where((eb) => eb.and(one(row)))
    .execute();
}

export async function removeRequestsOf(db: Db, writer: string): Promise<void> {
  await db.deleteFrom("write_requests").where("writer", "=", writer).execute();
}

export async function forgetOldRequests(db: Db, now: number): Promise<void> {
  const before = (ms: number) => new Date(now - ms).toISOString();
  await db
    .deleteFrom("write_requests")
    .where((eb) =>
      eb.or([
        eb("at", "<", before(KEEP_WRITING_MS)),
        eb.and([eb("state", "=", "DONE"), eb("at", "<", before(KEEP_DONE_MS))]),
      ]),
    )
    .execute();
}

/** Where a message of this writer was written to, if that is still noted. */
export async function bucketOf(
  db: Db,
  writer: string,
  messageId: string,
): Promise<string | null> {
  const row = await db
    .selectFrom("write_requests")
    .select("bucket_id")
    .where("writer", "=", writer)
    .where("message_id", "=", messageId)
    .executeTakeFirst();
  return row?.bucket_id ?? null;
}
