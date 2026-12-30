/** Stays in touch with Power Chat: asks it, again and again, what to do. */
import { asList, type Json } from "./json.js";
import { askPowerChat, isOwnerOut, isUnlinked } from "./server.js";
import type { Link } from "./store.js";
import {
  type Ai,
  MOST_ORDERS,
  MOST_QUESTION,
  type Offer,
  VERSION,
} from "./types.js";
import { createWork } from "./work.js";
import { clean, type Say } from "./words.js";

/** Power Chat answers after 25 seconds at the latest. */
const WAIT_MS = 35_000;
const LONGEST_PAUSE_MS = 30_000;
const TICK_MS = 5_000;
const LOOK_AGAIN_MS = 60_000;

export type Connection = {
  /** Somebody pressed "Allow". False if it ended without. */
  readonly allowed: Promise<boolean>;
  /** False if Power Chat can't be reached at the start. */
  readonly begins: Promise<boolean>;
  /** Ends when Power Chat doesn't know this computer any more, or `stop`. */
  readonly ended: Promise<"UNLINKED" | "STOPPED">;
  /** What is offered from now on. */
  use(ais: Ai[]): Promise<void>;
  /** Tells Power Chat, within a second. */
  stop(): Promise<void>;
};

export function connect(link: Link, say: Say): Connection {
  let ais: Ai[] = [];
  let isStopping = false;
  let failures = 0;
  /** Why it gets nothing to do, as it was said. Empty: it does. */
  let trouble = "";
  let wasThere = false;
  /** Ends what the loop is waiting for just now. */
  let cut: () => void = () => undefined;
  let isBegun = false;
  let isCut = false;
  let begun: (isGood: boolean) => void = () => undefined;
  let allow: (isAllowed: boolean) => void = () => undefined;
  let end: (how: "UNLINKED" | "STOPPED") => void = () => undefined;
  const allowed = new Promise<boolean>((resolve) => {
    allow = resolve;
  });
  const ended = new Promise<"UNLINKED" | "STOPPED">((resolve) => {
    end = resolve;
  });

  const begins = new Promise<boolean>((resolve) => {
    begun = resolve;
    // It holds the question back until there is something to do, so no
    // answer is a good sign.
    setTimeout(() => resolve(true), 1_500);
  });

  /** Asks again right now. */
  function cutShort(): void {
    isCut = true;
    cut();
  }

  function finish(how: "UNLINKED" | "STOPPED"): void {
    isStopping = true;
    clearInterval(tick);
    allow(false);
    begun(false);
    cut();
    end(how);
  }

  const onUnlinked = () => {
    finish("UNLINKED");
    work.stop(false).catch(() => undefined);
  };

  const work = createWork({
    aiFor: (offer) => ais.find((ai) => ai.offer().id === offer) || null,
    post: (path, body, options) =>
      askPowerChat(link.address, path, body, { ...options, link }),
    say,
    onUnlinked,
  });

  const offers = () => ais.map((ai) => ai.offer());

  /** Which AIs are there just now. Power Chat hears of a change at once. */
  async function look(): Promise<void> {
    const before = offers();
    await Promise.all(ais.map((ai) => ai.refresh().catch(() => undefined)));
    const now = offers();
    if (isStopping || JSON.stringify(now) === JSON.stringify(before)) return;
    now.forEach(({ title, ready, problem }, place) => {
      const was = before.at(place);
      if (isBegun && was && was.ready !== ready) {
        say(ready ? `${title} is there again.` : clean(problem || "", 200));
      }
    });
    cutShort();
  }

  // A computer that slept finds its connections dead, but nobody tells it.
  let last = Date.now();
  let lookedAt = Date.now();
  const tick = setInterval(() => {
    const now = Date.now();
    if (now - last > 3 * TICK_MS) {
      failures = 0;
      cutShort();
    }
    last = now;
    if (now - lookedAt > LOOK_AGAIN_MS) {
      lookedAt = now;
      look().catch(() => undefined);
    }
  }, TICK_MS);

  const pause = (ms: number) =>
    new Promise<void>((resolve) => {
      const go = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(go, ms);
      cut = go;
    });

  function wait(): Promise<Json> {
    const stop = new AbortController();
    cut = () => stop.abort();
    return askPowerChat(
      link.address,
      "computers/wait",
      { version: VERSION, offers: offers(), working: work.running() },
      {
        link,
        signal: stop.signal,
        timeoutMs: WAIT_MS,
        mostBytes: (MOST_ORDERS + 1) * MOST_QUESTION,
      },
    );
  }

  // Both change while the loop waits.
  const hasStopped = () => isStopping;
  const wasCut = () => isCut;

  async function loop(): Promise<void> {
    let tooQuick = 0;
    while (!hasStopped()) {
      const began = Date.now();
      isCut = false;
      try {
        const answer = await wait();
        begun(true);
        failures = 0;
        wasThere = true;
        if (trouble) {
          say("Connected again.");
          look().catch(() => undefined);
        }
        trouble = "";
        const orders = asList(answer.do);
        if (answer.allowed === true) {
          allow(true);
          for (const order of orders) work.take(order);
        }
        // An answer at once without anything to do: two programs with the
        // same link would send each other away for ever.
        const isQuick = orders.length === 0 && Date.now() - began < 300;
        tooQuick = isQuick ? tooQuick + 1 : 0;
        if (tooQuick > 2) await pause(Math.min(500 * tooQuick, 5_000));
      } catch (error) {
        if (isUnlinked(error)) {
          onUnlinked();
          return;
        }
        if (hasStopped()) return;
        if (wasCut()) continue;
        begun(false);
        failures += 1;
        // Once is nothing: Power Chat is started again now and then.
        const why = isOwnerOut(error)
          ? clean(error.message, 200)
          : "No connection to Power Chat.";
        if (why !== trouble && (failures > 1 || !wasThere)) {
          trouble = why;
          say(`${why} I keep trying.`);
        }
        await pause(Math.min(1_000 * 2 ** (failures - 1), LONGEST_PAUSE_MS));
      }
    }
  }

  loop().catch(() => finish("STOPPED"));

  return {
    allowed,
    begins,
    ended,
    async use(chosen) {
      ais = chosen;
      await look();
      isBegun = true;
      cutShort();
    },
    async stop() {
      if (isStopping) return;
      finish("STOPPED");
      const off = offers().map((offer): Offer => ({
        ...offer,
        ready: false,
        problem: "The program on the computer isn't running.",
      }));
      await Promise.all([
        work.stop(true),
        // Not a wait: `leaving` says that nobody waits for its answer.
        askPowerChat(
          link.address,
          "computers/wait",
          { version: VERSION, offers: off, working: [], leaving: true },
          { link, timeoutMs: 700 },
        ).catch(() => undefined),
      ]);
    },
  };
}
