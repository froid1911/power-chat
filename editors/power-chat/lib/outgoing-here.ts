/**
 * Which outgoing webhooks listen in the channels that are open. A channel is
 * asked when it opens, and again when something about its chat changed.
 */
import type { OutgoingHere } from "./services-api.js";

/** Several changes at once are one question. */
const GATHER_MS = 300;
const NONE: readonly OutgoingHere[] = [];

export class OutgoingBook {
  private readonly known = new Map<string, readonly OutgoingHere[]>();
  private readonly watchers = new Map<string, Set<() => void>>();
  private readonly asked = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly read: (channelId: string) => Promise<OutgoingHere[]>,
  ) {}

  /** The same list until one of them changes. */
  of(channelId: string): readonly OutgoingHere[] {
    return this.known.get(channelId) ?? NONE;
  }

  watch(channelId: string, changed: () => void): () => void {
    const watchers = this.watchers.get(channelId) ?? new Set();
    const first = watchers.size === 0;
    this.watchers.set(channelId, watchers.add(changed));
    if (first) void this.look(channelId);
    return () => {
      watchers.delete(changed);
      if (watchers.size === 0) this.watchers.delete(channelId);
    };
  }

  /** Without an answer, what was known stays. */
  private async look(channelId: string): Promise<void> {
    const nth = (this.asked.get(channelId) ?? 0) + 1;
    this.asked.set(channelId, nth);
    const here = await this.read(channelId).catch(() => null);
    // A newer question will say it better.
    if (!here || this.asked.get(channelId) !== nth) return;
    if (JSON.stringify(this.of(channelId)) === JSON.stringify(here)) return;
    this.known.set(channelId, here);
    for (const changed of [...(this.watchers.get(channelId) ?? [])]) changed();
  }

  /** Asks again for what is open, in a moment. */
  lookSoon(withinMs = GATHER_MS): void {
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      for (const channelId of this.watchers.keys()) void this.look(channelId);
    }, withinMs);
  }

  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
