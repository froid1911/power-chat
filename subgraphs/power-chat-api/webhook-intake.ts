/**
 * What comes in at an address of this Switchboard, whoever has given it out:
 * a webhook of a channel, or a bot that has an address of its own. It is read,
 * becomes a message, and the list says what became of it.
 *
 * Whoever has the address can write there, and nobody signs in for it, so
 * everything here expects the worst. Nothing throws at Switchboard, which
 * stops at the first error nobody catches. All that writes goes through one
 * short waiting line; what doesn't fit in is told to come back. A flood
 * leaves a row or two in the list of deliveries, not one for each. And
 * neither a delivery's text, nor an address, nor a secret gets into a log.
 */
import type {
  IWebhookEndpoints,
  IWebhookScope,
  WebhookPolicy,
  WebhookReply,
  WebhookRequest,
} from "@powerhousedao/shared/processors";
import { generateId } from "document-model";
import { createHash } from "node:crypto";
import type { ServerState } from "./permissions.js";
import { Pace } from "./voice.js";
import { type Answers, type Reading, readDelivery } from "./webhook-formats.js";
import { channelFor } from "./webhook-input.js";
import { asMessage } from "./webhook-mentions.js";
import type { DeliveryRow, Result } from "./delivery-list.js";

export const MAX_BYTES = 256 * 1024;
/**
 * What Switchboard takes in at all. Larger than our own limit, so that a
 * delivery between the two is refused here and shows up in the list.
 */
export const MAX_TAKEN_IN = 1024 * 1024;
/** So many wait to be written, in all chats together. */
const MAX_WAITING = 20;
const A_MINUTE = 60;
const RETRY_AFTER_SECONDS = 10;
/** Longer than this nobody waits for the documents to take a message. */
export const WRITING_MS = 30_000;
/** How long a webhook's settings are believed, unless they change here. */
const KNOWN_MS = 2_000;
/** Refusals alike within this time are one row. */
const ALIKE_MS = 60_000;
/** Different ones of one webhook in that time. More are made up. */
const MAX_DIFFERENT = 20;
const WRITE_DOWN_MS = 1_000;
/** After this long, a delivery that didn't get here was refused before. */
const REFUSED_BEFORE_MS = 10_000;
export type NewMessage = {
  id: string;
  serverId: string;
  channelId: string;
  channelName: string;
  authorId: string;
  authorName: string;
  authorColor: string | null;
  content: string;
  /** Whether it may have been stored before, by the same id. */
  mayBeThere: boolean;
};

/** One after another, and only so many at a time. */
export class WaitingLine {
  private inside = 0;
  private last: Promise<unknown> = Promise.resolve();
  constructor(private readonly most: number) {}

  get isFull(): boolean {
    return this.inside >= this.most;
  }

  get isEmpty(): boolean {
    return this.inside === 0;
  }

  join<T>(task: () => Promise<T>): Promise<T> {
    this.inside++;
    const run = this.last.then(task).finally(() => this.inside--);
    this.last = run.catch(() => undefined);
    return run;
  }
}

/**
 * Notices deliveries that Switchboard refuses itself: it asks for a webhook's
 * settings, and then the delivery never comes.
 */
export class Arrivals {
  private readonly expected = new Map<string, number[]>();

  expect(id: string, now: number): void {
    const times = this.expected.get(id) ?? [];
    this.expected.set(id, times);
    times.push(now);
  }

  came(id: string): void {
    // The one that is waited for longest: it only matters how many stay.
    this.expected.get(id)?.shift();
  }

  /** How many of each webhook didn't come, each told once. */
  missing(now: number): Array<{ id: string; count: number }> {
    const found: Array<{ id: string; count: number }> = [];
    for (const [id, times] of this.expected) {
      const count = times.filter((at) => now - at >= REFUSED_BEFORE_MS).length;
      if (count > 0) found.push({ id, count });
      times.splice(0, count);
      if (times.length === 0) this.expected.delete(id);
    }
    return found;
  }

  forget(id: string): void {
    this.expected.delete(id);
  }

  get isEmpty(): boolean {
    return this.expected.size === 0;
  }
}

type Tally = { row: DeliveryRow; since: number };
/** What became of a delivery, and what its sender is told. */
type Outcome = { row: DeliveryRow; reply: WebhookReply };
type Coming = {
  bytes: number;
  /** The sender's own id of it. */
  key: string | null;
  /** Whether the sender asked to get the message back, as Discord gives it. */
  wait: boolean;
  /** Written by an administrator to try it out: nothing follows from it. */
  isTest: boolean;
};

