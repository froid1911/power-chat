/**
 * Webhooks that go out: a message that starts with a webhook's word is sent
 * to the service behind it, and what the service answers comes back as a
 * reply.
 *
 * The address leads to a machine of whoever made the webhook, so they alone
 * say what goes there and whose words do. Posting a message never waits for
 * any of this and never fails because of it. Neither an address, nor a
 * secret, nor a text of the service gets into a log, an error or the list of
 * deliveries.
 */
import type {
  IRelationalDb,
  WebhookReply,
} from "@powerhousedao/shared/processors";
import { generateId } from "document-model";
import { randomUUID } from "node:crypto";
import { isBotMember } from "./bots/author.js";
import type { Keys } from "./bots/deps.js";
import { listIn, refused } from "./bots/input.js";
import type { ReadMessage } from "./bots/message.js";
import {
  ANSWER_FOR_MS,
  type AnswerTo,
  answerToken,
  isGenuine,
  newAnswerKey,
  readToken,
} from "./outgoing-answers.js";
import {
  checkedAddress,
  checkedChannels,
  checkedPeople,
  checkedSecret,
  checkedWord,
  type OutgoingInput,
} from "./outgoing-input.js";
import {
  afterWord,
  bodyOf,
  deliver,
  type Outcome,
  type Told,
} from "./outgoing-request.js";
import {
  addDelivery,
  addOutgoing,
  addToTalk,
  changeOutgoing,
  claimDelivery,
  countAnswer,
  dueDeliveries,
  endTry,
  forgetOldOutgoing,
  type OutgoingDB,
  outgoingById,
  outgoingDeliveriesOf,
  type OutgoingDeliveryRow,
  outgoingOf,
  type OutgoingRow,
  removeOutgoing,
  serversWithOutgoing,
  talkOf,
  uncountAnswer,
} from "./outgoing-store.js";
import {
  can,
  canPostIn,
  isMember,
  type ServerState,
  visibleChannelIds,
} from "./permissions.js";
import type { Sending } from "./public-fetch.js";
import { Pace } from "./voice.js";
import { isWebhookAuthor, webhookAuthor } from "./webhook-author.js";
import { readDelivery } from "./webhook-formats.js";
import {
  channelFor,
  checkedColor,
  checkedName,
  checkedPicture,
} from "./webhook-input.js";
import { asMessage } from "./webhook-mentions.js";
import {
  comeBack,
  json,
  MAX_BYTES,
  type NewMessage,
  NOT_STORED,
  reasonOf,
  type Standing,
  taken,
  tooMany,
  WaitingLine,
  type WebhookDeps,
  within,
  WRITING_MS,
} from "./webhooks.js";

/** The reaction that says a service took the message. */
export const TOOK = "📨";

const MAX_OUTGOING = 10;
const A_MINUTE = 60_000;
const FOR_ALL = 30;
const FOR_ONE = 10;
const ANSWERS_A_MINUTE = 60;
const MAX_WAITING = 20;
/** Answers to one message. */
export const MAX_ANSWERS = 30;
/** After the first, second and third try. */
const AGAIN_AFTER_MS = [20_000, 2 * A_MINUTE, 10 * A_MINUTE];
/** Later than this after the message, nothing goes out any more. */
const TOO_LATE_MS = 15 * A_MINUTE;
/** A try that takes longer was cut off, and is made again. */
const TRY_ENDS_MS = 60_000;
const LOOK_EVERY_MS = 5_000;
/** So many are looked at each time. */
const AT_ONCE = 20;
const TIDY_MS = 60 * 60_000;
/** For what is on its way when the server stops. */
const LAST_WAIT_MS = 3_000;

export const OUTGOING_NEEDS_KEY =
  "This server can't keep addresses and secrets safely yet. Whoever runs it has to set PH_WORKFLOWS_SECRETS_MASTER_KEY.";

const NOT_ON: Record<Exclude<Standing, "ON">, string> = {
  PAUSED: "This webhook is paused.",
  MAKER_GONE:
    "Whoever made this webhook is no longer an administrator of the chat.",
  CHANNEL_GONE: "This webhook has no such channel any more.",
};

export type OutgoingDeps = Pick<
  WebhookDeps,
  | "now"
  | "isGone"
  | "people"
  | "formerNames"
  | "canPost"
  | "changed"
  | "lock"
  | "warn"
