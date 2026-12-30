import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openLastPage } from "./last-page.js";

const ADA = "0xAda";
const BOB = "0xB0b";
const drive = (id: string, slug?: string) => ({ header: { id, slug } });

/** What the windows on one device share. */
function device() {
  const stored = new Map<string, string>();
  const user: { address?: string } = {};
  const setItem = vi.fn((key: string, value: string) => {
    stored.set(key, value);
  });
  return {
    stored,
    user,
    drives: [drive("chat"), drive("plans")],
    /** How often Connect was refused each drive in a row. */
    refused: {} as Record<string, number>,
    setItem,
    storage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem,
      removeItem: (key: string) => void stored.delete(key),
    },
  };
}
type Device = ReturnType<typeof device>;

/** Connect in one window, which starts as `store/reactor.ts` does it. */
function start(
  on: Device,
  {
    at = "/",
    type = "navigate",
    mode = "standalone",
    iPhone = false,
    referrer = "",
    base = "/",
  } = {},
) {
  const page = new EventTarget();
  const location = new URL(at, "https://connect.example");
  const listeners = new Set<() => void>();
  const ph: Record<string, unknown> = {};
  const set = (key: string, value: unknown) => {
    ph[key] = value;
    page.dispatchEvent(new Event(`ph:${key}Updated`));
  };
  const replaceState = vi.fn((_state: unknown, _: string, to: string) => {
    location.href = new URL(to, location).href;
  });
  vi.stubGlobal(
    "window",
    Object.assign(page, {
      ph,
      location,
      history: { state: null, replaceState },
      localStorage: on.storage,
      navigator: iPhone ? { standalone: true } : {},
      matchMedia: (query: string) => ({
        matches: query.includes(`(display-mode: ${mode})`),
      }),
      performance: { getEntriesByType: () => [{ type }] },
      document: { referrer },
    }),
  );
  openLastPage();

  // The sign-in takes its `?user=` out of the address.
  location.searchParams.delete("user");
  ph.basePath = ph.routerBasename = base;
  set("renown", {
    get user() {
      return on.user.address ? { address: on.user.address } : undefined;
    },
    on: (_event: string, listener: () => void) => listeners.add(listener),
  });
  set("drives", on.drives);
  const first = location.pathname + location.search + location.hash;

  /** Somebody goes there, and Connect opens it. */
  const go = (to: string) => {
    location.href = new URL(to, location).href;
    const [, id, node] =
      /\/d\/([^/]+)(?:\/([^/]+))?/.exec(location.pathname) ?? [];
    for (const [key, value] of [
      ["selectedDriveId", id],
      ["selectedNodeId", node],
    ] as const)
      if (ph[key] !== value) set(key, value);
  };
  ph.navigation = { open: vi.fn(() => go(base)) };
  ph.reactorClientModule = {
    reactorModule: {
      syncModule: {
        syncManager: {
          list: () =>
            Object.entries(on.refused).map(([driveId, times]) => ({
              meta: {
                collectionId: { driveId },
                channelConfig: { parameters: { url: "https://x/graphql/r" } },
              },
              channel: {
                getConnectionState: () => ({
                  state: "error",
                  requiresAuth: true,
                  authRefusalCount: times,
                }),
              },
            })),
        },
      },
    },
  };
  go(first);
  return {
    /** The address that Connect's router begins with. */
    first,
    go,
    replaceState,
    address: () => location.pathname,
    /** Somebody signs in or out without leaving the page. */
    become(address?: string) {
      on.user.address = address;
      for (const listener of listeners) listener();
    },
  };
}

