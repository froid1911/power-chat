/** Getting history despite a connection that comes and goes. */
import { ChatApiError, type ChatMessage, TooMuchAtOnce } from "./api.js";

const FIRST_PAUSE_MS = 1_000;
const LONGEST_PAUSE_MS = 15_000;
/** An answer that says no: tried again only while sign-in may be starting. */
const REFUSALS_TAKEN = 3;
/** Someone looks at a button meanwhile. */
const MOST_TRIES = 10;

/** Whether the server answered, and refused; anything else may pass. */
export const isRefusal = (error: unknown) =>
  error instanceof ChatApiError &&
  error.code !== undefined &&
  error.code !== "UNREACHABLE" &&
  error.code !== "INTERNAL_SERVER_ERROR";

export type Attempt<T> = {
  done: Promise<T>;
  /** Tries again now, such as when the connection is back. */
  wake: () => void;
  /** Ends it; `done` then never settles. */
  stop: () => void;
};

/**
 * Runs `job` until it succeeds, pausing longer after each failure.
 * `onFailure` hears how many attempts have failed so far. Where the server only
 * says that it was a lot at once, nothing failed: `onHeld` hears of it, and the
 * next try comes when the server said.
 */
export function keepTrying<T>(
  job: () => Promise<T>,
  onFailure: (failures: number) => void,
  onHeld: () => void = () => undefined,
): Attempt<T> {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let resume: (() => void) | undefined;
  /** Woken since the last try began: the next one then follows at once. */
  let isWoken = false;

  const pause = (ms: number) =>
    new Promise<void>((resolve) => {
      resume = resolve;
      timer = setTimeout(resolve, ms);
    });
  const run = async (): Promise<T> => {
    let refusals = 0;
    let failures = 0;
    for (;;) {
      isWoken = false;
      try {
        return await job();
      } catch (error) {
        // Ended while it was under way: that was the last try.
        if (stopped) return new Promise<never>(() => {});
        if (error instanceof TooMuchAtOnce) {
          onHeld();
          await pause(error.waitMs);
          continue;
        }
        if (isRefusal(error) && ++refusals >= REFUSALS_TAKEN) throw error;
      }
      onFailure(++failures);
      if (isWoken) continue;
      await pause(
        Math.min(FIRST_PAUSE_MS * 2 ** (failures - 1), LONGEST_PAUSE_MS),
      );
    }
  };
  return {
    done: run(),
    wake: () => {
      if (stopped) return;
      isWoken = true;
      clearTimeout(timer);
      resume?.();
    },
    stop: () => {
      stopped = true;
      clearTimeout(timer);
      resume = undefined;
    },
  };
}

/** Does what someone waits for, as soon as there is room for it. */
export async function whenThereIsRoom<T>(job: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await job();
    } catch (error) {
      if (!(error instanceof TooMuchAtOnce) || tries === MOST_TRIES) {
        throw error;
      }
      const { waitMs } = error;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
}

const same = (a: ChatMessage, b: ChatMessage) =>
  JSON.stringify(a) === JSON.stringify(b);
const inOrder = (a: ChatMessage, b: ChatMessage) =>
  a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

/**
 * What to show after a break in the live connection: the messages on screen
 * brought up to date with the channel's latest page. With a gap between the
 * two, only the latest page; older ones load on scrolling, as always. One that
 * came live after the break is in both and closes no gap: the page has to
 * begin with a message that was there. After two breaks also that one may have
 * come live, between them: then the channel grew by more than the page brings.
 * What didn't change stays the same object, so that it isn't drawn again.
 */
export function catchUp(
  shown: ChatMessage[],
  latest: ChatMessage[],
  /** How many more the channel has than were counted with those shown. */
  grownBy = 0,
): { messages: ChatMessage[]; gap: boolean } {
  const unsent = shown.filter((m) => m.pending || m.failed);
  const sent = shown.filter((m) => !m.pending && !m.failed);
  const known = new Set(sent.map((m) => m.id));
  const [first] = latest;
  const fresh = latest.filter((m) => !known.has(m.id)).length;
  const gap =
    sent.length > 0 &&
    latest.length > 0 &&
    (sent.some((m) => inOrder(m, first) < 0)
      ? !known.has(first.id) || grownBy > fresh
      : fresh === latest.length);
  const byId = new Map((gap ? [] : sent).map((m) => [m.id, m]));
  for (const message of latest) {
    const known = byId.get(message.id);
    if (!known || !same(known, message)) byId.set(message.id, message);
  }
  const messages = [...byId.values()].sort(inOrder);
  const next = [...messages, ...unsent.filter((m) => !byId.has(m.id))];
  const unchanged =
    next.length === shown.length && next.every((m, i) => m === shown[i]);
  return { messages: unchanged ? shown : next, gap };
}
