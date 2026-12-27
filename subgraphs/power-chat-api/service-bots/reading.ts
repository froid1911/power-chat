/**
 * Services that read along: they get every message that people write in some
 * channels, and not only what is written to them. Only the owner of one
 * switches that on, for single channels, and it ends by itself whenever what
 * the channel was told of it doesn't hold any more ({@link whyOff}).
 *
 * A channel is told before the first message goes out, and when it ends. What
 * is written between the two is read, and nothing else. The table in
 * reading-store.ts has the steps, and each is taken by {@link goOn}: whoever
 * changes something calls {@link settle}, and what a stopped server left is
 * taken up by {@link look}.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { randomUUID } from "node:crypto";
import { isBotMember } from "../bots/author.js";
import { refused } from "../bots/input.js";
import type { ReadMessage } from "../bots/message.js";
import type { OutgoingBy, OutgoingDeps } from "../outgoing.js";
import { BODY_VERSION, type ChannelMessageBody } from "../outgoing-bodies.js";
import { placeIn, short } from "../outgoing-request.js";
import { channelsOf, messageBy, offIn, quietIn } from "../outgoing-standing.js";
import {
  isPulled,
  type OutgoingDB,
  outgoingById,
  type OutgoingRow,
} from "../outgoing-store.js";
import {
  isMember,
  type ServerState,
  visibleChannelIds,
} from "../permissions.js";
import type { Said } from "../spoken/todo.js";
import { isWebhookAuthor, webhookAuthor } from "../webhook-author.js";
import { channelFor } from "../webhook-input.js";
import { asMessage } from "../webhook-mentions.js";
import { reasonOf, within, WRITING_MS } from "../webhook-intake.js";
import {
  EVENT_TOO_LATE_MS,
  type KindOfEvent,
  type NewEvent,
  type Ready,
} from "./events.js";
import type { ServiceEventRow } from "./events-store.js";
import {
  allReading,
  beginReading,
  moveReading,
  readingIn,
  type ReadingRow,
  type WhyNot,
} from "./reading-store.js";

type Db = IRelationalDb<OutgoingDB>;

/** What Outgoing does for this. */
export type ReadingParts = {
  /** Whether anything goes out: not without its key, or while it stops. */
  isOn(): boolean;
  /** Throws where nothing can go out at all. */
  assertOn(): void;
  /** Throws for whoever isn't signed in, and where nobody can be. */
  assertProved(by: OutgoingBy): void;
  own(db: Db, serverId: string, webhookId: string): Promise<OutgoingRow>;
  changing(serverId: string, change: (db: Db) => Promise<void>): Promise<void>;
  note(events: readonly NewEvent[]): Promise<() => void>;
  aside(what: string, task: () => Promise<void>): void;
  /** What a service calls a person; null when its key can't be opened. */
  aliasFor(row: OutgoingRow, userId: string): string | null;
};

const MOST_A_MINUTE = 120;
const A_MINUTE = 60_000;
/** The steps that one can take in a row, and some more. */
const MOST_STEPS = 6;

/** What only stands still: it goes on when its reason is gone. */
const RESTS: ReadonlySet<WhyNot | null> = new Set(["PAUSED", "NO_SIGN_IN"]);

/** Goes on after "Fleet no longer reads along here:". */
const WHY: Record<WhyNot, string> = {
  SWITCHED_OFF: "whoever runs it switched that off.",
  PAUSED: "it is paused.",
  NO_SIGN_IN: "this server doesn't check any more who is writing.",
  MAKER_GONE: "whoever ran it is no longer an administrator.",
  OTHER_OWNER: "somebody else runs it now.",
  CHANNEL_GONE: "it isn't in this channel any more.",
  QUIET: "it was told to be quiet.",
  TURNED_PRIVATE: "this channel became private.",
  DELETED: "it was deleted.",
};
const CANT_OPEN =
  "This server can't open the bot's settings any more. Whoever runs it has to enter its address again.";
const NOT_THERE = "It doesn't read along there any more.";
const ENDED = {
  sure: NOT_THERE,
  unclear:
    "It isn't clear whether this arrived: it doesn't read along there any more.",
};

const nothing = () => undefined;
const newNote = () => `out-${randomUUID()}`;
/** Where its messages go, as members are told; empty for a program. */
const goesTo = (row: OutgoingRow) => (isPulled(row) ? "" : row.host);

export class ReadingAlong {
  /** The whole table as it was read last; null until then. */
  private rows: ReadingRow[] | null = null;
  private reads = 0;
  private newest = 0;
  private lookedAt = -Infinity;

  constructor(
    private readonly deps: OutgoingDeps,
    private readonly parts: ReadingParts,
  ) {}

  private async known(): Promise<ReadingRow[]> {
    return this.rows ?? this.readAgain();
  }

