/**
 * The tables of what was said to bots and services, noted before the message
 * is stored, and of the documents that messages were written to. In a
 * namespace of its own, because one message can be for both kinds. No text is
 * in here, only its digest.
 */
import type { Kysely } from "kysely";

export const SPOKEN_NAMESPACE = "power-chat-spoken";

export interface SpokenDB {
  spoken: {
    message_id: string;
    /** The chat or the conversation it is in. */
    server_id: string;
    channel_id: string;
    author_id: string;
    /** Whether the author had signed in when they wrote it. */
    proved: boolean;
    reply_to: string | null;
    /** Of its text and files. */
    digest: string;
    /** The document it is written to, noted before that. */
    bucket_id: string | null;
    at: string;
  };
  spoken_to: {
    message_id: string;
    /** `bot:<id>` or `webhook:<id>`. */
    who: string;
    /** What they are to do, as JSON: see todo.ts. */
    todo: string;
    /** OPEN until it is done, or until it ended without. */
    state: "OPEN" | "DONE" | "ENDED";
    /** Why it ended without having been done. */
    why: string | null;
    /** When to look at it again; null once it is over. */
    next_at: string | null;
  };
  /** Where what bots and services write goes, for a second try. */
  written_to: { message_id: string; bucket_id: string; at: string };
}

type Db = Kysely<SpokenDB>;
export type SpokenRow = SpokenDB["spoken"];
export type SpokenToRow = SpokenDB["spoken_to"];
/** What is still to be done, with the message that says it. */
export type OpenRow = { spoken: SpokenRow; to: SpokenToRow };

const DAY = 24 * 60 * 60 * 1000;
/** An app sends a message again for 7 days. */
const KEEP_MS = 8 * DAY;

