/**
 * What is kept of tasks: the card's facts, and what is in the room. That is
 * the bot's memory, too: after a restart it goes on with what is in here.
 *
 * Every change is one conditional update, so that of two that happen at once
 * only one counts, on however many servers. The server that works on a task
 * holds it for a minute at a time; when it doesn't say so again, another one
 * takes the task up.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import type { Generated, Insertable, Selectable } from "kysely";
import type { EntryKind, TaskState } from "./kinds.js";
import type { BotsDB } from "./store.js";

/**
 * Who still gets in. CLOSED: the answer is there, nothing can be added.
 * POSTING: it is being written, and can't be stopped any more.
 */
export type TaskDoor = "OPEN" | "CLOSED" | "POSTING";

export interface TasksDB {
  bot_tasks: {
    /** The question's, in `bot_runs`. */
    id: string;
    bot_id: string;
    server_id: string;
    place_id: string;
    channel_id: string;
    /** The card. */
    message_id: string;
    /** Empty for a standing job. */
    question_id: string;
    job_id: string | null;
    asker_id: string;
    asker_name: string;
    title: string;
    state: TaskState;
    /** A list, as JSON. */
    steps: string;
    started_at: string;
    /** Without the stretch that is under way since `working_since`. */
    worked_ms: number;
    working_since: string | null;
    updated_at: string;
    ended_at: string | null;
    /** For everyone who sees the card. */
    ended_why: string | null;
    result_id: string | null;
    /** The entry with its question, while it asks. */
    ask_id: string | null;
    asked_at: string | null;
    revision: number;
    door: TaskDoor;
    /** Whether the card is in the chat, and whether it says how it ended. */
    carded: boolean;
    card_done: boolean;
    /** The server that works on it, and until when that surely holds. */
    held_by: string | null;
    held_until: string | null;
    /** How often it was taken up again after a server had gone. */
    restarts: number;
    /** What it rests on, as JSON: see `Memory` in turn.ts. */
    memory: string;
  };
  bot_task_entries: {
    id: string;
    /** In the order in which they came. */
    nr: Generated<number>;
    task_id: string;
    at: string;
    kind: EntryKind;
    author_id: string;
    author_name: string;
    text: string;
    /** Of a question: a list, as JSON. */
    options: string | null;
    anyone: boolean;
    ask_id: string | null;
    /** An attachment, as JSON. */
    file: string | null;
    /** Whether the AI has it. Only of what people say. */
    taken: boolean;
  };
}

export type BotTaskRow = Selectable<TasksDB["bot_tasks"]>;
export type TaskEntryRow = Selectable<TasksDB["bot_task_entries"]>;
type Db = IRelationalDb<BotsDB>;
type Change = Partial<Omit<BotTaskRow, "id" | "bot_id" | "revision">>;

/** Those that aren't over. */
export const OPEN: readonly TaskState[] = ["WAITING", "WORKING", "ASKING"];
export const isOpen = ({ state }: Pick<BotTaskRow, "state">) =>
  OPEN.includes(state);

export async function setUpTasks(db: Db): Promise<void> {
  await db.schema
    .createTable("bot_tasks")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("bot_id", "varchar(64)", (col) => col.notNull())
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("place_id", "varchar(255)", (col) => col.notNull())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("message_id", "varchar(64)", (col) => col.notNull())
    .addColumn("question_id", "varchar(64)", (col) => col.notNull())
    .addColumn("job_id", "varchar(255)")
    .addColumn("asker_id", "varchar(255)", (col) => col.notNull())
    .addColumn("asker_name", "varchar(255)", (col) => col.notNull())
    .addColumn("title", "text", (col) => col.notNull())
    .addColumn("state", "varchar(16)", (col) => col.notNull())
    .addColumn("steps", "text", (col) => col.notNull())
    .addColumn("started_at", "varchar(32)", (col) => col.notNull())
    .addColumn("worked_ms", "integer", (col) => col.notNull())
    .addColumn("working_since", "varchar(32)")
    .addColumn("updated_at", "varchar(32)", (col) => col.notNull())
    .addColumn("ended_at", "varchar(32)")
    .addColumn("ended_why", "text")
    .addColumn("result_id", "varchar(64)")
    .addColumn("ask_id", "varchar(64)")
    .addColumn("asked_at", "varchar(32)")
    .addColumn("revision", "integer", (col) => col.notNull())
    .addColumn("door", "varchar(16)", (col) => col.notNull())
    .addColumn("carded", "boolean", (col) => col.notNull())
    .addColumn("card_done", "boolean", (col) => col.notNull())
    .addColumn("held_by", "varchar(64)")
    .addColumn("held_until", "varchar(32)")
    .addColumn("restarts", "integer", (col) => col.notNull())
    .addColumn("memory", "text", (col) => col.notNull())
    .execute();
  await db.schema
    .createIndex("bot_tasks_card")
    .ifNotExists()
    .on("bot_tasks")
    .column("message_id")
    .execute();
  await db.schema
    .createIndex("bot_tasks_state")
    .ifNotExists()
    .on("bot_tasks")
    .columns(["state", "place_id"])
    .execute();
  await db.schema
    .createTable("bot_task_entries")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("nr", "serial")
    .addColumn("task_id", "varchar(64)", (col) => col.notNull())
    .addColumn("at", "varchar(32)", (col) => col.notNull())
    .addColumn("kind", "varchar(16)", (col) => col.notNull())
    .addColumn("author_id", "varchar(255)", (col) => col.notNull())
    .addColumn("author_name", "varchar(255)", (col) => col.notNull())
    .addColumn("text", "text", (col) => col.notNull())
    .addColumn("options", "text")
    .addColumn("anyone", "boolean", (col) => col.notNull())
    .addColumn("ask_id", "varchar(64)")
    .addColumn("file", "text")
    .addColumn("taken", "boolean", (col) => col.notNull())
    .execute();
  await db.schema
    .createIndex("bot_task_entries_task")
    .ifNotExists()
    .on("bot_task_entries")
    .column("task_id")
    .execute();
}

