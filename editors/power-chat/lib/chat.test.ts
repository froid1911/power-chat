import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type {
  ChatApi,
  ChatEvent,
  ChatMessage,
  LinkPreview,
  MessageLinks,
  MessagePage,
} from "./api.js";
import {
  askUntilTold,
  type ChannelState,
  hearInTalk,
  unlessSame,
  upToDate,
  withArrived,
  withNewer,
} from "./chat.js";
import { previewsFor } from "./previews.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("asks again what the server offers until it says so", async () => {
  const page = { hidden: false };
  vi.stubGlobal("document", page);
  const ask = vi.fn<() => Promise<string>>().mockRejectedValue(new Error());
  const tell = vi.fn();
  askUntilTold(ask, tell);
  await vi.advanceTimersByTimeAsync(15_000);
  expect(ask).toHaveBeenCalledTimes(2);
  // Nobody sees the page.
  page.hidden = true;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(ask).toHaveBeenCalledTimes(2);
  page.hidden = false;
  ask.mockResolvedValue("files");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(ask).toHaveBeenCalledTimes(3);
  expect(tell.mock.calls).toEqual([["files"]]);
});

it("stops asking what the server offers once the chat is closed", async () => {
  const ask = vi.fn<() => Promise<string>>().mockRejectedValue(new Error());
  const stop = askUntilTold(ask, vi.fn());
  await vi.advanceTimersByTimeAsync(0);
  stop();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(ask).toHaveBeenCalledOnce();
});

it("takes a preview away in a conversation when it was closed elsewhere", async () => {
  const link = "https://a.example";
  let left = [{ link } as LinkPreview];
  const viewer = {
    previews: (ids: string[]): Promise<MessageLinks[]> =>
      Promise.resolve(
        ids.map((messageId) => ({ messageId, previews: left, pending: false })),
      ),
    closePreview: () => Promise.resolve(true),
  };
  const api = {
    graphqlBase: "http://x",
    forViewer: () => viewer,
  } as unknown as ChatApi;
  const previews = previewsFor(
    api.graphqlBase,
    "ann",
    viewer.previews,
    viewer.closePreview,
  );
  previews.show("1", link);
  await vi.advanceTimersByTimeAsync(100);
  expect(previews.of("1")).toHaveLength(1);
  left = [];
  hearInTalk(api, "ann", {
    kind: "PREVIEWS",
    serverId: "talk",
    channelId: "talk",
    messageId: "1",
    message: null,
  } as ChatEvent);
  await vi.advanceTimersByTimeAsync(100);
  expect(previews.of("1")).toEqual([]);
});

it("keeps the list of who is here while nobody comes or goes", () => {
  const ann = {
    userId: "ann",
    userName: "Ann",
    avatarColor: null,
    voiceChannelId: null,
    muted: false,
    handSince: null,
    lastSeen: "2026-12-27T10:00:00Z",
  };
  const known = [ann];
  const later = { ...ann, lastSeen: "2026-12-27T10:00:15Z" };
  expect(unlessSame(known, [later])).toBe(known);
  const calling = [{ ...later, voiceChannelId: "lounge" }];
  expect(unlessSame(known, calling)).toBe(calling);
  expect(unlessSame(known, [])).toEqual([]);
});

it("counts what comes below someone who scrolled up", () => {
  const written = (id: string) =>
    ({ id, createdAt: `2026-12-30T10:0${id}:00Z` }) as ChatMessage;
  const shown = {
    ...{ messages: [written("1")], hasMore: false, hasNewer: false },
    ...{ total: 1, unseen: 0 },
  } as ChannelState;
  const once = withArrived(shown, written("2"), true);
  expect(once).toMatchObject({ unseen: 1, total: 2 });
  expect(once.messages.map((m) => m.id)).toEqual(["1", "2"]);
  // Told of again, it is still one.
  expect(withArrived(once, written("2"), true)).toMatchObject({
    ...{ unseen: 1, total: 2 },
  });
  expect(withArrived(once, written("3"), true).unseen).toBe(2);
  // At the end one sees it come.
  expect(withArrived(shown, written("2"), false).unseen).toBe(0);
  const further = { ...shown, hasNewer: true };
  expect(withArrived(further, written("2"), true)).toMatchObject({
    ...{ messages: shown.messages, unseen: 1, total: 2 },
  });
});

/** Messages of the 30th, named after the minute they were written in. */
const minutes = (from: number, to: number, authorId = "ann") =>
  Array.from({ length: to - from + 1 }, (_, at) => ({
    id: String(from + at),
    authorId,
    createdAt: `2026-12-30T10:${from + at}:00Z`,
  })) as ChatMessage[];
const onScreen = (messages: ChatMessage[], more: Partial<ChannelState> = {}) =>
  ({
    ...{ messages, hasMore: true, hasNewer: false, unseen: 0 },
    ...{ total: 100, ...more },
  }) as ChannelState;
const listed = (messages: ChatMessage[], more: Partial<MessagePage> = {}) =>
  ({
    ...{ messages, hasMore: true, hasNewer: false, cursor: null },
    ...{ totalInChannel: 100, tookMs: 1, ...more },
  }) as MessagePage;

it("counts what came below while the connection was away", () => {
  const shown = onScreen(minutes(20, 29));
  const page = listed([
    ...minutes(15, 34),
    // One's own, from another device, and one that is gone again.
    ...minutes(35, 35, "me"),
    ...minutes(36, 36).map((m) => ({ ...m, deleted: true })),
  ]);
  const back = upToDate(shown, page, "me");
  // Not those from before the first on screen, which are above.
  expect(back.unseen).toBe(5);
  expect(upToDate(back, page, "me").unseen).toBe(5);
  expect(withArrived(back, minutes(37, 37)[0], true).unseen).toBe(6);
  // At the end one sees them.
  expect(upToDate(shown, page, null).unseen).toBe(0);
  // More than a page lists.
  const later = listed(minutes(40, 49), { totalInChannel: 130 });
  expect(upToDate(shown, later, "me").unseen).toBe(30);
});

it("leaves no hole in a remembered channel after two breaks", () => {
  // 20 to 24 were missed, 25 to 34 heard, 35 to 49 missed and 50 heard.
  const shown = onScreen([
    ...minutes(10, 19),
    ...minutes(25, 34),
    ...minutes(50, 50),
  ]);
  const page = listed(minutes(25, 50), { totalInChannel: 120 });
  const back = upToDate(shown, page, null, true);
  expect(back.messages).toEqual(page.messages);
  expect(back.hasMore).toBe(true);
  // With only 35 to 49 missed, the page brings them all.
  const near = onScreen([...minutes(10, 34), ...minutes(50, 50)]);
  const whole = listed(minutes(25, 50), { totalInChannel: 115 });
  expect(upToDate(near, whole, null, true).messages).toEqual(minutes(10, 50));
  // On screen, a count that was behind for a moment takes nothing away.
  const behind = onScreen(minutes(10, 50), { total: 95 });
  const older = listed(minutes(25, 48), { totalInChannel: 98 });
  expect(upToDate(behind, older, null).messages).toEqual(behind.messages);
});

it("still counts what is below when the last page is loaded", () => {
  const shown = onScreen(minutes(20, 29), { hasNewer: true, unseen: 2 });
  const last = withNewer(shown, listed(minutes(30, 33)), new Map());
  expect(last).toMatchObject({ hasNewer: false, unseen: 2 });
  expect(last.messages).toHaveLength(14);
  // What one wrote on another device is nothing new.
  expect(withArrived(shown, minutes(34, 34, "me")[0], false).unseen).toBe(2);
});
