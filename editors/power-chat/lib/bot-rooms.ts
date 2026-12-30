/**
 * What went on in a bot's longer work: its steps, notes, questions and files.
 * Asked for when someone opens it, and again when its task has changed since.
 */
import type { BotRoom, BotTask } from "./api.js";

export type Room = {
  /** Null once it is gone, undefined until it is known. */
  room: BotRoom | null | undefined;
  /** The last time, there was no answer. */
  failed: boolean;
};
const UNKNOWN: Room = { room: undefined, failed: false };
/** Going back to one shows it at once. */
const MOST_KEPT = 12;
export const RETRY_MS = 5_000;

type Entry = {
  now: Room;
  open: number;
  /** The newest change that was heard of, and the one that was asked for. */
  heard: number;
  asked: number;
  flying: Promise<void> | null;
  /** Someone wants it anew though nothing was heard. */
  again: boolean;
  retry?: ReturnType<typeof setTimeout>;
};

export class BotRooms {
  private readonly entries = new Map<string, Entry>();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly ask: (taskId: string) => Promise<BotRoom | null>,
    /** Takes the task that came along. */
    private readonly onTask: (task: BotTask) => void = () => undefined,
  ) {}

  readonly of = (taskId: string): Room =>
    this.entries.get(taskId)?.now ?? UNKNOWN;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** Keeps it up to date until the returned call. */
  open(taskId: string): () => void {
    this.entry(taskId).open++;
    void this.load(taskId);
    return () => {
      const entry = this.entries.get(taskId);
      if (entry && --entry.open === 0) clearTimeout(entry.retry);
      this.forget();
    };
  }

  /** Its task changed. */
  hear({ id, revision }: Pick<BotTask, "id" | "revision">): void {
    const entry = this.entries.get(id);
    if (!entry || revision <= entry.heard) return;
    entry.heard = revision;
    if (entry.open > 0 && revision > entry.asked) void this.load(id);
  }

  /** After a break in the stream. */
  refresh(): void {
    // A list of its own: loading one puts it last, and it would come up again
    // without end.
    for (const [id, { open }] of [...this.entries])
      if (open > 0) void this.load(id);
  }

  /** Asks for it, once at a time. Resolves with what is known then. */
  async load(taskId: string): Promise<BotRoom | null | undefined> {
    const entry = this.entry(taskId);
    if (entry.flying) {
      entry.again = true;
      await entry.flying;
      return entry.now.room;
    }
    clearTimeout(entry.retry);
    const run = async () => {
      do {
        entry.again = false;
        const heard = entry.heard;
        try {
          const room = await this.ask(taskId);
          // What was heard by then is in it, whatever number it has.
          entry.asked = Math.max(heard, room?.task.revision ?? 0);
          entry.heard = Math.max(entry.heard, entry.asked);
          this.put(entry, { room, failed: false });
          if (room) this.onTask(room.task);
        } catch {
          this.put(entry, { ...entry.now, failed: true });
          this.loadLater(taskId, entry);
          return;
        }
      } while (entry.again || (entry.open > 0 && entry.heard > entry.asked));
    };
    entry.flying = run().finally(() => (entry.flying = null));
    await entry.flying;
    return entry.now.room;
  }

  /** What failed may have been the last change: nothing else asks again. */
  private loadLater(taskId: string, entry: Entry): void {
    if (entry.open === 0) return;
    entry.retry = setTimeout(() => {
      if (globalThis.document?.hidden) this.loadLater(taskId, entry);
      else void this.load(taskId);
    }, RETRY_MS);
  }

  private entry(taskId: string): Entry {
    const entry = this.entries.get(taskId) ?? {
      ...{ now: UNKNOWN, open: 0, heard: 0, asked: 0 },
      ...{ flying: null, again: false },
    };
    // The one looked at last goes last.
    this.entries.delete(taskId);
    this.entries.set(taskId, entry);
    return entry;
  }

  private put(entry: Entry, now: Room): void {
    entry.now = { ...now, room: withKnown(now.room, entry.now.room) };
    for (const listener of [...this.listeners]) listener();
  }

  private forget(): void {
    for (const [id, { open, flying }] of this.entries) {
      if (this.entries.size <= MOST_KEPT) return;
      if (open === 0 && !flying) this.entries.delete(id);
    }
  }
}

/** What hasn't changed stays the same object, and isn't drawn anew. */
function withKnown(
  room: BotRoom | null | undefined,
  before: BotRoom | null | undefined,
): BotRoom | null | undefined {
  if (!room || !before) return room;
  const known = new Map(before.entries.map((entry) => [entry.id, entry]));
  return {
    ...room,
    entries: room.entries.map((entry) => {
      const old = known.get(entry.id);
      return old && JSON.stringify(old) === JSON.stringify(entry) ? old : entry;
    }),
  };
}
