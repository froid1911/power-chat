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
import { onceEach } from "./core/once.js";
import { Answering, type AnswerRequest } from "./outgoing-answering.js";
import {
  ANSWER_FOR_MS,
  answerToken,
  aliasOf,
  forAnswers,
  newAnswerKey,
} from "./outgoing-answers.js";
import { deliveryIdOf, type Reason } from "./outgoing-bodies.js";
import {
  checkedAddress,
  checkedChannels,
  checkedPeople,
  checkedPurpose,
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
  ASLEEP,
  channelsOf,
  closedIn,
  hasOwner,
  messageBy,
  NOT_ON,
  offIn,
  privateAmong,
  quietIn,
  standingOf,
  turnedPrivate,
} from "./outgoing-standing.js";
import {
  addDelivery,
  addOutgoing,
  changeOutgoing,
  changeWay,
  claimDelivery,
  claimTelling,
  dueDeliveries,
  endTelling,
  endTry,
  forgetOldOutgoing,
  isDelivery,
  isPulled,
  type OutgoingDB,
  outgoingById,
  outgoingDeliveriesOf,
  type OutgoingDeliveryRow,
  outgoingOf,
  type OutgoingRow,
  removeOutgoing,
  serversWithOutgoing,
  talkOf,
  type TalkRow,
  untoldOf,
  WayChanged,
} from "./outgoing-store.js";
import {
  canPostIn,
  isMember,
  type ServerState,
  visibleChannelIds,
} from "./permissions.js";
import type { Gathering } from "./events/gathering.js";
import type { Sending } from "./public-fetch.js";
import {
  addressesIn,
  addressOf,
  type AddressRow,
} from "./service-bots/addresses-store.js";
import { ServiceAddresses } from "./service-bots/addresses.js";
import { PASSING, PassingOn } from "./service-bots/passing.js";
import type { ToldParts } from "./service-bots/told-channels.js";
import { ServiceEvents } from "./service-bots/events.js";
import { ServiceBots } from "./service-bots/index.js";
import { Keeping, markOf, shownKey } from "./service-bots/keeping.js";
import { keysOf, type ServiceKeyRow } from "./service-bots/keys-store.js";
import { OpenPulls } from "./service-bots/open-pulls.js";
import { CANT_OPEN } from "./service-bots/pulling.js";
import { ReadingAlong } from "./service-bots/reading.js";
import { checkedScopes, scopesOf } from "./service-bots/scopes.js";
import type {
  Carried,
  Meant,
  Order,
  OrderTodo,
  Said,
  Why,
} from "./spoken/todo.js";
import { Pace } from "./voice.js";
import {
  hasArrived,
  isWebhookAuthor,
  webhookAuthor,
  webhookIdOf,
} from "./webhook-author.js";
import { checkedColor, checkedName, checkedPicture } from "./webhook-input.js";
import { type Into } from "./write-requests.js";
import {
  type NewMessage,
  reasonOf,
  within,
  WRITING_MS,
} from "./webhook-intake.js";
import { type WebhookDeps } from "./webhooks.js";

/** The reaction that says a service took the message. */
export const TOOK = "📨";

const MAX_OUTGOING = 10;
const A_MINUTE = 60_000;
const FOR_ALL = 30;
const FOR_ONE = 10;
/** After the first, second and third try. */
const AGAIN_AFTER_MS = [20_000, 2 * A_MINUTE, 10 * A_MINUTE];
/** Later than this after the message, nothing goes out any more. */
const TOO_LATE_MS = 15 * A_MINUTE;
/** A try that takes longer was cut off, and is made again. */
const TRY_ENDS_MS = 60_000;
/** What the chat couldn't be told is tried again, at most this seldom. */
const TELL_EVERY_MS = 60 * A_MINUTE;
/** After that long it is let go. */
const TELL_FOR_MS = 24 * TELL_EVERY_MS;
const LOOK_EVERY_MS = 5_000;
/** So many are looked at each time. */
const AT_ONCE = 20;
const TIDY_MS = 60 * 60_000;
/** For what is on its way when the server stops. */
const LAST_WAIT_MS = 3_000;

export const OUTGOING_NEEDS_KEY =
  "Bots that a service answers for aren't set up here yet. Ask whoever looks after your workspace.";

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
  /** A chat's AI bots, also those that were taken out and may come back. */
  botsIn(serverId: string): Promise<Array<{ id: string; name: string }>>;
  /** A message, also from the document it was written to if that is known. */
  find(
    messageId: string,
    bucketId?: string | null,
  ): Promise<ReadMessage | undefined>;
  /** The talk that a message begins, noted but not written down yet. */
  talkBegunBy(
    messageId: string,
  ): Promise<{ who: string; todo: OrderTodo } | undefined>;
  /**
   * Stores a message and tells everyone, unless its id is there already. For
   * one of the service, `into` says where an earlier try may have written it,
   * and notes where this one goes. Whatever it throws, the message may be
   * there, unless that is a GraphQL error or a NotStored.
   */
  post(
    message: NewMessage & { replyToId: string | null },
    into?: Into,
  ): Promise<void>;
  /** Writes a message anew. Whose it is was checked already. */
  edit(messageId: string, content: string): Promise<void>;
  react(messageId: string, emoji: string, memberId: string): Promise<void>;
  /** What came in from outside and is to be followed by something. */
  events(): Pick<Gathering, "batch" | "coming">;
  /** Whether this Switchboard knows who is writing. */
  provesPeople(): boolean;
  /** Where services answer, without the token; null when nobody knows. */
  answersAt(): string | null;
  /** Where they call with a key; null when nobody knows. */
  callsAt(): string | null;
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

/** Goes on after "This wasn't sent:". */
const NEVER_SENT: Record<Why, string> = {
  LATE: "Power Chat was off, and then it was too late. Send it again.",
  CHANGED: "it was changed before it could go out. Send it again.",
};

/** What a note begins with when nobody can say more. */
const UNCLEAR = "It isn't clear whether this arrived";
const NOT_PICKED_UP = "Nobody picked it up within 15 minutes.";
const NEVER_CONFIRMED = `${UNCLEAR}: it was picked up, and then nobody said that they have it.`;
const WAY_CHANGED = {
  sure: "Where its messages go was changed meanwhile. Send it again.",
  unclear: `${UNCLEAR}: where its messages go was changed meanwhile.`,
};
const BOT_DELETED = {
  sure: "This bot was deleted.",
  unclear: `${UNCLEAR}: this bot was deleted meanwhile.`,
};
/** The key that seals addresses is another one than before. */
const CANT_SEND: Outcome = {
  ...{ is: "refused", status: null },
  why: "the service's address or its secret can't be opened any more. Whoever made the webhook has to enter them again.",
};
/** Why nothing is told of an order: there is nothing left to tell it under. */
const CHAT_DELETED = "This chat was deleted.";
const MESSAGE_DELETED = "The message was deleted.";

