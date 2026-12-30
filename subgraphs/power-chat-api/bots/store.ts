/**
 * What bots need to remember: their settings, the key they think with, where
 * they read, and what became of each question. It lives in the API's own
 * namespace and not in a document, because everyone who can open a chat's
 * drive can read its documents. The key is sealed. What was asked and
 * answered is never kept here: that is in the messages.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import type { BotProvider } from "../bot-ai/types.js";
import { type BotComputerRow, setUpComputers } from "../computers/store.js";
import {
  type BotChangeRow,
  endChangesOf,
  setUpChanges,
} from "./changes-store.js";
import { type BotJobRow, setUpJobs } from "./jobs-store.js";
import { type BotTriggerRow, setUpTriggers } from "./triggers-store.js";
import type {
  AppKind,
  Askers,
  DirectAskers,
  Listening,
  RunResult,
} from "./kinds.js";
import {
  dropTasksOf,
  forgetOldTasks,
  setUpTasks,
  type TasksDB,
} from "./task-store.js";

export const BOTS_NAMESPACE = "power-chat-bots";

/** Money is counted in whole millionths of a dollar. */
export const MICRO = 1_000_000;
export const inDollars = (micro: number) => micro / MICRO;
/** Rather a millionth too much than one too little. */
export const inMicro = (dollars: number) =>
  Number.isFinite(dollars) && dollars > 0
    ? Math.min(Math.ceil(dollars * MICRO - 1e-6), 2_000_000_000)
    : 0;

/** For a bot whose administrators set nothing else. */
export const USUAL_TASK = { limit: 1 * MICRO, minutes: 30 };

export interface BotsDB extends TasksDB {
  bot_jobs: BotJobRow;
  bot_triggers: BotTriggerRow;
  bot_changes: BotChangeRow;
  bot_computers: BotComputerRow;
  bots: {
    id: string;
    server_id: string;
    name: string;
    color: string | null;
    /** A small picture, as a data URL. */
    picture: string | null;
    purpose: string;
    instructions: string;
    /** A list, as JSON. */
    examples: string;
    /** The administrator it works for. */
    owner: string;
    owner_name: string;
    created_at: string;
    last_at: string | null;
    paused: boolean;
    /** Paused with all others, and comes back with them. */
    paused_with_all: boolean;
    provider: BotProvider | null;
    /** Its key, sealed for this bot alone. */
    key_sealed: string | null;
    key_hint: string | null;
    key_set_by_name: string | null;
    key_set_at: string | null;
    key_expires_at: string | null;
    key_limit_usd: number | null;
    key_page: string | null;
    /** What was wrong with the key at the last question. */
    key_trouble: KeyTrouble | null;
    key_trouble_at: string | null;
    /** Its owner's computer, in place of a key, and what it uses of it. */
    computer_id: string | null;
    offer_id: string | null;
    /** "ChatGPT Plus": to be known while the computer is off, too. */
    offer_title: string | null;
    model: string | null;
    model_name: string | null;
    /** Whose model it is, such as "Anthropic". */
    model_company: string | null;
    reads_pictures: boolean;
    reads_pdfs: boolean;
    uses_tools: boolean;
    strict_privacy: boolean;
    makes_pictures: boolean;
    askers: Askers;
    /** A list, as JSON. */
    asker_ids: string;
    direct_askers: DirectAskers;
    /** A list, as JSON. */
    direct_asker_ids: string;
    monthly_limit: number;
    daily_limit: number;
    questions_per_person: number;
    /** What one task may cost, and how long it may work. */
    task_limit: number;
    task_minutes: number;
  };
  bot_channels: {
    bot_id: string;
    channel_id: string;
    listening: Listening;
    /** It reads nothing from before; null for everything. */
    since: string | null;
    quiet: boolean;
  };
  bot_runs: {
    /** Made of the bot and the question, so that one is never taken twice. */
    id: string;
    bot_id: string;
    /** The bot's chat. */
    server_id: string;
    /** Where it was asked: that chat, or a conversation. */
    place_id: string;
    channel_id: string;
    /** Empty where no message asked for it. */
    question_id: string;
    asker_id: string;
    asker_name: string;
    at: string;
    ended_at: string | null;
    result: RunResult;
    reason: string | null;
    /** How often it was started, as after a restart. */
    tries: number;
    steps: number;
    messages_read: number;
    files: number;
    cost: number;
    model: string | null;
    message_id: string | null;
    /** Only tried out in the settings. */
    trial: boolean;
    /** Documents of other apps that it found or read. */
    documents: number;
    /** The names of the apps that it asked, as JSON. */
    apps: string;
    /** The standing job that it is for, and no question then. */
    job_id: string | null;
    /** What that job is, as JSON, for as long as it is under way. */
    job: string | null;
    /** Whether it became a task: see task-store.ts. */
    task: boolean;
    /** What came in from outside and started it: see triggers.ts. */
    batch_id: string | null;
  };
  /** The other apps that a bot reads. */
  bot_apps: {
    bot_id: string;
    drive_id: string;
    kind: AppKind;
    /** A list, as JSON: only what has one of these. Null for all of it. */
    topics: string | null;
    /** The document types it reads, a list as JSON. Of a vault, all. */
    types: string;
    /** What it may change there: a mode for each kind of change, as JSON. */
    changes: string;
    added_at: string;
    added_by_name: string;
  };
}

