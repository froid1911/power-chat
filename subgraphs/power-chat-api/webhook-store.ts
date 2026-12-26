/**
 * What webhooks need to remember: their settings, and how their last
 * deliveries went. It lives in the API's own namespace and not in a document,
 * because everyone who can open a chat's drive can read its documents, and
 * would find the secrets there. What a service sent is never kept here.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";

export const WEBHOOKS_NAMESPACE = "power-chat-webhooks";

/** How a delivery proves who sent it. */
export const SIGNATURES = [
  "NONE",
  "GITHUB",
  "STRIPE",
  "TOKEN",
  "HMAC",
] as const;
export type Signature = (typeof SIGNATURES)[number];
export const RESULTS = ["TAKEN", "IGNORED", "REFUSED", "FAILED"] as const;
export type Result = (typeof RESULTS)[number];

export interface WebhooksDB {
  webhooks: {
    id: string;
    server_id: string;
    name: string;
    color: string | null;
    /** A small picture, as a data URL. */
    picture: string | null;
    channel_id: string;
    signature: Signature;
    signature_header: string | null;
    secret: string | null;
    mentions: boolean;
    paused: boolean;
    /** The administrator it writes for. */
    made_by: string;
    made_by_name: string;
    created_at: string;
    last_at: string | null;
    last_result: Result | null;
  };
  webhook_deliveries: {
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
}

export type WebhookRow = WebhooksDB["webhooks"];
export type DeliveryRow = WebhooksDB["webhook_deliveries"];
/** What the settings change; the rest is the server's. */
export type WebhookChange = Partial<Omit<WebhookRow, "id" | "server_id">>;

/** So many of the newest deliveries are kept of each webhook. */
export const MAX_DELIVERIES = 50;
const KEEP_DELIVERIES_MS = 30 * 24 * 60 * 60 * 1000;

export async function setUpWebhooks(
  db: IRelationalDb<WebhooksDB>,
): Promise<void> {
  await db.schema
    .createTable("webhooks")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("name", "varchar(255)", (col) => col.notNull())
    .addColumn("color", "varchar(32)")
    .addColumn("picture", "text")
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("signature", "varchar(16)", (col) => col.notNull())
    .addColumn("signature_header", "varchar(64)")
    .addColumn("secret", "text")
    .addColumn("mentions", "boolean", (col) => col.notNull())
    .addColumn("paused", "boolean", (col) => col.notNull())
    .addColumn("made_by", "varchar(255)", (col) => col.notNull())
    .addColumn("made_by_name", "varchar(255)", (col) => col.notNull())
    .addColumn("created_at", "varchar(32)", (col) => col.notNull())
    .addColumn("last_at", "varchar(32)")
    .addColumn("last_result", "varchar(16)")
    .execute();
  await db.schema
    .createIndex("webhooks_server")
    .ifNotExists()
    .on("webhooks")
    .column("server_id")
    .execute();
  await db.schema
    .createTable("webhook_deliveries")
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
  await db.schema
    .createIndex("webhook_deliveries_newest")
    .ifNotExists()
    .on("webhook_deliveries")
    .columns(["webhook_id", "at"])
    .execute();
}

/** A chat's webhooks, the oldest first. */
export function webhooksOf(
  db: IRelationalDb<WebhooksDB>,
  serverId: string,
): Promise<WebhookRow[]> {
  return db
    .selectFrom("webhooks")
    .selectAll()
    .where("server_id", "=", serverId)
    .orderBy("created_at", "asc")
    .orderBy("id", "asc")
    .execute();
}

/** What everyone in a chat may know of its webhooks. */
export function facesOf(
  db: IRelationalDb<WebhooksDB>,
  serverId: string,
): Promise<Array<Pick<WebhookRow, "id" | "name" | "color" | "picture">>> {
  return db
    .selectFrom("webhooks")
    .select(["id", "name", "color", "picture"])
    .where("server_id", "=", serverId)
    .orderBy("created_at", "asc")
    .orderBy("id", "asc")
    .execute();
}

export function webhookById(
  db: IRelationalDb<WebhooksDB>,
  id: string,
): Promise<WebhookRow | undefined> {
  return db
    .selectFrom("webhooks")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();
}

export async function addWebhook(
  db: IRelationalDb<WebhooksDB>,
  row: WebhookRow,
): Promise<void> {
  await db.insertInto("webhooks").values(row).execute();
}

export async function changeWebhook(
  db: IRelationalDb<WebhooksDB>,
  id: string,
  change: WebhookChange,
): Promise<void> {
  await db.updateTable("webhooks").set(change).where("id", "=", id).execute();
}

/** Takes a webhook away, and all that is known of its deliveries. */
export async function removeWebhook(
  db: IRelationalDb<WebhooksDB>,
  id: string,
): Promise<void> {
  await db.deleteFrom("webhooks").where("id", "=", id).execute();
  await db
    .deleteFrom("webhook_deliveries")
    .where("webhook_id", "=", id)
    .execute();
}

/** Writes a delivery down, or how many alike it stands for by now. */
export async function noteDelivery(
  db: IRelationalDb<WebhooksDB>,
  row: DeliveryRow,
): Promise<void> {
  const known = await db
    .selectFrom("webhooks")
    .select("last_at")
    .where("id", "=", row.webhook_id)
    .executeTakeFirst();
  // Deleted meanwhile, and its deliveries with it.
  if (!known) return;
  const { at, bytes, count } = row;
  await db
    .insertInto("webhook_deliveries")
    .values(row)
    .onConflict((oc) => oc.column("id").doUpdateSet({ at, bytes, count }))
    .execute();
  if (!known.last_at || known.last_at <= at) {
    await changeWebhook(db, row.webhook_id, {
      last_at: at,
      last_result: row.result,
    });
  }
  const newest = await db
    .selectFrom("webhook_deliveries")
    .select("id")
    .where("webhook_id", "=", row.webhook_id)
    .orderBy("at", "desc")
    .orderBy("id", "desc")
    .limit(MAX_DELIVERIES)
    .execute();
  if (newest.length < MAX_DELIVERIES) return;
  await db
    .deleteFrom("webhook_deliveries")
    .where("webhook_id", "=", row.webhook_id)
    .where(
      "id",
      "not in",
      newest.map(({ id }) => id),
    )
    .execute();
}

/** A webhook's last deliveries, the newest first. */
export function deliveriesOf(
  db: IRelationalDb<WebhooksDB>,
  webhookId: string,
  now: number,
): Promise<DeliveryRow[]> {
  return db
    .selectFrom("webhook_deliveries")
    .selectAll()
    .where("webhook_id", "=", webhookId)
    .where("at", ">=", new Date(now - KEEP_DELIVERIES_MS).toISOString())
    .orderBy("at", "desc")
    .orderBy("id", "desc")
    .limit(MAX_DELIVERIES)
    .execute();
}

/** Whether a delivery with this id of the sender's became a message already. */
export async function wasTaken(
  db: IRelationalDb<WebhooksDB>,
  webhookId: string,
  key: string,
): Promise<boolean> {
  const row = await db
    .selectFrom("webhook_deliveries")
    .select("id")
    .where("webhook_id", "=", webhookId)
    .where("delivery_key", "=", key)
    .where("result", "=", "TAKEN")
    .executeTakeFirst();
  return row !== undefined;
}

/** The chats that have webhooks. */
export async function serversWithWebhooks(
  db: IRelationalDb<WebhooksDB>,
): Promise<string[]> {
  const rows = await db
    .selectFrom("webhooks")
    .select("server_id")
    .distinct()
    .execute();
  return rows.map((row) => row.server_id);
}

/** Forgets deliveries from long ago, and those whose webhook is gone. */
export async function forgetOldDeliveries(
  db: IRelationalDb<WebhooksDB>,
  now: number,
): Promise<void> {
  await db
    .deleteFrom("webhook_deliveries")
    .where((eb) =>
      eb.or([
        eb("at", "<", new Date(now - KEEP_DELIVERIES_MS).toISOString()),
        eb("webhook_id", "not in", eb.selectFrom("webhooks").select("id")),
      ]),
    )
    .execute();
}