export const json = (
  status: number,
  body: unknown,
  headers = {},
): WebhookReply => ({
  status,
  body: JSON.stringify(body),
  contentType: "application/json",
  headers,
});
export const comeBack = () => ({ "retry-after": String(RETRY_AFTER_SECONDS) });
/** As Discord says it, which services know. */
export const tooMany = (message: string) =>
  json(
    429,
    { message, retry_after: RETRY_AFTER_SECONDS, global: false },
    comeBack(),
  );

export const NOT_STORED =
  "The message couldn't be stored. The service may send it again.";

/** An address, and whose messages come of what is sent there. */
export type Hook = {
  id: string;
  server_id: string;
  channel_id: string;
  name: string;
  color: string | null;
  /** Whether an @name in its messages notifies people. */
  mentions: boolean;
};

export type IntakeDeps = {
  now(): number;
  /** A chat as it was a few seconds ago at most; null once it is deleted. */
  chat(serverId: string): Promise<ServerState | null>;
  /** The members, with the names they had before. */
  people(
    serverId: string,
    state: ServerState,
  ): Promise<Array<{ id: string; name: string; former?: string[] }>>;
  /** Whether messages can be written without anyone asking. */
  canPost(): boolean;
  /** Stores a message and tells everyone. */
  post(message: NewMessage, state: ServerState): Promise<void>;
  warn(text: string): void;
};

/**
 * Takes what comes in at addresses of one kind. What these are, who may write
 * through one right now, and where the list is kept, the kind itself says.
 */
export abstract class Intake<H extends Hook> {
  protected endpoints: IWebhookEndpoints | undefined;
  /** The same, still there while this Switchboard stops. */
  protected addresses: IWebhookEndpoints | undefined;
  private readonly known = new Map<
    string,
    { at: number; row: Promise<H | undefined> }
  >();
  private readonly line = new WaitingLine(MAX_WAITING);
  private readonly pace = new Pace(A_MINUTE, 60_000);
  private readonly arrivals = new Arrivals();
  private readonly tallies = new Map<string, Tally>();
  /** Those with something that isn't in the list yet. */
  private readonly unwritten = new Set<Tally>();
  /** Deliveries that are being written, by the sender's own id. */
  private readonly inHand = new Map<string, Promise<Outcome>>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private writing: Promise<void> = Promise.resolve();

  constructor(protected readonly deps: IntakeDeps) {}

  // ── what each kind says of its addresses ────────────────────────────────

  /** How Switchboard tells this kind of address from others. */
  protected abstract readonly family: string;
  /** What people call one. */
  protected abstract readonly noun: string;
  /** One as it is now, or undefined once it is gone. */
  protected abstract find(id: string): Promise<H | undefined>;
  protected abstract authorOf(hook: H): string;
  /** Why nothing is written through one now, or null. */
  protected abstract whyNot(
    hook: H,
    state: ServerState,
  ): Promise<string | null>;
  /** How Switchboard checks who sends; undefined for not at all. */
  protected abstract verification(hook: H): WebhookPolicy["verify"];
  /**
   * Notes what is to follow from a message, before it is stored, and gives
   * what to call afterwards. Where it throws, the message isn't stored.
   */
  protected abstract coming(
    hook: H,
    message: NewMessage,
  ): Promise<() => Promise<void>>;
  /** Puts one into the list, or changes the one that is there. */
  protected abstract note(row: DeliveryRow): Promise<void>;
  /** Whether one with this id of the sender's became a message already. */
  protected abstract wasTaken(id: string, key: string): Promise<boolean>;
  /** Something came for a chat that isn't there any more. */
  protected chatIsGone(serverId: string): void {
    void serverId;
  }

  // ── starting and stopping ───────────────────────────────────────────────

  /** Whether this Switchboard can take deliveries. */
  get isOn(): boolean {
    return this.endpoints !== undefined;
  }

