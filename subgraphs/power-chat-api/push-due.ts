/**
 * Who is still to be told of a message. A notification waits a few seconds,
 * and for someone who uses the chat until they stop. A restart in between,
 * such as an update of the Switchboard, would lose it; so it is written down.
 *
 * As on a device, the newest message of a channel stands for those before it,
 * but only one that mentions someone stands for another that does. So there
 * are two rows at most for each person and channel, and only while they wait.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import type { PushDB } from "./push-store.js";

export interface DueDB {
  push_due: {
    user_id: string;
    channel_id: string;
    /** Whether it mentions or answers them. */
    mentioned: boolean;
    message_id: string;
    posted_at: string;
  };
}

/** Later than this it is no news any more. */
const KEEP_MS = 12 * 60 * 60 * 1000;
/** So many rows at once. */
const CHUNK = 500;

type About = {
  id: string;
  channelId: string;
  createdAt: string;
  mentioned: boolean;
};

export async function setUpDue(db: IRelationalDb<PushDB>): Promise<void> {
  await db.schema
    .createTable("push_due")
    .ifNotExists()
    .addColumn("user_id", "varchar(255)", (col) => col.notNull())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("mentioned", "boolean", (col) => col.notNull())
    .addColumn("message_id", "varchar(255)", (col) => col.notNull())
    .addColumn("posted_at", "varchar(32)", (col) => col.notNull())
    .addPrimaryKeyConstraint("push_due_pk", [
      "user_id",
      "channel_id",
      "mentioned",
    ])
    .execute();
}

/** These people are to be told of the message. */
export async function addDue(
  db: IRelationalDb<PushDB>,
  { id, channelId, createdAt, mentioned }: About,
  userIds: string[],
): Promise<void> {
  const values = { message_id: id, posted_at: createdAt };
  for (let i = 0; i < userIds.length; i += CHUNK) {
    await db
      .insertInto("push_due")
      .values(
        userIds.slice(i, i + CHUNK).map((userId) => ({
          user_id: userId,
          channel_id: channelId,
          mentioned,
          ...values,
        })),
      )
      .onConflict((oc) =>
        oc
          .columns(["user_id", "channel_id", "mentioned"])
          .doUpdateSet(values)
          .where("push_due.posted_at", "<=", createdAt),
      )
      .execute();
  }
}

/** They were told of it. What came after it in the channel still counts. */
export async function endDue(
  db: IRelationalDb<PushDB>,
  { id, channelId }: Pick<About, "id" | "channelId">,
  userIds: string[],
): Promise<void> {
  for (let i = 0; i < userIds.length; i += CHUNK) {
    await db
      .deleteFrom("push_due")
      .where("channel_id", "=", channelId)
      .where("message_id", "=", id)
      .where("user_id", "in", userIds.slice(i, i + CHUNK))
      .execute();
  }
}

/**
 * What was left when the Switchboard stopped, the oldest message first. Those
 * posted since it started again are being told already.
 */
export async function leftDue(
  db: IRelationalDb<PushDB>,
  startedAt: string,
): Promise<Array<{ messageId: string; userIds: string[] }>> {
  const old = new Date(Date.parse(startedAt) - KEEP_MS).toISOString();
  await db.deleteFrom("push_due").where("posted_at", "<", old).execute();
  const rows = await db
    .selectFrom("push_due")
    .select(["user_id", "message_id"])
    .where("posted_at", "<", startedAt)
    .orderBy("posted_at")
    .execute();
  const byMessage = new Map<string, string[]>();
  for (const { user_id, message_id } of rows) {
    byMessage.set(message_id, [...(byMessage.get(message_id) ?? []), user_id]);
  }
  return [...byMessage].map(([messageId, userIds]) => ({ messageId, userIds }));
}
