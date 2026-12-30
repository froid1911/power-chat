/**
 * Somebody's own computer lends a bot its AI: their ChatGPT plan, or a model
 * that runs there. A small program on it calls this server and asks what
 * there is to do; nothing here ever calls the computer.
 *
 * A computer belongs to one person in one chat, and works only for bots that
 * this person runs, for as long as they are an administrator. What is asked
 * and answered goes through here and is neither kept nor logged.
 */
import { randomUUID } from "node:crypto";
import { Failed } from "../bot-ai/failures.js";
import { asList, asText, type Json } from "../bot-ai/providers.js";
import type { By } from "../bots/index.js";
import type { BotDeps } from "../bots/deps.js";
import { reasonOf } from "../bots/deps.js";
import { refused } from "../bots/input.js";
import { hasOwner } from "../bots/standing.js";
import { botById, type BotRow } from "../bots/store.js";
import { pieceIn } from "./asks.js";
import { CODE_MS, Codes } from "./codes.js";
import { Line, type Order, TIMES, type Times } from "./line.js";
import { type Offer, offersIn, short } from "./offers.js";
import { claimIn, isSame } from "./secret.js";
import {
  addComputer,
  type BotComputerRow,
  botsOn,
  changeComputer,
  computerById,
  computersWhere,
  dropComputer,
} from "./store.js";

export const MOST_COMPUTERS = 5;
const TICK_MS = 1_000;
/** How exactly it is kept when a computer was last there. */
const NOTE_SEEN_MS = 60_000;

/** Why a computer's call is refused. */
export class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
const notLinked = () =>
  new Refusal(401, "NOT_LINKED", "This computer isn't linked any more.");
const invalid = () =>
  new Refusal(400, "INVALID", "This server doesn't understand the request.");
const noComputer = () =>
  refused("You have no such computer any more.", "COMPUTER_NOT_FOUND");

type LinkFor = { serverId: string; owner: string; botName: string };
/** It has used its code, and isn't allowed yet. */
type Pending = {
  row: BotComputerRow;
  /** Its person said yes on the computer. */
  joined: boolean;
  /** Being added right now. */
  isTaken?: boolean;
  until: number;
  /** When it last called to hear whether it is allowed; null once it ended. */
  seenAt: number | null;
  wake: Set<() => void>;
};

/** What the bots do when something about a computer changes. */
export type ComputerHooks = {
  /** It is gone for these: they need another AI. */
  left(bots: readonly BotRow[]): Promise<void>;
};

/** What is known of the computer that a bot thinks on. */
export type Lent = {
  row: BotComputerRow;
  isOn: boolean;
  /** Null while it is off. */
  offer: Offer | null;
};

