/**
 * Webhooks: an address of this Switchboard through which a service writes
 * into one channel of a chat.
 *
 * Whoever has the address can write there, and nobody signs in for it, so
 * everything here expects the worst. Nothing throws at Switchboard, which
 * stops at the first error nobody catches. All that writes goes through one
 * short waiting line; what doesn't fit in is told to come back. A flood
 * leaves a row or two in the list of deliveries, not one for each. And
 * neither a delivery's text, nor an address, nor a secret gets into a log.
 */
import type {
  IRelationalDb,
  IWebhookEndpoints,
  IWebhookScope,
  WebhookPolicy,
  WebhookReply,
  WebhookRequest,
} from "@powerhousedao/shared/processors";
import { generateId } from "document-model";
import { GraphQLError } from "graphql";
import { createHash } from "node:crypto";
import { can, isMember, type ServerState } from "./permissions.js";
import { Pace } from "./voice.js";
import { webhookAuthor } from "./webhook-author.js";
import { type Answers, type Reading, readDelivery } from "./webhook-formats.js";
import {
  channelFor,
  checkedInput,
  type WebhookInput,
} from "./webhook-input.js";
import { asMessage } from "./webhook-mentions.js";
import {
  addWebhook,
  changeWebhook,
  deliveriesOf,
  type DeliveryRow,
  facesOf,
  forgetOldDeliveries,
  noteDelivery,
  removeWebhook,
  type Result,
  serversWithWebhooks,
  wasTaken,
  webhookById,
  type WebhookRow,
  type WebhooksDB,
  webhooksOf,
} from "./webhook-store.js";

const MAX_WEBHOOKS = 25;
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
const TIDY_MS = 60 * 60 * 1000;

export type Standing = "ON" | "PAUSED" | "MAKER_GONE" | "CHANNEL_GONE";

/** What makes a webhook another one to whoever relies on what it writes. */
export type HookChange = "ADDRESS" | "CHANNEL" | "SIGNATURE" | "OWNER";

/** A webhook, for what is to follow from its messages. */
export type HookFacts = {
  id: string;
  serverId: string;
  name: string;
  channelId: string;
  standing: Standing;
  /** One for each part that counts: another value, and it was changed. */
  seals: Record<HookChange, string>;
};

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

