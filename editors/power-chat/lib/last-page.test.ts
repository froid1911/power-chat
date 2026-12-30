import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openLastPage } from "./last-page.js";

vi.mock("@powerhousedao/reactor-browser", async (original) => ({
  ...(await original<object>()),
  ambientRenownTokenProvider: async () =>
    phone.user.address && `pass of ${phone.user.address}`,
}));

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
    /** How often Connect was refused each drive in a row; an old one doesn't count. */
    refused: {} as Record<string, number | undefined>,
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
    for (const [key, value] of [
      ["selectedDriveId", driveId ?? id],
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
    pushState,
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

/** What the Switchboard answers who asks for the chat's drive. */
const GIVEN = () =>
  Response.json({ data: { document: { document: { id: "chat" } } } });
const FORBIDDEN = () =>
  Response.json({
    data: null,
    errors: [{ message: "Forbidden", extensions: { code: "FORBIDDEN" } }],
  });
const server =
  vi.fn<
    (
      url: string,
      init: { headers: Record<string, string> },
    ) => Promise<Response>
  >();

let phone: Device;
beforeEach(() => {
  vi.useFakeTimers();
  server.mockReset().mockImplementation(async () => GIVEN());
  vi.stubGlobal("fetch", server);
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
    start(phone).go("/d/made-1");
    expect(start(phone).first).toBe("/d/made-1");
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
    phone.drives = [drive("chat", "talk")];
    start(phone).go("/d/talk", "chat");
    expect(start(phone).first).toBe("/d/talk");
    phone.drives = [drive("chat", "team")];
    expect(start(phone).first).toBe("/");
  });

  // A sync that is paused is refused once, and doesn't try again.
  it.each([1, 3, undefined])(
    "goes home from a drive they lost, and doesn't try again (refused: %s)",
    async (times) => {
      start(phone).go("/d/chat");
      const app = start(phone);
      phone.refused.chat = times;
      server.mockImplementation(async () => FORBIDDEN());
      await vi.advanceTimersByTimeAsync(10_000);
      expect(app.address()).toBe("/");
      expect(server.mock.calls[0][1].headers.authorization).toBe(
        `Bearer pass of ${ADA}`,
      );
      phone.refused = {};
      expect(start(phone).first).toBe("/");
    },
  );

  it("goes home from a drive that is closed to guests now", async () => {
    phone.user.address = undefined;
    start(phone).go("/d/chat");
    const app = start(phone);
    phone.refused.chat = 1;
    server.mockImplementation(async () => new Response("{}", { status: 401 }));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(app.address()).toBe("/");
    expect(start(phone).first).toBe("/");
  });

  it.each([
    ["the Switchboard gives them the drive", async () => GIVEN()],
    [
      "it can't check the sign-in",
      async () => new Response("{}", { status: 401 }),
    ],
    ["it is down", async () => new Response("", { status: 503 })],
    ["there is no connection", () => Promise.reject(new Error("offline"))],
  ])("stays, although Connect was refused, while %s", async (_, answer) => {
    start(phone).go("/d/chat");
    const app = start(phone);
    phone.refused.chat = 3;
    server.mockImplementation(answer);
    await vi.advanceTimersByTimeAsync(70_000);
    expect(server).toHaveBeenCalled();
    expect(app.address()).toBe("/d/chat");
    expect(start(phone).first).toBe("/d/chat");
  });

  it("stays when a refusal passes, and asks no more then", async () => {
    start(phone).go("/d/chat");
    const app = start(phone);
    phone.refused.chat = 1;
    server.mockImplementationOnce(async () => FORBIDDEN());
    await vi.advanceTimersByTimeAsync(70_000);
    expect(app.address()).toBe("/d/chat");
    expect(server).toHaveBeenCalledTimes(2);
  });

  it("asks nothing while all is well", async () => {
    start(phone).go("/d/chat");
    start(phone);
    await vi.advanceTimersByTimeAsync(70_000);
    expect(server).not.toHaveBeenCalled();
  });

  it("leaves alone who opened such a drive by hand", async () => {
    start(phone).go("/d/chat");
    const app = start(phone);
    app.go("/");
    await vi.advanceTimersByTimeAsync(2_000);
    phone.refused.chat = 3;
    server.mockImplementation(async () => FORBIDDEN());
    app.go("/d/chat");
    await vi.advanceTimersByTimeAsync(10_000);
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
