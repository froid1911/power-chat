/**
 * Has bots and services hear what is said to them, each once, whenever the
 * server stops. Whom a message is for is decided and noted before it is
 * stored. From then on the note alone counts: each of them does its part by
 * itself, at once or after the next start, or the chat is told why not.
 *
 * | The note  | The message          | What happens                          |
 * |-----------|----------------------|---------------------------------------|
 * | none      | whatever             | nobody hears of it                    |
 * | open      | isn't there yet      | wait: only its app can send it again  |
 * | open      | is there             | carry it out, unless that was done    |
 * | open      | was changed, or is   | it ends, and a note under the message |
 * |           | older than 15 min    | says so                               |
 * | open      | was deleted, or is   | it ends                               |
 * |           | older than a day     |                                       |
 * | done      | whatever             | nothing, ever again                   |
 */
import { GraphQLError } from "graphql";
import type { Kysely } from "kysely";
import { createHash } from "node:crypto";
import { reasonOf } from "../bots/deps.js";
import type { ReadMessage } from "../bots/message.js";
import { isWebhookAuthor } from "../webhook-author.js";
import type { Into } from "../write-requests.js";
import {
  addSpoken,
  changeSpokenTo,
  forgetOldSpoken,
  noteSpokenBucket,
  type OpenRow,
  openSpoken,
  type SpokenDB,
  spokenOf,
  type SpokenRow,
  spokenSince,
  type SpokenToRow,
} from "./spoken-store.js";
import type { Hearer, Order, OrderTodo, Said, Todo, Why } from "./todo.js";

type Db = Kysely<SpokenDB>;

const A_SECOND = 1000;
const A_MINUTE = 60 * A_SECOND;
/** Later than this after the message, nobody begins with it any more. */
export const TOO_LATE_MS = 15 * A_MINUTE;
/** Later than this, a note about it would only puzzle whoever reads it. */
const TELL_FOR_MS = 24 * 60 * A_MINUTE;
/** What this server works on isn't looked at again before that. */
const AT_WORK_MS = A_MINUTE;
const LOOK_EVERY_MS = 15 * A_SECOND;
const SOONEST_MS = 5 * A_SECOND;
const LATEST_MS = 60 * A_MINUTE;
const TIDY_MS = 60 * A_MINUTE;
const AT_ONCE = 20;
/** For what is under way when the server stops. */
const LAST_WAIT_MS = 3 * A_SECOND;
/** The clocks of two servers may differ by so much. */
const CLOCKS_MS = A_SECOND;

export type HearingDeps = {
  db(): Promise<Db>;
  now(): number;
  bots(): Hearer;
  services(): Hearer;
  /** A message as it is now, also one that the index doesn't list yet. */
  find(
    messageId: string,
    bucketId: string | null,
  ): Promise<ReadMessage | undefined>;
  warn(text: string): void;
};

/** A message that is for somebody, noted and ready to be stored. */
export type Noted = {
  into: Into;
  /** Those that it is for. */
  to: string[];
  /** It is stored: they hear of it now. Returns at once. */
  stored: (message: ReadMessage) => void;
};

const digestOf = ({
  content,
  attachments,
}: Pick<ReadMessage, "content" | "attachments">) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        content.trim(),
        attachments.map(({ id, ref }) => [id, ref]),
      ]),
    )
    .digest("hex");

const nameOf = ({ message_id, who }: Pick<SpokenToRow, "message_id" | "who">) =>
  `${message_id}\n${who}`;

/** Whether a message is the one that was noted, whatever its text is now. */
const isIt = (row: SpokenRow, message: ReadMessage) =>
  row.author_id === message.authorId &&
  row.server_id === message.serverId &&
  row.channel_id === message.channelId &&
  row.reply_to === message.replyToId;

const notStoredYet = () =>
  // An app sends it again after this one, however often. Others end it.
  new GraphQLError("The message couldn't be stored. Try again in a moment.", {
    extensions: { code: "INTERNAL_SERVER_ERROR" },
  });

