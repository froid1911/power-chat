import { describe, expect, it } from "vitest";
import {
  AWAY_MS,
  createSyncPace,
  type PacedRemote,
  type PacedSync,
  SLOW_MS,
} from "./sync-pace.js";

/** A remote as Connect 6.3 hands it out, with what the pace may touch. */
function remote(
  driveId: string,
  o: { ms?: number; paused?: boolean; poller?: boolean } = {},
) {
  let ms = o.ms ?? 2000;
  const listeners = new Set<() => void>();
  const state = { state: "connected", receivingPages: false };
  const outbox = { items: [] as unknown[] };
  const made: PacedRemote = {
    meta: { name: `remote-${driveId}`, collectionId: { driveId } },
    channel: {
      ...(o.poller === false
        ? {}
        : {
            poller: {
              getIntervalMs: () => ms,
              setIntervalMs: (to: number) => void (ms = to),
              isPaused: () => o.paused === true,
            },
          }),
      outbox,
      getConnectionState: () => state,
      onConnectionStateChange: (callback) => {
        listeners.add(callback);
        return () => void listeners.delete(callback);
      },
    },
  };
  return {
    made,
    ms: () => ms,
    setByHand: (to: number) => void (ms = to),
    outbox,
    listeners,
    tell: (change: Partial<typeof state>) => {
      Object.assign(state, change);
      for (const listener of [...listeners]) listener();
    },
  };
}

function page(...remotes: ReturnType<typeof remote>[]) {
  const pulls: string[] = [];
  const status = new Set<() => void>();
  const scene = {
    hidden: false,
    open: undefined as string | undefined,
    all: false,
  };
  const list = remotes.map(({ made }) => made);
  const sync: PacedSync = {
    list: () => list,
    triggerPull: (name) => void pulls.push(name),
    onSyncStatusChange: (callback) => {
      status.add(callback);
      return () => void status.delete(callback);
    },
  };
  let now = 100_000;
  const pace = createSyncPace({
    sync: () => sync,
    scene: () => ({
      hidden: scene.hidden,
      inUse: (id) => scene.all || id === scene.open,
    }),
    now: () => now,
  });
  return {
    pace,
    pulls,
    scene,
    list,
    status,
    later: (ms: number) => void (now += ms),
    written: () => {
      for (const listener of [...status]) listener();
    },
  };
}