export type KeyTrouble = "KEY_REFUSED" | "NO_CREDIT";
export type BotRow = BotsDB["bots"];
export type BotChannelRow = BotsDB["bot_channels"];
export type BotRunRow = BotsDB["bot_runs"];
export type BotAppRow = BotsDB["bot_apps"];
export type BotChange = Partial<Omit<BotRow, "id" | "server_id">>;
export type BotRunChange = Partial<Omit<BotRunRow, "id" | "bot_id">>;

type Db = IRelationalDb<BotsDB>;

export const KEEP_RUNS_MS = 90 * 24 * 60 * 60 * 1000;
export const RUNS_A_PAGE = 50;

export async function setUpBots(db: Db): Promise<void> {
  await db.schema
    .createTable("bots")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("name", "varchar(255)", (col) => col.notNull())
    .addColumn("color", "varchar(32)")
    .addColumn("picture", "text")
    .addColumn("purpose", "text", (col) => col.notNull())
    .addColumn("instructions", "text", (col) => col.notNull())
    .addColumn("examples", "text", (col) => col.notNull())
    .addColumn("owner", "varchar(255)", (col) => col.notNull())
    .addColumn("owner_name", "varchar(255)", (col) => col.notNull())
    .addColumn("created_at", "varchar(32)", (col) => col.notNull())
    .addColumn("last_at", "varchar(32)")
    .addColumn("paused", "boolean", (col) => col.notNull())
    .addColumn("paused_with_all", "boolean", (col) => col.notNull())
    .addColumn("provider", "varchar(16)")
    .addColumn("key_sealed", "text")
    .addColumn("key_hint", "varchar(64)")
    .addColumn("key_set_by_name", "varchar(255)")
    .addColumn("key_set_at", "varchar(32)")
    .addColumn("key_expires_at", "varchar(32)")
    .addColumn("key_limit_usd", "double precision")
    .addColumn("key_page", "text")
    .addColumn("key_trouble", "varchar(16)")
    .addColumn("key_trouble_at", "varchar(32)")
    .addColumn("model", "varchar(255)")
    .addColumn("model_name", "varchar(255)")
    .addColumn("model_company", "varchar(255)")
    .addColumn("reads_pictures", "boolean", (col) => col.notNull())
    .addColumn("reads_pdfs", "boolean", (col) => col.notNull())
    .addColumn("strict_privacy", "boolean", (col) => col.notNull())
    .addColumn("makes_pictures", "boolean", (col) => col.notNull())
    .addColumn("askers", "varchar(16)", (col) => col.notNull())
    .addColumn("asker_ids", "text", (col) => col.notNull())
    .addColumn("direct_askers", "varchar(16)", (col) => col.notNull())
    .addColumn("direct_asker_ids", "text", (col) => col.notNull())
    .addColumn("monthly_limit", "integer", (col) => col.notNull())
    .addColumn("daily_limit", "integer", (col) => col.notNull())
    .addColumn("questions_per_person", "integer", (col) => col.notNull())
    .execute();
  await db.schema
    .createIndex("bots_server")
    .ifNotExists()
    .on("bots")
    .column("server_id")
    .execute();
  await db.schema
    .createTable("bot_channels")
    .ifNotExists()
    .addColumn("bot_id", "varchar(64)", (col) => col.notNull())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("listening", "varchar(16)", (col) => col.notNull())
    .addColumn("since", "varchar(32)")
    .addColumn("quiet", "boolean", (col) => col.notNull())
    .addPrimaryKeyConstraint("bot_channels_pk", ["bot_id", "channel_id"])
    .execute();
  await db.schema
    .createTable("bot_runs")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("bot_id", "varchar(64)", (col) => col.notNull())
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("place_id", "varchar(255)", (col) => col.notNull())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("question_id", "varchar(64)", (col) => col.notNull())
    .addColumn("asker_id", "varchar(255)", (col) => col.notNull())
    .addColumn("asker_name", "varchar(255)", (col) => col.notNull())
    .addColumn("at", "varchar(32)", (col) => col.notNull())
    .addColumn("ended_at", "varchar(32)")
    .addColumn("result", "varchar(16)", (col) => col.notNull())
    .addColumn("reason", "text")
    .addColumn("tries", "integer", (col) => col.notNull())
    .addColumn("steps", "integer", (col) => col.notNull())
    .addColumn("messages_read", "integer", (col) => col.notNull())
    .addColumn("files", "integer", (col) => col.notNull())
    .addColumn("cost", "integer", (col) => col.notNull())
    .addColumn("model", "varchar(255)")
    .addColumn("message_id", "varchar(64)")
    .addColumn("trial", "boolean", (col) => col.notNull())
    .execute();
  await db.schema
    .createIndex("bot_runs_newest")
    .ifNotExists()
    .on("bot_runs")
    .columns(["bot_id", "at"])
    .execute();
  await db.schema
    .createTable("bot_apps")
    .ifNotExists()
    .addColumn("bot_id", "varchar(64)", (col) => col.notNull())
    .addColumn("drive_id", "varchar(255)", (col) => col.notNull())
    .addColumn("kind", "varchar(16)", (col) => col.notNull())
    .addColumn("topics", "text")
    .addColumn("types", "text", (col) => col.notNull())
    .addColumn("added_at", "varchar(32)", (col) => col.notNull())
    .addColumn("added_by_name", "varchar(255)", (col) => col.notNull())
    .addPrimaryKeyConstraint("bot_apps_pk", ["bot_id", "drive_id"])
    .execute();
  // These came later: the table may be there without them.
  await db.schema
    .alterTable("bot_runs")
    .addColumn("documents", "integer", (col) =>
      col.ifNotExists().notNull().defaultTo(0),
    )
    .execute();
  await db.schema
    .alterTable("bot_runs")
    .addColumn("apps", "text", (col) =>
      col.ifNotExists().notNull().defaultTo("[]"),
    )
    .execute();
  await db.schema
    .alterTable("bot_runs")
    .addColumn("job_id", "varchar(255)", (col) => col.ifNotExists())
    .execute();
  await db.schema
    .alterTable("bot_runs")
    .addColumn("job", "text", (col) => col.ifNotExists())
    .execute();
  await setUpJobs(db);
  await db.schema
    .alterTable("bot_runs")
    .addColumn("task", "boolean", (col) =>
      col.ifNotExists().notNull().defaultTo(false),
    )
    .execute();
  await db.schema
    .alterTable("bots")
    .addColumn("task_limit", "integer", (col) =>
      col.ifNotExists().notNull().defaultTo(USUAL_TASK.limit),
    )
    .execute();
  await db.schema
    .alterTable("bots")
    .addColumn("task_minutes", "integer", (col) =>
      col.ifNotExists().notNull().defaultTo(USUAL_TASK.minutes),
    )
    .execute();
  await setUpTasks(db);
  await db.schema
    .alterTable("bot_apps")
    .addColumn("changes", "text", (col) =>
      col.ifNotExists().notNull().defaultTo("{}"),
    )
    .execute();
  await setUpChanges(db);
  await setUpTriggers(db);
  await db.schema
    .alterTable("bot_runs")
    .addColumn("batch_id", "varchar(64)", (col) => col.ifNotExists())
    .execute();
  await setUpComputers(db);
}