export class Hearing {
  private isOn = false;
  private startedAt = "";
  /** Whether it knows what the servers before it noted. */
  private hasRead = false;
  /** Noted messages of which something is open, and how much. */
  private readonly open = new Map<string, number>();
  /** Those that an app may still send again. */
  private readonly noted = new Set<string>();
  /** What is being carried out right now. */
  private readonly underWay = new Map<string, Promise<void>>();
  private lookTimer: ReturnType<typeof setInterval> | undefined;
  private tidyTimer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly deps: HearingDeps) {}

  /** Once bots and services are ready: takes up what was left. */
  async start(): Promise<void> {
    clearInterval(this.lookTimer);
    clearInterval(this.tidyTimer);
    this.isOn = true;
    this.startedAt = this.at();
    this.lookTimer = setInterval(() => void this.look(), LOOK_EVERY_MS);
    this.lookTimer.unref();
    this.tidyTimer = setInterval(() => void this.tidy(), TIDY_MS);
    this.tidyTimer.unref();
    await this.look();
  }

  /** What is open stays noted, and goes on after the next start. */
  async stop(): Promise<void> {
    this.isOn = false;
    clearInterval(this.lookTimer);
    clearInterval(this.tidyTimer);
    await Promise.race([
      this.settled(),
      new Promise((resolve) => setTimeout(resolve, LAST_WAIT_MS).unref()),
    ]);
  }

  /** When nothing is under way any more. */
  async settled(): Promise<void> {
    while (this.underWay.size > 0) await Promise.all(this.underWay.values());
  }

  private at(ms = this.deps.now()): string {
    return new Date(ms).toISOString();
  }

  // ── before a message is stored ──────────────────────────────────────────

  /**
   * Notes whom a message is for. Null when it is for nobody, which costs
   * nothing. What this throws ends the post, and the app sends it again.
   */
  async note(said: Said): Promise<Noted | null> {
    const { message } = said;
    let rows: Awaited<ReturnType<typeof spokenOf>>;
    let isNew = false;
    try {
      // What is for nobody is stored even when nothing can be read or noted.
      rows = await this.notedBefore(message.id).catch(() => undefined);
      if (!rows) {
        const meant = [
          ...(await this.deps.bots().meant(said)),
          ...(await this.deps.services().meant(said)),
        ];
        if (meant.length === 0) return null;
        const row = this.rowOf(said);
        const next_at = this.at(this.deps.now() + AT_WORK_MS);
        const to = meant.map(({ who, todo }): SpokenToRow => ({
          ...{ message_id: message.id, who, todo: JSON.stringify(todo) },
          ...{ state: "OPEN", why: null, next_at },
        }));
        const db = await this.deps.db();
        isNew = await addSpoken(db, row, to);
        // Noted already, say by the same post sent twice at once: that counts.
        rows = isNew ? { spoken: row, to } : await spokenOf(db, message.id);
      }
      if (!rows) throw new Error("the note is gone");
      if (!isNew) await this.soon(rows.to);
    } catch (error) {
      this.deps.warn(`couldn't note whom a message is for: ${reasonOf(error)}`);
      throw notStoredYet();
    }
    const { spoken, to } = rows;
    if (!isIt(spoken, message) || spoken.digest !== digestOf(message)) {
      throw new GraphQLError("A message with this id exists.");
    }
    const open = to.filter(({ state }) => state === "OPEN");
    this.noted.add(message.id);
    if (open.length > 0) this.open.set(message.id, open.length);
    const { conversation } = said;
    return {
      to: to.map(({ who }) => who),
      into: {
        bucketId: spoken.bucket_id,
        note: async (bucketId) =>
          noteSpokenBucket(await this.deps.db(), message.id, bucketId),
      },
      stored: (stored) => {
        for (const row of open) {
          const more = { message: stored, conversation, isAgain: !isNew };
          this.run({ spoken, to: row }, more);
        }
      },
    };
  }

  /** What an earlier try noted, asked for only where there may be something. */
  private async notedBefore(messageId: string) {
    if (this.hasRead && !this.noted.has(messageId)) return undefined;
    return spokenOf(await this.deps.db(), messageId);
  }

  /** Its app is here again: whatever waited for the message waits no longer. */
  private async soon(to: readonly SpokenToRow[]): Promise<void> {
    const next_at = this.at(this.deps.now() + AT_WORK_MS);
    const db = await this.deps.db();
    for (const row of to) {
      if (row.state === "OPEN") await changeSpokenTo(db, row, { next_at });
    }
  }

  private rowOf({ message, proved }: Said): SpokenRow {
    return {
      message_id: message.id,
      server_id: message.serverId,
      channel_id: message.channelId,
      author_id: message.authorId,
      proved,
      reply_to: message.replyToId,
      digest: digestOf(message),
      bucket_id: null,
      at: this.at(),
    };
  }

  /**
   * The talk that a message began with a service, while that isn't written
   * down among the talks yet: a reply to it can be faster.
   */
  async talkBegunBy(
    messageId: string,
  ): Promise<{ who: string; todo: OrderTodo } | undefined> {
    if (this.hasRead && !this.open.has(messageId)) return undefined;
    const rows = await spokenOf(await this.deps.db(), messageId);
    for (const { who, todo: text, state } of rows?.to ?? []) {
      const todo = JSON.parse(text) as Todo;
      if (state !== "OPEN" || todo.do !== "ORDER") continue;
      if (todo.rootId === messageId) return { who, todo };
    }
    return undefined;
  }

  // ── once it is stored ───────────────────────────────────────────────────

  /** Does one thing in the background, after what is under way of the same. */
  private run(
    row: OpenRow,
    more: Pick<Order, "conversation" | "isAgain"> & { message?: ReadMessage },
  ): void {
    if (!this.isOn) return;
    const name = nameOf(row.to);
    const before = this.underWay.get(name) ?? Promise.resolve();
    const run: Promise<void> = before
      .then(() => this.carry(row, more))
      .catch((error: unknown) =>
        this.deps.warn(`an order couldn't be carried out: ${reasonOf(error)}`),
      )
      .finally(() => {
        if (this.underWay.get(name) === run) this.underWay.delete(name);
      });
    this.underWay.set(name, run);
  }

  private async carry(
    { spoken, to }: OpenRow,
    more: Pick<Order, "conversation" | "isAgain"> & { message?: ReadMessage },
  ): Promise<void> {
    const { message_id: id, bucket_id } = spoken;
    let since = Date.parse(spoken.at);
    let isThere = false;
    try {
      const message = more.message ?? (await this.deps.find(id, bucket_id));
      // Until it is there, only the app of whoever wrote it can send it.
      if (!message) return await this.later(to, since, LATEST_MS);
      isThere = true;
      const stored = Date.parse(message.createdAt);
      // Another message with its id, or one that was there before the note,
      // and for nobody then.
      if (!isIt(spoken, message) || stored < since - CLOCKS_MS) {
        return await this.over(to, "DONE");
      }
      since = stored;
      const outcome = await this.outcomeOf(spoken, to, { ...more, message });
      if (outcome === "LATER") return await this.later(to, since, A_MINUTE);
      if (outcome === "DONE") return await this.over(to, "DONE");
      await this.over(to, "ENDED", outcome.ended);
    } catch (error) {
      this.deps.warn(`an order waits: ${reasonOf(error)}`);
      if (isThere && this.deps.now() > since + TELL_FOR_MS) {
        return this.over(to, "ENDED", "It never worked.");
      }
      await this.later(to, since, isThere ? A_MINUTE : LATEST_MS);
    }
  }

  private async outcomeOf(
    spoken: SpokenRow,
    to: SpokenToRow,
    more: Pick<Order, "conversation" | "isAgain" | "message">,
  ) {
    const { message, isAgain } = more;
    const todo = JSON.parse(to.todo) as Todo;
    const order: Order = { ...more, who: to.who, todo, proved: spoken.proved };
    const hearer = isWebhookAuthor(to.who)
      ? this.deps.services()
      : this.deps.bots();
    // The same post sent twice at once has two runs, and one may have ended it.
    const open = await this.openOf(to.message_id);
    if (!open.some(({ who }) => who === to.who)) return "DONE";
    if (isAgain && (await hearer.took(order))) return "DONE";
    if (message.deleted) return { ended: "The message was deleted." };
    const age = this.deps.now() - Date.parse(message.createdAt);
    if (age > TELL_FOR_MS) return { ended: "It was too late to say so." };
    // It ends what was open then and nothing newer, so it is never too late.
    const isLate = age > TOO_LATE_MS && todo.do !== "STOP";
    const isChanged = digestOf(message) !== spoken.digest;
    if (isChanged || isLate) {
      const why: Why = isChanged ? "CHANGED" : "LATE";
      await hearer.end(order, why);
      return { ended: why };
    }
    if (todo.do === "ORDER" && todo.after !== undefined) {
      // Its talk is written down by then, or there is none.
      const first = { message_id: todo.after, who: to.who };
      await this.underWay.get(nameOf(first));
      if (await this.talkBegunBy(todo.after)) return "LATER";
    }
    return hearer.carryOut(order);
  }

  /** What of a message is open, as the database says now. */
  private async openOf(messageId: string): Promise<SpokenToRow[]> {
    const rows = await spokenOf(await this.deps.db(), messageId);
    return rows?.to.filter(({ state }) => state === "OPEN") ?? [];
  }

  private async over(
    to: SpokenToRow,
    state: "DONE" | "ENDED",
    why: string | null = null,
  ): Promise<void> {
    const db = await this.deps.db();
    await changeSpokenTo(db, to, { state, why, next_at: null });
    // Counted anew, since the same one may end twice.
    const left = (await this.openOf(to.message_id)).length;
    if (left > 0) this.open.set(to.message_id, left);
    else this.open.delete(to.message_id);
  }

  /** The longer it hasn't worked, the longer until the next time. */
  private async later(
    to: SpokenToRow,
    since: number,
    most: number,
  ): Promise<void> {
    const now = this.deps.now();
    // While this server wasn't there, nobody tried.
    const tried = now - Math.max(since, Date.parse(this.startedAt));
    const wait = Math.min(Math.max(tried, SOONEST_MS), most);
    const next_at = this.at(now + wait);
    await changeSpokenTo(await this.deps.db(), to, { next_at });
  }

  /** Takes up what is due: the first time, all that an earlier server left. */
  async look(): Promise<void> {
    if (!this.isOn) return;
    try {
      const db = await this.deps.db();
      const now = this.deps.now();
      if (this.hasRead) {
        const due = { dueAt: this.at(now), most: AT_ONCE };
        for (const row of await openSpoken(db, due)) {
          if (!this.underWay.has(nameOf(row.to))) {
            this.run(row, { isAgain: true });
          }
        }
        return;
      }
      const lately = await spokenSince(db, this.at(now - TOO_LATE_MS));
      // What is noted since comes with a post of its own.
      const left = await openSpoken(db, { notedBefore: this.startedAt });
      for (const id of lately) this.noted.add(id);
      const open = new Map<string, number>();
      for (const { to } of left) {
        this.noted.add(to.message_id);
        open.set(to.message_id, (open.get(to.message_id) ?? 0) + 1);
      }
      for (const [id, count] of open) this.open.set(id, count);
      this.hasRead = true;
      for (const row of left) {
        // One that is under way came with a post since the start.
        if (this.underWay.has(nameOf(row.to))) continue;
        this.run(row, { isAgain: true });
        if (this.underWay.size >= AT_ONCE) await this.settled();
      }
    } catch (error) {
      this.deps.warn(`couldn't look for orders: ${reasonOf(error)}`);
    }
  }

  async tidy(): Promise<void> {
    try {
      const db = await this.deps.db();
      const now = this.deps.now();
      for (const id of await forgetOldSpoken(db, now)) this.open.delete(id);
      const lately = await spokenSince(db, this.at(now - TOO_LATE_MS));
      const kept = new Set([...lately, ...this.open.keys()]);
      for (const id of this.noted) if (!kept.has(id)) this.noted.delete(id);
    } catch (error) {
      this.deps.warn(`couldn't tidy up after orders: ${reasonOf(error)}`);
    }
  }
}