  /** Also before people are told of it: another server may have changed it. */
  async readAgain(): Promise<ReadingRow[]> {
    const nth = ++this.reads;
    const rows = await allReading(await this.deps.db());
    // One that was asked later and came first knows better.
    if (nth < this.newest) return rows;
    this.newest = nth;
    return (this.rows = rows);
  }

  // ── what is told of it ──────────────────────────────────────────────────

  /** The channels where its owner wants it, also while it is paused. */
  async wantedIn({ id }: OutgoingRow): Promise<string[]> {
    return (await this.known())
      .filter((one) => one.webhook_id === id && one.state !== "STOPPING")
      .map((one) => one.channel_id);
  }

  /** The channels where it reads right now, if it works at all. */
  async readsIn(row: OutgoingRow, state: ServerState): Promise<string[]> {
    return (await this.known())
      .filter(
        (one) =>
          one.webhook_id === row.id &&
          one.state === "ON" &&
          one.by_id === row.made_by &&
          !quietIn(row).includes(one.channel_id) &&
          !turnedPrivate(one, state),
      )
      .map((one) => one.channel_id);
  }

  // ── switching it on and off ─────────────────────────────────────────────

  /**
   * For its owner. `isPrivate` is how they saw the channel: what they read
   * there before they said yes has to hold.
   */
  async change(
    by: OutgoingBy,
    webhookId: string,
    channelId: string,
    { on, isPrivate }: { on: boolean; isPrivate: boolean },
  ): Promise<void> {
    this.parts.assertOn();
    // To end it, nobody has to prove more than for the other settings.
    if (on) {
      if (!this.deps.provesPeople()) {
        throw refused(
          "This server doesn't check who is writing, so no bot can read along here.",
          "NEEDS_SIGN_IN",
        );
      }
      this.parts.assertProved(by);
    }
    const { serverId, state, actor } = by;
    await this.parts.changing(serverId, async (db) => {
      const row = await this.parts.own(db, serverId, webhookId);
      if (row.made_by !== actor) {
        throw refused("Only whoever runs this bot can do that.", "NOT_YOURS");
      }
      const place = { webhook_id: webhookId, channel_id: channelId };
      const before = await readingIn(db, place);
      if (!on) {
        if (before) await this.stopNow(db, before, "SWITCHED_OFF");
        return;
      }
      const isOn = before && before.state !== "STOPPING";
      if (isOn && before.by_id === actor) return;
      const off = await offIn(this.deps, row, state, channelId, isPulled(row));
      if (off && off.code !== "PAUSED") {
        throw refused(off.why.replaceAll("webhook", "bot"), off.code);
      }
      const channel = channelFor(state, channelId);
      // For a paused one, nobody has looked at its channels yet.
      const isIts =
        channelsOf(row, state).includes(channelId) &&
        visibleChannelIds(state, actor).has(channelId);
      if (!channel || !isIts) {
        throw refused("This bot isn't in this channel.", "CHANNEL_GONE");
      }
      if (channel.private !== isPrivate) {
        throw refused(
          `This channel is ${channel.private ? "private" : "open to everyone"} now. Look at it again, and then switch it on.`,
          "CHANGED_SINCE",
        );
      }
      if (!isPulled(row) && !row.host) {
        throw refused("This bot has no address yet.", "INVALID_ADDRESS");
      }
      await beginReading(db, {
        ...{ ...place, server_id: serverId, by_id: actor, since: null },
        state: off ? "RESTING" : "STARTING",
        ...{ was_private: isPrivate, goes_to: goesTo(row) },
        ...{ note_id: newNote(), why: off ? "PAUSED" : null },
      });
    });
    await this.settle(serverId);
  }

  /** A service is deleted: its channels are told first. */
  async end({ id, server_id }: OutgoingRow): Promise<void> {
    const db = await this.deps.db();
    for (const reading of await allReading(db)) {
      if (reading.webhook_id === id) await this.stopNow(db, reading, "DELETED");
    }
    await this.settle(server_id);
  }

  /** Not beside a step that is being taken: that could undo or outlast it. */
  private stopNow(db: Db, place: ReadingRow, why: WhyNot): Promise<void> {
    return this.oneByOne(place, async () => {
      for (;;) {
        const now = await readingIn(db, place);
        // Another server may take a step in between.
        if (!now || (await this.stop(db, now, why))) return;
      }
    });
  }

  private oneByOne(
    { webhook_id, channel_id }: ReadingRow,
    task: () => Promise<void>,
  ): Promise<void> {
    return this.deps.lock(`reading:${webhook_id}:${channel_id}`, task);
  }

