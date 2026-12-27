/**
 * What became of the last deliveries to an address, for each of the tables
 * that has such a list. What came in is never in it.
 */
import type { Kysely } from "kysely";

export const RESULTS = ["TAKEN", "IGNORED", "REFUSED", "FAILED"] as const;
export type Result = (typeof RESULTS)[number];

export type DeliveryRow = {
  id: string;
  webhook_id: string;
  at: string;
  result: Result;
  reason: string | null;
  kind: string | null;
  bytes: number;
  /** How many alike it stands for. */
  count: number;
  message_id: string | null;
  /** The sender's own id of it, to know it when it comes again. */
  delivery_key: string | null;
};

export type DeliveryTable = "webhook_deliveries" | "service_arrivals";
type Db = Kysely<{ webhook_deliveries: DeliveryRow }>;

/** So many of the newest deliveries are kept of each webhook. */
export const MAX_DELIVERIES = 50;
const KEEP_DELIVERIES_MS = 30 * 24 * 60 * 60 * 1000;

/** They are alike, and a query is written for one. */
export function listIn<T>(db: Kysely<T>, name: DeliveryTable) {
  const table = name as "webhook_deliveries";
  const list = db as unknown as Db;
  const keptSince = (now: number) =>
    new Date(now - KEEP_DELIVERIES_MS).toISOString();
  return {
    async setUp(): Promise<void> {
      await list.schema
        .createTable(table)
        .ifNotExists()
        .addColumn("id", "varchar(64)", (col) => col.primaryKey())
        .addColumn("webhook_id", "varchar(64)", (col) => col.notNull())
        .addColumn("at", "varchar(32)", (col) => col.notNull())
        .addColumn("result", "varchar(16)", (col) => col.notNull())
        .addColumn("reason", "text")
        .addColumn("kind", "varchar(64)")
        .addColumn("bytes", "integer", (col) => col.notNull())
        .addColumn("count", "integer", (col) => col.notNull())
        .addColumn("message_id", "varchar(64)")
        .addColumn("delivery_key", "varchar(128)")
        .execute();
      await list.schema
        .createIndex(`${table}_newest`)
        .ifNotExists()
        .on(table)
        .columns(["webhook_id", "at"])
        .execute();
    },

    /** Writes one down, or how many alike it stands for by now. */
    async put(row: DeliveryRow): Promise<void> {
      const { at, bytes, count } = row;
      await list
        .insertInto(table)
        .values(row)
        .onConflict((oc) => oc.column("id").doUpdateSet({ at, bytes, count }))
        .execute();
      const newest = await list
        .selectFrom(table)
        .select("id")
        .where("webhook_id", "=", row.webhook_id)
        .orderBy("at", "desc")
        .orderBy("id", "desc")
        .limit(MAX_DELIVERIES)
        .execute();
      if (newest.length < MAX_DELIVERIES) return;
      await list
        .deleteFrom(table)
        .where("webhook_id", "=", row.webhook_id)
        .where(
          "id",
          "not in",
          newest.map(({ id }) => id),
        )
        .execute();
    },

    /** The last ones, the newest first. */
    of: (webhookId: string, now: number): Promise<DeliveryRow[]> =>
      list
        .selectFrom(table)
        .selectAll()
        .where("webhook_id", "=", webhookId)
        .where("at", ">=", keptSince(now))
        .orderBy("at", "desc")
        .orderBy("id", "desc")
        .limit(MAX_DELIVERIES)
        .execute(),

    /** Whether one with this id of the sender's became a message already. */
    async wasTaken(webhookId: string, key: string): Promise<boolean> {
      const row = await list
        .selectFrom(table)
        .select("id")
        .where("webhook_id", "=", webhookId)
        .where("delivery_key", "=", key)
        .where("result", "=", "TAKEN")
        .executeTakeFirst();
      return row !== undefined;
    },

    async forget(webhookId: string): Promise<void> {
      await list
        .deleteFrom(table)
        .where("webhook_id", "=", webhookId)
        .execute();
    },

    /** Forgets those from long ago. */
    async forgetOld(now: number): Promise<void> {
      await list.deleteFrom(table).where("at", "<", keptSince(now)).execute();
    },
  };
}