> & {
  db(): Promise<IRelationalDb<OutgoingDB>>;
  /** A chat as it is right now; null once it is deleted. */
  chat(serverId: string): Promise<ServerState | null>;
  /** Whether someone can't use a chat, whatever its members say. */
  isShutOut(serverId: string, userId: string): Promise<boolean>;
  find(messageId: string): Promise<ReadMessage | undefined>;
  /** Stores a reply and tells everyone, unless its id is there already. */
  post(message: NewMessage & { replyToId: string }): Promise<void>;
  react(messageId: string, emoji: string, memberId: string): Promise<void>;
  /** Whether this Switchboard knows who is writing. */
  provesPeople(): boolean;
  /** Where services answer, without the token; null when nobody knows. */
  answersAt(): string | null;
  /** A message's address in the app; null when nobody knows. */
  linkTo(message: ReadMessage): Promise<string | null>;
  named: Sending["named"];
  /** Looks names up; tests put another in its place. */
  lookUp?: Sending["find"];
};

/** Who changes something, and whether their sign-in says so. */
export type OutgoingBy = {
  serverId: string;
  state: ServerState;
  actor: string;
  proved: boolean;
};

export type AnswerRequest = {
  raw: Buffer;
  headers: Record<string, string>;
  wait: boolean;
};

const notFound = () =>
  refused("This chat has no such webhook any more.", "WEBHOOK_NOT_FOUND");
const given = <T>(value: T | null | undefined): value is T =>
  value !== undefined && value !== null;
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

/** What seals and what opens belongs to one webhook, and to one use of it. */
const forAddress = (id: string) => `outgoing:${id}:address`;
const forSecret = (id: string) => `outgoing:${id}:secret`;
const forAnswers = (id: string) => `outgoing:${id}:answers`;
const forBody = (id: string) => `outgoing-delivery:${id}`;

