/**
 * What bots do when a webhook writes, beside their other tables. Of what came
 * in, only events/ knows. A version without triggers finds a table that it
 * doesn't know, and starts nothing.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import type { RunResult } from "./kinds.js";
import type { BotsDB } from "./store.js";

export type TriggerState = "ON" | "PAUSED";

export type BotTriggerRow = {
  id: string;
  bot_id: string;
  server_id: string;
  webhook_id: string;
  /** Where that wrote when somebody last said yes to it. */
  channel_id: string;
  title: string;
  task: string;
  state: TriggerState;
  /** Why it is paused, for people. */
  why: string | null;
  /** The administrator that it acts for. */
  made_by: string;
  made_by_name: string;
  made_at: string;
  /** What the webhook was like then: a seal for each part, as JSON. */
  seals: string;
  /** Parts of the webhook that somebody has changed since, as JSON. */
  changed: string;
  /** What it may cost a day, in millionths of a dollar. */
  daily_limit: number;
  /** What it started last, until that is over; and the one before. */
  run_id: string | null;
  last_run_id: string | null;
  last_at: string | null;
  last_result: RunResult | null;
  last_why: string | null;
  last_message_id: string | null;
  /** In a row. */
  failures: number;
};
export type TriggerChange = Partial<Omit<BotTriggerRow, "id" | "bot_id">>;

type Db = IRelationalDb<BotsDB>;

export async function setUpTriggers(db: Db): Promise<void> {
  await db.schema
    .createTable("bot_triggers")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("bot_id", "varchar(64)", (col) => col.notNull())
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("webhook_id", "varchar(64)", (col) => col.notNull())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("title", "varchar(255)", (col) => col.notNull())
    .addColumn("task", "text", (col) => col.notNull())
    .addColumn("state", "varchar(16)", (col) => col.notNull())
    .addColumn("why", "text")
    .addColumn("made_by", "varchar(255)", (col) => col.notNull())
    .addColumn("made_by_name", "varchar(255)", (col) => col.notNull())
    .addColumn("made_at", "varchar(32)", (col) => col.notNull())
    .addColumn("seals", "text", (col) => col.notNull())
    .addColumn("changed", "text", (col) => col.notNull())
    .addColumn("daily_limit", "integer", (col) => col.notNull())
    .addColumn("run_id", "varchar(64)")
    .addColumn("last_run_id", "varchar(64)")
    .addColumn("last_at", "varchar(32)")
    .addColumn("last_result", "varchar(16)")
    .addColumn("last_why", "text")
    .addColumn("last_message_id", "varchar(64)")
    .addColumn("failures", "integer", (col) => col.notNull())
    .execute();
  await db.schema
    .createIndex("bot_triggers_webhook")
    .ifNotExists()
    .on("bot_triggers")
    .column("webhook_id")
    .execute();
}

export const triggerById = (
  db: Db,
  id: string,
): Promise<BotTriggerRow | undefined> =>
  db
    .selectFrom("bot_triggers")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();

/** Those of a chat, of a webhook, or all; the oldest first. */
export function triggersOf(
  db: Db,
  of: { serverId?: string; webhookId?: string } = {},
): Promise<BotTriggerRow[]> {
  let query = db.selectFrom("bot_triggers").selectAll();
  if (of.serverId) query = query.where("server_id", "=", of.serverId);
  if (of.webhookId) query = query.where("webhook_id", "=", of.webhookId);
  return query.orderBy("made_at", "asc").orderBy("id", "asc").execute();
}

export async function addTrigger(db: Db, row: BotTriggerRow): Promise<void> {
  await db.insertInto("bot_triggers").values(row).execute();
}

export async function changeTrigger(
  db: Db,
  id: string,
  change: TriggerChange,
): Promise<void> {
  await db
    .updateTable("bot_triggers")
    .set(change)
    .where("id", "=", id)
    .execute();
}

export async function dropTrigger(db: Db, id: string): Promise<void> {
  await db.deleteFrom("bot_triggers").where("id", "=", id).execute();
}