  /** From here on it reads nothing there; the channel is told by goOn. */
  private async stop(db: Db, seen: ReadingRow, why: WhyNot): Promise<boolean> {
    if (seen.state === "STOPPING") return true;
    // What was told last is that it doesn't, or nothing at all.
    const isUntold =
      seen.state === "RESTING" ||
      (seen.state === "STARTING" && !(await this.deps.find(seen.note_id)));
    if (isUntold) {
      const rests = { state: "RESTING" as const, why, since: null };
      return moveReading(db, seen, RESTS.has(why) ? rests : null, ENDED);
    }
    const change = { state: "STOPPING" as const, note_id: newNote(), why };
    return moveReading(db, seen, { ...change, since: null }, ENDED);
  }

  // ── one step after the other ────────────────────────────────────────────

  /** Brings a chat's channels up to date with what holds now, and tells them. */
  async settle(serverId?: string): Promise<void> {
    for (const reading of await this.readAgain()) {
      if (serverId !== undefined && reading.server_id !== serverId) continue;
      try {
        await this.oneByOne(reading, () => this.goOnWith(reading));
      } catch (error) {
        // It stays where it is, and is tried again with the next look.
        this.deps.warn(
          `couldn't tell a channel who reads along: ${reasonOf(error)}`,
        );
      }
    }
  }

  /** The same without anybody waiting for it. */
  settleSoon(serverId: string): void {
    this.parts.aside("telling a channel who reads along", () =>
      this.settle(serverId),
    );
  }

  /** The same for all chats, at most once a minute. */
  async look(): Promise<void> {
    const now = this.deps.now();
    if (now - this.lookedAt < A_MINUTE) return;
    this.lookedAt = now;
    await this.settle();
  }

  private async goOnWith(place: ReadingRow): Promise<void> {
    const db = await this.deps.db();
    let hasMoved = false;
    for (let step = 0; step < MOST_STEPS; step++) {
      const reading = await readingIn(db, place);
      if (!reading || !(await this.goOn(db, reading))) break;
      hasMoved = true;
    }
    if (!hasMoved) return;
    await this.readAgain();
    this.deps.changed(place.server_id);
  }

  /** Takes the next step; false when there is none. */
  private async goOn(db: Db, reading: ReadingRow): Promise<boolean> {
    const row = await outgoingById(db, reading.webhook_id);
    const state = row && (await this.deps.chat(reading.server_id));
    // Nobody is left to be told.
    if (!row || !state || !channelFor(state, reading.channel_id)) {
      await moveReading(db, reading, null, ENDED);
      return true;
    }
    if (reading.state === "STOPPING") {
      const { why } = reading;
      const said = `${row.name} no longer reads along here: ${WHY[why ?? "SWITCHED_OFF"]}`;
      await this.tell(row, state, reading, said);
      const rests = { state: "RESTING" as const };
      return moveReading(db, reading, RESTS.has(why) ? rests : null);
    }
    const off = await this.whyOff(row, state, reading);
    if (off) {
      if (reading.state === "RESTING" && RESTS.has(off)) return false;
      return this.stop(db, reading, off);
    }
    const goes_to = goesTo(row);
    if (reading.state === "STARTING" && reading.goes_to === goes_to) {
      const owner = state.members.find(({ id }) => id === row.made_by);
      const by = owner?.name ?? row.made_by_name;
      const where = goes_to
        ? `${goes_to}, which ${by} runs`
        : `${by}'s program`;
      const said = `${row.name} reads along here from now on. Every message that people write in this channel goes to ${where}. What was written before doesn't.`;
      await this.tell(row, state, reading, said);
      const since = new Date(this.deps.now()).toISOString();
      return moveReading(db, reading, { state: "ON", since, why: null });
    }
    if (reading.state === "ON" && reading.goes_to === goes_to) return false;
    // It goes on after a rest, or its messages go to another place now: the
    // channel is told before anything more is read.
    const again = { state: "STARTING" as const, note_id: newNote(), goes_to };
    return moveReading(db, reading, { ...again, since: null }, ENDED);
  }

  /** Why it doesn't read along in a channel as things are now, or null. */
  private async whyOff(
    row: OutgoingRow,
    state: ServerState,
    reading: ReadingRow,
  ): Promise<WhyNot | null> {
    if (row.made_by !== reading.by_id) return "OTHER_OWNER";
    if (turnedPrivate(reading, state)) return "TURNED_PRIVATE";
    if (!this.deps.provesPeople()) return "NO_SIGN_IN";
    return (
      (await offIn(this.deps, row, state, reading.channel_id))?.code ?? null
    );
  }

  /** Written once, however often it is tried. It mentions nobody. */
  private async tell(
    row: OutgoingRow,
    state: ServerState,
    { note_id: id, channel_id: channelId }: ReadingRow,
    said: string,
  ): Promise<void> {
    const people = await this.deps.people(row.server_id, state);
    await within(
      WRITING_MS,
      this.deps.post({
        ...messageBy(row, state, channelId),
        ...{ id, content: asMessage(said, people, false) },
        ...{ mayBeThere: true, replyToId: null },
      }),
    );
  }

