/**
 * What push notifications need to remember: the key pair that signs them, the
 * devices that asked for them, and what each person wants to hear. It lives
 * in the API's own namespace; none of it is chat content.
 */
import { createHash } from "node:crypto";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import * as webpush from "web-push";
import { type DueDB, setUpDue } from "./push-due.js";

export const PUSH_NAMESPACE = "power-chat-push";

export interface PushDB extends DueDB {
  /** One row: the VAPID key pair of this Switchboard's Power Chat. */
  push_keys: { id: string; public_key: string; private_key: string };
  /** One browser may watch several servers, with one endpoint. */
  push_subscriptions: {
    endpoint: string;
    server_id: string;
    user_id: string;
    p256dh: string;
    auth: string;
    drive_path: string;
    hide_text: boolean;
    created_at: string;
  };
  /** For a server (`channel_id` empty) or one of its channels. */
  push_preferences: {
    user_id: string;
    server_id: string;
    channel_id: string;
    level: string | null;
    muted_until: string | null;
  };
  /** Addresses that a push service has ended, as hashes: they are secrets. */
  push_ended: { endpoint_hash: string; ended_at: string };
}

export type Level = "ALL" | "MENTIONS" | "NOTHING";
export const LEVELS: readonly Level[] = ["ALL", "MENTIONS", "NOTHING"];
/** A mute without an end. */
export const FOREVER = "forever";
const DEFAULT_LEVEL: Level = "MENTIONS";
const MAX_DEVICES = 10;
/** A browser that wasn't opened for longer has a new address by then. */
const REMEMBER_ENDED_MS = 90 * 24 * 60 * 60 * 1000;
const KEY_ID = "vapid";

export type Subscription = {
  endpoint: string;
  userId: string;
  serverId: string;
  p256dh: string;
  auth: string;
  /** Where the server's drive is in this device's Connect. */
  drivePath: string;
  /** Leave author and text out of the notification. */
  hideText: boolean;
  /** The drive whose icon a notification shows, when it isn't the message's. */
  iconDriveId?: string;
};

export async function setUpPush(db: IRelationalDb<PushDB>): Promise<void> {
  await db.schema
    .createTable("push_keys")
    .ifNotExists()
    .addColumn("id", "varchar(16)", (col) => col.primaryKey())
    .addColumn("public_key", "varchar(255)", (col) => col.notNull())
    .addColumn("private_key", "varchar(255)", (col) => col.notNull())
    .execute();
  await db.schema
    .createTable("push_subscriptions")
    .ifNotExists()
    .addColumn("endpoint", "varchar(1024)", (col) => col.notNull())
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("user_id", "varchar(255)", (col) => col.notNull())
    .addColumn("p256dh", "varchar(255)", (col) => col.notNull())
    .addColumn("auth", "varchar(255)", (col) => col.notNull())
    .addColumn("drive_path", "varchar(1024)", (col) => col.notNull())
    .addColumn("hide_text", "boolean", (col) => col.notNull())
    .addColumn("created_at", "varchar(32)", (col) => col.notNull())
    .addPrimaryKeyConstraint("push_subscriptions_pk", ["endpoint", "server_id"])
    .execute();
  await db.schema
    .createIndex("push_subscriptions_server")
    .ifNotExists()
    .on("push_subscriptions")
    .column("server_id")
    .execute();
  await db.schema
    .createTable("push_preferences")
    .ifNotExists()
    .addColumn("user_id", "varchar(255)", (col) => col.notNull())
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("level", "varchar(16)")
    .addColumn("muted_until", "varchar(32)")
    .addPrimaryKeyConstraint("push_preferences_pk", [
      "user_id",
      "server_id",
      "channel_id",
    ])
    .execute();
  await db.schema
    .createTable("push_ended")
    .ifNotExists()
    .addColumn("endpoint_hash", "varchar(64)", (col) => col.primaryKey())
    .addColumn("ended_at", "varchar(32)", (col) => col.notNull())
    .execute();
  await setUpDue(db);
}

