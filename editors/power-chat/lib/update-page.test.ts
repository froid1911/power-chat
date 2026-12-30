/** update.ts as the page runs it: what it asks, and what keeps it from reloading. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "./api.js";
import type { CallPlace } from "./calls.js";

const page = vi.hoisted(() => ({
  phase: "idle",
  incoming: [] as unknown[],
  connected: true,
  changed: (): void => undefined,
  prepare: vi.fn(),
}));
vi.mock("react", async (actual) => ({
  ...(await actual<object>()),
  // As once the component shows.
  useEffect: (effect: () => unknown) => void effect(),
}));
vi.mock("./voice.js", () => ({
  voice: { get: () => page, prepare: page.prepare },
}));
vi.mock("./calls.js", () => ({
  calls: {
    get: () => page,
    subscribe: () => () => undefined,
    follow: () => () => undefined,
  },
}));
vi.mock("./talks.js", () => ({
  talkStore: {
    connected: () => page.connected,
    watch: (_source: unknown, listener: () => void) => {
      page.changed = listener;
      return () => undefined;
    },
  },
}));

type Listener = () => void;

describe("the page's own update", () => {
  const listeners = new Map<string, Listener[]>();
  const fields = [{ value: "" }];
  const reload = vi.fn();
  const fetched = vi.fn();
  let dialog: object | null;
  /** The server is a later version than this page. */
  const call = vi.fn(async () => ({ powerChatVersion: "999.0.0" }));
  const place = { api: { call } } as unknown as CallPlace;
  const say = (kind: string) => {
    for (const listener of listeners.get(kind) ?? []) listener();
  };
  /** Put away, or brought back. */
  const show = (visible: boolean) => {
    Object.assign(document, {
      hidden: !visible,
      visibilityState: visible ? "visible" : "hidden",
    });
    say("visibilitychange");
  };
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  beforeEach(async () => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.clearAllMocks();
    listeners.clear();
    Object.assign(page, { phase: "idle", incoming: [], connected: true });
    fields[0].value = "";
    dialog = null;
    const element = () => ({
      style: {},
      setAttribute: () => undefined,
      append: () => undefined,
      addEventListener: () => undefined,
      remove: () => undefined,
    });
    const kept = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    });
    vi.stubGlobal("document", {
      hidden: false,
      visibilityState: "visible",
      activeElement: null,
      body: element(),
      createElement: element,
      querySelector: () => dialog,
      querySelectorAll: () => fields,
      addEventListener: (kind: string, listener: Listener) =>
        listeners.set(kind, [...(listeners.get(kind) ?? []), listener]),
      removeEventListener: () => undefined,
    });
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("location", { href: "https://connect.example/d/x", reload });
    vi.stubGlobal("fetch", fetched.mockResolvedValue({ ok: true }));
    // Opened a while ago.
    await pass(60_000);
    const { useIncomingCalls } = await import("./call-card.js");
    useIncomingCalls(place);
    await pass(0);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("asks at the start, and stays while someone looks at it", async () => {
    expect(call).toHaveBeenCalledTimes(1);
    await pass(60_000);
    expect(reload).not.toHaveBeenCalled();
    show(false);
    await pass(0);
    expect(fetched).toHaveBeenCalledWith(
      "https://connect.example/d/x",
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("has what a call needs loaded, but not on Connect's other pages", async () => {
    await pass(60_000);
    expect(page.prepare).not.toHaveBeenCalled();
    const { useIncomingCalls } = await import("./call-card.js");
    useIncomingCalls({ ...place, open: true });
    await pass(60_000);
    expect(page.prepare).toHaveBeenCalledTimes(1);
  });

  it("asks when the live connection comes back", () => {
    page.connected = false;
    page.changed();
    expect(call).toHaveBeenCalledTimes(1);
    page.connected = true;
    page.changed();
    expect(call).toHaveBeenCalledTimes(2);
  });

  it("starts over as it is brought back, but not once it was touched", async () => {
    show(true);
    say("pointerdown");
    await pass(0);
    expect(reload).not.toHaveBeenCalled();
    await pass(1000);
    show(true);
    await pass(0);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "in a call",
      () => (page.phase = "connected"),
      () => (page.phase = "idle"),
    ],
    [
      "while one rings",
      () => (page.incoming = [{}]),
      () => (page.incoming = []),
    ],
    [
      "with text in a field",
      () => (fields[0].value = "Dear"),
      () => (fields[0].value = ""),
    ],
    ["with a dialog open", () => (dialog = {}), () => (dialog = null)],
    [
      "without a connection",
      () => Object.assign(navigator, { onLine: false }),
      () => Object.assign(navigator, { onLine: true }),
    ],
    [
      "while Connect starts again",
      () => fetched.mockResolvedValue({ ok: false }),
      () => fetched.mockResolvedValue({ ok: true }),
    ],
    [
      "while its address doesn't answer",
      () => fetched.mockRejectedValue(new TypeError("Failed to fetch")),
      () => fetched.mockResolvedValue({ ok: true }),
    ],
  ])("doesn't start over %s", async (_when, begin, end) => {
    begin();
    show(false);
    await pass(30_000);
    expect(reload).not.toHaveBeenCalled();
    end();
    await pass(10_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("doesn't start over while files wait, or a reply", async () => {
    const { unsaved } = await import("./unsaved.js");
    const [sent, dropped] = [unsaved.hold(), unsaved.hold()];
    show(false);
    await pass(30_000);
    sent();
    await pass(30_000);
    expect(reload).not.toHaveBeenCalled();
    dropped();
    await pass(10_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("doesn't start over while a draft in another chat answers one", async () => {
    const { drafts, replies } = await import("./drafts.js");
    drafts.set("general", "Yes, at noon");
    replies.set("general", { id: "m1" } as ChatMessage);
    show(false);
    await pass(30_000);
    expect(reload).not.toHaveBeenCalled();
    // Without its text there is nothing to lose.
    drafts.set("general", "");
    await pass(10_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("starts over though a draft answers one where nobody can write", async () => {
    const { drafts, replies } = await import("./drafts.js");
    drafts.set("deleted", "Yes, at noon");
    replies.set("deleted", { id: "m1" } as ChatMessage);
    show(false);
    await pass(30_000);
    expect(reload).not.toHaveBeenCalled();
    replies.goBy((chat) => chat !== "deleted");
    await pass(10_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
