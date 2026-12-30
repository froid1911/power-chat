/** The number on the chat's logo, while another app is open. */
import type * as React from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { ChatApi, ChatEvent, Unread } from "./api.js";

const effects = vi.hoisted(() => [] as Array<() => unknown>);
// Without a browser: each hook does its work once.
vi.mock("react", async (real) => ({
  ...(await real<typeof React>()),
  useCallback: (call: unknown) => call,
  useEffect: (work: () => unknown) => void effects.push(work),
  useSyncExternalStore: (
    subscribe: (listener: () => void) => unknown,
    get: () => unknown,
  ) => {
    effects.push(() => subscribe(() => undefined));
    return get();
  },
}));
const { unreadStore, useUnread } = await import("./unread.js");
const { talkStore } = await import("./talks.js");

const stops: Array<() => void> = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});
const settle = () => new Promise((done) => setTimeout(done));

/** The chat's logo on Connect's home page and at the side. */
function Logos({ api }: { api: ChatApi }) {
  useUnread(api, "s1");
  useUnread(api, "s1");
  return null;
}

/** Connect with the logo in both places, for one person. */
async function connect(viewerId: string) {
  const server = { mentions: 0 };
  let tell = (_: ChatEvent): void => undefined;
  const unread = vi.fn(async (): Promise<Unread> => {
    const { mentions } = server;
    const channels = [{ channelId: "general", unread: mentions, mentions }];
    return { serverId: "s1", channels, unread: mentions, mentions };
  });
  const api = {
    graphqlBase: "/graphql",
    viewerId,
    unread,
    talks: async () => [],
    talksCatchingUp: async () => false,
    calls: async () => null,
    myEvents: (onEvent: typeof tell) => {
      tell = onEvent;
      return () => undefined;
    },
  } as unknown as ChatApi;
  stops.push(talkStore.watch(api, () => undefined));
  Logos({ api });
  for (const work of effects.splice(0)) {
    const stop = work();
    if (typeof stop === "function") stops.push(stop as () => void);
  }
  await settle();
  unread.mockClear();
  return {
    api,
    unread,
    shown: () => unreadStore.get(api, "s1")?.mentions,
    /** Someone mentions them in a chat. */
    mention: async (serverId = "s1") => {
      server.mentions++;
      tell({ kind: "MENTIONED", serverId, at: "" } as ChatEvent);
      await settle();
    },
  };
}

it("shows a mention at once, and asks for it once", async () => {
  const { shown, mention, unread } = await connect("ann");
  expect(shown()).toBe(0);
  await mention();
  expect(shown()).toBe(1);
  expect(unread).toHaveBeenCalledTimes(1);
  await mention();
  expect(shown()).toBe(2);
  expect(unread).toHaveBeenCalledTimes(2);
  // One in another chat is no news for this logo.
  await mention("s2");
  expect(unread).toHaveBeenCalledTimes(2);
});

it("counts a mention once while the chat is open, whichever stream is first", async () => {
  const { api, shown, mention, unread } = await connect("bob");
  const close = unreadStore.countsHere(api, "s1");
  await mention();
  unreadStore.bump(api, "s1", "general", true);
  expect(shown()).toBe(1);
  expect(unread).not.toHaveBeenCalled();
  // Another app is open again.
  close();
  await mention();
  expect(shown()).toBe(2);
});