export class Computers {
  readonly times: Times = { ...TIMES };
  private readonly codes: Codes<LinkFor>;
  private readonly pending = new Map<string, Pending>();
  private readonly lines = new Map<string, Line>();
  /** Those that open apps show as on, and as what. */
  private readonly shownOn = new Map<
    string,
    { serverId: string; looks: string }
  >();
  private startedAt = 0;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly deps: Pick<
      BotDeps,
      "db" | "now" | "chat" | "isShutOut" | "isGone" | "changed" | "warn"
    >,
    private readonly hooks: ComputerHooks,
  ) {
    this.codes = new Codes(() => deps.now());
  }

  start(): void {
    this.startedAt = this.deps.now();
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.timer.unref();
  }

  stop(): void {
    clearInterval(this.timer);
    for (const line of this.lines.values()) line.stop();
    this.lines.clear();
    for (const id of [...this.pending.keys()]) this.dismiss(id);
    this.codes.end(() => true);
    this.shownOn.clear();
  }

  /** Every second: who went silent, and what nobody said yes to. */
  tick(): void {
    const now = this.deps.now();
    for (const [id, { until }] of this.pending) {
      if (until <= now) this.dismiss(id);
    }
    for (const line of this.lines.values()) line.tick();
    for (const [id, { serverId }] of [...this.shownOn]) {
      if (this.isOn(id)) continue;
      this.shownOn.delete(id);
      this.deps.changed(serverId);
    }
  }

  private lineOf(id: string): Line {
    const known = this.lines.get(id);
    if (known) return known;
    const { startedAt, times } = this;
    const line = new Line(startedAt, times, () => this.deps.now());
    this.lines.set(id, line);
    return line;
  }

  isOn(id: string): boolean {
    return this.lines.get(id)?.isOn ?? false;
  }
  /** On, and an AI is chosen there. */
  lends(id: string): boolean {
    return this.lines.get(id)?.lends ?? false;
  }
  /** Off, and not only for a moment. */
  isAway(id: string): boolean {
    return this.lineOf(id).isAway;
  }

  // ── linking, on the page ────────────────────────────────────────────────

  /** A code for a computer of the caller. It ends the one before. */
  async link({ serverId, actor }: By, bot: BotRow) {
    const db = await this.deps.db();
    const mine = await computersWhere(db, { serverId, owner: actor });
    if (mine.length >= MOST_COMPUTERS) {
      throw refused(
        `You can link at most ${MOST_COMPUTERS} computers with a chat. Remove one first.`,
        "TOO_MANY_COMPUTERS",
      );
    }
    this.codes.end((of) => of.serverId === serverId && of.owner === actor);
    for (const [id, { row }] of this.pending) {
      if (row.server_id === serverId && row.owner === actor) this.dismiss(id);
    }
    const of = { serverId, owner: actor, botName: bot.name };
    const { code, until } = this.codes.make(of);
    return { code, until: new Date(until).toISOString() };
  }

  /** The caller's own, those that wait for a yes at the end. */
  async list({ serverId, actor }: By) {
    const db = await this.deps.db();
    const rows = await computersWhere(db, { serverId, owner: actor });
    const bots = await botsOn(
      db,
      rows.map(({ id }) => id),
    );
    const now = this.deps.now();
    const waiting = [...this.pending.values()].filter(
      ({ row, joined, until }) =>
        joined &&
        until > now &&
        row.server_id === serverId &&
        row.owner === actor,
    );
    return [
      ...rows.map((row) => this.shown(row, bots)),
      ...waiting.map(({ row }) => ({
        ...this.shown(row, []),
        isWaiting: true,
      })),
    ];
  }

  private shown(row: BotComputerRow, bots: readonly BotRow[]) {
    const line = this.lines.get(row.id);
    const seenAt = line?.seenAt ?? null;
    const isWaiting = this.pending.has(row.id);
    return {
      id: row.id,
      name: row.name,
      system: row.system,
      version: row.version,
      linkedAt: isWaiting ? null : row.linked_at,
      lastSeenAt:
        seenAt === null ? row.last_seen_at : new Date(seenAt).toISOString(),
      isOn: !isWaiting && this.isOn(row.id),
      isWaiting,
      offers: (line?.offers ?? []).map(({ models, ...offer }) => ({
        ...offer,
        models: models.length,
      })),
      bots: bots
        .filter(({ computer_id }) => computer_id === row.id)
        .map(({ name }) => name),
    };
  }

  /** The person's yes or no in the app. Null when it isn't linked. */
  async allow({ serverId, actor }: By, id: string, allowed: boolean) {
    const pending = this.pending.get(id);
    if (
      !pending?.joined ||
      pending.isTaken ||
      pending.until <= this.deps.now() ||
      pending.row.server_id !== serverId ||
      pending.row.owner !== actor
    ) {
      throw noComputer();
    }
    if (!allowed) {
      this.dismiss(id);
      return null;
    }
    const at = new Date(this.deps.now()).toISOString();
    const row = { ...pending.row, linked_at: at, last_seen_at: at };
    // It stays among those that wait until then, or a call of it just now
    // would hear that it isn't linked.
    pending.isTaken = true;
    try {
      await addComputer(await this.deps.db(), row);
    } finally {
      pending.isTaken = false;
    }
    // It waited for this, so it is on, though its next call is still to come.
    if (pending.seenAt !== null) this.lineOf(id).seenAt = pending.seenAt;
    this.dismiss(id);
    return this.shown(row, []);
  }

  /** One of the caller's own, that they allowed. */
  async mine({ serverId, actor }: By, id: string): Promise<BotComputerRow> {
    const row = await computerById(await this.deps.db(), id);
    if (row?.server_id !== serverId || row.owner !== actor) throw noComputer();
    return row;
  }

  async remove(by: By, id: string): Promise<void> {
    if (this.pending.get(id)?.row.owner === by.actor) {
      await this.allow(by, id, false);
      return;
    }
    await this.drop(await this.mine(by, id));
  }

  private async drop({ id, server_id: serverId }: BotComputerRow) {
    const db = await this.deps.db();
    // Itself first: from here on it can't do anything any more.
    await dropComputer(db, id);
    this.lines.get(id)?.leave();
    this.lines.delete(id);
    this.shownOn.delete(id);
    await this.hooks.left(await botsOn(db, [id]));
    this.deps.changed(serverId);
  }

  private dismiss(id: string): void {
    const pending = this.pending.get(id);
    this.pending.delete(id);
    for (const wake of pending?.wake ?? []) wake();
  }

  /** Forgets the computers of chats that are gone. */
  async tidy(): Promise<void> {
    const rows = await computersWhere(await this.deps.db(), {});
    for (const serverId of new Set(rows.map((row) => row.server_id))) {
      if (!(await this.deps.isGone(serverId))) continue;
      for (const row of rows) {
        if (row.server_id === serverId) await this.drop(row);
      }
    }
  }

  // ── what bots know of them ──────────────────────────────────────────────

  /** Those that bots think on, by the bot's id. */
  async lentTo(bots: readonly BotRow[]): Promise<Map<string, Lent>> {
    const ids = bots.flatMap(({ computer_id: id }) => (id ? [id] : []));
    const rows = await computersWhere(await this.deps.db(), {
      ids: [...new Set(ids)],
    });
    return new Map(
      bots.flatMap((bot) => {
        const row = rows.find(({ id }) => id === bot.computer_id);
        // One that isn't its owner's is none of its own.
        if (!row || !isFor(row, bot)) return [];
        const isOn = this.isOn(row.id);
        const offer = isOn ? this.offerOf(row.id, bot.offer_id) : null;
        return [[bot.id, { row, isOn, offer }] as const];
      }),
    );
  }

  offerOf(id: string, offerId: string | null): Offer | null {
    const offers = this.lines.get(id)?.offers ?? [];
    return offers.find((offer) => offer.id === offerId) ?? null;
  }

  /**
   * Takes a question of a bot to its computer. `as` is what the bot was when
   * the talk began. Throws `Failed`.
   */
  async ask(
    as: Pick<BotRow, "id" | "computer_id" | "offer_id">,
    body: string,
    signal: AbortSignal,
  ): Promise<Response> {
    const db = await this.deps.db();
    // As it is now: the bot may have changed hands since the last step.
    const bot = await botById(db, as.id);
    const row = bot?.computer_id && (await computerById(db, bot.computer_id));
    if (
      !row ||
      !bot.offer_id ||
      !isFor(row, bot) ||
      !(await this.mayLend(row))
    ) {
      throw new Failed("COMPUTER_OFF");
    }
    // Another computer or AI: the question was written for the one before.
    if (row.id !== as.computer_id || bot.offer_id !== as.offer_id) {
      throw new Failed("STOPPED");
    }
    const line = this.lineOf(row.id);
    if (line.lends) {
      const offer = this.offerOf(row.id, bot.offer_id);
      const isThere = offer?.models.some(({ id }) => id === bot.model);
      if (!offer || (offer.ready && !isThere)) throw new Failed("MODEL_GONE");
    }
    return line.ask(bot.offer_id, body, signal);
  }

  /** Whether its owner may have it work for this chat right now. */
  private async mayLend({
    server_id: serverId,
    owner,
  }: BotComputerRow): Promise<boolean> {
    const state = await this.deps.chat(serverId);
    if (!state) return false;
    const isOut = await this.deps.isShutOut(serverId, owner);
    return hasOwner(state, { owner }, isOut);
  }

  // ── what a computer calls for ───────────────────────────────────────────

  /** Uses up a code. */
  async claim(body: Json) {
    const secretHash = asText(body.secretHash);
    const name = short(body.name, 60);
    if (!/^[0-9a-f]{64}$/.test(secretHash) || !name) throw invalid();
    const of = this.codes.take(asText(body.code).slice(0, 40));
    const state = of && (await this.deps.chat(of.serverId));
    const isOut = of && (await this.deps.isShutOut(of.serverId, of.owner));
    if (!of || !state || !hasOwner(state, of, isOut !== false)) {
      throw new Refusal(
        404,
        "CODE_WRONG",
        "This code is wrong or over. Get a new one in Power Chat.",
      );
    }
    const now = this.deps.now();
    const owner = state.members.find(({ id }) => id === of.owner)?.name ?? "";
    const id = randomUUID();
    this.pending.set(id, {
      row: {
        id,
        server_id: of.serverId,
        owner: of.owner,
        owner_name: owner,
        name,
        system: short(body.system, 60),
        version: short(body.version, 32),
        secret_hash: secretHash,
        linked_at: new Date(now).toISOString(),
        last_seen_at: null,
      },
      joined: false,
      until: now + CODE_MS,
      seenAt: null,
      wake: new Set(),
    });
    return { computerId: id, chat: state.name, bot: of.botName, owner };
  }

  /** Who calls: a computer that is linked, or one that waits to be. */
  private async known(
    header: string | null,
  ): Promise<{ row: BotComputerRow; pending: Pending | null }> {
    const claim = claimIn(header);
    if (!claim) throw notLinked();
    const pending = this.pending.get(claim.id) ?? null;
    const row =
      pending?.row ?? (await computerById(await this.deps.db(), claim.id));
    const isRight = isSame(claim.hash, row?.secret_hash ?? "");
    if (!row || !isRight) throw notLinked();
    if (pending && pending.until <= this.deps.now()) throw notLinked();
    return { row, pending };
  }

  async join(header: string | null): Promise<void> {
    const { pending } = await this.known(header);
    if (!pending || pending.joined) return;
    pending.joined = true;
    pending.until = this.deps.now() + CODE_MS;
  }

  /** Also when its owner has no say in the chat any more. */
  async leave(header: string | null): Promise<void> {
    const { row, pending } = await this.known(header);
    if (pending) this.dismiss(row.id);
    else await this.drop(row);
  }

  async wait(
    header: string | null,
    body: Json,
    signal?: AbortSignal,
  ): Promise<{ allowed: boolean; do: Order[] }> {
    const { row, pending } = await this.known(header);
    if (pending && body.leaving === true) {
      // It ends before the yes, and nobody waits for the answer to this.
      pending.seenAt = null;
      return { allowed: false, do: [] };
    }
    if (pending) return this.untilAllowed(header, pending, signal);
    // Before the next look: if it is unlinked meanwhile, this line knows.
    const line = this.lineOf(row.id);
    await this.assertMayLend(row);
    if (body.leaving === true) {
      line.pause();
      this.tick();
      return { allowed: true, do: [] };
    }
    line.offers = offersIn(body.offers);
    await this.seen(row, line, short(body.version, 32));
    const working = asList(body.working).map(asText).slice(0, 50);
    const orders = await line.call(working, signal);
    if (!orders) throw notLinked();
    return { allowed: true, do: orders };
  }

  /** The answer to a call before "Allow", held like the others. */
  private async untilAllowed(
    header: string | null,
    waiting: Pending,
    signal?: AbortSignal,
  ) {
    const { wake } = waiting;
    waiting.seenAt = this.deps.now();
    await new Promise<void>((resolve) => {
      const end = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", end);
        wake.delete(end);
        resolve();
      };
      const timer = setTimeout(end, this.times.hold);
      signal?.addEventListener("abort", end, { once: true });
      wake.add(end);
    });
    const { pending } = await this.known(header);
    return { allowed: pending === null, do: [] };
  }

  async answer(
    header: string | null,
    orderId: string,
    body: Json,
  ): Promise<{ stop: boolean }> {
    const { row, pending } = await this.known(header);
    const piece = pieceIn(body, this.deps.now());
    if (pending || !piece) throw invalid();
    await this.assertMayLend(row);
    // After a restart, nobody here waits for what it is at.
    const line = this.lines.get(row.id);
    if (!line) return { stop: true };
    // Its last words can come after it said that it ends.
    if (!line.hasLeft) await this.seen(row, line, row.version);
    return { stop: !line.answer(orderId, piece) };
  }

  private async assertMayLend(row: BotComputerRow): Promise<void> {
    if (await this.mayLend(row)) return;
    this.lines.get(row.id)?.shut();
    // Not "gone": they may become an administrator again.
    throw new Refusal(
      403,
      "OWNER_OUT",
      "Whoever linked this computer is no administrator of the chat now.",
    );
  }

  /** A sign of life. */
  private async seen(
    row: BotComputerRow,
    line: Line,
    version: string,
  ): Promise<void> {
    const now = this.deps.now();
    line.see();
    const looks = JSON.stringify(
      line.offers.map(({ id, title, ready, problem }) => [
        id,
        title,
        ready,
        problem,
      ]),
    );
    if (this.shownOn.get(row.id)?.looks !== looks) {
      this.shownOn.set(row.id, { serverId: row.server_id, looks });
      this.deps.changed(row.server_id);
    }
    const isNoted = now - Date.parse(row.last_seen_at ?? "") < NOTE_SEEN_MS;
    if (isNoted && version === row.version) return;
    try {
      const last_seen_at = new Date(now).toISOString();
      await changeComputer(await this.deps.db(), row.id, {
        last_seen_at,
        ...(version ? { version } : {}),
      });
    } catch (error) {
      this.deps.warn(`a computer wasn't noted: ${reasonOf(error)}`);
    }
  }
}

/** Only a bot of its own person, in its own chat. */
const isFor = (row: BotComputerRow, bot: BotRow): boolean =>
  row.id === bot.computer_id &&
  row.server_id === bot.server_id &&
  row.owner === bot.owner;
