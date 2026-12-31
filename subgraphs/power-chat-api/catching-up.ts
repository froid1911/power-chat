/**
 * Whether the message index is behind what is stored. After an update or a
 * restart Switchboard replays its whole log for the index, and new messages
 * wait behind that: stored, but in nobody's history yet.
 *
 * A subgraph isn't told how far a processor is. So the API looks for itself:
 * a few seconds after it stored something, the index has it or is behind.
 * What it lacks is kept in the API's own tables, or a restart in the middle
 * would forget it. That list is empty except during a replay.
 *
 * The index may also stop for good: its host gives it nothing more once it has
 * failed. Then nothing moves in it while messages wait, and that is said, for
 * as long as it lasts: people would otherwise believe that nobody writes.
 */
import type {
  IRelationalDb,
  IRelationalQueryBuilder,
} from "@powerhousedao/shared/processors";
import type { DB } from "../../processors/message-index/schema.js";
import { indexTrouble } from "../../processors/message-index/trouble.js";
import { cache } from "./core/cache.js";
import type { MessageDto } from "./core/types.js";

export const CATCHING_UP_NAMESPACE = "power-chat-catching-up";

/** Later than this is late; the index usually takes far less than a second. */
export const GRACE_MS = 5_000;
/**
 * Nothing is late for longer while the index goes on: whatever keeps it out,
 * it isn't a replay.
 */
export const KEEP_MS = 6 * 3_600_000;
/**
 * An index in which nothing moves for so long, while messages wait, has
 * stopped. It tries for ten minutes itself before it gives up, as when the
 * database restarts, and nobody should be told to ask for help before that.
 */
export const STOPPED_MS = 15 * 60_000;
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
    /** Where a message is written: its bucket, and its operation in there. */
    document_id: string | null;
    position: number | null;
  };
}

/** Something the API stored; for a conversation itself, both ids are its own. */
export type Stored = {
  id: string;
  channelId: string;
  /** Who is in the conversation; null for a server's channel. */
  people: string[] | null;
  /** The bucket of a message, and its operation in there, where it is known. */
  at?: { documentId: string; position: number };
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
  // These came later: the table may be there without them.
  await db.schema
    .alterTable("late")
    .addColumn("document_id", "varchar(255)", (col) => col.ifNotExists())
    .execute();
  await db.schema
    .alterTable("late")
    .addColumn("position", "integer", (col) => col.ifNotExists())
    .execute();
}

const marked = (person: string) => `|${person.toLowerCase()}|`;

export class CatchingUp {
  /** Stored a moment ago, and not looked for yet. */
  private fresh: Array<Stored & { storedAt: number }> = [];
  /** Stored before that, and not seen in the index yet; the newest only. */
  private behind: Array<Stored & { storedAt: number }> = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  private readonly startedAt: number;
  /** How far the index was at the last look, and when it had moved. */
  private reached: string | undefined;
  private movedAt: number | undefined;
  /** Whether it was found stopped the last time, and the log says so. */
  private saidStopped = false;

  constructor(
    private readonly index: () => IRelationalQueryBuilder<DB>,
    private readonly db: () => Promise<IRelationalDb<CatchingUpDB>>,
    private readonly time: () => number = Date.now,
  ) {
    this.startedAt = time();
  }

