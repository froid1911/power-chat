/** The history of an open channel, while the server answers and things happen. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChatEvent, ChatMessage, ChatStats, MessagePage } from "./api.js";
import { draw } from "./test-draw.js";

const now = vi.hoisted(() => ({ chat: {} as object }));
vi.mock("react", async (real) => {
  const { hooks } = await import("./test-draw.js");
  return {
    ...(await real<object>()),
    ...hooks,
    // The chat's own context, which only its provider can fill.
    useContext: (context: { _currentValue: unknown }) =>
      hooks.useContext(context) ?? now.chat,
  };
});
const { ChatApiError } = await import("./api.js");
const { useChannel, useStats } = await import("./chat.js");

/** Another channel for each test, since a page remembers them. */
let nth = 0;
let id = "";
const said = (minute: number, more: Partial<ChatMessage> = {}) =>
  ({
    ...{ id: `m${minute}`, serverId: "s", channelId: id, authorId: "ben" },
    ...{ content: "Hi", createdAt: `2026-12-30T10:${minute}:00.000Z` },
    ...{ reactions: [], attachments: [], deleted: false, ...more },
  }) as unknown as ChatMessage;
const page = (messages: ChatMessage[], more: Partial<MessagePage> = {}) =>
  ({
    ...{ messages, hasMore: false, hasNewer: false, cursor: null },
    ...{ totalInChannel: messages.length, tookMs: 1, ...more },
  }) as MessagePage;

/** An answer that comes when the test says so. */
function answer<T>() {
  let give!: (value: T) => void;
  let fail!: (error: Error) => void;
  const promise = new Promise<T>((resolve, reject) => {
    [give, fail] = [resolve, reject];
  });
  return { promise, give, fail };
}
const soon = () => vi.advanceTimersByTimeAsync(0);

