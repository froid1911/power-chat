/**
 * Keeps this device's notifications working while Connect is open. Browsers
 * replace addresses, push services end them, a server may lose them, and a
 * sign-in that ran out pauses them. So what is on here is saved again at every
 * start, soon again if that fails, and twice a day.
 */
import type { PushApi, PushDevice, PushHere, PushTarget } from "./push.js";

const AGAIN_MS = [15_000, 60_000, 5 * 60_000, 30 * 60_000];
const RENEW_EVERY_MS = 12 * 60 * 60_000;
/** Even a slow renewal is over by then; a push service may never answer. */
const ANSWER_MS = 2 * 60_000;

type Kept = {
  api: PushApi;
  target: PushTarget;
  watchers: number;
  failures: number;
  /** Why this browser has no address, though notifications are on. */
  problem: string | null;
  timer?: ReturnType<typeof setTimeout>;
  /** How often it was saved: only the last time sets the next. */
  runs: number;
  /** The browser allowed none when last looked: nothing could be saved. */
  isHeldBack?: boolean;
};

export function createPushKeeper(
  device: Pick<PushDevice, "endpoint" | "renew">,
) {
  const kept = new Map<string, Kept>();
  const listeners = new Set<() => void>();
  const keyOf = (
    api: Pick<PushApi, "graphqlBase">,
    { serverId, address }: Pick<PushTarget, "serverId" | "address">,
  ) => `${api.graphqlBase}|${serverId}|${address}`;
  const changed = () => {
    for (const listener of listeners) listener();
  };
  /** One was saved at its server. The others' may not know the address yet. */
  const saved = (
    api: Pick<PushApi, "graphqlBase">,
    target: Pick<PushTarget, "serverId" | "address">,
  ): void => {
    const mended = kept.get(keyOf(api, target));
    if (mended) mended.problem = null;
    changed();
    for (const it of kept.values()) {
      if (it.problem !== null) saveAgain(it.api, it.target);
    }
  };
  const inTime = (renewal: Promise<void>, late: () => void) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error("Your browser's push service hasn't answered yet."));
        // It may still do so.
        renewal.then(late, () => undefined);
      }, ANSWER_MS);
      renewal.then(resolve, reject).finally(() => clearTimeout(timer));
    });

  const renew = async (it: Kept): Promise<void> => {
    clearTimeout(it.timer);
    const run = ++it.runs;
    let pause = RENEW_EVERY_MS;
    try {
      await inTime(device.renew(it.api, it.target), () =>
        saved(it.api, it.target),
      );
      it.failures = 0;
      it.problem = null;
    } catch (error) {
      // The server can't be reached, or the browser gets no address. Only
      // without one does nothing arrive, and until the server knows the next.
      const { serverId } = it.target;
      const address = await device.endpoint(it.api, serverId).catch(() => null);
      it.problem =
        address && it.problem === null ? null : (error as Error).message;
      pause = AGAIN_MS[Math.min(it.failures++, AGAIN_MS.length - 1)];
    }
    if (run !== it.runs) return;
    if (it.watchers > 0) it.timer = setTimeout(() => void renew(it), pause);
    changed();
  };

  const saveAgain = (
    api: Pick<PushApi, "graphqlBase">,
    target: Pick<PushTarget, "serverId" | "address">,
  ): void => {
    const it = kept.get(keyOf(api, target));
    if (!it) return;
    it.failures = 0;
    void renew(it);
  };

  return {
    /** Keeps a server's notifications here until the returned call. */
    watch(api: PushApi, target: PushTarget): () => void {
      const key = keyOf(api, target);
      let it = kept.get(key);
      if (!it) {
        it = { api, target, watchers: 0, failures: 0, problem: null, runs: 0 };
        kept.set(key, it);
        void renew(it);
      }
      const watched = it;
      watched.watchers += 1;
      // The drive's badge doesn't know where the drive is; its open page does.
      if (target.drivePath) {
        const isNews = watched.target.drivePath === null;
        watched.target = target;
        // Up to 1.16.0 the path wasn't kept: without it nothing was saved.
        if (isNews) void renew(watched);
      }
      return () => {
        watched.watchers -= 1;
        if (watched.watchers > 0) return;
        clearTimeout(watched.timer);
        kept.delete(key);
      };
    },

    problem: (
      api: Pick<PushApi, "graphqlBase">,
      target: Pick<PushTarget, "serverId" | "address">,
    ): string | null => kept.get(keyOf(api, target))?.problem ?? null,

    /**
     * A change here failed, but may have reached the server, which then sends
     * otherwise than is shown here: it is told again what holds.
     */
    saveAgain,

    /** A click saved this chat's notifications. */
    saved,

    /** The connection is back: what failed without it is tried at once. */
    wake(): void {
      for (const it of kept.values()) {
        if (it.failures > 0) saveAgain(it.api, it.target);
      }
    },

    /**
     * How they are here now. Once the browser allows them again they are
     * saved at once: it may have dropped its address, and what was chosen
     * meanwhile is only known here.
     */
    seen(
      api: Pick<PushApi, "graphqlBase">,
      target: Pick<PushTarget, "serverId" | "address">,
      here: PushHere,
    ): void {
      const it = kept.get(keyOf(api, target));
      if (!it) return;
      const isBack = it.isHeldBack && here === "on";
      it.isHeldBack = here === "not-allowed";
      if (isBack) saveAgain(api, target);
    },

    /** Someone turned them on or off here. */
    changed,

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