  // ── what people write ───────────────────────────────────────────────────

  /**
   * Notes a message for those that read along where it is written, before it
   * is stored; what this answers is called once it is. `meant` are those that
   * it is an order to: they get it as that and not twice. Never throws, as no
   * message has to wait for this or fails because of it.
   */
  async heard(
    { message, state, conversation }: Said,
    meant: readonly string[],
  ): Promise<() => void> {
    const { authorId, serverId, channelId } = message;
    if (!this.parts.isOn()) return nothing;
    if (conversation || !message.content.trim()) return nothing;
    if (isBotMember(authorId) || isWebhookAuthor(authorId)) return nothing;
    try {
      const all = (await this.known()).filter(
        (one) =>
          one.state === "ON" &&
          one.server_id === serverId &&
          one.channel_id === channelId,
      );
      if (all.some((one) => turnedPrivate(one, state)))
        this.settleSoon(serverId);
      const here = all.filter(
        (one) =>
          !turnedPrivate(one, state) &&
          !meant.includes(webhookAuthor(one.webhook_id)),
      );
      if (here.length === 0) return nothing;
      return await this.parts.note(
        here.map(({ webhook_id: webhookId }) => ({
          ...{ webhookId, event: "channel_message", channelId },
          subject: message.id,
        })),
      );
    } catch (error) {
      this.deps.warn(
        `a message isn't read along: it couldn't be noted: ${reasonOf(error)}`,
      );
      return nothing;
    }
  }

  /** What {@link ServiceEvents} asks about each one that is to go out. */
  readonly kind: KindOfEvent = {
    most: {
      ...{ count: MOST_A_MINUTE, withinMs: A_MINUTE },
      why: `At most ${MOST_A_MINUTE} messages a minute go out. Those that came after that in this minute don't.`,
    },
    ready: (row, event) => this.ready(row, event),
  };

  private async ready(
    row: OutgoingRow,
    event: ServiceEventRow,
  ): Promise<Ready> {
    const { channel_id: channelId, subject } = event;
    const { server_id: serverId } = row;
    const db = await this.deps.db();
    const place = { webhook_id: row.id, channel_id: channelId };
    const reading = await readingIn(db, place);
    if (reading?.state !== "ON" || !reading.since) return { ended: NOT_THERE };
    const state = await this.deps.chat(serverId);
    if (!state) return { ended: "This chat was deleted." };
    const isMoved = reading.goes_to !== goesTo(row);
    if (isMoved || (await this.whyOff(row, state, reading))) {
      this.settleSoon(serverId);
      return { ended: NOT_THERE };
    }
    const message = await this.deps.find(subject);
    if (!message) return "LATER";
    const isHere = (one: ReadMessage) =>
      !one.deleted && one.serverId === serverId && one.channelId === channelId;
    if (!isHere(message)) return { ended: "The message was deleted." };
    if (message.createdAt < reading.since) {
      return { ended: "It was written before the bot read along there." };
    }
    const { authorId, replyToId } = message;
    if (
      !isMember(state, authorId) ||
      !visibleChannelIds(state, authorId).has(channelId) ||
      (await this.deps.isShutOut(serverId, authorId))
    ) {
      return { ended: "Its author is no longer in this channel." };
    }
    const alias = this.parts.aliasFor(row, authorId);
    if (alias === null) return { ended: CANT_OPEN };
    const quoted = replyToId ? await this.deps.find(replyToId) : undefined;
    const mayQuote =
      quoted !== undefined &&
      isHere(quoted) &&
      (quoted.authorId === webhookAuthor(row.id) ||
        // Nothing older, and nothing of the others, comes in by a reply.
        (quoted.createdAt >= reading.since &&
          !isBotMember(quoted.authorId) &&
          !isWebhookAuthor(quoted.authorId)));
    const body: ChannelMessageBody = {
      ...{ version: BODY_VERSION, event: "channel_message" },
      delivery: event.id,
      bot: { id: row.id, name: row.name },
      ...placeIn(state, serverId, channelId),
      sentAt: event.at,
      expiresAt: new Date(
        Date.parse(event.at) + EVENT_TOO_LATE_MS,
      ).toISOString(),
      messages: [
        {
          id: message.id,
          url: await this.deps.linkTo(message),
          sentAt: message.createdAt,
          text: short(message.content),
          saidBy: "member",
          author: { id: alias, name: message.authorName },
          inReplyTo: mayQuote
            ? { text: short(quoted.content), author: quoted.authorName }
            : null,
        },
      ],
    };
    return { body };
  }
}

/** Whoever is on its list was decided without this bot. */
const turnedPrivate = (
  { channel_id, was_private }: ReadingRow,
  state: ServerState,
): boolean => !!channelFor(state, channel_id)?.private && !was_private;