const messages = vi.fn<(args: object) => Promise<MessagePage>>();
const around = vi.fn<() => Promise<MessagePage>>();
const stats = vi.fn<(server: string, channel: string) => Promise<ChatStats>>();
const api = { messages, around, stats };
const listeners = new Set<(event: ChatEvent) => void>();
const hub = {
  on: (listener: (event: ChatEvent) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
const hear = (kind: ChatEvent["kind"], message: ChatMessage) => {
  for (const listener of listeners)
    listener({ kind, channelId: message.channelId, message } as ChatEvent);
};
const connect = (connected: boolean) => {
  now.chat = {
    ...{ api, hub, serverId: "s", writer: "w", connected },
    me: { id: "me" },
  };
};

function open() {
  let channel!: ReturnType<typeof useChannel>;
  const follows = { current: true };
  const view = draw(() => {
    channel = useChannel(id, follows);
    return null;
  }, {});
  return {
    channel: () => channel,
    ids: () => channel.state.messages.map((m) => m.id),
    texts: () => channel.state.messages.map((m) => m.content),
    connect: (connected: boolean) => {
      connect(connected);
      view.now();
    },
    leave: view.end,
  };
}
/** A channel whose first page is there. */
async function opened(first: MessagePage) {
  messages.mockResolvedValueOnce(first);
  const chat = open();
  await soon();
  messages.mockClear();
  return chat;
}

let browser: EventTarget;
let screen: EventTarget & { hidden: boolean };
beforeEach(() => {
  id = `channel-${++nth}`;
  vi.useFakeTimers();
  browser = new EventTarget();
  vi.stubGlobal("window", browser);
  screen = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal("document", screen);
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  listeners.clear();
  connect(true);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("keeps an edit that was heard of while an older page was on its way", async () => {
  const chat = await opened(page([said(20), said(21)], { hasMore: true }));
  const edited = said(21, { content: "Hello", editedAt: "later" });
  const latest = answer<MessagePage>();
  messages.mockReturnValueOnce(latest.promise);
  void chat.channel().refresh();
  hear("MESSAGE_UPDATED", edited);
  latest.give(page([said(20), said(21)]));
  await soon();
  expect(chat.texts()).toEqual(["Hi", "Hello"]);
  // One that isn't on screen yet.
  const older = answer<MessagePage>();
  messages.mockReturnValueOnce(older.promise);
  void chat.channel().loadOlder();
  hear("MESSAGE_DELETED", said(19, { content: "", deleted: true }));
  older.give(page([said(18), said(19)]));
  await soon();
  expect(chat.texts()).toEqual(["Hi", "", "Hi", "Hello"]);
  // What the server says later on is newer again.
  messages.mockResolvedValueOnce(page([said(20), said(21)]));
  await chat.channel().refresh();
  expect(chat.texts()).toEqual(["Hi", "", "Hi", "Hi"]);
});

it("adds a message that isn't listed yet as it is by now", async () => {
  const first = answer<MessagePage>();
  messages.mockReturnValueOnce(first.promise);
  const chat = open();
  hear("MESSAGE_CREATED", said(21));
  hear("MESSAGE_DELETED", said(21, { content: "", deleted: true }));
  first.give(page([said(20)]));
  await soon();
  expect(chat.texts()).toEqual(["Hi", ""]);
});

it("asks for what was written before the live events first came", async () => {
  connect(false);
  const chat = await opened(page([said(20)]));
  messages.mockResolvedValueOnce(page([said(20), said(21)]));
  chat.connect(true);
  await soon();
  expect(chat.ids()).toEqual(["m20", "m21"]);
  expect(messages).toHaveBeenCalledOnce();
});

it("asks for it also when the first page was still on its way", async () => {
  connect(false);
  const first = answer<MessagePage>();
  messages.mockReturnValueOnce(first.promise);
  const chat = open();
  chat.connect(true);
  messages.mockResolvedValueOnce(page([said(20), said(21)]));
  first.give(page([said(20)]));
  await soon();
  expect(chat.ids()).toEqual(["m20", "m21"]);
  expect(messages).toHaveBeenCalledTimes(2);
});

it("asks once where the live events come already", async () => {
  await opened(page([said(20)]));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(messages).not.toHaveBeenCalled();
});

it("waits before it asks again for older messages, and goes on by itself", async () => {
  const chat = await opened(page([said(20)], { hasMore: true }));
  messages.mockRejectedValue(new TypeError("Failed to fetch"));
  void chat.channel().loadOlder();
  await soon();
  // The place that is held for them stays, or its going would ask again.
  expect(chat.channel().state.loadingOlder).toBe(true);
  void chat.channel().loadOlder();
  await soon();
  expect(messages).toHaveBeenCalledOnce();
  messages.mockResolvedValue(page([said(19)]));
  browser.dispatchEvent(new Event("online"));
  await soon();
  expect(chat.ids()).toEqual(["m19", "m20"]);
  expect(chat.channel().state).toMatchObject({
    ...{ loadingOlder: false, hasMore: false },
  });
});

it("stops asking for older messages once the channel is left", async () => {
  const chat = await opened(page([said(20)], { hasMore: true }));
  messages.mockRejectedValue(new TypeError("Failed to fetch"));
  void chat.channel().loadOlder();
  await soon();
  chat.leave();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(messages).toHaveBeenCalledOnce();
});

it("shows older messages no more once one is elsewhere", async () => {
  const chat = await opened(page([said(20)], { hasMore: true }));
  messages.mockRejectedValue(new TypeError("Failed to fetch"));
  void chat.channel().loadOlder();
  await soon();
  around.mockResolvedValueOnce(page([said(10)], { hasNewer: true }));
  await chat.channel().jumpTo("m10");
  await vi.advanceTimersByTimeAsync(120_000);
  expect(messages).toHaveBeenCalledOnce();
  expect(chat.channel().state.loadingOlder).toBe(false);
});

it("keeps a message that came while a jump was on its way", async () => {
  const chat = await opened(page([said(20)]));
  const there = answer<MessagePage>();
  around.mockReturnValueOnce(there.promise);
  void chat.channel().jumpTo("m20");
  hear("MESSAGE_CREATED", said(21));
  there.give(page([said(20)]));
  await soon();
  expect(chat.ids()).toEqual(["m20", "m21"]);
  // Further up it isn't next.
  around.mockResolvedValueOnce(page([said(10)], { hasNewer: true }));
  await chat.channel().jumpTo("m10");
  expect(chat.ids()).toEqual(["m10"]);
});

it("brings what it remembers up to date when a jump fails", async () => {
  const before = await opened(page([said(20)]));
  before.leave();
  around.mockRejectedValue(new ChatApiError("No.", "MESSAGE_NOT_FOUND"));
  messages.mockReturnValueOnce(new Promise(() => undefined));
  const chat = open();
  expect(chat.ids()).toEqual(["m20"]);
  void chat.channel().jumpTo("gone");
  messages.mockResolvedValueOnce(page([said(20), said(21)]));
  await vi.advanceTimersByTimeAsync(10_000);
  expect(chat.ids()).toEqual(["m20", "m21"]);
});

it("counts one's own message once, though it is told of twice", async () => {
  const chat = await opened(page([said(20)]));
  around.mockResolvedValueOnce(
    page([said(10)], { hasNewer: true, totalInChannel: 11 }),
  );
  await chat.channel().jumpTo("m10");
  const mine = said(21, { authorId: "me" });
  hear("MESSAGE_CREATED", mine);
  hear("MESSAGE_CREATED", mine);
  expect(chat.channel().state).toMatchObject({ total: 12, unseen: 0 });
  hear("MESSAGE_CREATED", said(22));
  expect(chat.channel().state.total).toBe(13);
});

it("changes a message only where it shows", async () => {
  const chat = await opened(page([said(20)]));
  chat.channel().replace(said(20, { content: "Hello" }));
  expect(chat.texts()).toEqual(["Hello"]);
  // They went elsewhere before the answer came.
  chat.channel().replace(said(10, { content: "Hello" }));
  expect(chat.ids()).toEqual(["m20"]);
});

it("keeps the numbers of a channel that was left out of the next one", async () => {
  const of = (channelId: string) =>
    ({ channels: [{ channelId }] }) as unknown as ChatStats;
  const slow = answer<ChatStats>();
  stats.mockImplementation((_server, channel) => Promise.resolve(of(channel)));
  stats.mockReturnValueOnce(slow.promise);
  let shown: ChatStats | null = null;
  const view = draw(
    ({ channelId }: { channelId: string }) => {
      shown = useStats(channelId, 60_000).stats;
      return null;
    },
    { channelId: id },
  );
  hear("MESSAGE_CREATED", said(20));
  view.change({ channelId: "next" });
  await soon();
  expect(shown).toEqual(of("next"));
  slow.give(of(id));
  await soon();
  expect(shown).toEqual(of("next"));
  // Nor is it asked for any more.
  await vi.advanceTimersByTimeAsync(5_000);
  expect(stats.mock.calls.map(([, channel]) => channel)).toEqual([id, "next"]);
});

it("shows the history once the server gives it, without being asked", async () => {
  const refused = new ChatApiError("Not now.", "FORBIDDEN");
  messages.mockRejectedValue(refused);
  const chat = open();
  await vi.advanceTimersByTimeAsync(4_000);
  expect(chat.channel().state.error).toBe("Not now.");
  hear("MESSAGE_CREATED", said(21));
  messages.mockClear();
  screen.hidden = true;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(messages).not.toHaveBeenCalled();
  screen.hidden = false;
  await vi.advanceTimersByTimeAsync(10_000);
  expect(messages).toHaveBeenCalledOnce();
  expect(chat.channel().state.error).toBe("Not now.");
  messages.mockResolvedValue(page([said(20), said(21)], { hasMore: true }));
  await vi.advanceTimersByTimeAsync(10_000);
  expect(chat.ids()).toEqual(["m20", "m21"]);
  expect(chat.channel().state).toMatchObject({ error: null, hasMore: true });
  messages.mockClear();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(messages).not.toHaveBeenCalled();
});

/** The page goes out of sight for so long, and comes back. */
const goAway = async (ms: number) => {
  screen.hidden = true;
  screen.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(ms);
  screen.hidden = false;
  screen.dispatchEvent(new Event("visibilitychange"));
  await soon();
};

it("asks for what was written meanwhile as one comes back, before the live events do", async () => {
  const chat = await opened(page([said(20)]));
  messages.mockResolvedValueOnce(page([said(20), said(21)]));
  await goAway(10_000);
  expect(chat.ids()).toEqual(["m20", "m21"]);
  expect(messages).toHaveBeenCalledOnce();
});

it("asks nothing after a short look elsewhere, nor once the channel is left", async () => {
  const chat = await opened(page([said(20)]));
  await goAway(2_000);
  expect(messages).not.toHaveBeenCalled();
  chat.leave();
  await goAway(10_000);
  expect(messages).not.toHaveBeenCalled();
});
