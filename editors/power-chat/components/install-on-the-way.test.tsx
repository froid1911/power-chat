/** The offer to install the app, where the chat opens on the way elsewhere. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
// Before the modules are loaded anew: its hooks and `draw` have to be of one copy.
import "react";
import type { ServerState } from "../lib/server.js";
import { draw, nameOf } from "../lib/test-draw.js";

/** What the page is asked to open, and the conversations there are. */
const page = vi.hoisted(() => ({
  search: "",
  wanted: null as string | null,
  talks: [] as { id: string }[],
}));
const nothing = vi.hoisted(() => () => undefined);

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
vi.mock("@tanstack/react-router", async (real) => ({
  ...(await real<object>()),
  useLocation: () => ({ searchStr: page.search }),
  useRouter: () => router,
}));
const router = {
  history: {
    location: {
      get href() {
        return `/d/chat${page.search}`;
      },
    },
    replace: (href: string) => {
      page.search = new URL(href, "http://here").search;
    },
  },
};
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => null,
  useRenownUrl: () => undefined,
}));
vi.mock("../lib/chat.js", async (real) => ({
  ...(await real<object>()),
  ...{ useCourier: nothing, useChatEvents: nothing, useBotUpkeep: nothing },
  ...{ missedInTalks: nothing, useBotsHere: () => [], usePresence: () => [] },
  useStats: () => ({ stats: null }),
  useChat: () => chat,
}));
const me = { id: "0xme", name: "Ann", color: "#fff", signedIn: true };
const chat = {
  ...{ me, serverId: "s1", features: null, writer: "w", connected: true },
  api: {
    join: () => new Promise(nothing),
    channelPictures: () => Promise.resolve(null),
  },
};
vi.mock("../lib/unread.js", async (real) => ({
  ...(await real<object>()),
  useUnread: () => ({ unread: null, markRead: nothing, bump: nothing }),
}));
vi.mock("../lib/push-browser.js", async () => {
  const { createPushAsk } = await import("../lib/push-ask.js");
  const storage = {
    getItem: (key: string) => localStorage.getItem(key),
    setItem: (key: string, value: string) => localStorage.setItem(key, value),
  };
  return {
    ...{ pushSupport: () => "ready", pushAsk: createPushAsk(storage) },
    ...{ usePushRenewal: nothing, usePushHere: () => ({ here: "off" }) },
  };
});
vi.mock("../lib/use-talks.js", () => ({
  useTalks: () => page.talks,
  useTalkCalls: () => null,
  useTalksCatchingUp: () => false,
  useTalksConnected: () => true,
}));
vi.mock("../lib/talks.js", async (real) => ({
  ...(await real<object>()),
  talkStore: {
    ...{ refresh: () => Promise.resolve(), renew: nothing },
    ...{ listedAt: () => Date.now(), onEvent: () => nothing },
  },
}));
vi.mock("../lib/calls.js", async (real) => ({
  ...(await real<object>()),
  calls: { opened: () => (page.wanted = null) },
  useCalls: () => ({ incoming: [], wanted: page.wanted }),
}));
vi.mock("../lib/call-card.js", () => ({ useIncomingCalls: nothing }));
vi.mock("../lib/voice-bar.js", () => ({ chatShown: () => nothing }));
vi.mock("../lib/back.js", () => ({ useBack: nothing, useBackInHand: nothing }));
vi.mock("./parts.js", async (real) => ({
  ...(await real<object>()),
  warmParts: nothing,
}));

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1";
const channel = { id: "c1", name: "general", kind: "TEXT", private: false };
const state = {
  ...{ channels: [channel], categories: [], roles: [] },
  members: [{ id: me.id, name: "Ann", roleIds: [] }],
} as unknown as ServerState;
const kept = new Map<string, string>();

/** The page loads anew, and the chat opens in it. */
const open = async (to: Partial<typeof page> = {}) => {
  vi.resetModules();
  Object.assign(page, { search: "", wanted: null, talks: [], ...to });
  const { ServerScreen } = await import("./ServerScreen.js");
  const about = {
    ...{ name: "Team", state, address: me.id, driveId: null, driveIcon: null },
    ...{ onRefresh: () => Promise.resolve() },
    ...{ onSaveProfile: nothing, onSignIn: nothing },
  };
  const screen = draw(ServerScreen, about, () => new EventTarget());
  const part = (name: string) =>
    screen.change({}).find((each) => nameOf(each) === name)?.props;
  return {
    /** Whether the bar shows; null where no channel does. */
    hasBar: () => {
      const column = part("ChatView") as
        | { notice: { props: { otherwise: unknown } } }
        | undefined;
      return column ? !!column.notice.props.otherwise : null;
    },
    talk: () => (part("TalkView")?.talk as { id: string } | undefined)?.id,
    goToChannel: () =>
      (part("ChannelSidebar")!.onSelect as (to: object) => void)(channel),
  };
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 30, 9) });
  kept.clear();
  // They were here on an earlier day, and have answered about notifications.
  kept.set("power-chat:install", JSON.stringify({ day: "yesterday" }));
  const visits = { "turn-on": 3 };
  kept.set("power-chat:push-asked", JSON.stringify({ address: me.id, visits }));
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  });
  vi.stubGlobal("navigator", { userAgent: IPHONE });
  vi.stubGlobal(
    "window",
    Object.assign(new EventTarget(), {
      location: { pathname: "/d/chat" },
      matchMedia: () => ({ matches: false }),
    }),
  );
  vi.stubGlobal(
    "document",
    Object.assign(new EventTarget(), {
      ...{ title: "Team · Connect", activeElement: null, hidden: false },
      hasFocus: () => true,
      documentElement: { setAttribute: nothing, removeAttribute: nothing },
      querySelector: () => ({ href: "https://c/manifest.webmanifest" }),
    }),
  );
  vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("shows it in the channel that the chat opens in", async () => {
  expect((await open()).hasBar()).toBe(true);
});

it.each([
  ["a link", { search: "?dm=t1" }],
  ["an answered call", { wanted: "t1" }],
])("isn't used up behind a conversation that %s opens", async (_, to) => {
  for (let visit = 0; visit < 3; visit++) {
    const { talk, goToChannel, hasBar } = await open({
      ...{ talks: [{ id: "t1" }], ...to },
    });
    expect(talk()).toBe("t1");
    goToChannel();
    expect(hasBar()).toBe(false);
  }
  expect((await open()).hasBar()).toBe(true);
});

it.each([
  ["a link", { search: "?channel=gone" }],
  ["an answered call", { wanted: "gone" }],
])("doesn't drop into the channel once %s led nowhere", async (_, to) => {
  const { hasBar } = await open(to);
  expect(hasBar()).toBe(false);
  await vi.advanceTimersByTimeAsync(31_000);
  expect(page.search).toBe("");
  expect(hasBar()).toBe(false);
});