// ── tasks ─────────────────────────────────────────────────────────────────

/** Notes a new task; false when it is there already. */
export async function addTask(db: Db, row: BotTaskRow): Promise<boolean> {
  const added = await db
    .insertInto("bot_tasks")
    .values(row)
    .onConflict((oc) => oc.column("id").doNothing())
    .returning("id")
    .execute();
  return added.length > 0;
}

export const taskById = (db: Db, id: string): Promise<BotTaskRow | undefined> =>
  db
    .selectFrom("bot_tasks")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();

/** The task whose card a message is. */
export const taskOfCard = (
  db: Db,
  messageId: string,
): Promise<BotTaskRow | undefined> =>
  db
    .selectFrom("bot_tasks")
    .selectAll()
    .where("message_id", "=", messageId)
    .executeTakeFirst();

export type TaskFilter = {
  ids?: readonly string[];
  botId?: string;
  placeId?: string;
  channelId?: string;
  questionId?: string;
  askerId?: string;
  states?: readonly TaskState[];
};

export async function tasksWhere(
  db: Db,
  filter: TaskFilter,
): Promise<BotTaskRow[]> {
  const { ids, botId, placeId, channelId, questionId, askerId, states } =
    filter;
  if (ids?.length === 0) return [];
  let query = db.selectFrom("bot_tasks").selectAll();
  if (ids) query = query.where("id", "in", [...ids]);
  if (botId) query = query.where("bot_id", "=", botId);
  if (placeId) query = query.where("place_id", "=", placeId);
  if (channelId) query = query.where("channel_id", "=", channelId);
  if (questionId) query = query.where("question_id", "=", questionId);
  if (askerId) query = query.where("asker_id", "=", askerId);
  if (states) query = query.where("state", "in", [...states]);
  return query.orderBy("started_at", "asc").orderBy("id", "asc").execute();
}

/** What a task has to be like for a change to count. */
export type TaskIs = {
  states?: readonly TaskState[];
  doors?: readonly TaskDoor[];
  /** Only while this question is open. */
  askId?: string;
  /** Only while this server has it. */
  heldBy?: string;
  /** Only if nothing happened since. */
  revision?: number;
  /** Only while no server surely has it. */
  freeAt?: string;
};

/**
 * Changes a task, if it still is as expected: the row as it is then, or
 * undefined when something else came first.
 */
export async function changeTask(
  db: Db,
  id: string,
  change: Change,
  is: TaskIs = {},
): Promise<BotTaskRow | undefined> {
  const { states = OPEN, doors, askId, heldBy, revision, freeAt } = is;
  let query = db
    .updateTable("bot_tasks")
    .set((eb) => ({ ...change, revision: eb("revision", "+", 1) }))
    .where("id", "=", id)
    .where("state", "in", [...states]);
  if (doors) query = query.where("door", "in", [...doors]);
  if (askId !== undefined) query = query.where("ask_id", "=", askId);
  if (heldBy !== undefined) query = query.where("held_by", "=", heldBy);
  if (revision !== undefined) query = query.where("revision", "=", revision);
  if (freeAt !== undefined) {
    query = query.where((eb) =>
      eb.or([eb("held_until", "is", null), eb("held_until", "<=", freeAt)]),
    );
  }
  return query.returningAll().executeTakeFirst();
}

/** Says again that this server has these; the ids of those that it still has. */
export async function holdTasks(
  db: Db,
  ids: readonly string[],
  heldBy: string,
  until: string,
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const held = await db
    .updateTable("bot_tasks")
    .set({ held_until: until })
    .where("id", "in", [...ids])
    .where("held_by", "=", heldBy)
    .where("state", "in", [...OPEN])
    .returning("id")
    .execute();
  return new Set(held.map(({ id }) => id));
}