// ── bots ──────────────────────────────────────────────────────────────────

/** A chat's bots, the oldest first. */
export const botsOf = (db: Db, serverId: string): Promise<BotRow[]> =>
  db
    .selectFrom("bots")
    .selectAll()
    .where("server_id", "=", serverId)
    .orderBy("created_at", "asc")
    .orderBy("id", "asc")
    .execute();

export const botById = (db: Db, id: string): Promise<BotRow | undefined> =>
  db.selectFrom("bots").selectAll().where("id", "=", id).executeTakeFirst();

export async function addBot(db: Db, row: BotRow): Promise<void> {
  await db.insertInto("bots").values(row).execute();
}

export async function changeBot(
  db: Db,
  id: string,
  change: BotChange,
): Promise<void> {
  await db.updateTable("bots").set(change).where("id", "=", id).execute();
}

/** Takes a bot away with its key, its channels and all that is known of its work. */
export async function dropBot(db: Db, id: string): Promise<void> {
  // Itself first, and the key with it.
  await db.deleteFrom("bots").where("id", "=", id).execute();
  await db.deleteFrom("bot_channels").where("bot_id", "=", id).execute();
  await db.deleteFrom("bot_apps").where("bot_id", "=", id).execute();
  await db.deleteFrom("bot_runs").where("bot_id", "=", id).execute();
  await db.deleteFrom("bot_jobs").where("bot_id", "=", id).execute();
  await db.deleteFrom("bot_triggers").where("bot_id", "=", id).execute();
  await endChangesOf(db, id);
  await dropTasksOf(db, id);
}