export type WebhookDeps = {
  db(): Promise<IRelationalDb<WebhooksDB>>;
  now(): number;
  /** A chat as it was a few seconds ago at most; null once it is deleted. */
  chat(serverId: string): Promise<ServerState | null>;
  /** Whether a chat is certainly gone, and not only out of reach. */
  isGone(serverId: string): Promise<boolean>;
  /** Whether a ban keeps someone out who may still be on the members. */
  isKeptOut(serverId: string, userId: string): Promise<boolean>;
  /** The members, with the names they had before. */
  people(
    serverId: string,
    state: ServerState,
  ): Promise<Array<{ id: string; name: string; former?: string[] }>>;
  /** Names that members had before and nobody has now. */
  formerNames(serverId: string, state: ServerState): Promise<string[]>;
  /** Whether messages can be written without anyone asking. */
  canPost(): boolean;
  /** Stores a message and tells everyone. */
  post(message: NewMessage, state: ServerState): Promise<void>;
  /**
   * Notes what is to follow from a message, before it is stored, and gives
   * what to call afterwards. Where it throws, the message isn't stored.
   */
  coming(message: NewMessage): Promise<() => Promise<void>>;
  /** Told before a webhook changes. Where it throws, nothing changes. */
  changing(webhookId: string, what: HookChange): Promise<void>;
  changed(serverId: string): void;
  lock<T>(key: string, task: () => Promise<T>): Promise<T>;
  warn(text: string): void;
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

const NOT_ON: Record<Exclude<Standing, "ON">, string> = {
  PAUSED: "This webhook is paused.",
  MAKER_GONE:
    "Whoever is responsible for this webhook is no longer an administrator of the chat. Another administrator has to take it over.",
  CHANNEL_GONE:
    "The channel of this webhook doesn't exist any more. Choose another one in its settings.",
};
export const NOT_STORED =
  "The message couldn't be stored. The service may send it again.";

const notFound = () =>
  new GraphQLError("This chat has no such webhook any more.", {
    extensions: { code: "WEBHOOK_NOT_FOUND" },
  });

export class Webhooks {
  private endpoints: IWebhookEndpoints | undefined;
  /** The same, still there while this Switchboard stops. */
  private addresses: IWebhookEndpoints | undefined;
  private readonly known = new Map<
    string,
    { at: number; row: Promise<WebhookRow | undefined> }
  >();
  private readonly line = new WaitingLine(MAX_WAITING);
  private readonly pace = new Pace(A_MINUTE, 60_000);
  private readonly arrivals = new Arrivals();
  private readonly tallies = new Map<string, Tally>();
  /** Those with something that isn't in the list yet. */
  private readonly unwritten = new Set<Tally>();
  private readonly tidying = new Set<string>();
  /** Deliveries that are being written, by the sender's own id. */
  private readonly inHand = new Map<string, Promise<Outcome>>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private tidyTimer: ReturnType<typeof setInterval> | undefined;
  private writing: Promise<void> = Promise.resolve();

  constructor(private readonly deps: WebhookDeps) {}

  /** Whether this Switchboard can take deliveries. */
  get isOn(): boolean {
    return this.endpoints !== undefined;
  }

  /** Whether it is known here what webhooks there are, also at the end. */
  get hasBegun(): boolean {
    return this.addresses !== undefined;
  }

  async start(scope: IWebhookScope): Promise<void> {
    clearInterval(this.timer);
    clearInterval(this.tidyTimer);
    this.endpoints = await scope.register({
      name: "chat-webhooks",
      policyFor: (id) => this.policyFor(id),
      onRequest: (request) => this.receive(request),
    });
    this.addresses = this.endpoints;
    this.timer = setInterval(() => void this.writeDown(), WRITE_DOWN_MS);
    this.timer.unref();
    this.tidyTimer = setInterval(() => void this.tidy(), TIDY_MS);
    this.tidyTimer.unref();
  }

  /** What is noted and not written yet is written now. */
  stop(): Promise<void> {
    clearInterval(this.timer);
    clearInterval(this.tidyTimer);
    this.endpoints = undefined;
    return this.writeDown();
  }

  // ── the settings ────────────────────────────────────────────────────────

  async list(serverId: string, state: ServerState) {
    this.assertOn();
    const rows = await webhooksOf(await this.deps.db(), serverId);
    return Promise.all(rows.map((row) => this.shown(row, state)));
  }

  async save(
    serverId: string,
    state: ServerState,
    actor: string,
    webhookId: string | null,
    input: WebhookInput,
  ) {
    this.assertOn();
    const former = await this.deps.formerNames(serverId, state);
    const id = await this.changing(serverId, async (db) => {
      if (webhookId !== null) {
        const before = await this.own(db, serverId, webhookId);
        const after = checkedInput(input, state, former, before);
        if (after.channel_id !== before.channel_id) {
          await this.deps.changing(before.id, "CHANNEL");
        }
        if (signatureOf(after) !== signatureOf(before)) {
          await this.deps.changing(before.id, "SIGNATURE");
        }
        await changeWebhook(db, before.id, after);
        return before.id;
      }
      const checked = checkedInput(input, state, former);
      if ((await webhooksOf(db, serverId)).length >= MAX_WEBHOOKS) {
        throw new GraphQLError(
          `A chat has at most ${MAX_WEBHOOKS} webhooks. Delete one first.`,
          { extensions: { code: "TOO_MANY_WEBHOOKS" } },
        );
      }
      const id = generateId();
      await addWebhook(db, {
        id,
        server_id: serverId,
        ...checked,
        paused: false,
        ...madeBy(state, actor),
        created_at: this.at(),
        last_at: null,
        last_result: null,
      });
      return id;
    });
    return this.show(serverId, id, state);
  }

  async pause(
    serverId: string,
    state: ServerState,
    actor: string,
    webhookId: string,
    paused: boolean,
  ) {
    this.assertOn();
    await this.changing(serverId, async (db) => {
      const { id, made_by } = await this.own(db, serverId, webhookId);
      if (!paused && made_by !== actor) await this.deps.changing(id, "OWNER");
      // Whoever has it write again answers for it from now on.
      await changeWebhook(
        db,
        id,
        paused ? { paused } : { paused, ...madeBy(state, actor) },
      );
    });
    return this.show(serverId, webhookId, state);
  }

  /** Gives it a new address. The old one is dead at once. */
  async renew(serverId: string, state: ServerState, webhookId: string) {
    const endpoints = this.assertOn();
    await this.changing(serverId, async (db) => {
      const { id } = await this.own(db, serverId, webhookId);
      await this.deps.changing(id, "ADDRESS");
      await endpoints.revoke(id);
      await endpoints.endpointFor(id);
    });
    return this.show(serverId, webhookId, state);
  }

  async remove(serverId: string, webhookId: string): Promise<void> {
    this.assertOn();
    await this.changing(serverId, async (db) => {
      const { id } = await this.own(db, serverId, webhookId);
      await this.drop(db, id);
    });
  }

  async deliveries(serverId: string, webhookId: string) {
    this.assertOn();
    const db = await this.deps.db();
    const { id } = await this.own(db, serverId, webhookId);
    await this.writeDown();
    return (await deliveriesOf(db, id, this.deps.now())).map(shownDelivery);
  }

  /** What members see at the messages of a chat's webhooks. */
  async faces(serverId: string) {
    const rows = await facesOf(await this.deps.db(), serverId);
    return rows.map(({ id, name, color, picture }) => ({
      id: webhookAuthor(id),
      name,
      color,
      picture,
    }));
  }

  /** A webhook as it is this moment, or null once it is deleted. */
  async facts(webhookId: string): Promise<HookFacts | null> {
    const { addresses } = this;
    if (!addresses) throw new Error("webhooks haven't started");
    const row = await webhookById(await this.deps.db(), webhookId);
    const state = row && (await this.deps.chat(row.server_id));
    if (!row || !state) return null;
    return {
      id: row.id,
      serverId: row.server_id,
      name: row.name,
      channelId: row.channel_id,
      standing: await this.standing(row, state),
      seals: {
        ADDRESS: sealOf((await addresses.endpointFor(row.id)).token),
        CHANNEL: sealOf(row.channel_id),
        SIGNATURE: sealOf(signatureOf(row)),
        OWNER: sealOf(row.made_by),
      },
    };
  }

  /** Writes a message to try it out, by the same way as a real one. */
  async test(serverId: string, webhookId: string) {
    this.assertOn();
    const hook = await this.own(await this.deps.db(), serverId, webhookId);
    const text = "This is a test. The webhook can write into this channel.";
    const { row } = await this.take(
      hook,
      { is: "message", kind: "Test", text, answers: "OK" },
      { bytes: Buffer.byteLength(text), key: null, wait: false, isTest: true },
    );
    return shownDelivery(row);
  }

  private assertOn(): IWebhookEndpoints {
    if (this.endpoints) return this.endpoints;
    throw new GraphQLError("This Switchboard can't take webhooks.", {
      extensions: { code: "WEBHOOKS_OFF" },
    });
  }

  /** One change at a time in each chat, known to everyone at once. */
  private async changing<T>(
    serverId: string,
    change: (db: IRelationalDb<WebhooksDB>) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.deps.lock(`webhooks:${serverId}`, async () =>
        change(await this.deps.db()),
      );
    } finally {
      this.known.clear();
      this.deps.changed(serverId);
    }
  }

  /** A webhook of this chat. Another chat's is as unknown as a made-up one. */
  private async own(
    db: IRelationalDb<WebhooksDB>,
    serverId: string,
    webhookId: string,
  ): Promise<WebhookRow> {
    const row = await webhookById(db, webhookId);
    if (row?.server_id !== serverId) throw notFound();
    return row;
  }

  private async drop(db: IRelationalDb<WebhooksDB>, id: string) {
    // The address first: whatever fails after that, nothing comes in any more.
    await this.endpoints?.revoke(id);
    this.arrivals.forget(id);
    for (const [key, tally] of this.tallies) {
      if (tally.row.webhook_id !== id) continue;
      this.tallies.delete(key);
      this.unwritten.delete(tally);
    }
    await removeWebhook(db, id);
  }

  private async show(serverId: string, id: string, state: ServerState) {
    return this.shown(
      await this.own(await this.deps.db(), serverId, id),
      state,
    );
  }

  private async shown(row: WebhookRow, state: ServerState) {
    const { url } = await this.assertOn().endpointFor(row.id);
    const maker = state.members.find((m) => m.id === row.made_by);
    return {
      id: row.id,
      name: row.name,
      color: row.color,
      picture: row.picture,
      channelId: row.channel_id,
      url: reachable(url),
      signature: row.signature,
      signatureHeader: row.signature_header,
      hasSecret: row.secret !== null,
      mentions: row.mentions,
      standing: await this.standing(row, state),
      madeBy: row.made_by,
      madeByName: maker?.name ?? row.made_by_name,
      createdAt: row.created_at,
      lastAt: row.last_at,
      lastResult: row.last_result,
    };
  }

  /** Whether it writes, and if not, why. */
  private async standing(
    row: WebhookRow,
    state: ServerState,
  ): Promise<Standing> {
    if (row.paused) return "PAUSED";
    if (
      !isMember(state, row.made_by) ||
      !can(state, row.made_by, "ADMINISTRATOR") ||
      (await this.deps.isKeptOut(row.server_id, row.made_by))
    ) {
      return "MAKER_GONE";
    }
    return channelFor(state, row.channel_id) ? "ON" : "CHANNEL_GONE";
  }

  // ── deliveries ──────────────────────────────────────────────────────────

  private at(): string {
    return new Date(this.deps.now()).toISOString();
  }

  /** A webhook's row, read once in a moment however many deliveries come. */
  private row(id: string): Promise<WebhookRow | undefined> {
    const now = this.deps.now();
    const known = this.known.get(id);
    if (known && now - known.at < KNOWN_MS) return known.row;
    const row = this.deps.db().then((db) => webhookById(db, id));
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
      void this.tidyAfter(hook.server_id);
      return undefined;
    }
    this.arrivals.expect(id, this.deps.now());
    return { maxBodyBytes: MAX_TAKEN_IN, verify: verification(hook) };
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
    hook: WebhookRow,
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

  private async take(
    hook: WebhookRow,
    reading: Reading,
    coming: Coming,
  ): Promise<Outcome> {
    const { bytes, key } = coming;
    const { kind } = reading;
    const why = await this.whyNot(hook);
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
    if (first || (await wasTaken(await this.deps.db(), hook.id, key))) {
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
    hook: WebhookRow,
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
        `This webhook takes ${A_MINUTE} messages a minute, and more came.`,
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
    { kind, text, answers }: Reading & { is: "message" },
    { bytes, key, wait, isTest }: Coming,
  ): Promise<Outcome> {
    // As it is by now: it may have been paused while this waited.
    const hook = await this.row(id);
    const state = hook && (await this.deps.chat(hook.server_id));
    const why = hook ? await this.whyNot(hook) : "This webhook was deleted.";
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
      id: key === null ? generateId() : messageIdFor(id, key),
      serverId: hook.server_id,
      channelId: hook.channel_id,
      channelName: channelFor(state, hook.channel_id)?.name ?? "channel",
      authorId: webhookAuthor(id),
      authorName: hook.name,
      authorColor: hook.color,
      content: asMessage(
        text,
        hook.mentions ? [] : await this.deps.people(hook.server_id, state),
        hook.mentions,
      ),
      mayBeThere: key !== null,
    };
    const isStored = isTest ? null : await this.deps.coming(message);
    await within(WRITING_MS, this.deps.post(message, state));
    await isStored?.();
    const row: DeliveryRow = {
      ...this.newRow(id, "TAKEN", kind, bytes, null),
      message_id: message.id,
      delivery_key: key,
    };
    try {
      await noteDelivery(await this.deps.db(), row);
    } catch (error) {
      // It is in the chat all the same.
      this.deps.warn(`couldn't note a webhook's delivery: ${reasonOf(error)}`);
    }
    return { row, reply: taken(answers, wait, id, message, row.at) };
  }

  private async whyNot(hook: WebhookRow): Promise<string | null> {
    const state = await this.deps.chat(hook.server_id);
    if (!state) return "This chat was deleted.";
    const standing = await this.standing(hook, state);
    return standing === "ON" ? null : NOT_ON[standing];
  }

  // ── what is told of them ────────────────────────────────────────────────

  private refuse(
    hook: WebhookRow,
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
    hook: WebhookRow,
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
    hook: WebhookRow,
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
          const db = await this.deps.db();
          for (const { row } of open) await noteDelivery(db, row);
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
      const reason = verification(hook)
        ? "The signature is missing or wrong. Check that both sides have the same secret. (A delivery of more than 1 MB is refused here too.)"
        : "The delivery is larger than 1 MB, or broke off on its way.";
      this.tally(id, "REFUSED", null, 0, reason, count);
    } catch (error) {
      this.deps.warn(`couldn't note refused deliveries: ${reasonOf(error)}`);
    }
  }

  // ── cleaning up ─────────────────────────────────────────────────────────

  /** Forgets old deliveries, and the webhooks of chats that are gone. */
  async tidy(): Promise<void> {
    try {
      const db = await this.deps.db();
      await forgetOldDeliveries(db, this.deps.now());
      for (const id of await serversWithWebhooks(db)) await this.tidyAfter(id);
    } catch (error) {
      this.deps.warn(`couldn't tidy up webhooks: ${reasonOf(error)}`);
    }
  }

  private async tidyAfter(serverId: string): Promise<void> {
    // A flood to such an address asks only once.
    if (!this.isOn || this.tidying.has(serverId)) return;
    this.tidying.add(serverId);
    try {
      if (!(await this.deps.isGone(serverId))) return;
      await this.changing(serverId, async (db) => {
        for (const { id } of await webhooksOf(db, serverId)) {
          await this.drop(db, id);
        }
      });
    } catch (error) {
      this.deps.warn(
        `couldn't take away a deleted chat's webhooks: ${reasonOf(error)}`,
      );
    } finally {
      this.tidying.delete(serverId);
    }
  }
}