let phone: Device;
beforeEach(() => {
  vi.useFakeTimers();
  phone = device();
  phone.user.address = ADA;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the installed app, started from its icon", () => {
  it("opens the drive or the document where one was, before Connect's router looks", () => {
    const before = start(phone);
    expect(before.first).toBe("/");
    before.go("/d/chat");
    expect(start(phone).first).toBe("/d/chat");
    before.go("/d/plans/roadmap-1");
    const after = start(phone);
    expect(after.first).toBe("/d/plans/roadmap-1");
    expect(after.replaceState).toHaveBeenCalledTimes(1);
  });

  it("opens there on an iPhone, and under another base path", () => {
    start(phone, { mode: "browser", iPhone: true }).go("/d/chat");
    expect(start(phone, { mode: "browser", iPhone: true }).first).toBe(
      "/d/chat",
    );
    const base = "/team/connect/";
    start(phone, { at: base, base }).go(`${base}d/plans`);
    expect(start(phone, { at: base, base }).first).toBe(`${base}d/plans`);
    // Another Connect at the same address has its own.
    expect(start(phone).first).toBe("/d/chat");
  });

  it("opens at home for whoever was at home last, or in the settings", () => {
    const app = start(phone);
    app.go("/d/chat");
    app.go("/");
    expect(start(phone).first).toBe("/");
    app.go("/d/chat");
    app.go("/settings/packages");
    app.go("/");
    expect(start(phone).first).toBe("/");
  });

  it("keeps where a link or a notification led, without what was behind the path", () => {
    start(phone, { at: "/d/chat?invite=secret#m1" });
    expect([...phone.stored.values()].join()).not.toContain("secret");
    expect(start(phone).first).toBe("/d/chat");
  });

  it("opens where the window was that moved last", () => {
    const one = start(phone);
    const two = start(phone);
    two.go("/d/plans");
    one.go("/d/chat");
    expect(start(phone).first).toBe("/d/chat");
    // Loaded anew, a window didn't go anywhere.
    start(phone, { at: "/d/plans", type: "reload" });
    expect(start(phone).first).toBe("/d/chat");
  });

  it("writes only when the place is another", () => {
    const app = start(phone);
    app.go("/d/chat");
    app.go("/d/chat?channel=random");
    start(phone);
    expect(phone.setItem).toHaveBeenCalledTimes(1);
  });
});

describe("everything else opens as before", () => {
  beforeEach(() => start(phone).go("/d/chat"));

  it.each([
    ["a link", { at: "/d/plans" }],
    ["a query", { at: "/?driveUrl=x" }],
    ["a hash", { at: "/#x" }],
    ["a reload", { type: "reload" }],
    ["the way back", { type: "back_forward" }],
    ["a browser's tab", { mode: "browser" }],
    ["a tab that fills the screen", { mode: "fullscreen" }],
    ["our own way home", { referrer: "https://connect.example/d/chat" }],
  ])("%s", (_, how) => {
    const { first, replaceState } = start(phone, how);
    expect(first).toBe("at" in how ? how.at : "/");
    expect(replaceState).not.toHaveBeenCalled();
  });

  it("the return from signing in", () => {
    expect(start(phone, { at: "/?user=did" }).first).toBe("/");
  });

  it("a browser's tab, which keeps nothing either", () => {
    start(phone, { mode: "browser" }).go("/d/plans");
    expect(start(phone).first).toBe("/d/chat");
  });
});

describe("on a shared device", () => {
  it("doesn't lead the next person into the last one's place", () => {
    start(phone).go("/d/chat");
    phone.user.address = BOB;
    expect(start(phone).first).toBe("/");
    phone.user.address = undefined;
    expect(start(phone).first).toBe("/");
  });

  it("forgets the place of somebody who signs out, also for guests", () => {
    const app = start(phone);
    app.go("/d/chat");
    app.become(undefined);
    expect(phone.stored.size).toBe(0);
    expect(start(phone).first).toBe("/");
    app.become(BOB);
    expect(start(phone).first).toBe("/d/chat");
  });
});

describe("a place that can't be opened", () => {
  it("starts at home when the drive is gone, and doesn't try again", () => {
    start(phone).go("/d/chat");
    phone.drives = [drive("plans")];
    expect(start(phone).first).toBe("/");
    phone.drives = [drive("chat")];
    expect(start(phone).first).toBe("/");
  });

  it("starts at home when the drive has another address now", () => {
    start(phone).go("/d/chat");
    phone.drives = [drive("chat", "talk")];
    expect(start(phone).first).toBe("/");
  });

  it("goes home when Connect refuses the drive for good, and doesn't try again", () => {
    start(phone).go("/d/chat");
    const app = start(phone);
    phone.refused.chat = 1;
    vi.advanceTimersByTime(5_000);
    expect(app.address()).toBe("/d/chat");
    phone.refused.chat = 3;
    vi.advanceTimersByTime(1_000);
    expect(app.address()).toBe("/");
    expect(start(phone).first).toBe("/");
  });

  it("leaves alone who opened such a drive by hand", () => {
    start(phone).go("/d/chat");
    const app = start(phone);
    app.go("/");
    vi.advanceTimersByTime(1_000);
    phone.refused.chat = 3;
    app.go("/d/chat");
    vi.advanceTimersByTime(5_000);
    expect(app.address()).toBe("/d/chat");
  });

  it("starts at home without a storage, or with a full one", () => {
    const app = start(phone);
    app.go("/d/chat");
    phone.setItem.mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    app.go("/d/plans");
    expect(start(phone).first).toBe("/");
    phone.storage.getItem = () => {
      throw new Error("SecurityError");
    };
    start(phone).go("/d/chat");
    expect(start(phone).first).toBe("/");
  });
});