  async start(scope: IWebhookScope): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.endpoints = await scope.register({
      name: this.family,
      policyFor: (id) => this.policyFor(id),
      onRequest: (request) => this.receive(request),
    });
    this.addresses = this.endpoints;
  }

  /** What is noted and not written yet is written now. */
  stop(): Promise<void> {
    this.endpoints = undefined;
    clearTimeout(this.timer);
    this.timer = undefined;
    return this.writeDown();
  }

  /** Writes down in a moment what is only counted, while there is any. */
  private writeDownSoon(): void {
    if (this.timer || !this.isOn) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.writeDown().then(() => {
        const { arrivals, tallies, unwritten } = this;
        if (!arrivals.isEmpty || tallies.size + unwritten.size > 0) {
          this.writeDownSoon();
        }
      });
    }, WRITE_DOWN_MS);
    this.timer.unref();
  }

  /** Every one is read anew: something about them changed. */
  protected forgetKnown(): void {
    this.known.clear();
  }

  /** One is gone, and what is still counted of it with it. */
  protected forgetCounted(id: string): void {
    this.arrivals.forget(id);
    for (const [key, tally] of this.tallies) {
      if (tally.row.webhook_id !== id) continue;
      this.tallies.delete(key);
      this.unwritten.delete(tally);
    }
  }

  // ── deliveries ──────────────────────────────────────────────────────────

  protected at(): string {
    return new Date(this.deps.now()).toISOString();
  }

  /** One of them, read once in a moment however many deliveries come. */
  private row(id: string): Promise<H | undefined> {
    const now = this.deps.now();
    const known = this.known.get(id);
    if (known && now - known.at < KNOWN_MS) return known.row;
    const row = this.find(id);
    const entry = { at: now, row };
    this.known.set(id, entry);
    // An address that anyone can make up isn't kept.
    const forget = () => {
      if (this.known.get(id) === entry) this.known.delete(id);
    };
    void row.then((hook) => hook ?? forget(), forget);
    return row;
  }

  /**
   * What Switchboard checks before a delivery gets here; undefined for an
   * address that leads nowhere. Size, method and repeats are left to
   * {@link receive}, so that the list of deliveries can tell of them. When
   * this throws, Switchboard answers that something went wrong, which is
   * better than taking a delivery without its signature.
   */
  async policyFor(id: string): Promise<WebhookPolicy | undefined> {
    const hook = await this.row(id);
    if (!hook) return undefined;
    if ((await this.deps.chat(hook.server_id)) === null) {
      this.chatIsGone(hook.server_id);
      return undefined;
    }
    this.arrivals.expect(id, this.deps.now());
    this.writeDownSoon();
    return { maxBodyBytes: MAX_TAKEN_IN, verify: this.verification(hook) };
  }

  /** Takes a delivery, or says why not. Never throws. */
  async receive(request: WebhookRequest): Promise<WebhookReply> {
    this.arrivals.came(request.key);
    try {
      const hook = await this.row(request.key);
      if (!hook || !this.isOn) {
        // Deleted, or this Switchboard is just stopping.
        return hook
          ? json(503, { message: NOT_STORED }, comeBack())
          : json(404, { message: "Unknown endpoint" });
      }
      return (await this.sorted(hook, request)).reply;
    } catch (error) {
      this.deps.warn(`a webhook's delivery failed: ${reasonOf(error)}`);
      return json(500, { message: NOT_STORED }, comeBack());
    }
  }

  private async sorted(
    hook: H,
    { method, raw, headers, queryParams }: WebhookRequest,
  ): Promise<Outcome> {
    const bytes = raw.byteLength;
    if (method !== "POST") {
      const reason = "A webhook is sent with POST, and this came another way.";
      return this.refuse(hook, null, bytes, reason, 405, { allow: "POST" });
    }
    if (bytes > MAX_BYTES) {
      const reason = "The delivery is larger than 256 KB.";
      return this.refuse(hook, null, bytes, reason, 413);
    }
    const event = headers["x-github-event"];
    const sent = headers["x-github-delivery"];
    return this.take(hook, await readDelivery({ raw, headers }), {
      bytes,
      key: event && sent && /^[\w-]{1,100}$/.test(sent) ? sent : null,
      wait: /^(?:true|1)$/i.test(String(queryParams.wait)),
      isTest: false,
    });
  }

  protected async take(
    hook: H,
    reading: Reading,
    coming: Coming,
  ): Promise<Outcome> {
    const { bytes, key } = coming;
    const { kind } = reading;
    const why = await this.whyNow(hook);
    if (why) return this.refuse(hook, kind, bytes, why, 403);
    if (reading.is === "refused") {
      return this.refuse(hook, kind, bytes, reading.reason, 400);
    }
    if (reading.is === "ignored") {
      return this.ignore(hook, kind, bytes, reading.reason);
    }
    if (key === null) return this.enter(hook, reading, coming);
    const known = `${hook.id}\n${key}`;
    // The same once more, while the first is still being written.
    const first = this.inHand.get(known);
    if (first) {
      const outcome = await first;
      if (outcome.row.result !== "TAKEN") return outcome;
    }
    if (first || (await this.wasTaken(hook.id, key))) {
      const reason = "This delivery came before, and is in the chat already.";
      return this.ignore(hook, kind, bytes, reason);
    }
    // Another may have come by while that was looked up.
    const other = this.inHand.get(known);
    if (other) return other;
    const outcome = this.enter(hook, reading, coming);
    this.inHand.set(known, outcome);
    try {
      return await outcome;
    } finally {
      this.inHand.delete(known);
    }
  }

  /** Has a message wait for its turn, if there is room. */
  private enter(
    hook: H,
    reading: Reading & { is: "message" },
    coming: Coming,
  ): Promise<Outcome> {
    const { bytes } = coming;
    const { kind } = reading;
    const refuse = (reason: string) =>
      Promise.resolve({
        row: this.tally(hook.id, "REFUSED", kind, bytes, reason),
        reply: tooMany(reason),
      });
    if (!this.deps.canPost())
      return Promise.resolve(this.fail(hook, kind, bytes, 503));
    if (this.line.isFull) {
      return refuse("Too many deliveries came at once. Send it again later.");
    }
    if (!this.pace.allows(hook.id, this.deps.now())) {
      return refuse(
        `This ${this.noun} takes ${A_MINUTE} messages a minute, and more came.`,
      );
    }
    return this.line.join(async () => {
      try {
        return await this.write(hook.id, reading, coming);
      } catch (error) {
        this.deps.warn(
          `couldn't store a webhook's message: ${reasonOf(error)}`,
        );
        return this.fail(hook, kind, bytes, 503);
      }
    });
  }

  private async write(
    id: string,
    { kind, text, answers, fallback }: Reading & { is: "message" },
    { bytes, key, wait, isTest }: Coming,
  ): Promise<Outcome> {
    // As it is by now: it may have been paused while this waited.
    const hook = await this.row(id);
    const state = hook && (await this.deps.chat(hook.server_id));
    const why = hook
      ? await this.whyNow(hook)
      : `This ${this.noun} was deleted.`;
    if (!hook || !state || why) {
      const gone = why ?? "This chat was deleted.";
      return {
        row: this.tally(id, "REFUSED", kind, bytes, gone),
        reply: json(403, { message: gone }),
      };
    }
    const message: NewMessage = {
      // The same delivery gets the same id. Should it come again after a
      // failure that wasn't one, the channel has its message already.
      id: this.messageIdFor(id, key),
      serverId: hook.server_id,
      channelId: hook.channel_id,
      channelName: channelFor(state, hook.channel_id)?.name ?? "channel",
      authorId: this.authorOf(hook),
      authorName: hook.name,
      authorColor: hook.color,
      content: asMessage(
        text,
        hook.mentions ? [] : await this.deps.people(hook.server_id, state),
        hook.mentions,
        fallback,
      ),
      mayBeThere: key !== null,
    };
    const isStored = isTest ? null : await this.coming(hook, message);
    await within(WRITING_MS, this.deps.post(message, state));
    await isStored?.();
    const row: DeliveryRow = {
      ...this.newRow(id, "TAKEN", kind, bytes, null),
      message_id: message.id,
      delivery_key: key,
    };
    try {
      await this.note(row);
    } catch (error) {
      // It is in the chat all the same.
      this.deps.warn(`couldn't note a webhook's delivery: ${reasonOf(error)}`);
    }
    return { row, reply: taken(answers, wait, id, message, row.at) };
  }

  private async whyNow(hook: H): Promise<string | null> {
    const state = await this.deps.chat(hook.server_id);
    return state ? this.whyNot(hook, state) : "This chat was deleted.";
  }

  // ── what is told of them ────────────────────────────────────────────────

  private refuse(
    hook: H,
    kind: string | null,
    bytes: number,
    reason: string,
    status: number,
    headers = {},
  ): Outcome {
    return {
      row: this.tally(hook.id, "REFUSED", kind, bytes, reason),
      reply: json(status, { message: reason }, headers),
    };
  }

  private ignore(
    hook: H,
    kind: string | null,
    bytes: number,
    reason: string,
  ): Outcome {
    return {
      row: this.tally(hook.id, "IGNORED", kind, bytes, reason),
      reply: { status: 200, body: reason },
    };
  }

  private fail(
    hook: H,
    kind: string | null,
    bytes: number,
    status: number,
  ): Outcome {
    return {
      row: this.tally(hook.id, "FAILED", kind, bytes, NOT_STORED),
      reply: {
        ...json(status, { message: NOT_STORED }, comeBack()),
        unprocessed: true,
      },
    };
  }

  protected messageIdFor(id: string, key: string | null): string {
    return key === null ? generateId() : messageIdOf(id, key);
  }

  private newRow(
    webhookId: string,
    result: Result,
    kind: string | null,
    bytes: number,
    reason: string | null,
  ): DeliveryRow {
    return {
      id: generateId(),
      webhook_id: webhookId,
      at: this.at(),
      result,
      reason,
      kind,
      bytes,
      count: 1,
      message_id: null,
      delivery_key: null,
    };
  }

  /** Counts one that wrote nothing. Alike ones within a minute share a row. */
  private tally(
    webhookId: string,
    result: Exclude<Result, "TAKEN">,
    kind: string | null,
    bytes: number,
    reason: string,
    count = 1,
  ): DeliveryRow {
    const now = this.deps.now();
    const alike = `${webhookId}\n${result}\n${kind}\n${reason}`;
    const known = this.tallies.get(alike);
    if (known && now - known.since < ALIKE_MS) {
      const { row } = known;
      known.row = { ...row, at: this.at(), bytes, count: row.count + count };
      this.unwritten.add(known);
      this.writeDownSoon();
      return known.row;
    }
    const others = [...this.tallies.values()].filter(
      ({ row }) => row.webhook_id === webhookId,
    );
    const rest = "Many different deliveries were left out within a minute.";
    if (others.length >= MAX_DIFFERENT && reason !== rest) {
      return this.tally(webhookId, result, null, bytes, rest, count);
    }
    const row = {
      ...this.newRow(webhookId, result, kind, bytes, reason),
      count,
    };
    const tally = { row, since: now };
    this.tallies.set(alike, tally);
    this.unwritten.add(tally);
    this.writeDownSoon();
    return row;
  }

  /** Writes the counted ones into the list, one after another. */
  async writeDown(): Promise<void> {
    const now = this.deps.now();
    await Promise.all(
      this.arrivals
        .missing(now)
        .map(({ id, count }) => this.refusedBefore(id, count)),
    );
    for (const [key, { since }] of this.tallies) {
      if (now - since >= ALIKE_MS) this.tallies.delete(key);
    }
    const open = [...this.unwritten];
    this.unwritten.clear();
    if (open.length > 0) {
      this.writing = this.writing.then(async () => {
        try {
          for (const { row } of open) await this.note(row);
        } catch (error) {
          this.deps.warn(
            `couldn't note a webhook's deliveries: ${reasonOf(error)}`,
          );
        }
      });
    }
    await this.writing;
  }

  /** Those that Switchboard refused itself, before they got here. */
  private async refusedBefore(id: string, count: number) {
    try {
      const hook = await this.row(id);
      if (!hook) return;
      const reason = this.verification(hook)
        ? "The signature is missing or wrong. Check that both sides have the same secret. (A delivery of more than 1 MB is refused here too.)"
        : "The delivery is larger than 1 MB, or broke off on its way.";
      this.tally(id, "REFUSED", null, 0, reason, count);
    } catch (error) {
      this.deps.warn(`couldn't note refused deliveries: ${reasonOf(error)}`);
    }
  }
}

