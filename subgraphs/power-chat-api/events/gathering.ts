/**
 * Gathers what comes in from outside, so that something can follow from it,
 * once, whenever the server stops. What that is, only a follower knows: this
 * writes down, waits, and hands over.
 *
 * | What is there           | What happens                                    |
 * |-------------------------|-------------------------------------------------|
 * | an event, no message    | wait: its sender may send it again              |
 * | an event and a message  | after 30 seconds, up to 10 become one batch     |
 * | an event of an hour ago | it is left out, and the next batch says how many |
 * | an open batch           | its follower gets it, until it says it is done  |
 *
 * An event is noted before its message is stored. A batch has the id of what
 * follows from it from the moment it is there, so that this can begin twice
 * and is there once. No text is kept here.
 *
 * To have something else follow: give a {@link Follower} a prefix of its own
 * in parts.ts. It says which of its listeners an author's messages are for,
 * whether one takes something now, and what to do with a batch.
 */
import { generateId } from "document-model";
import type { Kysely } from "kysely";
import { createHash } from "node:crypto";
import { reasonOf } from "../bots/deps.js";
import type { ReadMessage } from "../bots/message.js";
import {
  addBatch,
  addEvents,
  batchById,
  type BatchRow,
  batchesSince,
  closeBatch,
  dropEvents,
  dropOpenBatches,
  type EventRow,
  type EventsDB,
  eventsOf,
  forgetOldEvents,
  listenersWaiting,
  markStored,
  openBatches,
  waitingFor,
} from "./event-store.js";

type Db = Kysely<EventsDB>;

const A_SECOND = 1000;
const A_MINUTE = 60 * A_SECOND;
export const AN_HOUR_MS = 60 * A_MINUTE;
const A_DAY = 24 * AN_HOUR_MS;
/** So long after the first, others may come that belong to it. */
export const GATHER_MS = 30 * A_SECOND;
export const MOST_IN_A_BATCH = 10;
/** Of so many that wait, those whose message is there are taken. */
const LOOKED_AT = 50;
/** Older than this, an event doesn't start anything any more. */
export const TOO_OLD_MS = AN_HOUR_MS;
const LOOK_EVERY_MS = 10 * A_SECOND;
const TIDY_MS = AN_HOUR_MS;
const KEEP_BATCHES_MS = 90 * A_DAY;
/** The clocks of two servers may differ by so much. */
const CLOCKS_MS = A_SECOND;
/** For what is under way when the server stops. */
const LAST_WAIT_MS = 3 * A_SECOND;

/** What is known of a message before it is stored. */
export type Coming = {
  id: string;
  serverId: string;
  channelId: string;
  /** `webhook:<id>`. */
  authorId: string;
  /** Whether it may have been stored before, by the same id. */
  mayBeThere: boolean;
  /** Through which of the bots' own addresses it came, if through one. */
  address?: string;
};

export type Batch = {
  id: string;
  /** Without the prefix of its follower. */
  listener: string;
  serverId: string;
  at: string;
  outcomeId: string;
  leftOut: number;
  /** As they are now, the oldest first. Without those that are gone. */
  messages: ReadMessage[];
};

/** NEVER: what waits for it is dropped. */
export type Takes =
  | { now: "YES"; anHour: number }
  | { now: "LATER" }
  | { now: "NEVER" };

/** Something that follows from what comes in. */
export type Follower = {
  /** Which of its listeners a message is for. What this throws refuses it. */
  listenersTo(
    message: Pick<Coming, "authorId" | "serverId" | "channelId" | "address">,
  ): Promise<string[]>;
  /** Whether one takes a batch now, and how many it takes in an hour. */
  takes(listener: string): Promise<Takes>;
  /** Begins with a batch, once by its `outcomeId`. LATER: it is asked again. */
  follow(batch: Batch): Promise<"DONE" | "LATER">;
};

/** The same one while it can't do anything: what is for it waits. */
export const resting = (one: Follower): Follower => ({
  listenersTo: (message) => one.listenersTo(message),
  takes: () => Promise.resolve({ now: "LATER" }),
  follow: () => Promise.resolve("LATER"),
});

export type GatheringDeps = {
  db(): Promise<Db>;
  now(): number;
  /** By the beginning of the names of its listeners. */
  followers(): Readonly<Record<string, Follower>>;
  /** Whether messages can be written without anyone asking. */
  canPost(): boolean;
  /** Messages as they are now, also those that the index doesn't list yet. */
  find(messageIds: string[]): Promise<ReadMessage[]>;
  warn(text: string): void;
};

const eventIdOf = (listener: string, messageId: string) =>
  createHash("sha256")
    .update(`${listener}\n${messageId}`)
    .digest("hex")
    .slice(0, 40);

const nameOf = (prefix: string, listener: string) => `${prefix}:${listener}`;

/** Whether a message is the one that an event was noted for. */
const isIt = (event: EventRow, message: ReadMessage) =>
  event.message_id === message.id &&
  event.server_id === message.serverId &&
  event.channel_id === message.channelId &&
  event.author_id === message.authorId;

