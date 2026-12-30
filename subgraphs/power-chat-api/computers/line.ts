/**
 * The line to one computer, as long as this server runs. The computer calls;
 * its call is held until there is something to do.
 */
import { Failed } from "../bot-ai/failures.js";
import { Ask, type Piece } from "./asks.js";
import type { Offer } from "./offers.js";

export type Order =
  | { kind: "ASK"; id: string; offer: string; body: object }
  | { kind: "STOP"; id: string };

/** How long things take. Tests are faster. */
export const TIMES = {
  /** A call is held. */
  hold: 25_000,
  /** Without a sign of life, a computer is off. */
  off: 40_000,
  /** A question waits this long for a sign: the network may have changed. */
  patience: 60_000,
  /** After a start of this server, all of them have to call first. */
  start: 45_000,
  /** What a computer lost sight of may still be on its way. */
  lost: 10_000,
};
export type Times = typeof TIMES;

const MOST_AT_ONCE = 4;
const MOST_WAITING = 20;
/** In one answer to a call; the next one comes at once. */
const MOST_BYTES = 16 * 1024 * 1024;
const STOP_AGAIN_MS = 10_000;
/** Longer than a computer sends its last piece again. */
const WHOLE_MS = 5 * 60_000;

export class Line {
  offers: Offer[] = [];
  /** Null until it called for the first time. */
  seenAt: number | null = null;
  /** Since when its AI is being chosen: a program that starts has none yet. */
  private choosingSince: number | null = null;
  /** Its program was ended, and hasn't called since. */
  hasLeft = false;
  private held: ((orders: Order[] | null) => void) | null = null;
  private readonly waiting: Ask[] = [];
  private readonly handed = new Map<string, Ask>();
  private readonly stops = new Set<string>();
  private readonly told = new Map<string, number>();
  /** Answers that arrived to the end. The computer may not have heard so. */
  private readonly whole = new Map<string, number>();
  private isGone = false;

  constructor(
    private readonly startedAt: number,
    private readonly times: Times,
    private readonly now: () => number,
  ) {}

  get isOn(): boolean {
    return this.seenAt !== null && this.now() - this.seenAt < this.times.off;
  }

  /** On, and an AI is chosen there. */
  get lends(): boolean {
    return this.isOn && this.offers.length > 0;
  }

  /** Without an AI for so long that nothing new begins for it. */
  get isAway(): boolean {
    return this.isLongPast(this.choosingSince ?? this.seenAt);
  }

  private isLongPast(at: number | null): boolean {
    const now = this.now();
    return (
      now - this.startedAt >= this.times.start &&
      (at === null || now - at >= this.times.patience)
    );
  }

  get isIdle(): boolean {
    return this.waiting.length === 0 && this.handed.size === 0;
  }

  // ── what bots want ──────────────────────────────────────────────────────

  ask(offer: string, body: string, signal: AbortSignal): Promise<Response> {
    // While an AI is being chosen there, each question gets its own time.
    if (this.isGone || this.isLongPast(this.seenAt)) {
      throw new Failed("COMPUTER_OFF");
    }
    if (this.waiting.length >= MOST_WAITING) throw new Failed("BUSY");
    if (Buffer.byteLength(body) > MOST_BYTES) throw new Failed("TOO_LONG");
    const ask = new Ask(offer, body, this.now(), (one, byComputer) => {
      signal.removeEventListener("abort", stop);
      this.done(one, byComputer);
    });
    const stop = () => ask.fail(new Failed("STOPPED"));
    signal.addEventListener("abort", stop, { once: true });
    this.waiting.push(ask);
    if (signal.aborted) stop();
    this.wake();
    return ask.response;
  }

  private done(ask: Ask, byComputer: boolean): void {
    const at = this.waiting.indexOf(ask);
    if (at >= 0) this.waiting.splice(at, 1);
    this.handed.delete(ask.id);
    if (byComputer) this.whole.set(ask.id, this.now());
    else if (ask.handed > 0) this.stops.add(ask.id);
    this.wake();
  }

  // ── what the computer does ──────────────────────────────────────────────

  /** A sign of life, with what it offers now. */
  see(): void {
    if (this.offers.length > 0) this.choosingSince = null;
    else if (!this.isOn) this.choosingSince = this.now();
    else this.choosingSince ??= this.now();
    this.seenAt = this.now();
  }