/** The key pair, made the first time. Replicas agree on whichever came first. */
export async function vapidKeys(
  db: IRelationalDb<PushDB>,
): Promise<{ publicKey: string; privateKey: string }> {
  const read = () =>
    db
      .selectFrom("push_keys")
      .select(["public_key", "private_key"])
      .where("id", "=", KEY_ID)
      .executeTakeFirst();
  let row = await read();
  if (!row) {
    const made = webpush.generateVAPIDKeys();
    await db
      .insertInto("push_keys")
      .values({
        id: KEY_ID,
        public_key: made.publicKey,
        private_key: made.privateKey,
      })
      .onConflict((oc) => oc.column("id").doNothing())
      .execute();
    row = await read();
  }
  if (!row) throw new Error("The push keys couldn't be stored.");
  return { publicKey: row.public_key, privateKey: row.private_key };
}

const hashOf = (endpoint: string) =>
  createHash("sha256").update(endpoint).digest("hex");

/**
 * Forgets a device whose address the push service has ended, and remembers
 * the address: the browser may not know, and would send it again and again.
 */
export async function endSubscription(
  db: IRelationalDb<PushDB>,
  endpoint: string,
  now: string,
): Promise<void> {
  const old = new Date(Date.parse(now) - REMEMBER_ENDED_MS).toISOString();
  await db.deleteFrom("push_ended").where("ended_at", "<", old).execute();
  await db
    .insertInto("push_ended")
    .values({ endpoint_hash: hashOf(endpoint), ended_at: now })
    .onConflict((oc) => oc.column("endpoint_hash").doNothing())
    .execute();
  await removeSubscription(db, endpoint);
}

/**
 * Keeps a device's subscription to a server's messages, or renews it. False
 * for an address that has ended: the browser needs a new one.
 */
export async function saveSubscription(
  db: IRelationalDb<PushDB>,
  subscription: Subscription,
  now: string,
): Promise<boolean> {
  const { endpoint, serverId, userId } = subscription;
  const ended = await db
    .selectFrom("push_ended")
    .select("ended_at")
    .where("endpoint_hash", "=", hashOf(endpoint))
    .executeTakeFirst();
  if (ended) return false;
  // Whoever used this browser before must not hear anything here any more.
  await db
    .deleteFrom("push_subscriptions")
    .where("endpoint", "=", endpoint)
    .where("user_id", "!=", userId)
    .execute();
  const values = {
    user_id: userId,
    p256dh: subscription.p256dh,
    auth: subscription.auth,
    drive_path: subscription.drivePath,
    hide_text: subscription.hideText,
    created_at: now,
  };
  await db
    .insertInto("push_subscriptions")
    .values({ endpoint, server_id: serverId, ...values })
    .onConflict((oc) =>
      oc.columns(["endpoint", "server_id"]).doUpdateSet(values),
    )
    .execute();
  const devices = await db
    .selectFrom("push_subscriptions")
    .select("endpoint")
    .where("user_id", "=", userId)
    .where("server_id", "=", serverId)
    .orderBy("created_at", "desc")
    .execute();
  const extra = devices.slice(MAX_DEVICES).map((row) => row.endpoint);
  if (extra.length > 0) {
    await db
      .deleteFrom("push_subscriptions")
      .where("server_id", "=", serverId)
      .where("user_id", "=", userId)
      .where("endpoint", "in", extra)
      .execute();
  }
  return true;
}

/** Forgets a device; with `userId`, only if it is theirs. */
export async function removeSubscription(
  db: IRelationalDb<PushDB>,
  endpoint: string,
  userId?: string,
  serverId?: string,
): Promise<void> {
  let query = db
    .deleteFrom("push_subscriptions")
    .where("endpoint", "=", endpoint);
  if (userId !== undefined) query = query.where("user_id", "=", userId);
  if (serverId !== undefined) query = query.where("server_id", "=", serverId);
  await query.execute();
}

const subscriptionOf = (row: PushDB["push_subscriptions"]): Subscription => ({
  endpoint: row.endpoint,
  userId: row.user_id,
  serverId: row.server_id,
  p256dh: row.p256dh,
  auth: row.auth,
  drivePath: row.drive_path,
  hideText: row.hide_text,
});

export async function subscriptionsFor(
  db: IRelationalDb<PushDB>,
  serverId: string,
): Promise<Subscription[]> {
  const rows = await db
    .selectFrom("push_subscriptions")
    .selectAll()
    .where("server_id", "=", serverId)
    .execute();
  return rows.map(subscriptionOf);
}

