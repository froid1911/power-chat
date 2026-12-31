/**
 * What a service gets from a channel beside its orders. Only its owner
 * switches that on, for single channels, and it ends by itself whenever what
 * the channel was told of it doesn't hold any more ({@link ToldChannels.whyOff}).
 *
 * A channel is told before the first goes out, and when it ends. What comes
 * between the two goes out, and nothing else. The table in told-store.ts has
 * the steps, and each is taken by {@link ToldChannels.goOn}: whoever changes
 * something calls {@link ToldChannels.settle}, and what a stopped server left
 * is taken up by {@link ToldChannels.look}.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { randomUUID } from "node:crypto";
import { refused } from "../bots/input.js";
import type { OutgoingBy, OutgoingDeps } from "../outgoing.js";
import {
  channelsOf,
  messageBy,
  type Off,
  offIn,
  quietIn,
} from "../outgoing-standing.js";
import {
  isPulled,
  type OutgoingDB,
  outgoingById,
  type OutgoingRow,
} from "../outgoing-store.js";
import { type ServerState, visibleChannelIds } from "../permissions.js";
import { channelFor } from "../webhook-input.js";
import { reasonOf, within, WRITING_MS } from "../webhook-intake.js";
import { asMessage } from "../webhook-mentions.js";
import {
  allTold,
  beginTold,
  moveTold,
  toldIn,
  type ToldRow,
  type ToldTable,
  type WhyNot,
} from "./told-store.js";

type Db = IRelationalDb<OutgoingDB>;

/** What Outgoing does for this. */
export type ToldParts = {
  /** Whether anything goes out: not without its key, or while it stops. */
  isOn(): boolean;
  /** Throws where nothing can go out at all. */
  assertOn(): void;
  /** Throws for whoever isn't signed in, and where nobody can be. */
  assertProved(by: OutgoingBy): void;
  own(db: Db, serverId: string, webhookId: string): Promise<OutgoingRow>;
  changing(serverId: string, change: (db: Db) => Promise<void>): Promise<void>;
  aside(what: string, task: () => Promise<void>): void;
};

const A_MINUTE = 60_000;
/** The steps that one can take in a row, and some more. */
const MOST_STEPS = 6;

/** What only stands still: it goes on when its reason is gone. */
const RESTS: ReadonlySet<WhyNot | null> = new Set(["PAUSED", "NO_SIGN_IN"]);

/** Goes on after "Fleet no longer reads along here:", and the like. */
const WHY: Record<WhyNot, string> = {
  SWITCHED_OFF: "whoever runs it switched that off.",
  PAUSED: "it is paused.",
  NO_SIGN_IN: "your workspace doesn't check any more who is writing.",
  MAKER_GONE:
    "whoever ran it is no longer an administrator, or can't open this chat any more.",
  OTHER_OWNER: "somebody else runs it now.",
  CHANNEL_GONE: "it isn't in this channel any more.",
  QUIET: "it was told to be quiet.",
  TURNED_PRIVATE: "this channel became private.",
  DELETED: "it was deleted.",
  NO_ADDRESS: "it has no such address here any more.",
};

const newNote = () => `out-${randomUUID()}`;
/** Where its messages go, as members are told; empty for a program. */
export const goesTo = (row: OutgoingRow) => (isPulled(row) ? "" : row.host);

/**
 * What a bot gets from a channel beside its orders, where the channel is told
 * of it. Each kind has a table of its own, and says how it is told.
 */
export abstract class ToldChannels {
  /** The whole table as it was read last; null until then. */
  private rows: ToldRow[] | null = null;
  private reads = 0;
  private newest = 0;
  private lookedAt = -Infinity;

  constructor(
    protected readonly deps: OutgoingDeps,
    protected readonly parts: ToldParts,
  ) {}