describe("the pace at which Connect asks for news", () => {
  it("leaves the open drive as it is and slows the others", () => {
    const [chat, issues, bills] = [
      remote("chat"),
      remote("issues"),
      remote("bills"),
    ];
    const p = page(chat, issues, bills);
    p.scene.open = "issues";
    p.pace.apply();
    expect([chat.ms(), issues.ms(), bills.ms()]).toEqual([
      SLOW_MS,
      2000,
      SLOW_MS,
    ]);
    expect(p.pulls).toEqual([]);
  });

  it("asks at once for a drive that is opened, as its wait still runs at the slow pace", () => {
    const [chat, issues] = [remote("chat"), remote("issues")];
    const p = page(chat, issues);
    p.pace.apply();
    expect([chat.ms(), issues.ms()]).toEqual([SLOW_MS, SLOW_MS]);
    p.scene.open = "issues";
    p.pace.apply();
    expect([chat.ms(), issues.ms()]).toEqual([SLOW_MS, 2000]);
    expect(p.pulls).toEqual(["remote-issues"]);
    p.scene.open = "chat";
    p.pace.apply();
    expect([chat.ms(), issues.ms()]).toEqual([2000, SLOW_MS]);
    expect(p.pulls).toEqual(["remote-issues", "remote-chat"]);
  });

  it("slows every drive of a page that isn't seen, and asks all when it is seen again", () => {
    const [chat, issues] = [remote("chat"), remote("issues")];
    const p = page(chat, issues);
    p.scene.open = "issues";
    p.scene.hidden = true;
    p.pace.apply();
    expect([chat.ms(), issues.ms()]).toEqual([AWAY_MS, AWAY_MS]);
    p.scene.hidden = false;
    p.pace.apply();
    p.pace.pull();
    expect([chat.ms(), issues.ms()]).toEqual([SLOW_MS, 2000]);
    expect(p.pulls.sort()).toEqual([
      "remote-chat",
      "remote-chat",
      "remote-issues",
      "remote-issues",
    ]);
  });

  it("keeps a drive fast while something written here waits for the server's answer", () => {
    const chat = remote("chat");
    const p = page(chat);
    p.pace.apply();
    expect(chat.ms()).toBe(SLOW_MS);
    chat.outbox.items.push({});
    p.written();
    expect(chat.ms()).toBe(2000);
    expect(p.pulls).toEqual(["remote-chat"]);
    chat.outbox.items.length = 0;
    p.written();
    expect(chat.ms()).toBe(SLOW_MS);
  });

  it("keeps a drive fast while it catches up page by page, and while it isn't connected", () => {
    const chat = remote("chat");
    const p = page(chat);
    chat.tell({ receivingPages: true });
    p.pace.apply();
    expect(chat.ms()).toBe(2000);
    chat.tell({ receivingPages: false });
    expect(chat.ms()).toBe(SLOW_MS);
    chat.tell({ state: "reconnecting" });
    expect(chat.ms()).toBe(2000);
    chat.tell({ state: "connected" });
    expect(chat.ms()).toBe(SLOW_MS);
  });

  it("never touches a remote that only asks when told to, nor one without a poller", () => {
    const [vault, worker, chat] = [
      remote("vault", { paused: true }),
      remote("worker", { poller: false }),
      remote("chat"),
    ];
    const p = page(vault, worker, chat);
    p.pace.apply();
    p.pace.pull();
    expect(vault.ms()).toBe(2000);
    expect(chat.ms()).toBe(SLOW_MS);
    expect(p.pulls).toEqual(["remote-chat"]);
    expect(vault.listeners.size + worker.listeners.size).toBe(0);
  });

  it("never asks more often than Connect chose", () => {
    const calm = remote("calm", { ms: 120_000 });
    const p = page(calm);
    p.pace.apply();
    expect(calm.ms()).toBe(120_000);
    p.scene.open = "calm";
    p.pace.apply();
    expect(calm.ms()).toBe(120_000);
    expect(p.pulls).toEqual([]);
  });

  it("takes a pace set by hand in the Inspector as the drive's own", () => {
    const chat = remote("chat");
    const p = page(chat);
    p.pace.apply();
    chat.setByHand(5000);
    p.scene.open = "chat";
    p.pace.apply();
    expect(chat.ms()).toBe(5000);
    p.scene.open = undefined;
    p.pace.apply();
    expect(chat.ms()).toBe(SLOW_MS);
    p.pace.stop();
    expect(chat.ms()).toBe(5000);
  });

  it("pulls one drive when asked, and all of them at most every ten seconds", () => {
    const [chat, issues] = [remote("chat"), remote("issues")];
    const p = page(chat, issues);
    p.pace.apply();
    p.pace.pull("issues");
    p.pace.pull("issues");
    expect(p.pulls).toEqual(["remote-issues", "remote-issues"]);
    p.pace.pull();
    p.pace.pull();
    expect(p.pulls.length).toBe(4);
    p.later(10_000);
    p.pace.pull();
    expect(p.pulls.length).toBe(6);
  });

  it("forgets a drive that left and paces one that came", () => {
    const [chat, issues] = [remote("chat"), remote("issues")];
    const p = page(chat);
    p.pace.apply();
    p.list.push(issues.made);
    p.pace.apply();
    expect(issues.ms()).toBe(SLOW_MS);
    p.list.shift();
    p.pace.apply();
    expect(chat.listeners.size).toBe(0);
    expect(issues.listeners.size).toBe(1);
  });

  it("puts everything back when stopped, and listens no more", () => {
    const [chat, issues] = [remote("chat"), remote("issues")];
    const p = page(chat, issues);
    p.scene.open = "issues";
    p.pace.apply();
    p.pace.stop();
    expect([chat.ms(), issues.ms()]).toEqual([2000, 2000]);
    expect(p.pulls).toEqual(["remote-chat"]);
    expect(chat.listeners.size + issues.listeners.size + p.status.size).toBe(0);
    p.scene.open = undefined;
    p.pace.apply();
    p.pace.pull();
    expect([chat.ms(), issues.ms()]).toEqual([2000, 2000]);
    expect(p.pulls).toEqual(["remote-chat"]);
  });

  it("does nothing while Connect has no sync yet, and nothing when its list fails", () => {
    const none = createSyncPace({
      sync: () => undefined,
      scene: () => ({ hidden: false, inUse: () => false }),
    });
    expect(() => (none.apply(), none.pull(), none.stop())).not.toThrow();
    const broken = createSyncPace({
      sync: () => ({
        list: () => {
          throw new Error("not ready");
        },
        triggerPull: () => {},
      }),
      scene: () => ({ hidden: false, inUse: () => false }),
    });
    expect(() => (broken.apply(), broken.pull(), broken.stop())).not.toThrow();
  });
});