/** What no server surely has though it should be worked on. */
export const leftTasks = (db: Db, now: string): Promise<BotTaskRow[]> =>
  db
    .selectFrom("bot_tasks")
    .selectAll()
    .where("state", "in", ["WAITING", "WORKING"])
    .where((eb) =>
      eb.or([eb("held_until", "is", null), eb("held_until", "<=", now)]),
    )
    .orderBy("started_at", "asc")
    .execute();

/** Those that ended since then, and whose card doesn't say so yet. */
export const tasksWithOldCard = (
  db: Db,
  since: string,
): Promise<BotTaskRow[]> =>
  db
    .selectFrom("bot_tasks")
    .selectAll()
    .where("ended_at", ">", since)
    .where("carded", "=", true)
    .where("card_done", "=", false)
    .execute();

/** The card is in the chat now: the row as it is then. */
export const noteCarded = (
  db: Db,
  id: string,
): Promise<BotTaskRow | undefined> =>
  db
    .updateTable("bot_tasks")
    .set({ carded: true })
    .where("id", "=", id)
    .returningAll()
    .executeTakeFirst();

export async function noteCard(db: Db, id: string): Promise<void> {
  await db
    .updateTable("bot_tasks")
    .set({ card_done: true })
    .where("id", "=", id)
    .execute();
}

/** Takes a task away, with all that is in its room. */
export async function dropTask(db: Db, id: string): Promise<void> {
  await db.deleteFrom("bot_tasks").where("id", "=", id).execute();
  await db.deleteFrom("bot_task_entries").where("task_id", "=", id).execute();
}

export async function dropTasksOf(db: Db, botId: string): Promise<void> {
  await db.deleteFrom("bot_tasks").where("bot_id", "=", botId).execute();
  await dropLostEntries(db);
}

/** What is left of rooms that are gone. */
const dropLostEntries = (db: Db) =>
  db
    .deleteFrom("bot_task_entries")
    .where("task_id", "not in", (eb) => eb.selectFrom("bot_tasks").select("id"))
    .execute();

/** Forgets rooms that ended before then, and those of bots that are gone. */
export async function forgetOldTasks(db: Db, before: string): Promise<void> {
  await db
    .deleteFrom("bot_tasks")
    .where((eb) =>
      eb.or([
        eb("ended_at", "<", before),
        eb("bot_id", "not in", eb.selectFrom("bots").select("id")),
      ]),
    )
    .execute();
  await dropLostEntries(db);
}

// ── what is in the room ───────────────────────────────────────────────────

export type NewEntry = Insertable<TasksDB["bot_task_entries"]>;

/** Puts something into the room, once; false when it is there already. */
export async function addEntry(db: Db, entry: NewEntry): Promise<boolean> {
  const added = await db
    .insertInto("bot_task_entries")
    .values(entry)
    .onConflict((oc) => oc.column("id").doNothing())
    .returning("id")
    .execute();
  return added.length > 0;
}

/** The same for what takes the place of an earlier one. */
export async function putEntry(db: Db, entry: NewEntry): Promise<void> {
  const { at, text, options, anyone, file } = entry;
  await db
    .insertInto("bot_task_entries")
    .values(entry)
    .onConflict((oc) =>
      oc.column("id").doUpdateSet({ at, text, options, anyone, file }),
    )
    .execute();
}

export async function dropEntry(db: Db, id: string): Promise<void> {
  await db.deleteFrom("bot_task_entries").where("id", "=", id).execute();
}

/** All that is in a room, the oldest first. */
export const entriesOf = (db: Db, taskId: string): Promise<TaskEntryRow[]> =>
  db
    .selectFrom("bot_task_entries")
    .selectAll()
    .where("task_id", "=", taskId)
    .orderBy("at", "asc")
    .orderBy("nr", "asc")
    .execute();

/** What these ask people, by the entry's id. */
export async function entriesById(
  db: Db,
  ids: readonly string[],
): Promise<Map<string, TaskEntryRow>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .selectFrom("bot_task_entries")
    .selectAll()
    .where("id", "in", [...ids])
    .execute();
  return new Map(rows.map((row) => [row.id, row]));
}

export async function filesIn(
  db: Db,
  taskIds: readonly string[],
): Promise<Map<string, number>> {
  if (taskIds.length === 0) return new Map();
  const rows = await db
    .selectFrom("bot_task_entries")
    .select(["task_id", (eb) => eb.fn.countAll<string>().as("files")])
    .where("task_id", "in", [...taskIds])
    .where("kind", "=", "FILE")
    .groupBy("task_id")
    .execute();
  return new Map(rows.map((row) => [row.task_id, Number(row.files)]));
}

export async function markTaken(db: Db, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  await db
    .updateTable("bot_task_entries")
    .set({ taken: true })
    .where("id", "in", [...ids])
    .execute();
}