export async function serversWithBots(db: Db): Promise<string[]> {
  const rows = await db
    .selectFrom("bots")
    .select("server_id")
    .distinct()
    .execute();
  return rows.map((row) => row.server_id);
}

// ── where they read ───────────────────────────────────────────────────────

export const channelsOf = (
  db: Db,
  botIds: readonly string[],
): Promise<BotChannelRow[]> =>
  botIds.length === 0
    ? Promise.resolve([])
    : db
        .selectFrom("bot_channels")
        .selectAll()
        .where("bot_id", "in", [...botIds])
        .orderBy("channel_id", "asc")
        .execute();

export async function putChannel(db: Db, row: BotChannelRow): Promise<void> {
  const { listening, since, quiet } = row;
  await db
    .insertInto("bot_channels")
    .values(row)
    .onConflict((oc) =>
      oc
        .columns(["bot_id", "channel_id"])
        .doUpdateSet({ listening, since, quiet }),
    )
    .execute();
}

export async function dropChannel(
  db: Db,
  botId: string,
  channelId: string,
): Promise<void> {
  await db
    .deleteFrom("bot_channels")
    .where("bot_id", "=", botId)
    .where("channel_id", "=", channelId)
    .execute();
}

/** Quiets a bot in a channel it is in, or has it answer again. */
export async function setQuiet(
  db: Db,
  botId: string,
  channelId: string,
  quiet: boolean,
): Promise<void> {
  await db
    .updateTable("bot_channels")
    .set({ quiet })
    .where("bot_id", "=", botId)
    .where("channel_id", "=", channelId)
    .execute();
}

// ── other apps ────────────────────────────────────────────────────────────

/** What bots read elsewhere, in the order in which it was connected. */
export const appsOf = (
  db: Db,
  botIds: readonly string[],
): Promise<BotAppRow[]> =>
  botIds.length === 0
    ? Promise.resolve([])
    : db
        .selectFrom("bot_apps")
        .selectAll()
        .where("bot_id", "in", [...botIds])
        .orderBy("added_at", "asc")
        .orderBy("drive_id", "asc")
        .execute();