/** Only the first line, which is about documents and never about a text. */
export const reasonOf = (error: unknown) =>
  (error instanceof Error ? error.message : String(error))
    .split("\n")[0]
    .slice(0, 200);

const madeBy = (state: ServerState, actor: string) => ({
  made_by: actor,
  made_by_name: state.members.find((m) => m.id === actor)?.name ?? "",
});

type Signed = Pick<WebhookRow, "signature" | "signature_header" | "secret">;
const signatureOf = (row: Signed) =>
  JSON.stringify([row.signature, row.signature_header, row.secret]);
const sealOf = (text: string) =>
  createHash("sha256").update(text).digest("hex").slice(0, 40);

/** How Switchboard checks a webhook's signature. */
function verification(hook: WebhookRow): WebhookPolicy["verify"] {
  const secret = hook.secret ?? undefined;
  const header = hook.signature_header ?? undefined;
  switch (hook.signature) {
    case "NONE":
      return undefined;
    case "GITHUB":
      return { scheme: "hmac-prefixed", secret };
    case "STRIPE":
      return { scheme: "hmac-timestamped", secret };
    case "HMAC":
      return { scheme: "hmac", secret, header };
    default:
      // Whatever it is, it is no reason to let everything in.
      return { scheme: "token", secret, header };
  }
}

/**
 * The address to copy. Switchboard gives one of localhost when nobody told it
 * its own. Only the path is right then, and the app knows the rest.
 */
function reachable(url: string): string {
  if (!URL.canParse(url)) return url;
  const { hostname, pathname } = new URL(url);
  return hostname === "localhost" ? pathname : url;
}

const messageIdFor = (webhookId: string, key: string) =>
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

const shownDelivery = (row: DeliveryRow) => ({
  id: row.id,
  at: row.at,
  result: row.result,
  reason: row.reason,
  kind: row.kind,
  bytes: row.bytes,
  count: row.count,
  messageId: row.message_id,
});
