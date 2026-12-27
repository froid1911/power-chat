/**
 * The requests of programs that wait for something to do. They are held in
 * memory and woken from there: while nothing happens, one costs a timer for
 * its end and nothing else.
 */
const MOST_OF_A_BOT = 2;
const MOST_IN_A_CHAT = 20;
/** Between two requests of a program that goes on asking. */
const STILL_THERE_MS = 40_000;
/** So many services are remembered for {@link OpenPulls.isAsking}. */
const MOST_REMEMBERED = 2000;

export type Woken = "RUNG" | "TIME" | "GONE";

export class OpenPull {
  private hasRung = false;
  private isOver = false;
  private wake: ((how: Woken) => void) | undefined;

  constructor(
    private readonly signal: AbortSignal | undefined,
    private readonly ended: () => void,
  ) {
    signal?.addEventListener("abort", this.gone, { once: true });
    if (signal?.aborted) this.isOver = true;
  }

  /** Nobody is there for the answer any more, or this server stops. */
  get isGone(): boolean {
    return this.isOver;
  }

  /** Something may be there. Also counts before anybody waits. */
  ring(): void {
    this.hasRung = true;
    this.wake?.("RUNG");
  }

  gone = (): void => {
    this.isOver = true;
    this.wake?.("GONE");
  };

  /** Until it rings, but no longer than this. */
  async wait(ms: number): Promise<Woken> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (this.isOver) return "GONE";
      if (this.hasRung) return "RUNG";
      return await new Promise<Woken>((resolve) => {
        this.wake = resolve;
        timer = setTimeout(() => resolve("TIME"), Math.max(0, ms));
      });
    } finally {
      clearTimeout(timer);
      this.wake = undefined;
      this.hasRung = false;
    }
  }

  end(): void {
    this.signal?.removeEventListener("abort", this.gone);
    this.ended();
  }
}

export class OpenPulls {
  private readonly open = new Map<OpenPull, { bot: string; chat: string }>();
  private readonly lastAsked = new Map<string, number>();

  /** Undefined when there is no room. */
  begin(
    of: { bot: string; chat: string },
    now: number,
    signal?: AbortSignal,
  ): OpenPull | undefined {
    const all = [...this.open.values()];
    if (
      all.filter(({ bot }) => bot === of.bot).length >= MOST_OF_A_BOT ||
      all.filter(({ chat }) => chat === of.chat).length >= MOST_IN_A_CHAT
    ) {
      return undefined;
    }
    const pull = new OpenPull(signal, () => this.open.delete(pull));
    this.open.set(pull, of);
    this.lastAsked.delete(of.bot);
    this.lastAsked.set(of.bot, now);
    for (const oldest of this.lastAsked.keys()) {
      if (this.lastAsked.size <= MOST_REMEMBERED) break;
      this.lastAsked.delete(oldest);
    }
    return pull;
  }

  /** Whether a program of this service asks for work right now. */
  isAsking(bot: string, now: number): boolean {
    for (const of of this.open.values()) if (of.bot === bot) return true;
    return now - (this.lastAsked.get(bot) ?? -Infinity) < STILL_THERE_MS;
  }

  ring(which: { bot: string } | { chat: string }): void {
    for (const [pull, of] of this.open) {
      if ("bot" in which ? of.bot === which.bot : of.chat === which.chat) {
        pull.ring();
      }
    }
  }

  /** This server stops: whoever waits is let go, and asks the next one. */
  stop(): void {
    for (const pull of this.open.keys()) pull.gone();
  }
}
