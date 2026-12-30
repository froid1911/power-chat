/**
 * Writes a message once, however often its sender asks for it: because a
 * reply got lost, because this server stopped in the middle, or because it
 * was too slow to know. A sender gives each thing a key of its own, as the
 * header `Idempotency-Key`.
 *
 * The request is noted before the message is written, with the id that the
 * message gets, and together with whatever counts it. From then on, every
 * further try writes that same message. Only a write that surely failed is
 * taken back; one that took too long may still arrive.
 */
import type { WebhookReply } from "@powerhousedao/shared/processors";
import { generateId } from "document-model";
import type { Kysely, Transaction } from "kysely";
import { createHash, randomUUID } from "node:crypto";
import type { Keys } from "./bots/deps.js";
import type { OutgoingDB } from "./outgoing-store.js";
import {
  addRequest,
  finishRequest,
  KEYLESS,
  keylessLike,
  leavePlace,
  noteBucket,
  placesInDoubt,
  removeRequest,
  requestOf,
  takePlace,
  type WriteRequestRow,
} from "./write-requests-store.js";
import {
  comeBack,
  json,
  type NewMessage,
  NOT_STORED,
  reasonOf,
  within,
  WRITING_MS,
} from "./webhook-intake.js";

/** Thrown by whoever stores a message and knows that it isn't there. */
export class NotStored extends Error {}

/**
 * Whether a write surely failed. The documents' own refusals come as
 * GraphQL errors, by name: Switchboard makes them with a class of its own,
 * which isn't the one that a package brings. Anything else is an error on the
 * way, and says nothing.
 */
export const surelyFailed = (error: unknown) =>
  error instanceof NotStored ||
  (error instanceof Error && error.name === "GraphQLError");

/** Refused because it is there: another server was faster with the same. */
const isThere = (error: unknown, messageId: string) =>
  surelyFailed(error) &&
  (error as Error).message.includes(`Message ${messageId} exists`);

/** Without a key, the same thing within this time after a doubt is a retry. */
const SAME_AGAIN_MS = 10 * 60_000;

/** Where a message is written to, noted before it is. */
export type Into = {
  /** Noted by an earlier try, which may have written there. */
  bucketId: string | null;
  note: (bucketId: string) => Promise<void>;
};

/** What a reply tells of a message. */
export type Written = Pick<
  NewMessage,
  "id" | "channelId" | "authorName" | "content"
>;
type Db = Kysely<OutgoingDB>;

export type Asked = {
  /** The author of the message, such as `webhook:<id>`. */
  writer: string;
  /** The sender's, as {@link keyIn} reads it; null for none. */
  key: string | null;
  /** From {@link fingerprintOf}. */
  fingerprint: string;
  /** What its sender is told, now and when they ask again. */
  replyFor: (message: Written) => WebhookReply;
};

export type Writing = {
  message: Omit<NewMessage, "id" | "mayBeThere">;
  /** The message whose answers it counts for, if it is an answer. */
  countsFor: string | null;
  /**
   * What is noted in one go with the request, for a message with this id. A
   * reply says why not, and then nothing at all is noted. Done once more for
   * one that had to give its place back.
   */
  together?: (db: Db, messageId: string) => Promise<WebhookReply | null>;
  /** Takes that back, in one go too, when the write surely failed. */
  apart?: (db: Db, messageId: string) => Promise<void>;
  /** Stores it. What this throws is a doubt, but for {@link NotStored}. */
  post: (message: NewMessage, into: Into) => Promise<void>;
};

/** The sender's key, null when there is none, undefined when it is no key. */
export function keyIn(
  headers: Record<string, string>,
): string | null | undefined {
  if (!("idempotency-key" in headers)) return null;
  const key = headers["idempotency-key"];
  return /^[\x21-\x7e]{1,255}$/.test(key) ? key : undefined;
}

export const BAD_KEY =
  "An Idempotency-Key has 1 to 255 letters, digits or signs, and no spaces.";

const digest = (text: string) =>
  createHash("sha256").update(text).digest("hex");

/** What a request is for: by which way, where, answering what, and the text. */
export const fingerprintOf = (of: {
  route: string;
  channelId: string;
  replyToId: string | null;
  text: string;
}) => digest(JSON.stringify([of.route, of.channelId, of.replyToId, of.text]));