/** One that was there before it was noted came earlier, and was for nobody. */
const isNews = (event: EventRow, message: ReadMessage) =>
  Date.parse(message.createdAt) >= Date.parse(event.at) - CLOCKS_MS;

export class Gathering {
  private isOn = false;
  /** Whether something may wait. Nobody is asked while nothing does. */
  private mayWait = true;
  private looking: Promise<void> | null = null;
  private lookTimer: ReturnType<typeof setInterval> | undefined;
  private tidyTimer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly deps: GatheringDeps) {}

  /** Once its followers are ready: takes up what was left. */
  start(): void {
    clearInterval(this.lookTimer);
    clearInterval(this.tidyTimer);
    this.isOn = true;
    this.mayWait = true;
    this.lookTimer = setInterval(() => void this.look(), LOOK_EVERY_MS);
    this.lookTimer.unref();
    this.tidyTimer = setInterval(() => void this.tidy(), TIDY_MS);
    this.tidyTimer.unref();
    void this.look();
  }

  async stop(): Promise<void> {
    this.isOn = false;
    clearInterval(this.lookTimer);
    clearInterval(this.tidyTimer);
    await Promise.race([
      this.settled(),
      new Promise((resolve) => setTimeout(resolve, LAST_WAIT_MS).unref()),
    ]);
  }

  async settled(): Promise<void> {
    while (this.looking) await this.looking;
  }

  private at(ms = this.deps.now()): string {
    return new Date(ms).toISOString();
  }

  // ── before a message is stored ──────────────────────────────────────────

  /**
   * Notes for whom a message is, and gives what to call once it is stored.
   * What this throws refuses the message: its sender may send it again.
   */
  async coming(message: Coming): Promise<() => Promise<void>> {
    const now = this.deps.now();
    const at = this.at(now);
    const rows: EventRow[] = [];
    for (const [prefix, one] of Object.entries(this.deps.followers())) {
      for (const id of await one.listenersTo(message)) {
        const listener = nameOf(prefix, id);
        rows.push({
          id: eventIdOf(listener, message.id),
          listener,
          message_id: message.id,
          server_id: message.serverId,
          channel_id: message.channelId,
          author_id: message.authorId,
          at,
          stored: false,
          batch_id: null,
        });
      }
    }
    if (rows.length === 0) return () => Promise.resolve();
    const from = this.at(now - TOO_OLD_MS);
    const noted = await addEvents(await this.deps.db(), rows, from);
    this.mayWait = true;
    return () => this.stored(message, noted);
  }

  /** Without this it is looked for later, so nothing depends on it. */
  private async stored(
    { mayBeThere }: Coming,
    rows: readonly EventRow[],
  ): Promise<void> {
    try {
      if (mayBeThere) await this.present(rows);
      else {
        const ids = rows.map(({ id }) => id);
        await markStored(await this.deps.db(), ids);
      }
    } catch (error) {
      this.deps.warn(`an event wasn't noted as stored: ${reasonOf(error)}`);
    }
  }

  // ── making batches ──────────────────────────────────────────────────────

  /** Hands over what is ready. One look at a time. */
  look(): Promise<void> {
    if (!this.isOn) return Promise.resolve();
    this.looking ??= this.lookNow()
      .catch((error: unknown) =>
        this.deps.warn(`couldn't look for events: ${reasonOf(error)}`),
      )
      .finally(() => {
        this.looking = null;
      });
    return this.looking;
  }

  private async lookNow(): Promise<void> {
    if (!this.mayWait || !this.deps.canPost()) return;
    const db = await this.deps.db();
    // Before anything is read: what is noted meanwhile counts for the next.
    this.mayWait = false;
    try {
      const open = await openBatches(db);
      for (const row of open) await this.each(() => this.hand(row));
      const waiting = await listenersWaiting(db);
      for (const { listener, since } of waiting) {
        if (this.deps.now() - Date.parse(since) < GATHER_MS) continue;
        await this.each(() => this.gather(listener));
      }
      if (open.length + waiting.length > 0) this.mayWait = true;
    } catch (error) {
      this.mayWait = true;
      throw error;
    }
  }

  /** What goes wrong with one keeps nobody else waiting. */
  private async each(task: () => Promise<void>): Promise<void> {
    if (!this.isOn) return;
    try {
      await task();
    } catch (error) {
      this.deps.warn(`an event waits: ${reasonOf(error)}`);
    }
  }

  private follower(name: string): { of: Follower; listener: string } | null {
    const end = name.indexOf(":");
    const followers = this.deps.followers();
    const prefix = name.slice(0, end);
    return Object.hasOwn(followers, prefix)
      ? { of: followers[prefix], listener: name.slice(end + 1) }
      : null;
  }

  private async gather(name: string): Promise<void> {
    const follower = this.follower(name);
    // Of a newer version, before it was gone back from: that one tidies up.
    if (!follower) return;
    const db = await this.deps.db();
    const now = this.deps.now();
    const takes = await follower.of.takes(follower.listener);
    if (takes.now === "NEVER") return dropEvents(db, name, false);
    if (takes.now === "LATER") return;
    const lately = await batchesSince(db, name, this.at(now - AN_HOUR_MS));
    if (lately.length >= takes.anHour) return;
    // The last one is handed over first, so that they stay in their order.
    if (lately.some(({ state }) => state === "OPEN")) return;
    const from = this.at(now - TOO_OLD_MS);
    const waiting = await waitingFor(db, name, from, LOOKED_AT);
    const first = waiting.at(0);
    if (!first || now - Date.parse(first.at) < GATHER_MS) return;
    const there = (await this.present(waiting)).slice(0, MOST_IN_A_BATCH);
    if (there.length === 0) return;
    const batch = await addBatch(
      db,
      {
        id: generateId(),
        listener: name,
        server_id: there[0].server_id,
        at: this.at(now),
        outcome_id: generateId(),
      },
      there.map(({ id }) => id),
      from,
    );
    if (batch) await this.hand(batch);
  }

  /**
   * Those whose message is there and still to be seen. One whose message was
   * deleted, or had come before it was noted, is forgotten; one without a
   * message waits for it.
   */
  private async present(rows: readonly EventRow[]): Promise<EventRow[]> {
    const db = await this.deps.db();
    const ids = rows.map(({ message_id }) => message_id);
    const found = new Map(
      (await this.deps.find([...new Set(ids)])).map((one) => [one.id, one]),
    );
    const there: EventRow[] = [];
    const over: string[] = [];
    for (const row of rows) {
      const message = found.get(row.message_id);
      if (!message) continue;
      if (!isIt(row, message) || message.deleted || !isNews(row, message)) {
        over.push(row.id);
      } else there.push(row);
    }
    if (over.length > 0) {
      await db
        .deleteFrom("events")
        .where("id", "in", over)
        .where("batch_id", "is", null)
        .execute();
    }
    const news = there.filter(({ stored }) => !stored).map(({ id }) => id);
    if (news.length > 0) await markStored(db, news);
    return there;
  }

  /** A batch goes to its follower until that has begun with it. */
  private async hand(row: BatchRow): Promise<void> {
    const follower = this.follower(row.listener);
    if (!follower) return;
    const batch = await this.shown(row, follower.listener);
    if ((await follower.of.follow(batch)) === "LATER") return;
    await closeBatch(await this.deps.db(), row.id);
  }

  private async shown(row: BatchRow, listener: string): Promise<Batch> {
    const events = await eventsOf(await this.deps.db(), row.id);
    const found = new Map(
      (await this.deps.find(events.map((one) => one.message_id))).map((one) => [
        one.id,
        one,
      ]),
    );
    return {
      id: row.id,
      listener,
      serverId: row.server_id,
      at: row.at,
      outcomeId: row.outcome_id,
      leftOut: row.left_out,
      messages: events.flatMap((event) => {
        const message = found.get(event.message_id);
        return message && isIt(event, message) && !message.deleted
          ? [message]
          : [];
      }),
    };
  }

  // ── for its followers ───────────────────────────────────────────────────

  /** A batch as it is now, or null once it is forgotten or somebody else's. */
  async batch(prefix: string, id: string): Promise<Batch | null> {
    const row = await batchById(await this.deps.db(), id);
    if (!row?.listener.startsWith(`${prefix}:`)) return null;
    return this.shown(row, row.listener.slice(prefix.length + 1));
  }

  /** Whom a batch is for. */
  async listenerOf(prefix: string, id: string): Promise<string | null> {
    const row = await batchById(await this.deps.db(), id);
    return row?.listener.startsWith(`${prefix}:`)
      ? row.listener.slice(prefix.length + 1)
      : null;
  }

  /** When the batches of a listener were made since then, and what followed. */
  async lately(prefix: string, listener: string, since: number) {
    const name = nameOf(prefix, listener);
    const rows = await batchesSince(await this.deps.db(), name, this.at(since));
    return rows.map(({ at, outcome_id: outcomeId }) => ({ at, outcomeId }));
  }

  /** Nothing follows from what waits for a listener, in a batch or not. */
  async drop(prefix: string, listener: string): Promise<void> {
    const name = nameOf(prefix, listener);
    await dropEvents(await this.deps.db(), name, false);
    await dropOpenBatches(await this.deps.db(), name);
  }

  /** A listener is gone, and with it all that is known of its events. */
  async forget(prefix: string, listener: string): Promise<void> {
    await dropEvents(await this.deps.db(), nameOf(prefix, listener), true);
  }

  async tidy(): Promise<void> {
    try {
      const now = this.deps.now();
      await forgetOldEvents(await this.deps.db(), {
        waiting: this.at(now - A_DAY),
        batches: this.at(now - KEEP_BATCHES_MS),
      });
    } catch (error) {
      this.deps.warn(`couldn't tidy up after events: ${reasonOf(error)}`);
    }
  }
}