/** Only the first line, which is about documents and never about a text. */
export const reasonOf = (error: unknown) =>
  (error instanceof Error ? error.message : String(error))
    .split("\n")[0]
    .slice(0, 200);

/**
 * The address to copy. Switchboard gives one of localhost when nobody told it
 * its own. Only the path is right then, and the app knows the rest.
 */
export function reachable(url: string): string {
  if (!URL.canParse(url)) return url;
  const { hostname, pathname } = new URL(url);
  return hostname === "localhost" ? pathname : url;
}

/** The same for the same delivery of a sender that gives each one an id. */
export const messageIdOf = (webhookId: string, key: string) =>
  `wh-${createHash("sha256").update(`${webhookId}\n${key}`).digest("hex").slice(0, 32)}`;

export function taken(
  answers: Answers,
  wait: boolean,
  webhookId: string,
  message: NewMessage,
  timestamp: string,
): WebhookReply {
  if (answers === "OK") return { status: 200, body: "ok" };
  if (!wait) return { status: 204 };
  return json(200, {
    id: message.id,
    type: 0,
    channel_id: message.channelId,
    webhook_id: webhookId,
    author: { id: webhookId, username: message.authorName, bot: true },
    content: message.content,
    timestamp,
    embeds: [],
    attachments: [],
  });
}

export async function within<T>(time: number, task: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      task,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("it took too long")), time);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export const shownDelivery = (row: DeliveryRow) => ({
  id: row.id,
  at: row.at,
  result: row.result,
  reason: row.reason,
  kind: row.kind,
  bytes: row.bytes,
  count: row.count,
  messageId: row.message_id,
});