  /** Where it is kept what the channels were told. */
  protected abstract readonly table: ToldTable;
  /** Why what still waits from a channel ends when this does. */
  protected abstract readonly ended: { sure: string; unclear: string };
  /** Why it can't be switched on where nobody signs in. */
  protected abstract readonly needsSignIn: string;
  /** What a channel is told when it begins; `where` goes on after "to". */
  protected abstract begins(row: OutgoingRow, where: string): string;
  /** What it is told when it ends, before a colon and the reason. */
  protected abstract ends(row: OutgoingRow): string;
  /** What else has to hold, beside what holds for every kind. */
  protected offBeside(
    row: OutgoingRow,
    place: ToldRow,
  ): Promise<WhyNot | null> {
    void [row, place];
    return Promise.resolve(null);
  }

  protected async known(): Promise<ToldRow[]> {
    return this.rows ?? this.readAgain();
  }

  /** Also before people are told of it: another server may have changed it. */
  async readAgain(): Promise<ToldRow[]> {
    const nth = ++this.reads;
    const rows = await allTold(await this.deps.db(), this.table);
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

  /** The channels where it is on right now, if the bot works at all. */
  async onIn(row: OutgoingRow, state: ServerState): Promise<string[]> {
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
        throw refused(this.needsSignIn, "NEEDS_SIGN_IN");
      }
      this.parts.assertProved(by);
    }
    const { serverId, actor } = by;
    await this.parts.changing(serverId, async (db) => {
      const row = await this.parts.own(db, serverId, webhookId);
      if (row.made_by !== actor) {
        throw refused("Only whoever runs this bot can do that.", "NOT_YOURS");
      }
      const place = { webhook_id: webhookId, channel_id: channelId };
      const before = await toldIn(db, this.table, place);
      if (!on) {
        if (before) await this.stopNow(db, before, "SWITCHED_OFF");
        return;
      }
      const isOn = before && before.state !== "STOPPING";
      if (isOn && before.by_id === actor) return;
      const how = { channelId, isPrivate };
      const off = await assertItsChannel(this.deps, row, by, how);
      if (!isPulled(row) && !row.host) {
        throw refused("This bot has no address yet.", "INVALID_ADDRESS");
      }
      await beginTold(db, this.table, {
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
    for (const reading of await allTold(db, this.table)) {
      if (reading.webhook_id === id) await this.stopNow(db, reading, "DELETED");
    }
    await this.settle(server_id);
  }

  /** Not beside a step that is being taken: that could undo or outlast it. */
  private stopNow(db: Db, place: ToldRow, why: WhyNot): Promise<void> {
    return this.oneByOne(place, async () => {
      for (;;) {
        const now = await toldIn(db, this.table, place);
        // Another server may take a step in between.
        if (!now || (await this.stop(db, now, why))) return;
      }
    });
  }

  private oneByOne(
    { webhook_id, channel_id }: ToldRow,
    task: () => Promise<void>,
  ): Promise<void> {
    return this.deps.lock(`reading:${webhook_id}:${channel_id}`, task);
  }

  private move(
    db: Db,
    seen: ToldRow,
    to: Parameters<typeof moveTold>[3],
    why?: Parameters<typeof moveTold>[4],
  ): Promise<boolean> {
    return moveTold(db, this.table, seen, to, why);
  }

  /** From here on it gets nothing there; the channel is told by goOn. */
  private async stop(db: Db, seen: ToldRow, why: WhyNot): Promise<boolean> {
    if (seen.state === "STOPPING") return true;
    // What was told last is that it doesn't, or nothing at all.
    const isUntold =
      seen.state === "RESTING" ||
      (seen.state === "STARTING" &&
        !seen.since &&
        !(await this.deps.find(seen.note_id)));
    if (isUntold) {
      const rests = { state: "RESTING" as const, why, since: null };
      return this.move(db, seen, RESTS.has(why) ? rests : null, this.ended);
    }
    const change = { state: "STOPPING" as const, note_id: newNote(), why };
    return this.move(db, seen, { ...change, since: null }, this.ended);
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
          `couldn't tell a channel what a bot gets: ${reasonOf(error)}`,
        );
      }
    }
  }

