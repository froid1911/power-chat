/**
 * Whether the message index is behind what is stored. After an update or a
 * restart Switchboard replays its whole log for the index, and new messages
 * wait behind that: stored, but in nobody's history yet.
 *
 * A subgraph isn't told how far a processor is. So the API looks for itself:
 * a few seconds after it stored something, the index has it or is behind.
 * What it lacks is kept in the API's own tables, or a restart in the middle
 * would forget it. That list is empty except during a replay.
 */
import type {
  IRelationalDb,
  IRelationalQueryBuilder,
} from "@powerhousedao/shared/processors";
import type { DB } from "../../processors/message-index/schema.js";
import { cache } from "./core/cache.js";
import type { MessageDto } from "./core/types.js";

export const CATCHING_UP_NAMESPACE = "power-chat-catching-up";

/** Later than this is late; the index usually takes far less than a second. */
export const GRACE_MS = 5_000;
/** Nothing is late for longer: whatever keeps it out, it isn't a replay. */
export const KEEP_MS = 6 * 3_600_000;
/** At most this many are looked up at once. */
const LOOK_AT = 200;

export interface CatchingUpDB {
  late: {
    /** A message's id, or a conversation's. */
    id: string;
    /** For a conversation and its messages, the conversation's id. */
    channel_id: string;
    /** Who is in the conversation, "|" around each; null in a channel. */
    people: string | null;
    stored_at: string;
  };
}

/** Something the API stored; for a conversation itself, both ids are its own. */
export type Stored = {
  id: string;
  channelId: string;
  /** Who is in the conversation; null for a server's channel. */
  people: string[] | null;
};

export async function setUpCatchingUp(
  db: IRelationalDb<CatchingUpDB>,
): Promise<void> {
  await db.schema
    .createTable("late")
    .ifNotExists()
    .addColumn("id", "varchar(255)", (col) => col.primaryKey())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("people", "text")
    .addColumn("stored_at", "varchar(32)", (col) => col.notNull())
    .execute();
}

const marked = (person: string) => `|${person.toLowerCase()}|`;

export class CatchingUp {
  /** Stored a moment ago, and not looked for yet. */
  private fresh: Array<Stored & { at: number }> = [];
  /** Stored before that, and not seen in the index yet; the newest only. */
  private behind: Array<Stored & { at: number }> = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;

  constructor(
    private readonly index: () => IRelationalQueryBuilder<DB>,
    private readonly db: () => Promise<IRelationalDb<CatchingUpDB>>,
    private readonly time: () => number = Date.now,
  ) {}

  /** To be called for each message and conversation once it is stored. */
  stored(item: Stored): void {
    if (this.stopped) return;
    this.fresh.push({ ...item, at: this.time() });
    this.lookLater();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private lookLater(): void {
    if (this.timer || this.stopped || this.fresh.length === 0) return;
    const wait = Math.max(0, this.fresh[0].at + GRACE_MS - this.time());
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.check().finally(() => this.lookLater());
    }, wait);
    (this.timer as { unref?: () => void }).unref?.();
  }

  /** Writes down what should be in the index by now and isn't. */
  async check(): Promise<void> {
    const due = this.time() - GRACE_MS;
    const old = this.fresh.filter((item) => item.at <= due);
    if (old.length === 0) return;
    this.fresh = this.fresh.filter((item) => item.at > due);
    this.behind = [...this.behind, ...old].slice(-LOOK_AT);
    try {
      for (let i = 0; i < old.length; i += LOOK_AT) {
        const some = old.slice(i, i + LOOK_AT);
        const there = await this.indexed(some.map((item) => item.id));
        this.behind = this.behind.filter((item) => !there.has(item.id));
        const late = some.filter((item) => !there.has(item.id));
        if (late.length === 0) continue;
        await (
          await this.db()
        )
          .insertInto("late")
          .values(
            late.map((item) => ({
              id: item.id,
              channel_id: item.channelId,
              people: item.people?.map(marked).join("") ?? null,
              stored_at: new Date(item.at).toISOString(),
            })),
          )
          .onConflict((oc) => oc.column("id").doNothing())
          .execute();
      }
    } catch (error) {
      console.warn(
        `[power-chat] couldn't tell whether the index is behind: ${(error as Error).message}`,
      );
    }
  }

  /**
   * The messages that are stored and that the index may not have yet. To be
   * asked for before the index is read, or one that it takes in between would
   * be in neither.
   */
  async unlisted(): Promise<MessageDto[]> {
    if (this.behind.length > 0) {
      const ids = this.behind.map((item) => item.id);
      const there = await this.indexed(ids).catch(() => new Set<string>());
      const oldest = this.time() - KEEP_MS;
      this.behind = this.behind.filter(
        (item) => !there.has(item.id) && item.at >= oldest,
      );
    }
    return [...this.behind, ...this.fresh].flatMap(
      ({ id }) => cache().recent.get(id) ?? [],
    );
  }

  /** Whether a channel or conversation lacks messages that are stored. */
  inChannel(channelId: string): Promise<boolean> {
    return this.anyLate({ channelId });
  }

  /** Whether someone's list of conversations, or one in it, lacks something. */
  inConversationsOf(person: string): Promise<boolean> {
    return this.anyLate({ person });
  }

  private async anyLate(of: {
    channelId?: string;
    person?: string;
  }): Promise<boolean> {
    try {
      const db = await this.db();
      let query = db.selectFrom("late").select(["id", "stored_at"]);
      if (of.channelId !== undefined) {
        query = query.where("channel_id", "=", of.channelId);
      }
      if (of.person !== undefined) {
        // An id may hold what LIKE reads as a pattern.
        const who = marked(of.person).replace(/[\\%_]/g, "\\$&");
        query = query.where("people", "like", `%${who}%`);
      }
      const rows = await query
        .orderBy("stored_at", "desc")
        .limit(LOOK_AT)
        .execute();
      if (rows.length === 0) return false;
      const oldest = new Date(this.time() - KEEP_MS).toISOString();
      const there = await this.indexed(rows.map((row) => row.id));
      const over = rows.filter(
        (row) => there.has(row.id) || row.stored_at < oldest,
      );
      if (over.length > 0) {
        await db
          .deleteFrom("late")
          .where(
            "id",
            "in",
            over.map((row) => row.id),
          )
          .execute();
      }
      return over.length < rows.length;
    } catch {
      // Better no notice than one that is wrong or stays.
      return false;
    }
  }

  private async indexed(ids: string[]): Promise<Set<string>> {
    try {
      const [messages, conversations] = await Promise.all([
        this.index()
          .selectFrom("messages")
          .select("message_id as id")
          .where("message_id", "in", ids)
          .execute(),
        this.index()
          .selectFrom("conversations")
          .select("document_id as id")
          .where("document_id", "in", ids)
          .execute(),
      ]);
      return new Set([...messages, ...conversations].map((row) => row.id));
    } catch (error) {
      // No index yet: its processor hasn't started.
      if (isMissingTable(error)) return new Set();
      throw error;
    }
  }
}

const isMissingTable = (error: unknown) =>
  /does not exist|no such table/i.test((error as Error).message);
