/**
 * What standing jobs need to remember, beside the bots' other tables. Each
 * change that must not happen twice names what it expects to find: two
 * servers with one database agree on that alone.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import type { RunResult } from "./kinds.js";
import type { BotsDB } from "./store.js";
import type { WhenKind } from "./when.js";

/** PROPOSED waits for someone's yes, and DONE has nothing more to do. */
export const JOB_STATES = ["PROPOSED", "ON", "PAUSED", "DONE"] as const;
export type JobState = (typeof JOB_STATES)[number];

export type BotJobRow = {
  id: string;
  bot_id: string;
  /** The bot's chat. */
  server_id: string;
  /** That chat, or the conversation it belongs to. */
  place_id: string;
  channel_id: string;
  title: string;
  task: string;
  kind: WhenKind;
  /** A JobWhen as JSON; while it is only proposed, a JobPlan. */
  due: string;
  state: JobState;
  /** Why it is paused or came to nothing, for people. */
  why: string | null;
  /** Whom it acts for: whoever set it up, or asked for it. */
  made_by: string;
  made_by_name: string;
  made_at: string;
  /** Where it was proposed. */
  message_id: string | null;
  next_at: string | null;
  /** A time that is being handed to the engine, and since when. */
  handed_for: string | null;
  handed_at: string | null;
  /** What it started last, until that is over. */
  run_id: string | null;
  last_at: string | null;
  last_result: RunResult | null;
  /** A plain sentence, where it wrote nothing. */
  last_why: string | null;
  last_message_id: string | null;
  /** In a row. */
  failures: number;
};
export type JobChange = Partial<Omit<BotJobRow, "id" | "bot_id">>;

type Db = IRelationalDb<BotsDB>;

export async function setUpJobs(db: Db): Promise<void> {
  await db.schema
    .createTable("bot_jobs")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("bot_id", "varchar(64)", (col) => col.notNull())
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("place_id", "varchar(255)", (col) => col.notNull())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("title", "varchar(255)", (col) => col.notNull())
    .addColumn("task", "text", (col) => col.notNull())
    .addColumn("kind", "varchar(16)", (col) => col.notNull())
    .addColumn("due", "text", (col) => col.notNull())
    .addColumn("state", "varchar(16)", (col) => col.notNull())
    .addColumn("why", "text")
    .addColumn("made_by", "varchar(255)", (col) => col.notNull())
    .addColumn("made_by_name", "varchar(255)", (col) => col.notNull())
    .addColumn("made_at", "varchar(32)", (col) => col.notNull())
    .addColumn("message_id", "varchar(64)")
    .addColumn("next_at", "varchar(32)")
    .addColumn("handed_for", "varchar(32)")
    .addColumn("handed_at", "varchar(32)")
    .addColumn("run_id", "varchar(64)")
    .addColumn("last_at", "varchar(32)")
    .addColumn("last_result", "varchar(16)")
    .addColumn("last_why", "text")
    .addColumn("last_message_id", "varchar(64)")
    .addColumn("failures", "integer", (col) => col.notNull())
    .execute();
  await db.schema
    .createIndex("bot_jobs_place")
    .ifNotExists()
    .on("bot_jobs")
    .columns(["place_id", "channel_id"])
    .execute();
  await db.schema
    .createIndex("bot_jobs_due")
    .ifNotExists()
    .on("bot_jobs")
    .columns(["state", "next_at"])
    .execute();
}

export const jobById = (db: Db, id: string): Promise<BotJobRow | undefined> =>
  db.selectFrom("bot_jobs").selectAll().where("id", "=", id).executeTakeFirst();

/** Those of a chat with all its conversations, or of one place; the oldest first. */
export function jobsOf(
  db: Db,
  of: { serverId?: string; placeId?: string; channelId?: string | null },
): Promise<BotJobRow[]> {
  let query = db.selectFrom("bot_jobs").selectAll();
  if (of.serverId) query = query.where("server_id", "=", of.serverId);
  if (of.placeId) query = query.where("place_id", "=", of.placeId);
  if (of.channelId) query = query.where("channel_id", "=", of.channelId);
  return query.orderBy("made_at", "asc").orderBy("id", "asc").execute();
}

export async function addJob(db: Db, row: BotJobRow): Promise<void> {
  await db
    .insertInto("bot_jobs")
    .values(row)
    .onConflict((oc) => oc.column("id").doNothing())
    .execute();
}

/**
 * Changes a job that still is as expected; false when it isn't any more, as
 * when another server was faster.
 */
export async function changeJob(
  db: Db,
  id: string,
  change: JobChange,
  expected: Partial<
    Pick<BotJobRow, "state" | "next_at" | "handed_at" | "run_id">
  > = {},
): Promise<boolean> {
  let query = db.updateTable("bot_jobs").set(change).where("id", "=", id);
  for (const [column, value] of Object.entries(expected)) {
    const name = column as keyof typeof expected;
    query =
      value === null
        ? query.where(name, "is", null)
        : query.where(name, "=", value);
  }
  return (await query.returning("id").execute()).length > 0;
}

export async function dropJob(db: Db, id: string): Promise<void> {
  await db.deleteFrom("bot_jobs").where("id", "=", id).execute();
}

/** Drops a proposal of this message that nobody has decided; false when there is none. */
export async function dropProposal(
  db: Db,
  { id, message_id }: Pick<BotJobRow, "id" | "message_id">,
): Promise<boolean> {
  const dropped = await db
    .deleteFrom("bot_jobs")
    .where("id", "=", id)
    .where("message_id", "=", message_id)
    .where("state", "=", "PROPOSED")
    .returning("id")
    .execute();
  return dropped.length > 0;
}

/** Drops what this message was to propose, where nobody has decided it. */
export const dropProposalsOf = (
  db: Db,
  messageId: string,
): Promise<BotJobRow[]> =>
  db
    .deleteFrom("bot_jobs")
    .where("message_id", "=", messageId)
    .where("state", "=", "PROPOSED")
    .returningAll()
    .execute();

/** What is due by now, the longest waiting first. */
export const dueJobs = (db: Db, now: string): Promise<BotJobRow[]> =>
  db
    .selectFrom("bot_jobs")
    .selectAll()
    .where("state", "=", "ON")
    .where("next_at", "<=", now)
    .orderBy("next_at", "asc")
    .execute();

/** What was handed to an engine that never said whether it took it. */
export const strandedJobs = (db: Db, before: string): Promise<BotJobRow[]> =>
  db
    .selectFrom("bot_jobs")
    .selectAll()
    .where("handed_at", "<", before)
    .execute();

/** What is under way, as far as is known. */
export const runningJobs = (db: Db): Promise<BotJobRow[]> =>
  db
    .selectFrom("bot_jobs")
    .selectAll()
    .where("run_id", "is not", null)
    .execute();

/** Forgets proposals that nobody answered, what is long done, and what lost its bot. */
export async function forgetOldJobs(
  db: Db,
  before: { proposed: string; done: string },
): Promise<void> {
  await db
    .deleteFrom("bot_jobs")
    .where((eb) =>
      eb.or([
        eb.and([
          eb("state", "=", "PROPOSED"),
          eb("made_at", "<", before.proposed),
        ]),
        eb.and([
          eb("state", "=", "DONE"),
          eb(eb.fn.coalesce("last_at", "made_at"), "<", before.done),
        ]),
        eb("bot_id", "not in", eb.selectFrom("bots").select("id")),
      ]),
    )
    .execute();
}