export async function setUpSpoken(db: Db): Promise<void> {
  await db.schema
    .createTable("spoken")
    .ifNotExists()
    .addColumn("message_id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("author_id", "varchar(255)", (col) => col.notNull())
    .addColumn("proved", "boolean", (col) => col.notNull())
    .addColumn("reply_to", "varchar(64)")
    .addColumn("digest", "varchar(64)", (col) => col.notNull())
    .addColumn("bucket_id", "varchar(255)")
    .addColumn("at", "varchar(32)", (col) => col.notNull())
    .execute();
  await db.schema
    .createTable("spoken_to")
    .ifNotExists()
    .addColumn("message_id", "varchar(64)", (col) => col.notNull())
    .addColumn("who", "varchar(255)", (col) => col.notNull())
    .addColumn("todo", "text", (col) => col.notNull())
    .addColumn("state", "varchar(16)", (col) => col.notNull())
    .addColumn("why", "text")
    .addColumn("next_at", "varchar(32)")
    .addPrimaryKeyConstraint("spoken_to_key", ["message_id", "who"])
    .execute();
  await db.schema
    .createIndex("spoken_to_due")
    .ifNotExists()
    .on("spoken_to")
    .column("next_at")
    .execute();
  await db.schema
    .createTable("written_to")
    .ifNotExists()
    .addColumn("message_id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("bucket_id", "varchar(255)", (col) => col.notNull())
    .addColumn("at", "varchar(32)", (col) => col.notNull())
    .execute();
}

/** Notes a message and whom it is for, all or nothing. False: it is there. */
export function addSpoken(
  db: Db,
  row: SpokenRow,
  to: readonly SpokenToRow[],
): Promise<boolean> {
  return db.transaction().execute(async (trx) => {
    const added = await trx
      .insertInto("spoken")
      .values(row)
      .onConflict((oc) => oc.column("message_id").doNothing())
      .returning("message_id")
      .executeTakeFirst();
    if (!added) return false;
    await trx.insertInto("spoken_to").values(to).execute();
    return true;
  });
}

export async function spokenOf(
  db: Db,
  messageId: string,
): Promise<{ spoken: SpokenRow; to: SpokenToRow[] } | undefined> {
  const spoken = await db
    .selectFrom("spoken")
    .selectAll()
    .where("message_id", "=", messageId)
    .executeTakeFirst();
  if (!spoken) return undefined;
  const to = await db
    .selectFrom("spoken_to")
    .selectAll()
    .where("message_id", "=", messageId)
    .orderBy("who")
    .execute();
  return { spoken, to };
}

/** All that is open, or what of it is due, the longest first. */
export async function openSpoken(
  db: Db,
  which: { dueAt?: string; notedBefore?: string; most?: number },
): Promise<OpenRow[]> {
  const to = await db
    .selectFrom("spoken_to")
    .selectAll()
    .where("state", "=", "OPEN")
    .$if(which.dueAt !== undefined, (query) =>
      query.where("next_at", "<=", which.dueAt!),
    )
    .orderBy("next_at", "asc")
    .orderBy("message_id", "asc")
    .$if(which.most !== undefined, (query) => query.limit(which.most!))
    .execute();
  if (to.length === 0) return [];
  const ids = [...new Set(to.map(({ message_id }) => message_id))];
  const rows = await db
    .selectFrom("spoken")
    .selectAll()
    .where("message_id", "in", ids)
    .execute();
  const said = new Map(rows.map((row) => [row.message_id, row]));
  const { notedBefore } = which;
  return to.flatMap((row) => {
    const spoken = said.get(row.message_id);
    if (!spoken || (notedBefore && spoken.at >= notedBefore)) return [];
    return [{ spoken, to: row }];
  });
}

export async function spokenSince(db: Db, since: string): Promise<string[]> {
  const rows = await db
    .selectFrom("spoken")
    .select("message_id")
    .where("at", ">=", since)
    .execute();
  return rows.map((row) => row.message_id);
}

/** Changes what is open. What is over stays as it is. */
export async function changeSpokenTo(
  db: Db,
  { message_id, who }: Pick<SpokenToRow, "message_id" | "who">,
  change: Partial<Pick<SpokenToRow, "state" | "why" | "next_at">>,
): Promise<void> {
  await db
    .updateTable("spoken_to")
    .set(change)
    .where("message_id", "=", message_id)
    .where("who", "=", who)
    .where("state", "=", "OPEN")
    .execute();
}

/** Says where a noted message goes, before it is written there. */
export async function noteSpokenBucket(
  db: Db,
  messageId: string,
  bucketId: string,
): Promise<void> {
  await db
    .updateTable("spoken")
    .set({ bucket_id: bucketId })
    .where("message_id", "=", messageId)
    .execute();
}

/** The same for what bots and services write. */
export async function noteWrittenTo(
  db: Db,
  row: SpokenDB["written_to"],
): Promise<void> {
  const { bucket_id, at } = row;
  await db
    .insertInto("written_to")
    .values(row)
    .onConflict((oc) => oc.column("message_id").doUpdateSet({ bucket_id, at }))
    .execute();
}

/** Where a message was written to, if that was ever noted. */
export async function bucketsNoted(
  db: Db,
  messageIds: readonly string[],
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (const table of ["spoken", "written_to"] as const) {
    const rows = await db
      .selectFrom(table)
      .select(["message_id", "bucket_id"])
      .where("message_id", "in", messageIds)
      .execute();
    for (const { message_id, bucket_id } of rows) {
      if (bucket_id) found.set(message_id, bucket_id);
    }
  }
  return found;
}

/** Returns the messages whose notes went. */
export async function forgetOldSpoken(db: Db, now: number): Promise<string[]> {
  const before = new Date(now - KEEP_MS).toISOString();
  const old = await db
    .deleteFrom("spoken")
    .where("at", "<", before)
    .returning("message_id")
    .execute();
  await db
    .deleteFrom("spoken_to")
    .where("message_id", "not in", (eb) =>
      eb.selectFrom("spoken").select("message_id"),
    )
    .execute();
  await db.deleteFrom("written_to").where("at", "<", before).execute();
  return old.map((row) => row.message_id);
}