/** Connects an app, or changes what is read of it. */
export async function putApp(db: Db, row: BotAppRow): Promise<void> {
  const { kind, topics, types } = row;
  await db
    .insertInto("bot_apps")
    .values(row)
    .onConflict((oc) =>
      oc.columns(["bot_id", "drive_id"]).doUpdateSet({ kind, topics, types }),
    )
    .execute();
}

/** What a bot may change in an app that it reads; false when it doesn't. */
export async function setAppChanges(
  db: Db,
  { bot_id, drive_id }: Pick<BotAppRow, "bot_id" | "drive_id">,
  changes: string,
): Promise<boolean> {
  const set = await db
    .updateTable("bot_apps")
    .set({ changes })
    .where("bot_id", "=", bot_id)
    .where("drive_id", "=", drive_id)
    .returning("drive_id")
    .execute();
  return set.length > 0;
}

export async function dropApp(
  db: Db,
  botId: string,
  driveId: string,
): Promise<void> {
  await db
    .deleteFrom("bot_apps")
    .where("bot_id", "=", botId)
    .where("drive_id", "=", driveId)
    .execute();
}

// ── questions ─────────────────────────────────────────────────────────────

/** Notes a question; false when it is known already. */
export async function addRun(db: Db, row: BotRunRow): Promise<boolean> {
  const added = await db
    .insertInto("bot_runs")
    .values(row)
    .onConflict((oc) => oc.column("id").doNothing())
    .returning("id")
    .execute();
  return added.length > 0;
}

export async function changeRun(
  db: Db,
  id: string,
  change: BotRunChange,
): Promise<void> {
  await db.updateTable("bot_runs").set(change).where("id", "=", id).execute();
}

/** Notes how a question ended; false when something else had ended it. */
export async function endRun(
  db: Db,
  id: string,
  change: BotRunChange & { ended_at: string },
): Promise<boolean> {
  const ended = await db
    .updateTable("bot_runs")
    .set(change)
    .where("id", "=", id)
    .where("result", "in", ["WAITING", "RUNNING"])
    .returning("id")
    .execute();
  return ended.length > 0;
}

export const runById = (db: Db, id: string): Promise<BotRunRow | undefined> =>
  db.selectFrom("bot_runs").selectAll().where("id", "=", id).executeTakeFirst();

/** What some of them cost. */
export async function costsOf(
  db: Db,
  ids: readonly string[],
): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .selectFrom("bot_runs")
    .select(["id", "cost"])
    .where("id", "in", [...ids])
    .execute();
  return new Map(rows.map(({ id, cost }) => [id, cost]));
}

/** The run that a message of a bot came of. */
export const runOfMessage = (
  db: Db,
  botId: string,
  messageId: string,
): Promise<BotRunRow | undefined> =>
  db
    .selectFrom("bot_runs")
    .selectAll()
    .where("bot_id", "=", botId)
    .where("message_id", "=", messageId)
    .executeTakeFirst();

/** What was asked of a bot, the newest first, without what was only tried out. */
export function runsOf(
  db: Db,
  botId: string,
  before: string | null,
): Promise<BotRunRow[]> {
  let query = db
    .selectFrom("bot_runs")
    .selectAll()
    .where("bot_id", "=", botId)
    .where("trial", "=", false);
  if (before) query = query.where("at", "<", before);
  // The next page begins before the last moment here, so all of that moment
  // has to be on this one.
  return query.orderBy("at", "desc").fetch(RUNS_A_PAGE, "with ties").execute();
}

/** What nobody finished, the oldest first: as after a restart. */
export const openRuns = (db: Db): Promise<BotRunRow[]> =>
  db
    .selectFrom("bot_runs")
    .selectAll()
    .where("result", "in", ["WAITING", "RUNNING"])
    .orderBy("at", "asc")
    .orderBy("id", "asc")
    .execute();