const notFound = () =>
  refused("This chat has no such webhook any more.", "WEBHOOK_NOT_FOUND");
const given = <T>(value: T | null | undefined): value is T =>
  value !== undefined && value !== null;
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);
const small = (text: string) => text.slice(0, 1).toLowerCase() + text.slice(1);

/** What seals and what opens belongs to one webhook, and to one use of it. */
const forAddress = (id: string) => `outgoing:${id}:address`;
const forSecret = (id: string) => `outgoing:${id}:secret`;
const forBody = (id: string) => `outgoing-delivery:${id}`;

export class Outgoing {
  private box: Keys | null = null;
  private started = false;
  /** Whether the table couldn't be read the last time. */
  private isLost = false;
  private readonly all = new Pace(FOR_ALL, A_MINUTE);
  private readonly each = new Pace(FOR_ONE, A_MINUTE);
  private readonly told = new Pace(1, A_MINUTE);
  /** Where an order was told that the bot takes none in its channel. */
  private readonly toldIn = new Pace(1, A_MINUTE);
  private readonly answering: Answering;
  private readonly pulls = new OpenPulls();
  /** What its programs do with a key: see service-bots/. */
  readonly byKey: ServiceBots;
  /** Who runs a service, and its keys. */
  readonly keeping: Keeping;
  /** What goes to services without being an order to them. */
  private readonly events: ServiceEvents;
  /** Which of them read along in a channel. */
  readonly reading: ReadingAlong;
  /** The addresses of its own that a service has: what comes in there. */
  readonly addresses: ServiceAddresses;
  /** Whether that goes on to it. */
  readonly passing: PassingOn;
  private readonly underWay = new Set<Promise<void>>();
  private lookTimer: ReturnType<typeof setInterval> | undefined;
  private tidyTimer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly deps: OutgoingDeps) {
    this.answering = new Answering(deps, () => (this.isOn ? this.box : null));
    this.keeping = new Keeping(deps, {
      assertOn: () => this.assertOn(),
      own: (db, serverId, webhookId) => this.own(db, serverId, webhookId),
      changing: (serverId, change) => this.changing(serverId, change),
    });
    const told: ToldParts = {
      isOn: () => this.isOn,
      assertOn: () => void this.assertOn(),
      assertProved: (by) => this.keeping.assertProved(by),
      own: (db, serverId, webhookId) => this.own(db, serverId, webhookId),
      changing: (serverId, change) => this.changing(serverId, change),
      aside: (what, task) => void this.aside(what, task),
    };
    const note: ServiceEvents["note"] = (events) => this.events.note(events);
    this.addresses = new ServiceAddresses(deps, {
      ...told,
      coming: (message) => deps.events().coming(message),
    });
    this.passing = new PassingOn(deps, {
      ...{ ...told, note },
      batch: (id) => deps.events().batch(PASSING, id),
    });
    this.reading = new ReadingAlong(deps, {
      ...{ ...told, note },
      aliasFor: (row, userId) => {
        try {
          const key = this.box?.open(row.answers_sealed, forAnswers(row.id));
          return key ? aliasOf(key, userId) : null;
        } catch {
          return null;
        }
      },
    });
    // One more kind of event is one more line here.
    const kinds = {
      channel_message: this.reading.kind,
      trigger: this.passing.kind,
    };
    this.events = new ServiceEvents(deps, kinds, {
      isOn: () => this.isOn,
      send: (row, what) => this.sendOnce(row, what),
      wake: (webhookId) => this.pulls.ring({ bot: webhookId }),
      aside: (what, task) => void this.aside(what, task),
    });
    this.byKey = new ServiceBots(deps, () => this.isOn, this.answering, {
      pulls: this.pulls,
      ...{ events: this.events, reading: this.reading, passing: this.passing },
      freshSince: () => this.deps.now() - TOO_LATE_MS,
      whyNot: (row, delivery, state) =>
        this.whyNot(row, delivery, false, state),
      bodyOf: ({ id, body_sealed: body }) => {
        try {
          const text = body && this.box?.open(body, forBody(id));
          return text ? (JSON.parse(text) as object) : null;
        } catch {
          return null;
        }
      },
      end: (row, delivery, why) => this.endPulled(row, delivery, why),
      has: (row, deliveries) => {
        for (const delivery of deliveries) {
          void this.aside("showing that a service has a message", async () =>
            this.tell(await this.deps.db(), row, delivery),
          );
        }
      },
    });
  }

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
    this.pulls.stop();
    await within(LAST_WAIT_MS, this.addresses.stop()).catch(() => undefined);
    await within(LAST_WAIT_MS, this.settled()).catch(() => undefined);
    await within(LAST_WAIT_MS, this.byKey.uses.save()).catch(() => undefined);
  }

  /** When nothing is under way any more. */
  async settled(): Promise<void> {
    while (this.underWay.size > 0) await Promise.all(this.underWay);
  }

  // ── the settings ────────────────────────────────────────────────────────

  async list(by: OutgoingBy) {
    const { serverId } = by;
    const db = await this.deps.db();
    const rows = await outgoingOf(db, serverId);
    const keys = await keysOf(
      db,
      rows.map(({ id }) => id),
    );
    const isOut = onceEach((id) => this.deps.isShutOut(serverId, id));
    const own = await this.addressesFor(rows, serverId);
    return {
      webhooks: await Promise.all(
        rows.map((row) => this.shown(row, by, keys, own, isOut)),
      ),
      available: this.isOn,
      whyNot: this.isOn ? null : OUTGOING_NEEDS_KEY,
      provesPeople: this.deps.provesPeople(),
      hasPublicAddress: this.deps.answersAt() !== null,
      keysAvailable: this.isOn && this.keeping.isOffered,
      callsAt: this.deps.callsAt(),
    };
  }

  async create(by: OutgoingBy, input: OutgoingInput) {
    const box = this.assertOn();
    this.assertSignedIn(by);
    const { serverId, state, actor } = by;
    const { name, word, address } = input;
    if (!given(name)) throw refused("Give it a name.", "INVALID_NAME");
    if (!given(word)) throw refused("Give it a word.", "INVALID_WORD");
    const isPull = input.via === "PULL";
    if (!isPull && !given(address)) throw noAddress();
    if (isPull && given(address)) throw needsNoAddress();
    const scopes = this.checkedByKey(by, input);
    const id = generateId();
    // Before the lock: a name server may take its time.
    const reached = given(address)
      ? await checkedAddress(address, this.deps.named, this.deps.lookUp)
      : null;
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
      const channelIds = checkedChannels(input.channelIds ?? [], state, actor);
      await addOutgoing(db, {
        id,
        server_id: serverId,
        name: await this.checkedName(name, by),
        color: checkedColor(input.color),
        picture: checkedPicture(input.picture),
        word: await this.checkedWord(word, by, others),
        channel_ids: JSON.stringify(channelIds),
        address_sealed: reached
          ? box.seal(reached.address, forAddress(id))
          : "",
        host: reached?.host ?? "",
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
        purpose: checkedPurpose(input.purpose ?? ""),
        via: isPull ? "PULL" : "PUSH",
        scopes: JSON.stringify(scopes ?? []),
        quiet_in: null,
        private_given: privateAmong(
          channelIds,
          state,
          input.privateIds ?? undefined,
        ),
        offered_to: null,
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
    if (given(address) && input.via === "PULL") throw needsNoAddress();
    const scopes = this.checkedByKey(by, input);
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
      const { name, word, color, people } = input;
      const newSecret = given(secret) ? checkedSecret(secret) : undefined;
      const channelIds =
        given(input.channelIds) &&
        checkedChannels(input.channelIds, state, actor);
      const way = this.newWay(before, input, reached);
      const change = {
        ...(given(name) && {
          name: await this.checkedName(name, by, before.name),
        }),
        ...(given(word) && { word: await this.checkedWord(word, by, others) }),
        ...(color !== undefined && { color: checkedColor(color) }),
        ...face,
        ...(channelIds && {
          channel_ids: JSON.stringify(channelIds),
          private_given: privateAmong(
            channelIds,
            state,
            input.privateIds ?? undefined,
          ),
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
        ...(input.purpose !== undefined && {
          purpose: checkedPurpose(input.purpose ?? ""),
        }),
        ...(scopes && { scopes: JSON.stringify(scopes) }),
        ...this.newAnswersIfLost(before),
        // Whoever it is offered to has seen it as it was.
        // Null counts for these two: it takes away what was there.
        ...((Object.values(rest).some(given) ||
          color === null ||
          input.purpose === null) && { offered_to: null }),
      };
      if (!way) return changeOutgoing(db, webhookId, change);
      const all = { ...change, ...way };
      return changeWay(db, webhookId, all, WAY_CHANGED, this.deps.now());
    });
    return this.show(by, webhookId);
  }

  /**
   * A new key for its answers when this server can't open the old one, as
   * after a new master key: nobody can enter that one again.
   */
  private newAnswersIfLost({ id, answers_sealed }: OutgoingRow) {
    if (!this.box) return {};
    try {
      this.box.open(answers_sealed, forAnswers(id));
      return {};
    } catch {
      return { answers_sealed: this.box.seal(newAnswerKey(), forAnswers(id)) };
    }
  }

  /**
   * What changes when its orders go another way from now on, to an address or
   * to a program that asks for them. Undefined when they go the same way.
   */
  private newWay(
    before: OutgoingRow,
    { via, paused }: OutgoingInput,
    reached: { address: string; host: string } | null,
  ) {
    const wasPulled = isPulled(before);
    if (via === "PULL") {
      if (wasPulled) return undefined;
      const none = { address_sealed: "", host: "", secret_sealed: null };
      return { via: "PULL" as const, ...none };
    }
    if (!reached) {
      const wakes = paused === false && before.address_sealed === "";
      if (wasPulled ? via === "PUSH" : wakes) throw noAddress();
      return undefined;
    }
    if (wasPulled && via !== "PUSH") throw needsNoAddress();
    const box = this.assertOn();
    const bound = forAddress(before.id);
    try {
      const old = box.open(before.address_sealed, bound);
      if (!wasPulled && old === reached.address) return undefined;
    } catch {
      // None, or sealed with a key that this server had before.
    }
    return {
      via: "PUSH" as const,
      address_sealed: box.seal(reached.address, bound),
      host: reached.host,
    };
  }

  /** The scopes, if there are any given; and who may set what needs a key. */
  private checkedByKey(by: OutgoingBy, { scopes, via }: OutgoingInput) {
    const checked = given(scopes) ? checkedScopes(scopes) : undefined;
    if (via === "PULL" || checked?.length) this.keeping.assertProved(by);
    return checked;
  }

  /** Ends what waits first, and says so: afterwards nobody could any more. */
  async remove(serverId: string, webhookId: string): Promise<void> {
    const db = await this.deps.db();
    const row = await this.own(db, serverId, webhookId);
    const now = this.deps.now();
    await this.reading.end(row);
    await this.passing.end(row);
    await this.changing(serverId, (db) =>
      changeWay(db, row.id, { paused: true }, BOT_DELETED, now),
    );
    const telling = await untoldOf(db, row.id);
    await Promise.all(
      telling.map((delivery) =>
        this.tell(db, row, delivery).catch((error: unknown) =>
          this.deps.warn(`couldn't say what ended: ${reasonOf(error)}`),
        ),
      ),
    );
    await this.changing(serverId, (db) => removeOutgoing(db, row.id));
    await this.addresses.sweep();
  }

  /** What its programs wrote and changed with a key, the newest first. */
  async keyUses(serverId: string, webhookId: string) {
    const { id } = await this.own(await this.deps.db(), serverId, webhookId);
    return this.byKey.uses.of(id);
  }

  /** What it got that was no order to it, without a text or an author. */
  async eventsOf(serverId: string, webhookId: string) {
    const { id } = await this.own(await this.deps.db(), serverId, webhookId);
    return (await this.events.of(id)).map((row) => ({
      ...{ id: row.id, event: row.event, at: row.at, result: row.result },
      ...{ status: row.status, reason: row.reason },
      channelId: row.channel_id,
      // What came in at its address may be several.
      messageId: row.event === "trigger" ? null : row.subject,
      acknowledgedAt: row.acked_at,
    }));
  }

  /** What came in at its own address, the newest first, without a text. */
  async arrivals(serverId: string, webhookId: string) {
    const { id } = await this.own(await this.deps.db(), serverId, webhookId);
    return this.addresses.lately(id);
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

  /** What a chat's services listen for, or only those that hear a channel. */
  async words(
    serverId: string,
    hearing?: { channelId: string; state: ServerState },
  ): Promise<string[]> {
    if (hearing && !this.box) return [];
    const rows = await outgoingOf(await this.deps.db(), serverId);
    if (!hearing) return rows.map(({ word }) => word);
    const { channelId, state } = hearing;
    const found: string[] = [];
    for (const row of rows) {
      if (!listIn(row.channel_ids).includes(channelId)) continue;
      const standing = await standingOf(this.deps, row, state, channelId);
      if (standing === "ON") found.push(row.word);
    }
    return found;
  }

  /** Who listens in a channel, for someone who sees it. */
  async here(by: OutgoingBy, channelId: string) {
    if (!this.isOn) return [];
    const { serverId, state, actor, proved } = by;
    const rows = await outgoingOf(await this.deps.db(), serverId);
    const own = await this.addressesFor(rows, serverId);
    const found = [];
    for (const row of rows) {
      if (!listIn(row.channel_ids).includes(channelId)) continue;
      if (await offIn(this.deps, row, state, channelId)) continue;
      found.push({
        id: row.id,
        name: row.name,
        color: row.color,
        picture: row.picture,
        purpose: row.purpose,
        word: row.word,
        host: row.host,
        via: viaOf(row),
        who: row.who,
        mayUse:
          canPostIn(state, actor, channelId) && maySend(row, actor, proved),
        ownerName: makerOf(row, state),
        readsAlong: (await this.reading.onIn(row, state)).includes(channelId),
        passesOn:
          own.has(row.id) &&
          (await this.passing.onIn(row, state)).includes(channelId),
      });
    }
    return found;
  }

  /**
   * The services of a chat as someone may know them: those that listen now
   * where they can look, and of each only those channels. One that listens
   * only elsewhere isn't told of at all: it would say that there is an
   * elsewhere. `isKeeper` is for administrators, who are told of those that
   * are asleep, too.
   */
  async knownTo(
    { serverId, state, actor, proved }: OutgoingBy,
    isKeeper: boolean,
  ) {
    if (!this.isOn) return [];
    const visible = visibleChannelIds(state, actor);
    const isOut = onceEach((id) => this.deps.isShutOut(serverId, id));
    const found = [];
    const rows = await outgoingOf(await this.deps.db(), serverId);
    const own = await this.addressesFor(rows, serverId);
    for (const row of rows) {
      const channelIds = channelsOf(row, state).filter((id) => visible.has(id));
      if (channelIds.length === 0 && !isKeeper) continue;
      const standing = await standingOf(
        { isShutOut: (_, id) => isOut(id) },
        row,
        state,
      );
      if (standing !== "ON" && !isKeeper) continue;
      const closed = closedIn(row, state);
      const open = channelIds.filter((id) => !closed.includes(id));
      const onAmong = async (what: ReadingAlong | PassingOn, of: OutgoingRow) =>
        (await what.onIn(of, state)).filter((id) => open.includes(id));
      const address = own.get(row.id);
      const away =
        standing !== "ON"
          ? ASLEEP[standing]
          : isPulled(row) && !this.keeping.isOffered
            ? "Your workspace doesn't check who is writing, so its program gets nothing."
            : channelIds.length === 0 || open.length > 0
              ? null
              : channelIds.some((id) => quietIn(row).includes(id))
                ? "It was told to be quiet."
                : "Its channel became private, and whoever runs it has to allow it there again.";
      found.push({
        id: webhookAuthor(row.id),
        name: row.name,
        color: row.color,
        picture: row.picture,
        handle: row.word,
        purpose: row.purpose ?? "",
        owner: row.made_by,
        ownerName: makerOf(row, state),
        awake: away === null,
        awayWhy: away,
        mayAsk:
          maySend(row, actor, proved) &&
          open.some((id) => canPostIn(state, actor, id)),
        channelIds,
        // An app of before says "goes to a program, which Ana runs" with it.
        textsGoTo:
          channelIds.length === 0
            ? null
            : isPulled(row)
              ? "a program"
              : row.host || null,
        isPulled: isPulled(row),
        quietChannelIds: channelIds.filter((id) => quietIn(row).includes(id)),
        turnedPrivateIds: channelIds.filter(
          (id) => isPulled(row) && turnedPrivate(row, state).includes(id),
        ),
        who: row.who,
        readsAlongIn: away === null ? await onAmong(this.reading, row) : [],
        arrivesIn: open.filter(
          (id) =>
            away === null &&
            address?.channel_id === id &&
            address.by_id === row.made_by &&
            !turnedPrivate(row, state).includes(id),
        ),
        passesOnIn:
          away === null && address ? await onAmong(this.passing, row) : [],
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
    const delivery = deliveryIdOf(row.id, "test", randomUUID());
    const at = this.at();
    const channelId = channelsOf(row, state)[0] ?? "";
    const name = state.members.find((m) => m.id === actor)?.name ?? "";
    const standing = await standingOf(this.deps, row, state);
    const told: Told = {
      event: "test",
      delivery,
      bot: { id: row.id, name: row.name },
      reason: "mention",
      sentAt: at,
      expiresAt: this.lastMoment({ at }),
      text: "A test from Power Chat",
      author: { id: actor, name },
      serverId,
      state,
      channelId,
      message: { id: delivery, url: null, sentAt: at },
      conversation: delivery,
      isFollowUp: false,
      inReplyTo: null,
      answerUrl: null,
    };
    // Its program gets it when it asks, and the list says so then.
    const waits = standing === "ON" && isPulled(row);
    const outcome: Outcome =
      standing !== "ON"
        ? { is: "refused", status: null, why: NOT_ON[standing] }
        : waits
          ? { is: "again", status: null, why: "" }
          : await this.sendOnce(row, { delivery, body: bodyOf(told) });
    const done: OutgoingDeliveryRow = {
      id: delivery,
      webhook_id: row.id,
      at: this.at(),
      result: waits ? "WAITING" : outcome.is === "taken" ? "SENT" : "FAILED",
      status: outcome.status,
      reason: waits || outcome.is === "taken" ? null : capital(outcome.why),
      tries: standing === "ON" && !waits ? 1 : 0,
      channel_id: channelId,
      message_id: null,
      author_id: actor,
      author_name: name,
      proved: by.proved,
      root_id: null,
      next_at: null,
      body_sealed: waits ? box.seal(bodyOf(told), forBody(delivery)) : null,
      note_id: null,
      ...{ event: "test", lent_until: null, lease: null, acked_at: null },
    };
    try {
      await addDelivery(db, done, undefined, waits ? row : undefined);
    } catch (error) {
      if (!(error instanceof WayChanged)) throw error;
      throw refused(WAY_CHANGED.sure, "WAY_CHANGED");
    }
    if (waits) this.pulls.ring({ bot: row.id });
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
      "Your workspace doesn't check who is writing, so a webhook here can only listen to everyone.",
      "NEEDS_SIGN_IN",
    );
  }

  private async checkedName(
    name: string,
    { serverId, state }: OutgoingBy,
    own?: string,
  ) {
    const former = await this.deps.formerNames(serverId, state);
    return checkedName(name, state.members, former, undefined, own);
  }

  private async checkedWord(
    given: string,
    { serverId, state }: OutgoingBy,
    others: readonly OutgoingRow[],
  ) {
    const people = [
      ...(await this.deps.people(serverId, state)),
      ...(await this.deps.botsIn(serverId)),
    ];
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
    this.addresses.changed();
    this.deps.changed(serverId);
    // Whoever waits may have lost what they wait with.
    this.pulls.ring({ chat: serverId });
    // And what it gets beside its orders may have changed with it.
    this.reading.settleSoon(serverId);
    this.passing.settleSoon(serverId);
  }

  /** The addresses of a chat's bots, and what is told of them, read anew. */
  private async addressesFor(
    rows: readonly OutgoingRow[],
    serverId: string,
  ): Promise<Map<string, AddressRow>> {
    if (rows.length === 0) return new Map();
    await this.reading.readAgain();
    const found = await addressesIn(await this.deps.db(), serverId);
    // Without an address nothing can go on to a service.
    if (found.length > 0) await this.passing.readAgain();
    return new Map(found.map((one) => [one.webhook_id, one]));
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

  async show(by: OutgoingBy, id: string) {
    const db = await this.deps.db();
    const row = await this.own(db, by.serverId, id);
    const address = await addressOf(db, id);
    const own = new Map(address && [[id, address]]);
    return this.shown(row, by, await keysOf(db, [id]), own);
  }

  private async shown(
    row: OutgoingRow,
    by: OutgoingBy,
    keys: readonly ServiceKeyRow[],
    addresses: ReadonlyMap<string, AddressRow>,
    isOut = onceEach((id) => this.deps.isShutOut(row.server_id, id)),
  ) {
    const { state, actor } = by;
    const { offered_to: to } = row;
    const ownAddress = await this.addresses.shown(
      addresses.get(row.id),
      row,
      by,
    );
    const passes = await this.passing.wantedIn(row);
    const outs = { isShutOut: (_: string, id: string) => isOut(id) };
    const own = keys.filter((key) => key.webhook_id === row.id);
    return {
      id: row.id,
      name: row.name,
      color: row.color,
      picture: row.picture,
      purpose: row.purpose,
      word: row.word,
      channelIds: channelsOf(row, state),
      host: row.host,
      hasSecret: row.secret_sealed !== null,
      who: row.who,
      people: listIn(row.people),
      answers: row.answers,
      paused: row.paused,
      standing: await standingOf(outs, row, state),
      isMine: row.made_by === actor,
      madeBy: row.made_by,
      madeByName: makerOf(row, state),
      createdAt: row.created_at,
      lastAt: row.last_at,
      lastResult: row.last_result,
      via: viaOf(row),
      scopes: scopesOf(row),
      keys: own.map(shownKey),
      // Without a key nobody asks any more, however short ago it was.
      isAsking: own.length > 0 && this.pulls.isAsking(row.id, this.deps.now()),
      quietChannelIds: channelsOf(row, state).filter((id) =>
        quietIn(row).includes(id),
      ),
      turnedPrivateIds: turnedPrivate(row, state),
      offeredTo: to,
      offeredToName: state.members.find(({ id }) => id === to)?.name ?? null,
      hasOwner: await hasOwner(outs, row, state),
      mark: markOf(row),
      readsAlongIn: await this.reading.wantedIn(row),
      ownAddress: ownAddress && {
        ...ownAddress,
        passesOn: passes.includes(ownAddress.channelId),
      },
    };
  }

  // ── what goes out ───────────────────────────────────────────────────────

  private at(ms = this.deps.now()): string {
    return new Date(ms).toISOString();
  }

  /** Does something nobody waits for, and whose failure is only noted. */
  private aside(what: string, task: () => Promise<void>): Promise<void> {
    const run: Promise<void> = task()
      .catch((error: unknown) =>
        this.deps.warn(`${what} failed: ${reasonOf(error)}`),
      )
      .finally(() => this.underWay.delete(run));
    this.underWay.add(run);
    return run;
  }

  /**
   * Which service a message is an order for, before it is stored. Nothing is
   * asked for one that can't be any.
   */
  async meant({
    message,
    conversation,
  }: Pick<Said, "message" | "conversation">): Promise<Array<Meant<OrderTodo>>> {
    // While it is stopped, too: whoever starts next carries it out.
    if (!this.box || conversation) return [];
    const { authorId, content, replyToId } = message;
    if (isBotMember(authorId) || isWebhookAuthor(authorId)) return [];
    if (!replyToId && !content.startsWith("@")) return [];
    const meant = await this.meantBy(await this.deps.db(), message);
    if (!meant?.text) return [];
    const { row, text, rootId, reason, after } = meant;
    const from = content.length - text.length;
    return [
      {
        who: webhookAuthor(row.id),
        todo: { do: "ORDER", from, rootId, reason, ...(after && { after }) },
      },
    ];
  }

  /** Whether an order is on its way already, whatever became of it. */
  async took({ who, message }: Order<OrderTodo>): Promise<boolean> {
    const db = await this.deps.db();
    const id = deliveryIdOf(webhookIdOf(who), "message", message.id);
    return isDelivery(db, id);
  }

  /** Sends an order, if it may go out as things are now. */
  async carryOut(order: Order<OrderTodo>): Promise<Carried> {
    if (!this.isOn) return "LATER";
    const { who, todo, message, isAgain } = order;
    const { rootId, reason } = todo;
    const db = await this.deps.db();
    const row = await outgoingById(db, webhookIdOf(who));
    if (!row) return { ended: "This webhook was deleted." };
    const { id: messageId, authorId, authorName, channelId } = message;
    // It began no talk after all, so what answers it is for nobody.
    if (todo.after && !(await talkOf(db, rootId))) {
      return { ended: "What it answers never went out." };
    }
    const delivery = this.deliveryOf(row, order);
    const why = await this.whyNot(row, delivery, true);
    if (why !== null) {
      // As always: only what somebody waited for is told of. But that a bot
      // that works elsewhere takes nothing here, nobody could guess.
      if (isAgain || (await this.isToldClosed(row, delivery))) {
        await this.endWith(db, row, delivery, why);
      }
      return { ended: why };
    }
    const tooFast = this.tooFast(row, authorId);
    if (tooFast) {
      // After a restart, all that waited comes at once.
      if (isAgain) return "LATER";
      if (!this.told.allows(row.id, this.deps.now())) return { ended: tooFast };
      await this.endWith(db, row, delivery, tooFast);
      return { ended: tooFast };
    }
    const state = await this.deps.chat(row.server_id);
    if (!state || !this.box) return "LATER";
    const answered = message.replyToId
      ? await this.deps.find(message.replyToId)
      : undefined;
    const body = bodyOf({
      event: "message",
      delivery: delivery.id,
      bot: { id: row.id, name: row.name },
      reason,
      sentAt: delivery.at,
      expiresAt: this.lastMoment(delivery),
      text: message.content.slice(todo.from).trim(),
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
          ? {
              ...{ text: answered.content, author: answered.authorName },
              ...(hasArrived(answered.id) && { saidBy: "stranger" as const }),
            }
          : null,
      answerUrl: this.answerUrl(this.box, row, messageId),
    });
    const written = {
      ...delivery,
      body_sealed: this.box.seal(body, forBody(delivery.id)),
    };
    const talk = {
      message_id: messageId,
      webhook_id: row.id,
      root_id: rootId,
      kind: "SAID" as const,
      answers: 0,
      at: this.at(),
      counts_for: null,
    };
    let isNew: boolean;
    try {
      // In one go: whoever finds the one knows that the other is there.
      isNew = await addDelivery(db, written, talk, row);
    } catch (error) {
      if (error instanceof WayChanged) return "LATER";
      throw error;
    }
    if (isNew && isPulled(row)) this.pulls.ring({ bot: row.id });
    else if (isNew) {
      const sending = this.aside("sending a message to a webhook", () =>
        this.send(db, row, written),
      );
      this.events.after(row.id, sending);
    }
    return "DONE";
  }

  /**
   * Whether an order gets a note because its channel is closed to the bot,
   * which its author may ask elsewhere: one in a minute for each channel.
   */
  private async isToldClosed(
    row: OutgoingRow,
    { channel_id, author_id, proved }: OutgoingDeliveryRow,
  ): Promise<boolean> {
    const state = await this.deps.chat(row.server_id);
    if (!state || !canPostIn(state, author_id, channel_id)) return false;
    if (!maySend(row, author_id, proved)) return false;
    const off = await offIn(this.deps, row, state, channel_id);
    if (off?.code !== "QUIET" && off?.code !== "TURNED_PRIVATE") return false;
    const place = `${row.server_id}\n${channel_id}`;
    return this.toldIn.allows(place, this.deps.now());
  }

  /** Says under an order that it never went out, and why. */
  async end(order: Order<OrderTodo>, why: Why): Promise<void> {
    const db = await this.deps.db();
    const row = await outgoingById(db, webhookIdOf(order.who));
    if (!row) return;
    await this.endWith(db, row, this.deliveryOf(row, order), NEVER_SENT[why]);
  }

  private deliveryOf(
    row: OutgoingRow,
    { message, todo, proved }: Order<OrderTodo>,
  ): OutgoingDeliveryRow {
    const waits = isPulled(row);
    return {
      id: deliveryIdOf(row.id, "message", message.id),
      webhook_id: row.id,
      // What it waited counts: it is too late 15 minutes after the message.
      at: message.createdAt,
      result: "WAITING",
      status: null,
      reason: null,
      tries: waits ? 0 : 1,
      channel_id: message.channelId,
      message_id: message.id,
      author_id: message.authorId,
      author_name: message.authorName,
      proved,
      root_id: todo.rootId,
      next_at: waits ? null : this.at(this.deps.now() + TRY_ENDS_MS),
      body_sealed: null,
      note_id: `out-${randomUUID()}`,
      ...{ event: "message", lent_until: null, lease: null, acked_at: null },
    };
  }

  /** Its row is what makes sure that the chat is told, and told once. */
  private async endWith(
    db: IRelationalDb<OutgoingDB>,
    row: OutgoingRow,
    delivery: OutgoingDeliveryRow,
    why: string,
  ): Promise<void> {
    const failed: OutgoingDeliveryRow = {
      ...delivery,
      ...{ result: "FAILED", tries: 0, reason: capital(why) },
      next_at: this.at(this.deps.now() + TRY_ENDS_MS),
    };
    if (!(await addDelivery(db, failed))) return;
    void this.aside("telling of a message that wasn't sent", () =>
      this.tell(db, row, failed),
    );
  }

  /** Which webhook a message is for, by its word or by the talk it is in. */
  private async meantBy(
    db: IRelationalDb<OutgoingDB>,
    message: ReadMessage,
  ): Promise<
    | {
        row: OutgoingRow;
        text: string;
        rootId: string;
        reason: Reason;
        after?: string;
      }
    | undefined
  > {
    const rows = await outgoingOf(db, message.serverId);
    if (rows.length === 0) return undefined;
    const talk = message.replyToId
      ? await this.talkAt(db, message.replyToId)
      : undefined;
    // Only what the service said, and what the talk began with.
    const goesOn =
      talk && (talk.kind === "ANSWER" || talk.message_id === talk.root_id);
    for (const row of rows) {
      const text = afterWord(message.content, row.word);
      if (text === undefined) continue;
      const isSame = goesOn && talk.webhook_id === row.id;
      const rootId = isSame ? talk.root_id : message.id;
      const after = isSame ? talk.after : undefined;
      return { row, text, rootId, reason: "mention", after };
    }
    const row = goesOn && rows.find(({ id }) => id === talk.webhook_id);
    if (!row) return undefined;
    const text = message.content.trim();
    const { root_id: rootId, after } = talk;
    return { row, text, rootId, reason: "reply", after };
  }

  /** The talk a message is in, also one whose first order isn't out yet. */
  private async talkAt(
    db: IRelationalDb<OutgoingDB>,
    messageId: string,
  ): Promise<
    | (Pick<TalkRow, "message_id" | "webhook_id" | "root_id" | "kind"> & {
        after?: string;
      })
    | undefined
  > {
    const talk = await talkOf(db, messageId);
    if (talk) return talk;
    const begun = await this.deps.talkBegunBy(messageId);
    return (
      begun && {
        ...{ message_id: messageId, root_id: messageId, after: messageId },
        ...{ webhook_id: webhookIdOf(begun.who), kind: "SAID" as const },
      }
    );
  }

  /**
   * Why a message doesn't go out, as things are now; null when it does. After
   * an update the list of messages can be behind, so what a new order belongs
   * to may not be found: it goes out without that text. One that was written
   * before has the text in it, and is held back unless it is surely there.
   */
  private async whyNot(
    row: OutgoingRow,
    delivery: OutgoingDeliveryRow,
    isNew = false,
    known?: ServerState,
  ): Promise<string | null> {
    const { channel_id: channelId, author_id: authorId } = delivery;
    const state = known ?? (await this.deps.chat(row.server_id));
    if (!state) return CHAT_DELETED;
    if (isPulled(row) && !this.keeping.isOffered) {
      return "Your workspace doesn't check who is writing, so nobody can pick it up.";
    }
    if (delivery.event === "test") {
      const standing = await standingOf(this.deps, row, state);
      if (standing !== "ON") return NOT_ON[standing];
      return row.made_by === authorId ? null : "Somebody else runs it now.";
    }
    const off = await offIn(this.deps, row, state, channelId);
    if (off) return off.why;
    if (
      !isMember(state, authorId) ||
      !visibleChannelIds(state, authorId).has(channelId) ||
      !maySend(row, authorId, delivery.proved) ||
      (await this.deps.isShutOut(row.server_id, authorId))
    ) {
      return "Its author may not use this webhook.";
    }
    const { message_id: messageId, root_id: rootId } = delivery;
    const isThere = (message: ReadMessage | undefined) =>
      message?.deleted === false &&
      message.serverId === row.server_id &&
      message.channelId === channelId;
    const message = messageId ? await this.deps.find(messageId) : undefined;
    if (!isThere(message)) return MESSAGE_DELETED;
    const mayGo = (other: ReadMessage | undefined) =>
      isThere(other) || (isNew && !other);
    if (rootId !== messageId) {
      const root = rootId ? await this.deps.find(rootId) : undefined;
      if (!mayGo(root)) return MESSAGE_DELETED;
    }
    // Its text goes along.
    const quotedId = message?.replyToId;
    if (quotedId && quotedId !== rootId) {
      if (!mayGo(await this.deps.find(quotedId))) {
        return "The message that it replies to was deleted.";
      }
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

  /** Sends and tells what is due, of this server or of one that stopped. */
  async sendDue(): Promise<void> {
    void this.byKey.uses.save();
    try {
      const db = await this.deps.db();
      const now = this.deps.now();
      const due = await dueDeliveries(db, now, AT_ONCE);
      for (const seen of due) {
        const work = this.aside("sending a message once more", async () => {
          const row = await outgoingById(db, seen.webhook_id);
          if (seen.result === "WAITING" && seen.next_at === null) {
            if (row) return this.notPulled(row, seen);
            const why = { status: null, reason: null, next_at: null };
            await endTry(db, seen, { result: "FAILED", ...why });
            return;
          }
          if (seen.result !== "WAITING") {
            // Days later, it would only puzzle whoever reads it.
            if (now > Date.parse(seen.at) + TELL_FOR_MS) {
              return endTelling(db, seen);
            }
            const next = now + this.untilNextTelling(seen, now);
            const over = await claimTelling(db, seen, next);
            if (row && over) await this.tell(db, row, over);
            return;
          }
          const claimed = await claimDelivery(db, seen, now + TRY_ENDS_MS);
          if (!row || !claimed) return;
          const { status, reason } = seen;
          const mine = { ...claimed, status, reason };
          const why = await this.whyNot(row, mine);
          if (why === null) return this.send(db, row, mine);
          const end = { status: mine.status, reason: why, next_at: null };
          await endTry(db, mine, { result: "FAILED", ...end });
        });
        if (seen.result === "WAITING") this.events.after(seen.webhook_id, work);
      }
      // After the orders that are due, which go first.
      await this.events.look();
      void this.aside("looking what bots get beside their orders", async () => {
        await this.reading.look();
        await this.passing.look();
      });
      this.isLost = false;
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

  /** Nobody asked for it in time, or nobody said that they have it. */
  private async notPulled(
    row: OutgoingRow,
    delivery: OutgoingDeliveryRow,
  ): Promise<void> {
    const late = delivery.tries === 0 ? NOT_PICKED_UP : NEVER_CONFIRMED;
    // It is over even if the chat can't be read right now. Otherwise it would
    // be the first that is due in each round, and hold up all other chats.
    const why = await this.whyNot(row, delivery).catch(() => null);
    await this.endPulled(row, delivery, why ?? late);
  }

  /**
   * Ends an order that waited to be pulled. Somebody waited for it, so the
   * chat is told, unless there is nothing left to say it under.
   */
  private async endPulled(
    row: OutgoingRow,
    delivery: OutgoingDeliveryRow,
    reason: string,
  ): Promise<void> {
    const db = await this.deps.db();
    const isGone = reason === CHAT_DELETED || reason === MESSAGE_DELETED;
    if (!isGone) {
      // Its program had it, and may have done it.
      const isUnsure =
        delivery.lease !== null &&
        reason !== CANT_OPEN &&
        !reason.startsWith(UNCLEAR);
      const why = {
        status: null,
        reason: isUnsure ? `${UNCLEAR}: ${small(reason)}` : reason,
      };
      return this.over(db, row, delivery, "FAILED", why);
    }
    const end = { status: null, reason, next_at: null };
    await endTry(db, delivery, { result: "FAILED", ...end });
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
      return this.over(db, row, delivery, "SENT", { status, reason: null });
    }
    const reason = capital(outcome.why);
    const wait = AGAIN_AFTER_MS.at(delivery.tries - 1);
    const next = this.at(this.deps.now() + (wait ?? 0));
    if (outcome.is === "again" && wait && next <= this.lastMoment(delivery)) {
      const end = { status, reason, next_at: next };
      await endTry(db, delivery, { result: "WAITING", ...end });
      return;
    }
    await this.over(db, row, delivery, "FAILED", { status, reason });
  }

  /** Notes what became of it, and that the chat has still to hear of it. */
  private async over(
    db: IRelationalDb<OutgoingDB>,
    row: OutgoingRow,
    delivery: OutgoingDeliveryRow,
    result: "SENT" | "FAILED",
    why: Pick<OutgoingDeliveryRow, "status" | "reason">,
  ): Promise<void> {
    const next_at = this.at(this.deps.now() + TRY_ENDS_MS);
    const ended = await endTry(db, delivery, { result, ...why, next_at });
    if (ended) await this.tell(db, row, ended);
  }

  /**
   * A 📨 or a note. Each can be made twice and is there once. When it fails,
   * it is due again.
   */
  private async tell(
    db: IRelationalDb<OutgoingDB>,
    row: OutgoingRow,
    delivery: OutgoingDeliveryRow,
  ): Promise<void> {
    const { result, tries, reason } = delivery;
    if (result === "SENT") await this.showTaken(row, delivery);
    else {
      const what = tries === 0 ? "This wasn't sent" : "This didn't arrive";
      // Which number it was stands with its deliveries, for its maker.
      const why = (reason ?? "").replace(
        /^The service answered \d+\.$/,
        "The service didn't take it.",
      );
      const text = why.startsWith(UNCLEAR) ? why : `${what}: ${small(why)}`;
      await this.note(row, delivery, text);
    }
    await endTelling(db, delivery);
  }

  /** The longer it hasn't worked, the longer until the next time. */
  private untilNextTelling = ({ at }: OutgoingDeliveryRow, now: number) =>
    Math.min(Math.max(now - Date.parse(at), TRY_ENDS_MS), TELL_EVERY_MS);

  private lastMoment = ({ at }: Pick<OutgoingDeliveryRow, "at">) =>
    this.at(Date.parse(at) + TOO_LATE_MS);

  private async tried(
    row: OutgoingRow,
    delivery: OutgoingDeliveryRow,
  ): Promise<Outcome> {
    const { id, tries, status, reason, body_sealed: body } = delivery;
    if (
      tries > AGAIN_AFTER_MS.length + 1 ||
      this.at() > this.lastMoment(delivery)
    ) {
      const last = reason ?? "The service couldn't be reached in time.";
      return { is: "refused", status, why: small(last) };
    }
    let text: string;
    try {
      if (!this.box || !body) throw new Error("nothing to send");
      text = this.box.open(body, forBody(id));
    } catch {
      return CANT_SEND;
    }
    return this.sendOnce(row, { delivery: id, body: text });
  }

  /** Sends something to the service's address, and says how it went. */
  private async sendOnce(
    row: OutgoingRow,
    what: { delivery: string; body: string },
  ): Promise<Outcome> {
    let address: string;
    let secret: string | null;
    try {
      if (!this.box) throw new Error("nothing to open it with");
      address = this.box.open(row.address_sealed, forAddress(row.id));
      secret =
        row.secret_sealed &&
        this.box.open(row.secret_sealed, forSecret(row.id));
    } catch {
      return CANT_SEND;
    }
    return deliver(address, secret, what, this.net);
  }

  private get net(): Pick<Sending, "named" | "find"> {
    return { named: this.deps.named, find: this.deps.lookUp };
  }

  private async showTaken(
    row: OutgoingRow,
    { message_id: messageId }: OutgoingDeliveryRow,
  ): Promise<void> {
    const message = messageId && (await this.deps.find(messageId));
    if (!message || message.deleted) return;
    await within(
      WRITING_MS,
      this.deps.react(message.id, TOOK, webhookAuthor(row.id)),
    );
  }

  /** Says under a message what became of it. Not a part of the talk. */
  private async note(
    row: OutgoingRow,
    delivery: OutgoingDeliveryRow,
    content: string,
  ): Promise<void> {
    const { message_id: messageId, channel_id: channelId } = delivery;
    const state = await this.deps.chat(row.server_id);
    if (!state || !messageId) return;
    // Nobody could read it, or it would stand under nothing.
    if (!state.channels.some(({ id }) => id === channelId)) return;
    if ((await this.deps.find(messageId))?.deleted) return;
    await within(
      WRITING_MS,
      this.deps.post({
        ...messageBy(row, state, channelId),
        // One that 1.18.6 began has an id by chance itself.
        id: delivery.note_id ?? `out-${delivery.id}`,
        content,
        mayBeThere: true,
        replyToId: messageId,
      }),
    );
  }

  /** Takes an answer to a message, or says why not. Never throws. */
  answer(token: string, request: AnswerRequest): Promise<WebhookReply> {
    return this.answering.answer(token, request);
  }

  // ── cleaning up ─────────────────────────────────────────────────────────

  /** Forgets what is old, and the webhooks of chats that are gone. */
  async tidy(): Promise<void> {
    try {
      const db = await this.deps.db();
      await forgetOldOutgoing(db, this.deps.now());
      await this.passing.settle();
      for (const serverId of await serversWithOutgoing(db)) {
        if (!(await this.deps.isGone(serverId))) continue;
        for (const { id } of await outgoingOf(db, serverId)) {
          await removeOutgoing(db, id);
        }
      }
      await this.addresses.sweep();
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

const viaOf = (row: OutgoingRow) =>
  isPulled(row) ? ("PULL" as const) : ("PUSH" as const);

const noAddress = () =>
  refused("Paste the address of the service.", "INVALID_ADDRESS");
const needsNoAddress = () =>
  refused(
    "A bot whose program picks its messages up has no address.",
    "INVALID_ADDRESS",
  );

const makerOf = (row: OutgoingRow, state: ServerState) =>
  state.members.find((m) => m.id === row.made_by)?.name ?? row.made_by_name;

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
  event: row.event,
  lentUntil: row.result === "WAITING" ? row.lent_until : null,
  acknowledgedAt: row.acked_at,
});
