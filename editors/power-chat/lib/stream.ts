/**
 * A live event stream that looks after itself: it comes back after a break,
 * and drops a connection that died without a word, as after sleep or when a
 * phone changes networks.
 *
 * A page that the browser puts to sleep hangs up first. A phone does that a
 * minute after the app is left: nothing runs in the page any more, but the
 * connection would stay, and every sign of life from the server would wake
 * the phone's radio for a page that can't read it. Messages reach a sleeping
 * page's owner as notifications, which don't come this way.
 */
import { onPhone } from "./on-phone.js";

const CHECK_MS = 5_000;
/** The server says something every 12 seconds, if only that it is there. */
const SILENT_MS = 30_000;
/** Back in view, a page doesn't wait for a connection that missed a turn. */
const DOUBTFUL_MS = 15_000;
/**
 * Two looks further apart than this: nothing ran in the page meanwhile. An
 * iPhone stops an app soon after it is left and says nothing of it ("freeze"
 * is only told by Chrome). What connection is left then may be dead, and
 * would look fine until it has been silent for too long.
 */
const STOOD_STILL_MS = CHECK_MS + 3_000;
/**
 * A shorter look elsewhere leaves the stream as it was. After a longer one a
 * phone opens a new one: it changes networks while it is carried around, and
 * the old connection then looks fine for up to half a minute.
 */
export const AWAY_MS = 5_000;
/** After one that lasted this long, the next try is made at once. */
const GOOD_MS = 10_000;
const FIRST_PAUSE_MS = 1_000;
const LONGEST_PAUSE_MS = 15_000;

type Page = {
  window: EventTarget;
  document: EventTarget & { hidden: boolean };
};

/** Hands over each event's data until the returned call. */
export function keepStream(
  open: (signal: AbortSignal) => Promise<Response>,
  onData: (data: string) => void,
  onStatus: (connected: boolean) => void,
  page: Page = globalThis,
): () => void {
  let stopped = false;
  let connection = new AbortController();
  let heard = Date.now();
  let resume: (() => void) | undefined;
  let asleep = false;
  let wake: (() => void) | undefined;
  let looked = Date.now();
  let stoodStill = false;
  let leftAt = 0;

  const read = async () => {
    connection = new AbortController();
    heard = Date.now();
    stoodStill = false;
    const response = await open(connection.signal);
    if (!response.ok || !response.body) {
      throw new Error(String(response.status));
    }
    if (stopped) return;
    heard = Date.now();
    onStatus(true);
    const reader = response.body
      .pipeThrough(new TextDecoderStream())
      .getReader();
    let rest = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done || stopped) return;
      heard = Date.now();
      const blocks = (rest + value).split("\n\n");
      rest = blocks.pop() ?? "";
      for (const block of blocks) {
        const data = block
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        if (!data) continue;
        try {
          onData(data);
        } catch (error) {
          // One event that can't be shown is no reason to miss the others.
          console.error("[power-chat]", error);
        }
      }
    }
  };

  const run = async () => {
    let failures = 0;
    while (!stopped) {
      // Also one that fell asleep between two tries.
      if (asleep) {
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        wake = undefined;
        if (stopped) return;
        failures = 0;
      }
      const since = Date.now();
      await read().catch(() => undefined);
      // The one that asked for it no longer listens.
      if (stopped) return;
      onStatus(false);
      if (asleep) continue;
      if (Date.now() - since >= GOOD_MS) {
        failures = 0;
        continue;
      }
      const pause = Math.min(
        FIRST_PAUSE_MS * 2 ** failures++,
        LONGEST_PAUSE_MS,
      );
      await new Promise<void>((resolve) => {
        resume = resolve;
        // Not everyone at the same moment, after a restart of the server.
        setTimeout(resolve, pause * (0.5 + Math.random() / 2));
      });
      resume = undefined;
    }
  };

  const sleep = () => {
    asleep = true;
    connection.abort();
  };
  const wakeUp = () => {
    asleep = false;
    wake?.();
  };
  const notice = () => {
    const now = Date.now();
    if (now - looked > STOOD_STILL_MS) stoodStill = true;
    looked = now;
  };
  const look = () => {
    notice();
    if (page.document.hidden) {
      leftAt ||= Date.now();
      return;
    }
    const carried = onPhone() && leftAt > 0 && Date.now() - leftAt > AWAY_MS;
    leftAt = 0;
    // Seen again without having been told that the sleep is over.
    wakeUp();
    if (resume) resume();
    else if (stoodStill || carried || Date.now() - heard > DOUBTFUL_MS) {
      connection.abort();
    }
  };
  const timer = setInterval(() => {
    notice();
    if (Date.now() - heard > SILENT_MS) connection.abort();
  }, CHECK_MS);
  page.window.addEventListener("online", look);
  page.window.addEventListener("pageshow", look);
  page.document.addEventListener("visibilitychange", look);
  page.document.addEventListener("freeze", sleep);
  page.document.addEventListener("resume", wakeUp);
  void run();
  return () => {
    stopped = true;
    clearInterval(timer);
    page.window.removeEventListener("online", look);
    page.window.removeEventListener("pageshow", look);
    page.document.removeEventListener("visibilitychange", look);
    page.document.removeEventListener("freeze", sleep);
    page.document.removeEventListener("resume", wakeUp);
    connection.abort();
    resume?.();
    wake?.();
  };
}