/** What a bot has open in a channel, by id; a task has that of its question. */
export async function openIn(
  db: Db,
  { botId, channelId }: { botId: string; channelId: string },
): Promise<string[]> {
  const rows = await db
    .selectFrom("bot_runs")
    .select("id")
    .where("bot_id", "=", botId)
    .where("channel_id", "=", channelId)
    .where("result", "in", ["WAITING", "RUNNING"])
    .where("trial", "=", false)
    .orderBy("at", "asc")
    .orderBy("id", "asc")
    .execute();
  return rows.map(({ id }) => id);
}

/** Beginnings of the day and the month, in UTC. */
export function periodOf(now: number): { day: string; month: string } {
  const iso = new Date(now).toISOString();
  return {
    day: `${iso.slice(0, 10)}T00:00:00.000Z`,
    month: `${iso.slice(0, 7)}-01T00:00:00.000Z`,
  };
}

export type Usage = { month: number; day: number; questions: number };

/** What bots cost this month and today, and how much they were asked today. */
export async function usageOf(
  db: Db,
  botIds: readonly string[],
  now: number,
): Promise<Map<string, Usage>> {
  const usage = new Map<string, Usage>(
    botIds.map((id) => [id, { month: 0, day: 0, questions: 0 }]),
  );
  if (botIds.length === 0) return usage;
  const { day, month } = periodOf(now);
  const count = async (since: string) =>
    db
      .selectFrom("bot_runs")
      .select((eb) => [
        "bot_id",
        eb.fn.sum<string>("cost").as("cost"),
        eb.fn
          .countAll<string>()
          .filterWhere("trial", "=", false)
          // Nobody asked for what comes at a set time, or from outside.
          .filterWhere("question_id", "!=", "")
          .filterWhere("result", "!=", "REFUSED")
          .filterWhere("at", ">=", since)
          .as("questions"),
      ])
      .where("bot_id", "in", [...botIds])
      // A task can go on for days, and costs something on each of them. So
      // all of it counts where it began, and where it ended, too.
      .where((eb) =>
        eb.or([
          eb("at", ">=", since),
          eb.and([
            eb("task", "=", true),
            eb.or([eb("ended_at", "is", null), eb("ended_at", ">=", since)]),
          ]),
        ]),
      )
      .groupBy("bot_id")
      .execute();
  for (const row of await count(month)) {
    const of = usage.get(row.bot_id);
    if (of) of.month = Number(row.cost);
  }
  for (const row of await count(day)) {
    const of = usage.get(row.bot_id);
    if (!of) continue;
    of.day = Number(row.cost);
    of.questions = Number(row.questions);
  }
  return usage;
}

/** How often one person asked a bot today, and how much of it waits. */
export async function askedBy(
  db: Db,
  botId: string,
  askerId: string,
  now: number,
): Promise<{ today: number; waiting: number }> {
  const rows = await db
    .selectFrom("bot_runs")
    .select(["result", "at"])
    .where("bot_id", "=", botId)
    .where("asker_id", "=", askerId)
    .where("trial", "=", false)
    .where("question_id", "!=", "")
    .where((eb) =>
      eb.or([eb("at", ">=", periodOf(now).day), eb("result", "=", "WAITING")]),
    )
    .where("result", "!=", "REFUSED")
    .execute();
  return {
    today: rows.filter(({ at }) => at >= periodOf(now).day).length,
    waiting: rows.filter(({ result }) => result === "WAITING").length,
  };
}

/** Forgets questions from long ago, and what is left of bots that are gone. */
export async function forgetOldRuns(db: Db, now: number): Promise<void> {
  await forgetOldTasks(db, new Date(now - KEEP_RUNS_MS).toISOString());
  await db
    .deleteFrom("bot_runs")
    .where((eb) =>
      eb.or([
        eb("at", "<", new Date(now - KEEP_RUNS_MS).toISOString()),
        eb("bot_id", "not in", eb.selectFrom("bots").select("id")),
      ]),
    )
    .execute();
  for (const table of ["bot_channels", "bot_apps"] as const) {
    await db
      .deleteFrom(table)
      .where("bot_id", "not in", (eb) => eb.selectFrom("bots").select("id"))
      .execute();
  }
}
