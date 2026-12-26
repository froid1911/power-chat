/**
 * The messages that someone pinned in a channel or a conversation. Only which
 * ones, by whom and when: what a message says is read from the message, as it
 * is now. They are kept apart from the message index, so rebuilding that
 * loses no pin.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { GraphQLError } from "graphql";

export const PINS_NAMESPACE = "power-chat-pins";
/** In one channel or conversation. */
export const MAX_PINS = 100;

export interface PinsDB {
  pins: {
    message_id: string;
    server_id: string;
    channel_id: string;
    pinned_by: string;
    /** Their name then, for once they left. */
    pinned_by_name: string;
    pinned_at: string;
  };
}
export type PinRow = PinsDB["pins"];
/** Ids of channels are unique in their server only. */
export type PinPlace = { serverId: string; channelId: string };

export async function setUpPins(db: IRelationalDb<PinsDB>): Promise<void> {
  await db.schema
    .createTable("pins")
    .ifNotExists()
    .addColumn("message_id", "varchar(255)", (col) => col.primaryKey())
    .addColumn("server_id", "varchar(255)", (col) => col.notNull())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("pinned_by", "varchar(255)", (col) => col.notNull())
    .addColumn("pinned_by_name", "varchar(255)", (col) => col.notNull())
    .addColumn("pinned_at", "varchar(32)", (col) => col.notNull())
    .execute();
  await db.schema
    .createIndex("pins_by_channel")
    .ifNotExists()
    .on("pins")
    .columns(["channel_id", "server_id"])
    .execute();
}

/** As much of a message as its pin depends on. */
type Pinned = PinPlace & { id: string; deleted: boolean };

export class Pins<M extends Pinned> {
  private ready: Promise<IRelationalDb<PinsDB>> | null = null;

  constructor(
    private readonly open: () => Promise<IRelationalDb<PinsDB>>,
    /** The messages with these ids as they are now, also the deleted ones. */
    private readonly find: (messageIds: string[]) => Promise<M[]>,
  ) {}

  private db(): Promise<IRelationalDb<PinsDB>> {
    this.ready ??= (async () => {
      const db = await this.open();
      await setUpPins(db);
      return db;
    })().catch((error: unknown) => {
      this.ready = null;
      throw error;
    });
    return this.ready;
  }

  /**
   * The pins of one place, the newest first, each with its message. A message
   * that was deleted takes its pin with it, whoever deleted it and how. One
   * that isn't listed at the moment, as while the index is built anew, is
   * left out and keeps its pin.
   */
  async of(place: PinPlace): Promise<Array<{ pin: PinRow; message: M }>> {
    const db = await this.db();
    const rows = await this.rowsOf(db, place);
    if (rows.length === 0) return [];
    const found = new Map(
      (await this.find(rows.map((row) => row.message_id))).map((message) => [
        message.id,
        message,
      ]),
    );
    const gone = [...found.values()].filter((message) => message.deleted);
    if (gone.length > 0) {
      // Only tidying: they are left out below whether it works or not.
      await db
        .deleteFrom("pins")
        .where(
          "message_id",
          "in",
          gone.map(({ id }) => id),
        )
        .execute()
        .catch(() => undefined);
    }
    return rows.flatMap((pin) => {
      const message = found.get(pin.message_id);
      return message && !message.deleted && isIn(message, place)
        ? [{ pin, message }]
        : [];
    });
  }

  /** Pins a message. Says whether that changed anything. */
  async add(pin: PinRow): Promise<boolean> {
    const place = { serverId: pin.server_id, channelId: pin.channel_id };
    const db = await this.db();
    let rows = await this.rowsOf(db, place);
    if (rows.some((row) => row.message_id === pin.message_id)) return false;
    if (rows.length >= MAX_PINS) {
      // Perhaps with some whose messages are gone, which this clears away.
      await this.of(place);
      rows = await this.rowsOf(db, place);
    }
    if (rows.length >= MAX_PINS) {
      throw new GraphQLError(
        `There are ${MAX_PINS} pinned messages here already, which is the most. Unpin one first.`,
        { extensions: { code: "TOO_MANY_PINNED" } },
      );
    }
    // The row itself says so: PGlite doesn't count what it inserts.
    const added = await db
      .insertInto("pins")
      .values(pin)
      .onConflict((oc) => oc.doNothing())
      .returning("message_id")
      .executeTakeFirst();
    return added !== undefined;
  }

  /** Takes a pin away. Says whether there was one. */
  async remove(messageId: string): Promise<boolean> {
    const db = await this.db();
    const gone = await db
      .deleteFrom("pins")
      .where("message_id", "=", messageId)
      .returning("message_id")
      .execute();
    return gone.length > 0;
  }

  private rowsOf(
    db: IRelationalDb<PinsDB>,
    { serverId, channelId }: PinPlace,
  ): Promise<PinRow[]> {
    return db
      .selectFrom("pins")
      .selectAll()
      .where("channel_id", "=", channelId)
      .where("server_id", "=", serverId)
      .orderBy("pinned_at", "desc")
      .orderBy("message_id", "desc")
      .execute();
  }
}

const isIn = (message: Pinned, { serverId, channelId }: PinPlace) =>
  message.serverId === serverId && message.channelId === channelId;
