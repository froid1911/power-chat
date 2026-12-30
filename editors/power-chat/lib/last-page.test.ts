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
    /** The drives that Connect is refused. */
    refused: new Set<string>(),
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
  const below: string[] = [];
  const pushState = vi.fn((_state: unknown, _: string, to: string) => {
    below.push(location.href);
    location.href = new URL(to, location).href;
  });
  vi.stubGlobal(
    "window",
    Object.assign(page, {
      ph,
      location,
      history: { state: null, pushState },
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
  const go = (to: string, driveId?: string) => {
    location.href = new URL(to, location).href;
    const [, id, node] =
      /\/d\/([^/]+)(?:\/([^/]+))?/.exec(location.pathname) ?? [];
    const listed = id && on.drives.find(({ header }) => header.slug === id);
    for (const [key, value] of [
      ["selectedDriveId", driveId ?? (listed ? listed.header.id : id)],
      ["selectedNodeId", node],
    ] as const)
      if (ph[key] !== value) set(key, value);
  };
  const open = vi.fn();
  ph.reactorClientModule = {
    reactorModule: {
      syncModule: {
        syncManager: {
          list: () =>
            on.drives.map(({ header }) => ({
              meta: {
                collectionId: { driveId: header.id },
                channelConfig: { parameters: { url: "https://x/graphql/r" } },
              },
              channel: {
                getConnectionState: () =>
                  on.refused.has(header.id)
                    ? { state: "error", requiresAuth: true }
                    : { state: "connected", requiresAuth: false },
              },
            })),
        },
      },
    },
  };
  go(first);
  // Connect has its router only after it chose the drive.
  set("navigation", { open });
  return {
    /** The address that Connect's router begins with. */
    first,
    go,
    pushState,
    /** Connect's way to another page. */
    open,
    /** The phone's button, with nothing open over the page. False: it leaves the app. */
    back() {
      const to = below.pop();
      if (to !== undefined) go(to);
      return to !== undefined;
    },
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
    expect(after.pushState).toHaveBeenCalledTimes(1);
  });

  it("starts at home after our own way there", () => {
    start(phone).go("/d/chat");
    start(phone, { referrer: "https://connect.example/d/chat" });
    expect(start(phone).first).toBe("/");
  });

  it("goes back to the home page from there, and starts there then", () => {
    start(phone).go("/d/chat");
    const app = start(phone);
    expect(app.back()).toBe(true);
    expect(app.address()).toBe("/");
    expect(start(phone).first).toBe("/");
  });

  it("opens a drive that was just made, before Connect listed it", () => {
    start(phone).go("/d/talk", "made-1");
    phone.drives.push(drive("made-1", "talk"));
    expect(start(phone).first).toBe("/d/talk");
  });

  it("opens a drive under the slug that it got after it was opened, or has now", () => {
    start(phone).go("/d/made-1/roadmap-1");
    phone.drives.push(drive("made-1", "talk"));
    expect(start(phone).first).toBe("/d/talk/roadmap-1");
    phone.drives = [drive("made-1", "team")];
    expect(start(phone).first).toBe("/d/team/roadmap-1");
  });

  it("keeps the name before the id of a drive without a slug", () => {
    start(phone).go("/d/our-plans-made-1", "made-1");
    phone.drives.push(drive("made-1", "made-1"));
    expect(start(phone).first).toBe("/d/our-plans-made-1");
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
    const { first, pushState } = start(phone, how);
    expect(first).toBe("at" in how ? how.at : "/");
    expect(pushState).not.toHaveBeenCalled();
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
  });

  it.each([
    ["somebody else", BOB],
    ["nobody", undefined],
  ])("forgets the place at a start with %s signed in", (_, address) => {
    start(phone).go("/d/chat");
    phone.user.address = address;
    start(phone);
    expect(phone.stored.size).toBe(0);
    phone.user.address = ADA;
    expect(start(phone).first).toBe("/");
  });

  it("forgets the place of somebody who signs out in a browser's tab", () => {
    start(phone).go("/d/chat");
    const tab = start(phone, { mode: "browser", at: "/d/chat" });
    tab.become(undefined);
    expect(phone.stored.size).toBe(0);
    tab.become(BOB);
    expect(phone.stored.size).toBe(0);
  });

  it.each([
    ["nobody", undefined],
    ["somebody else", BOB],
  ])(
    "keeps no place of a window still open after a sign-out in a tab, with %s signed in",
    (_, address) => {
      const app = start(phone);
      app.go("/d/chat");
      const tab = start(phone, { mode: "browser", at: "/d/chat" });
      tab.become(undefined);
      tab.become(address);
      app.go("/d/plans");
      expect(phone.stored.size).toBe(0);
      expect(start(phone).first).toBe("/");
    },
  );

  it("keeps the place of somebody who signed in in a tab while it was open", () => {
    phone.user.address = undefined;
    const app = start(phone);
    start(phone, { mode: "browser", at: "/d/chat" }).become(ADA);
    app.go("/d/plans");
    expect(start(phone).first).toBe("/d/plans");
  });

  it("opens a guest's own place, where nobody signs in", () => {
    phone.user.address = undefined;
    start(phone).go("/d/chat");
    expect(start(phone).first).toBe("/d/chat");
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

  it("stays where Connect refuses the drive, and starts at home next time, once", () => {
    start(phone).go("/d/chat");
    const app = start(phone);
    phone.refused.add("chat");
    vi.advanceTimersByTime(70_000);
    expect(app.address()).toBe("/d/chat");
    expect(app.open).not.toHaveBeenCalled();
    phone.refused.clear();
    expect(start(phone).first).toBe("/");
    expect(phone.stored.size).toBe(0);
  });

  it("opens again after a refusal that passed, also with a reload", () => {
    const app = start(phone);
    app.go("/d/chat");
    phone.refused.add("chat");
    vi.advanceTimersByTime(3_000);
    start(phone, { at: "/d/chat", type: "reload" });
    phone.refused.clear();
    vi.advanceTimersByTime(3_000);
    expect(start(phone).first).toBe("/d/chat");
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