/** People's devices, each once, whichever server they asked for. */
export async function devicesOf(
  db: IRelationalDb<PushDB>,
  userIds: string[],
): Promise<Subscription[]> {
  if (userIds.length === 0) return [];
  const rows = await db
    .selectFrom("push_subscriptions")
    .selectAll()
    .where("user_id", "in", userIds)
    .orderBy("created_at", "desc")
    .execute();
  const devices = new Map<string, Subscription>();
  for (const row of rows) {
    const known = devices.get(row.endpoint);
    if (!known) devices.set(row.endpoint, subscriptionOf(row));
    // Hidden for one chat: hidden here too.
    else if (row.hide_text) known.hideText = true;
  }
  return [...devices.values()];
}

/** Changes the level or the mute of a server, or the mute of a channel. */
export async function setPreference(
  db: IRelationalDb<PushDB>,
  userId: string,
  serverId: string,
  channelId: string,
  change: { level?: Level; mutedUntil?: string | null },
): Promise<void> {
  const values = {
    ...(change.level !== undefined ? { level: change.level } : {}),
    ...(change.mutedUntil !== undefined
      ? { muted_until: change.mutedUntil }
      : {}),
  };
  if (Object.keys(values).length === 0) return;
  await db
    .insertInto("push_preferences")
    .values({
      user_id: userId,
      server_id: serverId,
      channel_id: channelId,
      level: null,
      muted_until: null,
      ...values,
    })
    .onConflict((oc) =>
      oc.columns(["user_id", "server_id", "channel_id"]).doUpdateSet(values),
    )
    .execute();
}

const isMuted = (until: string | null, now: string): until is string =>
  until !== null && (until === FOREVER || until > now);

/** What each person wants to hear from a channel now; a mute beats the level. */
export async function levelFor(
  db: IRelationalDb<PushDB>,
  serverId: string,
  channelId: string,
  userIds: string[],
  now: string,
  /** Where someone chose nothing. */
  otherwise: Level = DEFAULT_LEVEL,
): Promise<Map<string, Level>> {
  const levels = new Map<string, Level>(userIds.map((id) => [id, otherwise]));
  if (userIds.length === 0) return levels;
  const rows = await db
    .selectFrom("push_preferences")
    .select(["user_id", "level", "muted_until"])
    .where("server_id", "=", serverId)
    .where("channel_id", "in", ["", channelId])
    .where("user_id", "in", userIds)
    .execute();
  for (const row of rows) {
    if (row.level) levels.set(row.user_id, row.level as Level);
  }
  for (const row of rows) {
    if (isMuted(row.muted_until, now)) levels.set(row.user_id, "NOTHING");
  }
  return levels;
}

/** One person's choices in a server; mutes that ran out are left out. */
export async function mutesOf(
  db: IRelationalDb<PushDB>,
  userId: string,
  serverId: string,
  now: string,
): Promise<{
  level: Level;
  /** Whether they chose the level; else it is the usual one. */
  chosen: boolean;
  server: string | null;
  channels: Record<string, string>;
}> {
  const rows = await db
    .selectFrom("push_preferences")
    .select(["channel_id", "level", "muted_until"])
    .where("user_id", "=", userId)
    .where("server_id", "=", serverId)
    .execute();
  let level: Level = DEFAULT_LEVEL;
  let chosen = false;
  let server: string | null = null;
  const channels: Record<string, string> = {};
  for (const row of rows) {
    const until = isMuted(row.muted_until, now) ? row.muted_until : null;
    if (row.channel_id === "") {
      level = (row.level as Level | null) ?? DEFAULT_LEVEL;
      chosen = row.level !== null;
      server = until;
    } else if (until) {
      channels[row.channel_id] = until;
    }
  }
  return { level, chosen, server, channels };
}

/** Which of these servers and conversations a person has muted as a whole. */
export async function mutedAmong(
  db: IRelationalDb<PushDB>,
  userId: string,
  serverIds: string[],
  now: string,
): Promise<Set<string>> {
  if (serverIds.length === 0) return new Set();
  const rows = await db
    .selectFrom("push_preferences")
    .select(["server_id", "muted_until"])
    .where("user_id", "=", userId)
    .where("server_id", "in", serverIds)
    .where("channel_id", "=", "")
    .execute();
  return new Set(
    rows
      .filter((row) => isMuted(row.muted_until, now))
      .map((row) => row.server_id),
  );
}
