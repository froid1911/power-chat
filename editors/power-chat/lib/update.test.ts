import { beforeEach, describe, expect, it, vi } from "vitest";
import { APART_MS, createUpdate, RETRY_MS, TRIES } from "./update.js";

vi.mock("@powerhousedao/reactor-browser", () => ({
  setSelectedDrive: vi.fn(),
}));
vi.mock("./push-browser.js", () => ({ pushDevice: {} }));

describe("a page whose app is out of date", () => {
  /** What the server says its version is. */
  let server: string | null;
  let page: { busy: boolean; hidden: boolean; fresh: boolean; loads: boolean };
  let kept: Map<string, string>;
  let now: number;
  const reload = vi.fn();
  const source = {} as Parameters<ReturnType<typeof createUpdate>["check"]>[0];
  const make = (version = "1.16.0") =>
    createUpdate({
      now: () => now,
      version,
      ask: async () => server,
      busy: () => page.busy,
      hidden: () => page.hidden,
      fresh: () => page.fresh,
      storage: () => ({
        getItem: (key) => kept.get(key) ?? null,
        setItem: (key, value) => void kept.set(key, value),
      }),
      loads: async () => page.loads,
      reload,
    });
  beforeEach(() => {
    vi.clearAllMocks();
    server = "1.17.0";
    page = { busy: false, hidden: false, fresh: false, loads: true };
    kept = new Map();
    now = 1_000_000;
  });

  it("says so, and waits while someone looks at it", async () => {
    const update = make();
    const told = vi.fn();
    update.subscribe(told);
    await update.check(source);
    expect(update.get()).toEqual({
      newer: "1.17.0",
      stuck: false,
      away: false,
    });
    expect(told).toHaveBeenCalledTimes(1);
    await update.look();
    expect(reload).not.toHaveBeenCalled();
    // Asked again, it has nothing new to say.
    await update.check(source);
    expect(told).toHaveBeenCalledTimes(1);
  });

  it("loads the new one once nobody looks", async () => {
    const update = make();
    await update.check(source);
    page.hidden = true;
    await update.look();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(JSON.parse([...kept.values()][0])).toEqual({
      "1.17.0": { at: now, tries: 1 },
    });
  });

  it("loads the new one as it is opened, before anyone began something", async () => {
    // An app on a phone that was put away for a day, opened from the
    // notification of a call.
    page.fresh = true;
    await make().check(source);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("never does in a call, or while someone writes", async () => {
    const update = make();
    page = { busy: true, hidden: true, fresh: true, loads: true };
    await update.check(source);
    await update.look();
    expect(reload).not.toHaveBeenCalled();
    expect(update.get().newer).toBe("1.17.0");
    page.busy = false;
    await update.look();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does at once from its button", async () => {
    const update = make();
    page.busy = true;
    await update.check(source);
    await update.reload();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("says so instead when loading it again didn't help", async () => {
    page.hidden = true;
    await make().check(source);
    expect(reload).toHaveBeenCalledTimes(1);
    // The page that came back is the same old one.
    const again = make();
    await again.check(source);
    await again.look();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(again.get()).toEqual({
      newer: "1.17.0",
      stuck: true,
      away: false,
    });
    // Its button still tries.
    await again.reload();
    expect(reload).toHaveBeenCalledTimes(2);
    // And yet another version is tried for before long.
    server = "1.18.0";
    now += APART_MS;
    await again.check(source);
    expect(reload).toHaveBeenCalledTimes(3);
  });

  it("doesn't start over for ever between two servers", async () => {
    // One page, two chats: the server of the one is at 1.17, the other's at
    // 1.18, and this Connect still loads 1.16.
    page.hidden = true;
    const reloads: number[] = [];
    for (let minute = 0; minute < 24 * 60; minute++) {
      now += 60_000;
      const update = make();
      for (const version of ["1.17.0", "1.18.0"]) {
        server = version;
        const before = reload.mock.calls.length;
        await update.check(source);
        if (reload.mock.calls.length > before) reloads.push(now);
      }
    }
    expect(reloads).toHaveLength(2 * TRIES);
    const apart = reloads.slice(1).map((at, i) => at - reloads[i]);
    expect(Math.min(...apart)).toBeGreaterThanOrEqual(APART_MS);
  });

  it("stays while the page itself can't be loaded", async () => {
    // No connection, or Connect is starting again: the browser would show
    // its error page, and there would be no chat to come back to.
    page = { busy: false, hidden: true, fresh: false, loads: false };
    const update = make();
    await update.check(source);
    await update.look();
    expect(reload).not.toHaveBeenCalled();
    expect(kept.size).toBe(0);
    // Its button says so, instead of doing it all the same.
    await update.reload();
    expect(reload).not.toHaveBeenCalled();
    expect(update.get().away).toBe(true);
    page.loads = true;
    await update.look();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("stays when someone began something while it asked", async () => {
    page.hidden = true;
    const update = createUpdate({
      now: () => now,
      version: "1.16.0",
      ask: async () => server,
      busy: () => page.busy,
      hidden: () => page.hidden,
      fresh: () => page.fresh,
      storage: () => ({ getItem: () => null, setItem: () => undefined }),
      loads: async () => {
        page.busy = true;
        return true;
      },
      reload,
    });
    await update.check(source);
    expect(reload).not.toHaveBeenCalled();
  });

  it("tries again much later, a few times: a registry may be behind", async () => {
    page.hidden = true;
    await make().check(source);
    const loads = () => reload.mock.calls.length;
    for (const [after, expected] of [
      [RETRY_MS - 1, 1],
      [RETRY_MS, 2],
      [RETRY_MS + 1000, 2],
      [2 * RETRY_MS, 3],
      // That was the last time: this Connect holds on to the old app.
      [10 * RETRY_MS, 3],
    ]) {
      now = 1_000_000 + after;
      const page = make();
      await page.check(source);
      await page.look();
      expect([after, loads()]).toEqual([after, expected]);
    }
    expect(TRIES).toBe(3);
  });

  it("is none when the server is no newer, or doesn't say", async () => {
    page.hidden = true;
    const update = make("1.17.0");
    await update.check(source);
    server = "1.16.4";
    await update.check(source);
    // A server from before it told its version.
    server = null;
    await update.check(source);
    expect(update.get()).toEqual({
      newer: null,
      stuck: false,
      away: false,
    });
    expect(reload).not.toHaveBeenCalled();
  });

  it("keeps what it knows when the server can't be asked", async () => {
    const update = make();
    await update.check(source);
    server = null;
    await update.check(source);
    expect(update.get().newer).toBe("1.17.0");
    // And forgets it once the page is the newer one.
    server = "1.16.0";
    await update.check(source);
    expect(update.get().newer).toBeNull();
  });

  it("leaves it to the button where nothing can be remembered", async () => {
    page.hidden = true;
    const update = createUpdate({
      now: () => now,
      version: "1.16.0",
      ask: async () => server,
      busy: () => false,
      hidden: () => true,
      fresh: () => false,
      storage: () => {
        throw new Error("No storage here.");
      },
      loads: async () => true,
      reload,
    });
    await update.check(source);
    await update.look();
    // Without a memory it would start over again and again.
    expect(reload).not.toHaveBeenCalled();
    await update.reload();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