  /** To be called for each message and conversation once it is stored. */
  stored(item: Stored): void {
    if (this.stopped) return;
    this.fresh.push({ ...item, storedAt: this.time() });
    this.lookLater();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private lookLater(): void {
    if (this.timer || this.stopped || this.fresh.length === 0) return;
    const wait = Math.max(0, this.fresh[0].storedAt + GRACE_MS - this.time());
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.check().finally(() => this.lookLater());
    }, wait);
    (this.timer as { unref?: () => void }).unref?.();
  }

  /** Writes down what should be in the index by now and isn't. */
  async check(): Promise<void> {
    const due = this.time() - GRACE_MS;
    const old = this.fresh.filter((item) => item.storedAt <= due);
    if (old.length === 0) return;
    this.fresh = this.fresh.filter((item) => item.storedAt > due);
    this.behind = [...this.behind, ...old].slice(-LOOK_AT);
    try {
      for (let i = 0; i < old.length; i += LOOK_AT) {
        const some = old.slice(i, i + LOOK_AT);
        const there = await this.indexed(some.map((item) => item.id));
        this.behind = this.behind.filter((item) => !there.has(item.id));
        const passed = await this.passedOver(some);
        const late = some.filter(
          (item) => !there.has(item.id) && !passed.has(item.id),
        );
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
              stored_at: new Date(item.storedAt).toISOString(),
              document_id: item.at?.documentId ?? null,
              position: item.at?.position ?? null,
            })),
          )
          .onConflict((oc) => oc.column("id").doNothing())
          .execute();
        await this.hasStopped();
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
      await this.look().catch(() => undefined);
      this.behind = this.behind.filter(
        (item) => !there.has(item.id) && !this.isGivenUp(item.storedAt),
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
      return (await this.late(of)).length > 0;
    } catch {
      // Better no notice than one that is wrong or stays.
      return false;
    }
  }

  /** What is stored and still not in the index; the newest only. */
  private async late(of: {
    channelId?: string;
    person?: string;
  }): Promise<Array<{ id: string; stored_at: string }>> {
    const db = await this.db();
    let query = db
      .selectFrom("late")
      .select(["id", "stored_at", "document_id", "position"]);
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
    if (rows.length === 0) return [];
    await this.look();
    const there = await this.indexed(rows.map((row) => row.id));
    const passed = await this.passedOver(
      rows.map(({ id, document_id: documentId, position }) => ({
        id,
        ...(documentId !== null && position !== null
          ? { at: { documentId, position } }
          : {}),
      })),
    );
    const isOver = (row: { id: string; stored_at: string }) =>
      there.has(row.id) ||
      passed.has(row.id) ||
      this.isGivenUp(Date.parse(row.stored_at));
    const over = rows.filter(isOver).map((row) => row.id);
    if (over.length > 0) {
      await db.deleteFrom("late").where("id", "in", over).execute();
    }
    return rows.filter((row) => !isOver(row));
  }

  /**
   * Whether the index has stopped: messages wait, and nothing has moved in it
   * for {@link STOPPED_MS}. It is one for all chats, so they all ask the same.
   */
  async hasStopped(): Promise<boolean> {
    let late: Array<{ stored_at: string }>;
    try {
      late = await this.late({});
    } catch {
      return this.saidStopped;
    }
    const oldest = Math.min(...late.map((row) => Date.parse(row.stored_at)));
    // After a restart it gets its time again: it looks for what it lacks.
    const still = Math.max(oldest, this.movedAt ?? this.startedAt);
    const isStopped = late.length > 0 && this.time() - still >= STOPPED_MS;
    if (isStopped !== this.saidStopped) {
      this.saidStopped = isStopped;
      if (isStopped) this.warnStopped(late.length, new Date(oldest));
      else console.warn("[power-chat] the message index goes on");
    }
    return isStopped;
  }

  /** For whoever looks after the server; once, however many people ask. */
  private warnStopped(count: number, since: Date): void {
    const why =
      indexTrouble() ??
      "Why isn't known here: it may have failed before this server was started, and then that log says it.";
    console.error(
      `[power-chat] the message index has stopped. At least ${count} messages since ${since.toISOString()} are stored and not in it, so people may not see them. Nothing is lost. ${why} A restart brings in what is missing, but what is written after that waits again until the processor is retried (inspectionRetryProcessor).`,
    );
  }

  /** Notes whether anything has moved in the index since the last look. */
  private async look(): Promise<void> {
    const reached = await this.progress();
    if (this.reached !== undefined && reached !== this.reached) {
      this.movedAt = this.time();
    }
    this.reached = reached;
  }

  /** The index went on for long after this was stored, and left it out. */
  private isGivenUp(storedAt: number): boolean {
    return this.movedAt !== undefined && this.movedAt - storedAt >= KEEP_MS;
  }

  /** How many documents the index knows, and how much of them. */
  private async progress(): Promise<string> {
    try {
      const { documents, operations } = await this.index()
        .selectFrom("index_progress")
        .select(({ fn }) => [
          fn.countAll().as("documents"),
          fn.sum("revision").as("operations"),
        ])
        .executeTakeFirstOrThrow();
      return `${documents} ${operations}`;
    } catch (error) {
      if (isMissingTable(error)) return "";
      throw error;
    }
  }

  /**
   * Which messages the index has gone past without taking them: it leaves out
   * what the database refuses, and these never come.
   */
  private async passedOver(
    items: Array<Pick<Stored, "id" | "at">>,
  ): Promise<Set<string>> {
    const ids = [...new Set(items.flatMap(({ at }) => at?.documentId ?? []))];
    if (ids.length === 0) return new Set();
    try {
      const rows = await this.index()
        .selectFrom("index_progress")
        .select(["document_id", "revision"])
        .where("document_id", "in", ids)
        .execute();
      const known = new Map(rows.map((row) => [row.document_id, row.revision]));
      return new Set(
        items
          .filter(
            ({ at }) => at && (known.get(at.documentId) ?? 0) > at.position,
          )
          .map(({ id }) => id),
      );
    } catch (error) {
      if (isMissingTable(error)) return new Set();
      throw error;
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
