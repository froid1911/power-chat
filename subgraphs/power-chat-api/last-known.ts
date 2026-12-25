/**
 * Something every request asks for, read again every few seconds. While it
 * can't be read, what was known last counts on for a while: a database that
 * is away for a moment shuts nobody out, and lets nobody in who wasn't.
 */
import { GraphQLError } from "graphql";

/** How long to go on with what was known. */
const GO_ON_MS = 10 * 60_000;

export class LastKnown<T> {
  private asked: { at: number; value: Promise<T> } | null = null;
  private good: { at: number; value: T } | null = null;
  private forgotten = 0;

  constructor(
    private readonly load: () => Promise<T>,
    private readonly keepMs = 5000,
    private readonly goOnMs = GO_ON_MS,
  ) {}

  get(now = Date.now()): Promise<T> {
    const asked = this.asked;
    if (asked && now - asked.at < this.keepMs) return asked.value;
    const mine = { at: now, value: this.read(now) };
    this.asked = mine;
    // A failure isn't kept: the next request tries again.
    mine.value.catch(() => {
      if (this.asked === mine) this.asked = null;
    });
    return mine.value;
  }

  private async read(now: number): Promise<T> {
    const { forgotten } = this;
    try {
      const value = await this.load();
      // It may have changed while this was read.
      if (this.forgotten === forgotten) this.good = { at: now, value };
      return value;
    } catch (error) {
      console.warn(
        `[power-chat] couldn't look up who may use a chat: ${(error as Error).message}`,
      );
      const { good } = this;
      if (good && now - good.at < this.goOnMs) return good.value;
      // What the database says is for the log, not for whoever asked.
      throw new GraphQLError(
        "Power Chat can't look up right now who may use this chat. Try again in a moment.",
        { extensions: { code: "UNAVAILABLE" } },
      );
    }
  }

  /** It changed: the next one to ask reads it, and nothing older counts. */
  forget(): void {
    this.asked = null;
    this.good = null;
    this.forgotten++;
  }
}