  /** The same without anybody waiting for it. */
  settleSoon(serverId: string): void {
    this.parts.aside("telling a channel what a bot gets", () =>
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

  private async goOnWith(place: ToldRow): Promise<void> {
    const db = await this.deps.db();
    let hasMoved = false;
    for (let step = 0; step < MOST_STEPS; step++) {
      const reading = await toldIn(db, this.table, place);
      if (!reading || !(await this.goOn(db, reading))) break;
      hasMoved = true;
    }
    if (!hasMoved) return;
    await this.readAgain();
    this.deps.changed(place.server_id);
  }

  /** Takes the next step; false when there is none. */
  private async goOn(db: Db, reading: ToldRow): Promise<boolean> {
    const row = await outgoingById(db, reading.webhook_id);
    const state = row && (await this.deps.chat(reading.server_id));
    // Nobody is left to be told.
    if (!row || !state || !channelFor(state, reading.channel_id)) {
      await this.move(db, reading, null, this.ended);
      return true;
    }
    if (reading.state === "STOPPING") {
      const { why } = reading;
      const said = `${this.ends(row)}: ${WHY[why ?? "SWITCHED_OFF"]}`;
      await this.tell(row, state, reading, said);
      const rests = { state: "RESTING" as const };
      return this.move(db, reading, RESTS.has(why) ? rests : null);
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
      await this.tell(row, state, reading, this.begins(row, where));
      const since = new Date(this.deps.now()).toISOString();
      return this.move(db, reading, { state: "ON", since, why: null });
    }
    if (reading.state === "ON" && reading.goes_to === goes_to) return false;
    // It goes on after a rest, or its messages go to another place now: the
    // channel is told before anything more is read. `since` stays: with it,
    // `stop` knows that the channel was told last that it gets something.
    const again = { state: "STARTING" as const, note_id: newNote(), goes_to };
    return this.move(db, reading, again, this.ended);
  }

  /** Why it doesn't read along in a channel as things are now, or null. */
  protected async whyOff(
    row: OutgoingRow,
    state: ServerState,
    reading: ToldRow,
  ): Promise<WhyNot | null> {
    if (row.made_by !== reading.by_id) return "OTHER_OWNER";
    if (turnedPrivate(reading, state)) return "TURNED_PRIVATE";
    if (!this.deps.provesPeople()) return "NO_SIGN_IN";
    const off = await offIn(this.deps, row, state, reading.channel_id);
    return off?.code ?? this.offBeside(row, reading);
  }

  /** Written once, however often it is tried. It mentions nobody. */
  private async tell(
    row: OutgoingRow,
    state: ServerState,
    { note_id: id, channel_id: channelId }: ToldRow,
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
}

/** Whoever is on its list was decided without this bot. */
export const turnedPrivate = (
  { channel_id, was_private }: ToldRow,
  state: ServerState,
): boolean => !!channelFor(state, channel_id)?.private && !was_private;

/**
 * Refuses what an owner sets for a channel that the bot isn't in, or that
 * isn't as they saw it. A pause is no reason to, and is answered.
 */
export async function assertItsChannel(
  deps: Pick<OutgoingDeps, "isShutOut">,
  row: OutgoingRow,
  { state, actor }: Pick<OutgoingBy, "state" | "actor">,
  { channelId, isPrivate }: { channelId: string; isPrivate: boolean },
): Promise<Off | null> {
  const off = await offIn(deps, row, state, channelId);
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
  // Old channels may have no value, which is open to everyone.
  if (!!channel.private !== isPrivate) {
    throw refused(
      `This channel is ${channel.private ? "private" : "open to everyone"} now. Look at it again, and then switch it on.`,
      "CHANGED_SINCE",
    );
  }
  return off;
}
