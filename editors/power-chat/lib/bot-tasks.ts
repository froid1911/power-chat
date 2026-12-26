/**
 * Longer work of bots, as cards show it. Cards on the screen are asked for
 * together, and live from then on: the server tells of every change. The same
 * store knows what is under way in the open channel, card or no card.
 */
import type { BotTask, ChatEvent } from "./api.js";

type Ask = (
  of: { ids: string[] } | { channelId: string },
) => Promise<BotTask[]>;

/** Cards drawn together are asked for together. */
const GATHER_MS = 20;
const PER_REQUEST = 100;
/** Asked again after these, where there was no answer. */
const PAUSES_MS = [1500, 4000, 10_000];
/** A card may be there a moment before the server can tell of its task. */
export const SECOND_LOOK_MS = 2000;

export type Tasks = readonly BotTask[];
const NOTHING: Tasks = [];

const ENDED = new Set<BotTask["state"]>(["DONE", "FAILED", "STOPPED"]);
export const isOver = ({ state }: Pick<BotTask, "state">): boolean =>
  ENDED.has(state);

export class BotTasks {
  /** Null for what is gone, or never was for the person looking. */
  private readonly known = new Map<string, BotTask | null>();
  /** How many cards show each of them. */
  private readonly drawn = new Map<string, number>();
  private wanted = new Set<string>();
  /** Not found the first time; the next time counts. */
  private readonly doubted = new Set<string>();
  private failures = 0;
  private gathering: ReturnType<typeof setTimeout> | null = null;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly listeners = new Set<() => void>();
  private readonly lists = new Map<string, Tasks>();

  constructor(private readonly ask: Ask) {}

  /** Undefined until it is known. The same object until it changes. */
  readonly of = (id: string): BotTask | null | undefined => this.known.get(id);

  /** What isn't over in a channel, the oldest first; the same until it changes. */
  readonly under = (channelId: string): Tasks => {
    const before = this.lists.get(channelId) ?? NOTHING;
    const now = [...this.known.values()]
      .filter((task) => task?.channelId === channelId && !isOver(task))
      .filter((task) => task !== null)
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    if (
      now.length === before.length &&
      now.every((task, i) => task === before[i])
    )
      return before;
    this.lists.set(channelId, now);
    return now;
  };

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
      for (let at = 0; at < ids.length; at += PER_REQUEST)
        void this.request(ids.slice(at, at + PER_REQUEST));
    }, GATHER_MS);
  }

  /** What is under way in a channel that was opened, or after a break. */
  async look(channelId: string): Promise<void> {
    const before = this.under(channelId);
    let tasks: BotTask[];
    try {
      tasks = await this.ask({ channelId });
    } catch {
      // The next connection asks again.
      return;
    }
    this.take(tasks);
    const now = new Set(tasks.map(({ id }) => id));
    // It ended while nobody heard of it.
    for (const { id } of before) if (!now.has(id)) this.want(id);
  }

  /** After a break in the stream: what cards show may be over by now. */
  refresh(): void {
    for (const id of this.drawn.keys()) {
      const task = this.known.get(id);
      if (!task || !isOver(task)) this.want(id);
    }
  }

  hear({
    kind,
    botTask,
    messageId,
  }: Pick<ChatEvent, "kind" | "botTask" | "messageId">): void {
    if (kind === "BOT_TASK" && botTask) this.take([botTask]);
    else if (kind === "MESSAGE_DELETED" && messageId) {
      // Its room went with the card.
      for (const task of this.known.values())
        if (task?.messageId === messageId) this.lose([task.id]);
    }
  }

  /** What the server said, unless something newer is known. */
  take(tasks: readonly BotTask[]): void {
    let changed = false;
    for (const task of tasks) {
      const { id, revision } = task;
      this.doubted.delete(id);
      const before = this.known.get(id);
      if (before && before.revision >= revision) continue;
      this.known.set(id, task);
      changed = true;
    }
    if (changed) this.tell();
  }

  /** The chat is closed: nothing is asked any more. */
  stop(): void {
    if (this.gathering) clearTimeout(this.gathering);
    this.gathering = null;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
  }

  private async request(ids: string[]): Promise<void> {
    let tasks: BotTask[];
    try {
      tasks = await this.ask({ ids });
    } catch {
      const pause = PAUSES_MS[this.failures++];
      if (pause) this.later(pause, ids);
      return;
    }
    this.failures = 0;
    this.take(tasks);
    const found = new Set(tasks.map(({ id }) => id));
    const missing = ids.filter((id) => !found.has(id));
    const again = missing.filter(
      (id) => !this.doubted.has(id) && this.known.get(id) === undefined,
    );
    for (const id of again) this.doubted.add(id);
    if (again.length > 0) this.later(SECOND_LOOK_MS, again);
    this.lose(missing.filter((id) => !again.includes(id)));
  }

  private later(ms: number, ids: string[]): void {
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
