/**
 * What bots are doing in the open chat. The server tells it live, and again
 * every ten seconds while it goes on; one that isn't heard of is forgotten.
 */
import type { BotWork, ChatEvent } from "./api.js";

/** The server may have stopped in the middle. */
export const FORGET_MS = 30_000;

export type Work = readonly BotWork[];
const NOTHING: Work = [];

export class BotWorks {
  private heard = new Map<string, { work: BotWork; at: number }>();
  /** Ended lately: an answer that was on its way doesn't bring it back. */
  private ended = new Map<string, number>();
  private now: Work = NOTHING;
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** All of it, the oldest first; the same array until it changes. */
  readonly list = (): Work => this.now;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** What went on when it was asked for: as this app opened, or after a break. */
  begin(works: readonly BotWork[], askedAt: number): void {
    const listed = new Set(works.map(({ runId }) => runId));
    // Its end was missed. What was heard since may be newer than the answer.
    for (const [runId, { at }] of this.heard)
      if (at < askedAt && !listed.has(runId)) this.heard.delete(runId);
    for (const work of works)
      if (!this.ended.has(work.runId) && !this.heard.has(work.runId))
        this.take(work);
    this.settle();
  }

  hear(event: Pick<ChatEvent, "kind" | "botWork" | "message">): void {
    const { kind, botWork, message } = event;
    if (kind === "BOT_WORK" && botWork) this.take(botWork);
    else if (kind === "MESSAGE_CREATED" && message?.replyToId) {
      // The answer is there, whether or not its end was heard of.
      for (const [runId, { work }] of this.heard)
        if (
          work.botId === message.authorId &&
          work.questionId === message.replyToId
        )
          this.end(runId);
    } else return;
    this.settle();
  }

  /** Someone pressed Stop: it goes at once. */
  end(runId: string): void {
    this.heard.delete(runId);
    this.ended.set(runId, Date.now());
    this.settle();
  }

  clear(): void {
    this.heard.clear();
    this.settle();
  }

  private take(work: BotWork): void {
    if (work.state === "DONE") {
      this.heard.delete(work.runId);
      this.ended.set(work.runId, Date.now());
    } else if (!this.ended.has(work.runId))
      this.heard.set(work.runId, { work, at: Date.now() });
  }

  private settle(): void {
    const now = Date.now();
    for (const [runId, { at }] of this.heard)
      if (now - at >= FORGET_MS) this.heard.delete(runId);
    for (const [runId, at] of this.ended)
      if (now - at >= 2 * FORGET_MS) this.ended.delete(runId);
    const next = [...this.heard.values()]
      .map(({ work }) => work)
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    // Told again without news, nothing is drawn anew.
    if (JSON.stringify(next) !== JSON.stringify(this.now)) {
      this.now = next.length > 0 ? next : NOTHING;
      for (const listener of [...this.listeners]) listener();
    }
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.heard.size === 0) return;
    const oldest = Math.min(...[...this.heard.values()].map(({ at }) => at));
    this.timer = setTimeout(
      () => this.settle(),
      Math.max(0, oldest + FORGET_MS - now),
    );
  }
}

/** What one is doing, after its name. */
export function doing(work: Pick<BotWork, "state" | "text">): string {
  if (work.state === "WAITING") return "waits for another answer";
  if (work.state === "THINKING") return "is thinking";
  return work.text || "is working";
}

/** What all of them are doing, in one line. */
export function workLine(
  works: Work,
  nameOf: (botId: string) => string,
): string | null {
  const [first] = works;
  if (!first) return null;
  const names = [...new Set(works.map((work) => nameOf(work.botId)))];
  if (works.length === 1) return `${names[0]} ${doing(first)}`;
  if (names.length === 1)
    return `${names[0]} works on ${works.length} questions`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are working`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} more are working`;
}