export class Outgoing {
  private box: Keys | null = null;
  private started = false;
  /** Whether the table couldn't be read the last time. */
  private isLost = false;
  private readonly all = new Pace(FOR_ALL, A_MINUTE);
  private readonly each = new Pace(FOR_ONE, A_MINUTE);
  private readonly told = new Pace(1, A_MINUTE);
  private readonly answered = new Pace(ANSWERS_A_MINUTE, A_MINUTE);
  private readonly line = new WaitingLine(MAX_WAITING);
  private readonly underWay = new Set<Promise<void>>();
  private lookTimer: ReturnType<typeof setInterval> | undefined;
  private tidyTimer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly deps: OutgoingDeps) {}

  /** Whether messages can go out here. */
  get isOn(): boolean {
    return this.started && this.box !== null;
  }

  start(box: Keys | null): void {
    clearInterval(this.lookTimer);
    clearInterval(this.tidyTimer);
    this.box = box;
    this.started = true;
    if (!box) return;
    this.lookTimer = setInterval(() => void this.sendDue(), LOOK_EVERY_MS);
    this.lookTimer.unref();
    this.tidyTimer = setInterval(() => void this.tidy(), TIDY_MS);
    this.tidyTimer.unref();
  }

  /** What waits is in the table, and goes on after the next start. */
  async stop(): Promise<void> {
    clearInterval(this.lookTimer);
    clearInterval(this.tidyTimer);
    this.started = false;
    await within(LAST_WAIT_MS, this.settled()).catch(() => undefined);
  }

  /** When nothing is under way any more. */
  async settled(): Promise<void> {
    while (this.underWay.size > 0) await Promise.all(this.underWay);
  }

  // ── the settings ────────────────────────────────────────────────────────

  async list({ serverId, state, actor }: OutgoingBy) {
    const rows = await outgoingOf(await this.deps.db(), serverId);
    return {
      webhooks: await Promise.all(
        rows.map((row) => this.shown(row, state, actor)),
      ),
      available: this.isOn,
      whyNot: this.isOn ? null : OUTGOING_NEEDS_KEY,
      provesPeople: this.deps.provesPeople(),
      hasPublicAddress: this.deps.answersAt() !== null,
    };
  }

  async create(by: OutgoingBy, input: OutgoingInput) {
    const box = this.assertOn();
    this.assertSignedIn(by);
    const { serverId, state, actor } = by;
    const { name, word, channelIds, address } = input;
    if (!given(name)) throw refused("Give it a name.", "INVALID_NAME");
    if (!given(word)) throw refused("Give it a word.", "INVALID_WORD");
    if (!given(address)) {
      throw refused("Paste the address of the service.", "INVALID_ADDRESS");
    }
    const id = generateId();
    // Before the lock: a name server may take its time.
    const reached = await checkedAddress(
      address,
      this.deps.named,
      this.deps.lookUp,
    );
    const secret = checkedSecret(input.secret ?? "");
    const who = input.who ?? "OWNER";
    this.assertCanProve(who);
    await this.changing(serverId, async (db) => {
      const others = await outgoingOf(db, serverId);
      if (others.length >= MAX_OUTGOING) {
        throw refused(
          `A chat has at most ${MAX_OUTGOING} webhooks that go out. Delete one first.`,
          "TOO_MANY_WEBHOOKS",
        );
      }
      await addOutgoing(db, {
        id,
        server_id: serverId,
        name: await this.checkedName(name, by),
        color: checkedColor(input.color),
        picture: checkedPicture(input.picture),
        word: await this.checkedWord(word, by, others),
        channel_ids: JSON.stringify(
          checkedChannels(channelIds ?? [], state, actor),
        ),
        address_sealed: box.seal(reached.address, forAddress(id)),
        host: reached.host,
        secret_sealed: secret && box.seal(secret, forSecret(id)),
        answers_sealed: box.seal(newAnswerKey(), forAnswers(id)),
        who,
        people: JSON.stringify(checkedPeople(input.people ?? [], state, [])),
        answers: input.answers ?? true,
        paused: input.paused ?? false,
        made_by: actor,
        made_by_name: state.members.find((m) => m.id === actor)?.name ?? "",
        created_at: this.at(),
        last_at: null,
        last_result: null,
      });
    });
    return this.show(by, id);
  }

  /**
   * Only the owner changes what it does. The others can pause it, and choose
   * its picture, which leads nowhere.
   */
  async update(by: OutgoingBy, webhookId: string, input: OutgoingInput) {
    const { serverId, state, actor } = by;
    const row = await this.own(await this.deps.db(), serverId, webhookId);
    const { paused, picture, ...rest } = input;
    const face = picture !== undefined && { picture: checkedPicture(picture) };
    if (row.made_by !== actor) {
      if (Object.values(rest).some(given) || paused === false) {
        throw refused(
          "Only whoever made this webhook can change it. You can give it a picture, pause it or delete it.",
          "NOT_YOURS",
        );
      }
    } else if (paused !== true || Object.values(rest).some(given)) {
      this.assertSignedIn(by);
    }
    const { address, secret, who } = input;
    const reached = given(address)
      ? await checkedAddress(address, this.deps.named, this.deps.lookUp)
      : null;
    if (given(who)) this.assertCanProve(who);
    await this.changing(serverId, async (db) => {
      const before = await this.own(db, serverId, webhookId);
      if (before.made_by !== actor) {
        if (paused || face) {
          await changeOutgoing(db, webhookId, {
            ...face,
            ...(paused && { paused }),
          });
        }
        return;
      }
      const others = (await outgoingOf(db, serverId)).filter(
        ({ id }) => id !== webhookId,
      );
      const { name, word, color, channelIds, people } = input;
      const newSecret = given(secret) ? checkedSecret(secret) : undefined;
      await changeOutgoing(db, webhookId, {
        ...(given(name) && { name: await this.checkedName(name, by) }),
        ...(given(word) && { word: await this.checkedWord(word, by, others) }),
        ...(color !== undefined && { color: checkedColor(color) }),
        ...face,
        ...(given(channelIds) && {
          channel_ids: JSON.stringify(
            checkedChannels(channelIds, state, actor),
          ),
        }),
        ...(reached && {
          address_sealed: this.assertOn().seal(
            reached.address,
            forAddress(webhookId),
          ),
          host: reached.host,
        }),
        ...(newSecret !== undefined && {
          secret_sealed:
            newSecret && this.assertOn().seal(newSecret, forSecret(webhookId)),
        }),
        ...(given(who) && { who }),
        ...(given(people) && {
          people: JSON.stringify(
            checkedPeople(people, state, listIn(before.people)),
          ),
        }),
        ...(given(input.answers) && { answers: input.answers }),
        ...(given(paused) && { paused }),
      });
    });
    return this.show(by, webhookId);
  }

  async remove(serverId: string, webhookId: string): Promise<void> {
    await this.changing(serverId, async (db) => {
      const { id } = await this.own(db, serverId, webhookId);
      await removeOutgoing(db, id);
    });
  }

  async deliveries(serverId: string, webhookId: string) {
    const db = await this.deps.db();
    const { id } = await this.own(db, serverId, webhookId);
    const rows = await outgoingDeliveriesOf(db, id, this.deps.now());
    return rows.map(shownDelivery);
  }

  /** What members see at the messages of a chat's outgoing webhooks. */
  async faces(serverId: string) {
    const rows = await outgoingOf(await this.deps.db(), serverId);
    return rows.map(({ id, name, color, picture }) => ({
      id: webhookAuthor(id),
      name,
      color,
      picture,
    }));
  }

  /** Who listens in a channel, for someone who sees it. */
  async here(by: OutgoingBy, channelId: string) {
    if (!this.isOn) return [];
    const { serverId, state, actor, proved } = by;
    const rows = await outgoingOf(await this.deps.db(), serverId);
    const found = [];
    for (const row of rows) {
      if (!listIn(row.channel_ids).includes(channelId)) continue;
      if ((await this.standing(row, state, channelId)) !== "ON") continue;
      found.push({
        id: row.id,
        name: row.name,
        color: row.color,
        picture: row.picture,
        word: row.word,
        host: row.host,
        who: row.who,
        mayUse:
          canPostIn(state, actor, channelId) && maySend(row, actor, proved),
        ownerName: makerOf(row, state),
      });
    }
    return found;
  }

  /** Sends a test, once, and says how it went. Writes nothing in the chat. */
  async test(by: OutgoingBy, webhookId: string) {
    const box = this.assertOn();
    const { serverId, state, actor } = by;
    const db = await this.deps.db();
    const row = await this.own(db, serverId, webhookId);
    if (row.made_by !== actor) {
      throw refused("Only whoever made this webhook can test it.", "NOT_YOURS");
    }
    this.assertSignedIn(by);
    if (!this.all.allows(row.id, this.deps.now())) {
      throw refused("Wait a minute before the next test.", "TOO_FAST");
    }
    const delivery = randomUUID();
    const channelId = this.channelsOf(row, state)[0] ?? "";
    const name = state.members.find((m) => m.id === actor)?.name ?? "";
    const standing = await this.standing(row, state);
    const outcome: Outcome =
      standing === "ON"
        ? await this.sendTo(box, row, {
            event: "test",
            delivery,
            text: "A test from Power Chat",
            author: { id: actor, name },
            serverId,
            state,
            channelId,
            message: { id: delivery, url: null, sentAt: this.at() },
            conversation: delivery,
            isFollowUp: false,
            inReplyTo: null,
            answerUrl: null,
          })
        : { is: "refused", status: null, why: NOT_ON[standing] };
    const done: OutgoingDeliveryRow = {
      id: delivery,
      webhook_id: row.id,
      at: this.at(),
      result: outcome.is === "taken" ? "SENT" : "FAILED",
      status: outcome.status,
      reason: outcome.is === "taken" ? null : capital(outcome.why),
      tries: standing === "ON" ? 1 : 0,
      channel_id: channelId,
      message_id: null,
      author_id: actor,
      author_name: name,
      proved: by.proved,
      root_id: null,
      next_at: null,
      body_sealed: null,
    };
    await addDelivery(db, done);
    return shownDelivery(done);
  }

  private assertOn(): Keys {
    if (this.started && this.box) return this.box;
    throw refused(OUTGOING_NEEDS_KEY, "OUTGOING_OFF");
  }

  /** Whoever only claims to be the owner sets nothing for them. */
  private assertSignedIn({ proved }: OutgoingBy): void {
    if (proved || !this.deps.provesPeople()) return;
    throw refused(
      "Sign in with Renown to set up a webhook that goes out.",
      "SIGN_IN_REQUIRED",
    );
  }

  private assertCanProve(who: OutgoingRow["who"]): void {
    if (who === "EVERYONE" || this.deps.provesPeople()) return;
    throw refused(
      "This server doesn't check who is writing, so a webhook here can only listen to everyone.",
      "NEEDS_SIGN_IN",
    );
  }

  private async checkedName(name: string, { serverId, state }: OutgoingBy) {
    const former = await this.deps.formerNames(serverId, state);
    return checkedName(name, state.members, former);
  }

  private async checkedWord(
    given: string,
    { serverId, state }: OutgoingBy,
    others: readonly OutgoingRow[],
  ) {
    const people = await this.deps.people(serverId, state);
    const word = checkedWord(given, people, state.roles);
    if (others.some((other) => other.word === word)) {
      throw refused(
        `Another webhook listens to @${word}. Pick another word.`,
        "WORD_TAKEN",
      );
    }
    return word;
  }

  /** One change at a time in each chat, and open apps ask again. */
  private async changing(
    serverId: string,
    change: (db: IRelationalDb<OutgoingDB>) => Promise<void>,
  ): Promise<void> {
    await this.deps.lock(`outgoing:${serverId}`, async () =>
      change(await this.deps.db()),
    );
    this.deps.changed(serverId);
  }

  /** A webhook of this chat. Another chat's is as unknown as a made-up one. */
  private async own(
    db: IRelationalDb<OutgoingDB>,
    serverId: string,
    webhookId: string,
  ): Promise<OutgoingRow> {
    const row = await outgoingById(db, webhookId);
    if (row?.server_id !== serverId) throw notFound();
    return row;
  }

  private async show({ serverId, state, actor }: OutgoingBy, id: string) {
    const row = await this.own(await this.deps.db(), serverId, id);
    return this.shown(row, state, actor);
  }

  private async shown(row: OutgoingRow, state: ServerState, actor: string) {
    return {
      id: row.id,
      name: row.name,
      color: row.color,
      picture: row.picture,
      word: row.word,
      channelIds: this.channelsOf(row, state),
      host: row.host,
      hasSecret: row.secret_sealed !== null,
      who: row.who,
      people: listIn(row.people),
      answers: row.answers,
      paused: row.paused,
      standing: await this.standing(row, state),
      isMine: row.made_by === actor,
      madeBy: row.made_by,
      madeByName: makerOf(row, state),
      createdAt: row.created_at,
      lastAt: row.last_at,
      lastResult: row.last_result,
    };
  }

  /** Its channels that are still there. */
  private channelsOf(row: OutgoingRow, state: ServerState): string[] {
    return listIn(row.channel_ids).filter((id) => channelFor(state, id));
  }

  /** Whether it works, in one channel or at all, and if not, why. */
  private async standing(
    row: OutgoingRow,
    state: ServerState,
    channelId?: string,
  ): Promise<Standing> {
    if (row.paused) return "PAUSED";
    if (
      !isMember(state, row.made_by) ||
      !can(state, row.made_by, "ADMINISTRATOR") ||
      (await this.deps.isShutOut(row.server_id, row.made_by))
    ) {
      return "MAKER_GONE";
    }
    const seen = visibleChannelIds(state, row.made_by);
    const open = this.channelsOf(row, state).filter((id) => seen.has(id));
    const isThere = channelId ? open.includes(channelId) : open.length > 0;
    return isThere ? "ON" : "CHANNEL_GONE";
  }

  // ── what goes out ───────────────────────────────────────────────────────

  private at(ms = this.deps.now()): string {
    return new Date(ms).toISOString();
  }

  /** Does something nobody waits for, and whose failure is only noted. */
  private aside(what: string, task: () => Promise<void>): void {
    const run: Promise<void> = task()
      .catch((error: unknown) =>
        this.deps.warn(`${what} failed: ${reasonOf(error)}`),
      )
      .finally(() => this.underWay.delete(run));
    this.underWay.add(run);
  }

  /**
   * A person posted this just now. `proved` is whether the request said who
   * they are by a sign-in, and not only by an id. Returns at once.
   */
  heard(message: ReadMessage, isConversation: boolean, proved: boolean): void {
    if (!this.isOn || isConversation) return;
    const { authorId, content, replyToId } = message;
    if (isBotMember(authorId) || isWebhookAuthor(authorId)) return;
    if (!replyToId && !content.startsWith("@")) return;
    this.aside("sending a message to a webhook", () =>
      this.take(message, proved),
    );
  }

  private async take(message: ReadMessage, proved: boolean): Promise<void> {
    const db = await this.deps.db();
    const meant = await this.meantBy(db, message);
    if (!meant?.text) return;
    const { row, text, rootId } = meant;
    const { id: messageId, authorId, authorName, channelId } = message;
    const delivery: OutgoingDeliveryRow = {
      id: randomUUID(),
      webhook_id: row.id,
      at: this.at(),
      result: "WAITING",
      status: null,
      reason: null,
      tries: 1,
      channel_id: channelId,
      message_id: messageId,
      author_id: authorId,
      author_name: authorName,
      proved,
      root_id: rootId,
      next_at: this.at(this.deps.now() + TRY_ENDS_MS),
      body_sealed: null,
    };
    if ((await this.whyNot(row, delivery)) !== null) return;
    const tooFast = this.tooFast(row, authorId);
    if (tooFast) {
      if (!this.told.allows(row.id, this.deps.now())) return;
      const reason = capital(tooFast);
      const failed = { ...delivery, result: "FAILED", tries: 0 } as const;
      await addDelivery(db, { ...failed, reason, next_at: null });
      return this.note(row, delivery, `This wasn't sent: ${tooFast}`);
    }
    const state = await this.deps.chat(row.server_id);
    if (!state || !this.box) return;
    const answered = message.replyToId
      ? await this.deps.find(message.replyToId)
      : undefined;
    const body = bodyOf({
      event: "message",
      delivery: delivery.id,
      text,
      author: { id: authorId, name: authorName },
      serverId: row.server_id,
      state,
      channelId,
      message: {
        id: messageId,
        url: await this.deps.linkTo(message),
        sentAt: message.createdAt,
      },
      conversation: rootId,
      isFollowUp: rootId !== messageId,
      inReplyTo:
        answered && !answered.deleted
          ? { text: answered.content, author: answered.authorName }
          : null,
      answerUrl: this.answerUrl(this.box, row, messageId),
    });
    await addToTalk(db, {
      message_id: messageId,
      webhook_id: row.id,
      root_id: rootId,
      kind: "SAID",
      answers: 0,
      at: this.at(),
    });
    const written = {
      ...delivery,
      body_sealed: this.box.seal(body, forBody(delivery.id)),
    };
    await addDelivery(db, written);
    await this.send(db, row, written);
  }

  /** Which webhook a message is for, by its word or by the talk it is in. */
  private async meantBy(
    db: IRelationalDb<OutgoingDB>,
    message: ReadMessage,
  ): Promise<{ row: OutgoingRow; text: string; rootId: string } | undefined> {
    const rows = await outgoingOf(db, message.serverId);
    if (rows.length === 0) return undefined;
    const talk = message.replyToId
      ? await talkOf(db, message.replyToId)
      : undefined;
    // Only what the service said, and what the talk began with.
    const goesOn =
      talk && (talk.kind === "ANSWER" || talk.message_id === talk.root_id);
    for (const row of rows) {
      const text = afterWord(message.content, row.word);
      if (text === undefined) continue;
      const isSame = goesOn && talk.webhook_id === row.id;
      return { row, text, rootId: isSame ? talk.root_id : message.id };
    }
    const row = goesOn && rows.find(({ id }) => id === talk.webhook_id);
    return row
      ? { row, text: message.content.trim(), rootId: talk.root_id }
      : undefined;
  }

  /** Why a message doesn't go out, as things are now; null when it does. */
  private async whyNot(
    row: OutgoingRow,
    delivery: OutgoingDeliveryRow,
  ): Promise<string | null> {
    const { channel_id: channelId, author_id: authorId } = delivery;
    const state = await this.deps.chat(row.server_id);
    if (!state) return "This chat was deleted.";
    const standing = await this.standing(row, state, channelId);
    if (standing !== "ON") return NOT_ON[standing];
    if (
      !isMember(state, authorId) ||
      !maySend(row, authorId, delivery.proved) ||
      (await this.deps.isShutOut(row.server_id, authorId))
    ) {
      return "Its author may not use this webhook.";
    }
    const { message_id: messageId, root_id: rootId } = delivery;
    for (const id of new Set([messageId, rootId])) {
      const message = id ? await this.deps.find(id) : undefined;
      if (!message || message.deleted) return "The message was deleted.";
    }
    return null;
  }

  private tooFast(row: OutgoingRow, authorId: string): string | null {
    const now = this.deps.now();
    if (!this.each.allows(`${row.id}\n${authorId}`, now)) {
      return `one person can send ${FOR_ONE} messages a minute. Try again later.`;
    }
    if (!this.all.allows(row.id, now)) {
      return `${FOR_ALL} messages a minute can be sent. Try again later.`;
    }
    return null;
  }

  private answerUrl(
    box: Keys,
    row: OutgoingRow,
    messageId: string,
  ): string | null {
    const at = row.answers ? this.deps.answersAt() : null;
    if (at === null) return null;
    const token = answerToken(
      box.open(row.answers_sealed, forAnswers(row.id)),
      {
        webhookId: row.id,
        messageId,
        until: this.deps.now() + ANSWER_FOR_MS,
      },
    );
    return `${at}/${token}`;
  }

  /** Sends what is due, of this server or of one that stopped. */
  async sendDue(): Promise<void> {
    try {
      const db = await this.deps.db();
      const now = this.deps.now();
      const due = await dueDeliveries(db, now, AT_ONCE);
      this.isLost = false;
      for (const seen of due) {
        this.aside("sending a message once more", async () => {
          const row = await outgoingById(db, seen.webhook_id);
          const mine = await claimDelivery(db, seen, now + TRY_ENDS_MS);
          if (!row || !mine) return;
          const why = await this.whyNot(row, mine);
          if (why === null) return this.send(db, row, mine);
          const end = { status: mine.status, reason: why, next_at: null };
          await endTry(db, mine, { result: "FAILED", ...end });
        });
      }
    } catch (error) {
      // Once, and not every few seconds until the database is back.
      if (!this.isLost) {
        this.deps.warn(
          `couldn't look for waiting messages: ${reasonOf(error)}`,
        );
      }
      this.isLost = true;
    }
  }

  /** One try, which is counted already. */
  private async send(
    db: IRelationalDb<OutgoingDB>,
    row: OutgoingRow,
    delivery: OutgoingDeliveryRow,
  ): Promise<void> {
    const outcome = await this.tried(row, delivery);
    const { status } = outcome;
    if (outcome.is === "taken") {
      const end = { status, reason: null, next_at: null };
      if (await endTry(db, delivery, { result: "SENT", ...end })) {
        await this.showTaken(row, delivery);
      }
      return;
    }
    const reason = capital(outcome.why);
    const wait = AGAIN_AFTER_MS.at(delivery.tries - 1);
    const next = this.deps.now() + (wait ?? 0);
    if (outcome.is === "again" && wait && next <= this.lastMoment(delivery)) {
      const end = { status, reason, next_at: this.at(next) };
      await endTry(db, delivery, { result: "WAITING", ...end });
      return;
    }
    const end = { status, reason, next_at: null };
    if (await endTry(db, delivery, { result: "FAILED", ...end })) {
      await this.note(row, delivery, `This didn't arrive: ${outcome.why}`);
    }
  }

  private lastMoment = ({ at }: OutgoingDeliveryRow) =>
    Date.parse(at) + TOO_LATE_MS;

  private async tried(
    row: OutgoingRow,
    delivery: OutgoingDeliveryRow,
  ): Promise<Outcome> {
    const { id, tries, status, reason, body_sealed: body } = delivery;
    if (
      tries > AGAIN_AFTER_MS.length + 1 ||
      this.deps.now() > this.lastMoment(delivery)
    ) {
      const last = reason ?? "The service couldn't be reached in time.";
      const why = last[0].toLowerCase() + last.slice(1);
      return { is: "refused", status, why };
    }
    let address: string;
    let secret: string | null;
    let text: string;
    try {
      if (!this.box || !body) throw new Error("nothing to send");
      address = this.box.open(row.address_sealed, forAddress(row.id));
      secret =
        row.secret_sealed &&
        this.box.open(row.secret_sealed, forSecret(row.id));
      text = this.box.open(body, forBody(id));
    } catch {
      const why =
        "this server can't open the service's address any more. Whoever made the webhook has to enter it again.";
      return { is: "refused", status: null, why };
    }
    return deliver(address, secret, { delivery: id, body: text }, this.net);
  }

  private get net(): Pick<Sending, "named" | "find"> {
    return { named: this.deps.named, find: this.deps.lookUp };
  }

  private sendTo(box: Keys, row: OutgoingRow, told: Told): Promise<Outcome> {
    return deliver(
      box.open(row.address_sealed, forAddress(row.id)),
      row.secret_sealed && box.open(row.secret_sealed, forSecret(row.id)),
      { delivery: told.delivery, body: bodyOf(told) },
      this.net,
    );
  }

  private async showTaken(
    row: OutgoingRow,
    { message_id: messageId }: OutgoingDeliveryRow,
  ): Promise<void> {
    if (!messageId) return;
    await this.deps
      .react(messageId, TOOK, webhookAuthor(row.id))
      .catch((error: unknown) =>
        this.deps.warn(`a webhook couldn't react: ${reasonOf(error)}`),
      );
  }

  /** Says under a message what became of it. Not a part of the talk. */
  private async note(
    row: OutgoingRow,
    { id, message_id: messageId, channel_id: channelId }: OutgoingDeliveryRow,
    content: string,
  ): Promise<void> {
    const state = await this.deps.chat(row.server_id);
    if (!state || !messageId) return;
    await within(
      WRITING_MS,
      this.deps.post({
        ...messageBy(row, state, channelId),
        id: `out-${id}`,
        content,
        mayBeThere: true,
        replyToId: messageId,
      }),
    );
  }

  // ── what comes back ─────────────────────────────────────────────────────

  /** Takes an answer to a message, or says why not. Never throws. */
  async answer(token: string, request: AnswerRequest): Promise<WebhookReply> {
    try {
      return await this.takeAnswer(token, request);
    } catch (error) {
      this.deps.warn(`a service's answer failed: ${reasonOf(error)}`);
      return json(503, { message: NOT_STORED }, comeBack());
    }
  }

  private async takeAnswer(
    token: string,
    { raw, headers, wait }: AnswerRequest,
  ): Promise<WebhookReply> {
    // A wrong address learns nothing, not even which part of it is wrong.
    const unknown = json(404, { message: "Unknown endpoint" });
    const to = readToken(token);
    if (!to || !this.isOn || !this.box) return unknown;
    const db = await this.deps.db();
    const row = await outgoingById(db, to.webhookId);
    if (!row) return unknown;
    const key = this.box.open(row.answers_sealed, forAnswers(row.id));
    if (!isGenuine(key, to)) return unknown;
    const no = (message: string, status = 403) => json(status, { message });
    if (this.deps.now() > to.until) {
      return no("This address was good for 7 days, and they are over.");
    }
    if (raw.byteLength > MAX_BYTES) {
      return no("The delivery is larger than 256 KB.", 413);
    }
    const reading = await readDelivery({ raw, headers });
    if (reading.is === "refused") return no(reading.reason, 400);
    if (reading.is === "ignored") {
      return { status: 200, body: reading.reason };
    }
    if (!this.deps.canPost()) {
      return json(503, { message: NOT_STORED }, comeBack());
    }
    if (this.line.isFull) {
      return tooMany("Too many answers came at once. Send it again later.");
    }
    if (!this.answered.allows(row.id, this.deps.now())) {
      return tooMany(
        `This webhook takes ${ANSWERS_A_MINUTE} answers a minute, and more came.`,
      );
    }
    return this.line.join(async () => {
      const stored = await this.storeAnswer(to, reading.text);
      if (typeof stored === "string") return no(stored);
      return taken(reading.answers, wait, row.id, stored, this.at());
    });
  }

  /** The message it became, or why it became none. */
  private async storeAnswer(
    { webhookId, messageId }: AnswerTo,
    text: string,
  ): Promise<NewMessage | string> {
    // As it is by now, and not as it was when this began to wait.
    const db = await this.deps.db();
    const row = await outgoingById(db, webhookId);
    if (!row) return "This webhook was deleted.";
    const state = await this.deps.chat(row.server_id);
    if (!state) return "This chat was deleted.";
    if (!row.answers) return "Answers are switched off for this webhook.";
    const talk = await talkOf(db, messageId);
    const said = await this.deps.find(messageId);
    const root = talk && (await this.deps.find(talk.root_id));
    if (!talk || !said || !root || said.deleted || root.deleted) {
      return "The message that this answers was deleted.";
    }
    const standing = await this.standing(row, state, said.channelId);
    if (standing !== "ON") return NOT_ON[standing];
    if (!(await countAnswer(db, talk, MAX_ANSWERS))) {
      return `A message can be answered ${MAX_ANSWERS} times, and it was.`;
    }
    const people = await this.deps.people(row.server_id, state);
    const message: NewMessage = {
      ...messageBy(row, state, said.channelId),
      id: generateId(),
      content: asMessage(text, people, false),
      mayBeThere: false,
    };
    try {
      // Before it is there: somebody may reply to it at once.
      await addToTalk(db, {
        message_id: message.id,
        webhook_id: row.id,
        root_id: talk.root_id,
        kind: "ANSWER",
        answers: 0,
        at: this.at(),
      });
      await within(
        WRITING_MS,
        this.deps.post({ ...message, replyToId: messageId }),
      );
    } catch (error) {
      await uncountAnswer(db, talk);
      throw error;
    }
    return message;
  }

  // ── cleaning up ─────────────────────────────────────────────────────────

  /** Forgets what is old, and the webhooks of chats that are gone. */
  async tidy(): Promise<void> {
    try {
      const db = await this.deps.db();
      await forgetOldOutgoing(db, this.deps.now());
      for (const serverId of await serversWithOutgoing(db)) {
        if (!(await this.deps.isGone(serverId))) continue;
        for (const { id } of await outgoingOf(db, serverId)) {
          await removeOutgoing(db, id);
        }
      }
    } catch (error) {
      this.deps.warn(
        `couldn't tidy up webhooks that go out: ${reasonOf(error)}`,
      );
    }
  }
}

/** Whether somebody's messages go out. An id that was only claimed is nobody's. */
function maySend(row: OutgoingRow, userId: string, proved: boolean): boolean {
  if (row.who === "EVERYONE") return true;
  if (!proved) return false;
  if (row.made_by === userId) return true;
  return row.who === "CHOSEN" && listIn(row.people).includes(userId);
}

const makerOf = (row: OutgoingRow, state: ServerState) =>
  state.members.find((m) => m.id === row.made_by)?.name ?? row.made_by_name;

const messageBy = (
  row: OutgoingRow,
  state: ServerState,
  channelId: string,
) => ({
  serverId: row.server_id,
  channelId,
  channelName: channelFor(state, channelId)?.name ?? "channel",
  authorId: webhookAuthor(row.id),
  authorName: row.name,
  authorColor: row.color,
});

const shownDelivery = (row: OutgoingDeliveryRow) => ({
  id: row.id,
  at: row.at,
  result: row.result,
  status: row.status,
  reason: row.reason,
  tries: row.tries,
  channelId: row.channel_id || null,
  messageId: row.message_id,
  authorName: row.author_name,
});