const STILL_WRITING =
  "The first request with this Idempotency-Key is still being written. Send it again in a moment.";
const FOR_ANOTHER =
  "This Idempotency-Key was used for something else. Use a new one for each message.";
const IN_DOUBT =
  "It isn't known yet whether the message was stored. Send the same again: it won't come twice.";

const stillWriting = () => json(409, { message: STILL_WRITING }, comeBack());
const forAnother = () => json(409, { message: FOR_ANOTHER });

/** Thrown inside a transaction, so that nothing of it stays. */
class Refused extends Error {
  constructor(readonly reply: WebhookReply) {
    super("refused");
  }
}

const forReply = (messageId: string) => `write-request:${messageId}`;

export class WriteRequests {
  /** What is being written here right now: writer and key, and what for. */
  private readonly underWay = new Map<string, string>();

  constructor(
    private readonly deps: {
      db(): Promise<Db>;
      now(): number;
      /** What seals the replies; without it they aren't kept. */
      box(): Keys | null;
      /** Also in the document that is noted, if the index doesn't list it. */
      find(
        messageId: string,
        bucketId: string | null,
      ): Promise<Written | undefined>;
      warn(text: string): void;
    },
  ) {}

  /**
   * Has something written once. `open` decides whether it may be, as things
   * are now, and then hands it to `write`. It isn't asked when the message is
   * there already.
   */
  async once(
    asked: Asked,
    open: (
      write: (writing: Writing) => Promise<WebhookReply>,
    ) => Promise<WebhookReply>,
  ): Promise<WebhookReply> {
    const { writer, key, fingerprint, replyFor } = asked;
    const request_key = key === null ? KEYLESS + randomUUID() : digest(key);
    const held: string[] = [];
    const hold = (row: Pick<WriteRequestRow, "writer" | "request_key">) => {
      const name = `${row.writer}\n${row.request_key}`;
      this.underWay.set(name, fingerprint);
      held.push(name);
    };
    const first = this.underWay.get(`${writer}\n${request_key}`);
    if (first !== undefined) {
      return first === fingerprint ? stillWriting() : forAnother();
    }
    hold({ writer, request_key });
    try {
      const db = await this.deps.db();
      const before =
        key === null
          ? await this.leftBehind(db, asked)
          : await requestOf(db, { writer, request_key });
      if (before) {
        if (before.fingerprint !== fingerprint) return forAnother();
        if (before.state === "DONE") {
          return await this.replyOf(before, replyFor);
        }
        hold(before);
        // Whoever began it is gone, or gave up waiting. It may be there.
        const there = await this.deps.find(before.message_id, before.bucket_id);
        if (there) return await this.done(db, before, replyFor(there));
      }
      return await open((writing) =>
        this.write(db, asked, before, request_key, writing),
      );
    } finally {
      for (const name of held) this.underWay.delete(name);
    }
  }

  /**
   * The same thing without a key, begun a short while ago and never known to
   * be there. Its sender was told to send it again, and here it is.
   */
  private async leftBehind(
    db: Db,
    { writer, fingerprint }: Asked,
  ): Promise<WriteRequestRow | undefined> {
    const since = new Date(this.deps.now() - SAME_AGAIN_MS).toISOString();
    const rows = await keylessLike(db, { writer, fingerprint }, since);
    return rows.find(
      (row) => !this.underWay.has(`${row.writer}\n${row.request_key}`),
    );
  }

  private async write(
    db: Db,
    { writer, fingerprint, replyFor }: Asked,
    before: WriteRequestRow | undefined,
    request_key: string,
    writing: Writing,
  ): Promise<WebhookReply> {
    const row: WriteRequestRow = before ?? {
      writer,
      request_key,
      fingerprint,
      message_id: generateId(),
      bucket_id: null,
      counts_for: writing.countsFor,
      state: "WRITING",
      reply_sealed: null,
      at: new Date(this.deps.now()).toISOString(),
    };
    if (!before || before.counts_for !== writing.countsFor) {
      const why = await this.noted(db, row, writing, before !== undefined);
      if (why) return why;
    }
    const message = {
      ...writing.message,
      id: row.message_id,
      mayBeThere: before !== undefined,
    };
    try {
      const into: Into = {
        bucketId: row.bucket_id,
        note: (bucketId) => noteBucket(db, row, bucketId),
      };
      await within(WRITING_MS, writing.post(message, into));
    } catch (error) {
      if (isThere(error, row.message_id)) {
        return this.done(db, row, replyFor(message));
      }
      this.deps.warn(`couldn't store a message: ${reasonOf(error)}`);
      // An earlier try may have written it, whatever this one says.
      const isGone =
        !before && surelyFailed(error) && (await this.undone(db, row, writing));
      const why = isGone ? NOT_STORED : IN_DOUBT;
      return json(503, { message: why }, comeBack());
    }
    return this.done(db, row, replyFor(message));
  }

