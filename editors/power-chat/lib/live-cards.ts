/**
 * What cards in messages show, such as a bot's longer work or a change that it
 * proposes. Cards on the screen are asked for together, and live from then on:
 * the server tells of every change.
 */
import type { ChatEvent } from "./api.js";

/** Cards drawn together are asked for together. */
const GATHER_MS = 20;
/** Asked again after these, where there was no answer. */
const PAUSES_MS = [1500, 4000, 10_000];
/** A card may be there a moment before the server can tell of it. */
export const SECOND_LOOK_MS = 2000;

/** One of them, and the message it is in. */
type Shown = { id: string; messageId: string };

export abstract class LiveCards<T extends Shown> {
  /** Null for what is gone, or never was for the person looking. */
  protected readonly known = new Map<string, T | null>();
  /** How many cards show each of them. */
  private readonly drawn = new Map<string, number>();
  private wanted = new Set<string>();
  /** Not found the first time; the next time counts. */
  private readonly doubted = new Set<string>();
  /** How often asking for each has failed since its last answer. */
  private readonly failures = new Map<string, number>();
  private stops = 0;
  private gathering: ReturnType<typeof setTimeout> | null = null;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly askFor: (ids: string[]) => Promise<T[]>,
    /** How many are asked for at once. */
    private readonly most: number,
  ) {}

  /** Nothing more happens with it. */
  protected abstract isOver(card: T): boolean;
  /** Whether what came in now is later than what is known. */
  protected abstract isNews(now: T, before: T): boolean;

  /** Undefined until it is known. The same object until it changes. */
  readonly of = (id: string): T | null | undefined => this.known.get(id);

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /**
   * A card shows it, until the returned call. One that says how it ended is
   * no new one: not found once, it is gone.
   */
  draw(id: string, ended = false): () => void {
    if (ended && !this.known.has(id)) this.doubted.add(id);
    this.drawn.set(id, (this.drawn.get(id) ?? 0) + 1);
    if (this.known.get(id) === undefined) this.want(id);
    return () => {
      const left = (this.drawn.get(id) ?? 1) - 1;
      if (left > 0) this.drawn.set(id, left);
      else this.drawn.delete(id);
    };
  }

  /** Asks how it is now, such as after someone did something about it. */
  want(id: string): void {
    this.wanted.add(id);
    this.gathering ??= setTimeout(() => {
      this.gathering = null;
      const ids = [...this.wanted];
      this.wanted = new Set();
      for (let at = 0; at < ids.length; at += this.most)
        void this.request(ids.slice(at, at + this.most));
    }, GATHER_MS);
  }

  /** After a break in the stream: what cards show may be over by now. */
  refresh(): void {
    for (const id of this.drawn.keys()) {
      const card = this.known.get(id);
      if (!card || !this.isOver(card)) this.want(id);
    }
  }

  hear({ kind, messageId }: Pick<ChatEvent, "kind" | "messageId">): void {
    if (kind !== "MESSAGE_DELETED" || !messageId) return;
    // What it was about went with the card.
    for (const card of this.known.values())
      if (card?.messageId === messageId) this.lose([card.id]);
  }

  /** What the server said, unless something newer is known. */
  take(cards: readonly T[]): void {
    let changed = false;
    for (const card of cards) {
      const { id } = card;
      this.doubted.delete(id);
      const before = this.known.get(id);
      if (before && !this.isNews(card, before)) continue;
      this.known.set(id, card);
      changed = true;
    }
    if (changed) this.tell();
  }

  /** The chat is closed: nothing is asked any more. */
  stop(): void {
    this.stops++;
    if (this.gathering) clearTimeout(this.gathering);
    this.gathering = null;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
  }

  protected async request(ids: string[]): Promise<void> {
    const { stops } = this;
    let cards: T[];
    try {
      cards = await this.askFor(ids);
    } catch {
      if (stops !== this.stops) return;
      for (const id of ids) {
        const failed = this.failures.get(id) ?? 0;
        const pause = PAUSES_MS[failed];
        // Given up, until something else asks for it, such as the next break.
        if (!pause) this.failures.delete(id);
        else {
          this.failures.set(id, failed + 1);
          this.later(pause, [id]);
        }
      }
      return;
    }
    for (const id of ids) this.failures.delete(id);
    this.take(cards);
    const found = new Set(cards.map(({ id }) => id));
    const missing = ids.filter((id) => !found.has(id));
    const again = missing.filter(
      (id) => !this.doubted.has(id) && this.known.get(id) === undefined,
    );
    for (const id of again) this.doubted.add(id);
    if (again.length > 0 && stops === this.stops)
      this.later(SECOND_LOOK_MS, again);
    this.lose(missing.filter((id) => !again.includes(id)));
  }

  protected later(ms: number, ids: string[]): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      for (const id of ids) this.want(id);
    }, ms);
    this.timers.add(timer);
  }

  private lose(ids: string[]): void {
    const lost = ids.filter((id) => this.known.get(id) !== null);
    for (const id of lost) {
      this.doubted.delete(id);
      this.known.set(id, null);
    }
    if (lost.length > 0) this.tell();
  }

  private tell(): void {
    for (const listener of [...this.listeners]) listener();
  }
}