  /**
   * What there is to do, now or as soon as there is something. Null: it isn't
   * linked any more. Another call ends the one before.
   */
  call(
    working: readonly string[],
    signal: AbortSignal | undefined,
  ): Promise<Order[] | null> {
    this.hasLeft = false;
    this.held?.([]);
    this.compare(working);
    if (this.isGone) return Promise.resolve(null);
    // Nobody is there for the answer: the next call gets it.
    if (signal?.aborted) return Promise.resolve([]);
    const orders = this.orders();
    if (orders.length > 0) return Promise.resolve(orders);
    return new Promise((resolve) => {
      const end = (some: Order[] | null) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", nothing);
        if (this.held === end) this.held = null;
        resolve(some);
      };
      const nothing = () => end([]);
      const timer = setTimeout(nothing, this.times.hold);
      signal?.addEventListener("abort", nothing, { once: true });
      this.held = end;
    });
  }

  /** What it works on, as it says, and what it should. */
  private compare(working: readonly string[]): void {
    const now = this.now();
    const its = new Set(working);
    for (const ask of [...this.handed.values()]) {
      if (its.has(ask.id)) ask.missingSince = null;
      else if (!ask.hasBegun && ask.handed === 1) {
        // The answer to its call got lost, so it never heard of it.
        this.handed.delete(ask.id);
        this.waiting.unshift(ask);
      } else ask.missingSince ??= now;
    }
    for (const [id, at] of this.told) {
      if (now - at >= STOP_AGAIN_MS) this.told.delete(id);
    }
    for (const [id, at] of this.whole) {
      if (now - at >= WHOLE_MS) this.whole.delete(id);
    }
    for (const id of its) {
      const isKnown =
        this.handed.has(id) || this.told.has(id) || this.whole.has(id);
      if (!isKnown && !this.waiting.some((ask) => ask.id === id)) {
        this.stops.add(id);
      }
    }
  }

  private orders(): Order[] {
    const orders: Order[] = [];
    for (const id of this.stops) {
      orders.push({ kind: "STOP", id });
      this.told.set(id, this.now());
    }
    this.stops.clear();
    let bytes = 0;
    while (this.offers.length > 0 && this.handed.size < MOST_AT_ONCE) {
      const ask = this.waiting.at(0);
      if (!ask || (bytes > 0 && bytes + ask.bytes > MOST_BYTES)) break;
      this.waiting.shift();
      bytes += ask.bytes;
      ask.handed += 1;
      this.handed.set(ask.id, ask);
      const { id, offer } = ask;
      const body = JSON.parse(ask.body) as object;
      orders.push({ kind: "ASK", id, offer, body });
    }
    return orders;
  }

  private wake(): void {
    if (!this.held) return;
    const orders = this.orders();
    if (orders.length > 0) this.held(orders);
  }

  /** False: nobody waits for it any more. */
  answer(id: string, piece: Piece): boolean {
    const ask = this.handed.get(id);
    if (!ask) return piece.done && this.whole.has(id);
    ask.take(piece);
    return !ask.over || piece.done;
  }

  // ── as time goes by ─────────────────────────────────────────────────────

  tick(): void {
    const now = this.now();
    const { choosingSince } = this;
    for (const ask of [...this.waiting, ...this.handed.values()]) {
      const { missingSince } = ask;
      const isTooLate =
        this.isLongPast(this.seenAt) ||
        (choosingSince !== null &&
          this.isLongPast(Math.max(ask.at, choosingSince)));
      if (isTooLate) ask.fail(new Failed("COMPUTER_OFF"));
      else if (missingSince !== null && now - missingSince > this.times.lost) {
        ask.fail(new Failed("BROKEN_OFF"));
      }
    }
  }

  /** The program was ended: off at once, though a question still waits. */
  pause(): void {
    this.hasLeft = true;
    this.seenAt = Math.min(
      this.seenAt ?? Infinity,
      this.now() - this.times.off,
    );
    this.held?.([]);
  }

  /** Its owner may not lend it now: all that goes on ends. */
  shut(): void {
    this.seenAt = null;
    this.choosingSince = null;
    this.offers = [];
    for (const ask of [...this.waiting, ...this.handed.values()]) {
      ask.fail(new Failed("COMPUTER_OFF"));
    }
  }

  /** It isn't linked any more. */
  leave(): void {
    this.isGone = true;
    this.shut();
    this.held?.(null);
  }

  /** This server stops. */
  stop(): void {
    this.shut();
    this.held?.([]);
  }
}