  /**
   * Notes a request, or one from before that has no place any more, and what
   * belongs to it: all of it or nothing.
   */
  private async noted(
    db: Db,
    row: WriteRequestRow,
    { together, countsFor }: Writing,
    isBack: boolean,
  ): Promise<WebhookReply | null> {
    const inOne = async (trx: Transaction<OutgoingDB>) => {
      const isMine = isBack
        ? countsFor !== null && (await takePlace(trx, row, countsFor))
        : await addRequest(trx, row);
      // Only another server on the same database can have been faster.
      if (!isMine) return stillWriting();
      const why = await together?.(trx, row.message_id);
      if (why) throw new Refused(why);
      return null;
    };
    try {
      return await db.transaction().execute(inOne);
    } catch (error) {
      if (error instanceof Refused) return error.reply;
      throw error;
    }
  }

  /**
   * Gives back the places of those that aren't there. Their requests stay,
   * with the ids of their messages: whoever asks again takes a place again,
   * and nothing comes twice. True when some may still be on their way.
   */
  async freePlaces(
    of: { writer: string; counts_for: string },
    giveBack: (db: Db) => Promise<void>,
  ): Promise<boolean> {
    const db = await this.deps.db();
    let mayBeSoon = false;
    for (const row of await placesInDoubt(db, of)) {
      if (this.underWay.has(`${row.writer}\n${row.request_key}`)) continue;
      if (this.deps.now() < Date.parse(row.at) + WRITING_MS) mayBeSoon = true;
      else if (!(await this.deps.find(row.message_id, row.bucket_id))) {
        await db.transaction().execute(async (trx) => {
          if (await leavePlace(trx, row)) await giveBack(trx);
        });
      }
    }
    return mayBeSoon;
  }

  /** False when that failed too: then the request stays, and is a doubt. */
  private async undone(
    db: Db,
    row: WriteRequestRow,
    { apart }: Writing,
  ): Promise<boolean> {
    try {
      await db.transaction().execute(async (trx) => {
        await removeRequest(trx, row);
        await apart?.(trx, row.message_id);
      });
      return true;
    } catch (error) {
      this.deps.warn(`couldn't take a request back: ${reasonOf(error)}`);
      return false;
    }
  }

  /** The message is there, whatever becomes of the note that says so. */
  private async done(
    db: Db,
    row: WriteRequestRow,
    reply: WebhookReply,
  ): Promise<WebhookReply> {
    try {
      // Nobody can ask for one without a key again. But where it was written
      // to is noted here, for an edit before the index has it.
      const isKeyless = row.request_key.startsWith(KEYLESS);
      await finishRequest(db, row, isKeyless ? null : this.sealed(row, reply));
    } catch (error) {
      this.deps.warn(`couldn't note a stored message: ${reasonOf(error)}`);
    }
    return reply;
  }

  private sealed(row: WriteRequestRow, reply: WebhookReply): string | null {
    const box = this.deps.box();
    return box && box.seal(JSON.stringify(reply), forReply(row.message_id));
  }

  private async replyOf(
    { message_id, bucket_id, reply_sealed }: WriteRequestRow,
    replyFor: Asked["replyFor"],
  ): Promise<WebhookReply> {
    try {
      const text =
        reply_sealed &&
        this.deps.box()?.open(reply_sealed, forReply(message_id));
      if (text) return JSON.parse(text) as WebhookReply;
    } catch {
      // Sealed with a key that this server had before. It was stored then.
    }
    const there = await this.deps.find(message_id, bucket_id);
    return there ? replyFor(there) : { status: 200, body: "ok" };
  }
}
