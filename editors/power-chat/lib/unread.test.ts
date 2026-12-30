import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Unread } from "./api.js";
import { createUnreadStore } from "./unread.js";

const counts = (general: number, mentions = 0, random = 0): Unread => ({
  serverId: "s1",
  channels: [
    { channelId: "general", unread: general, mentions },
    { channelId: "random", unread: random, mentions: 0 },
  ],
  unread: general + random,
  mentions,
});

function fakeApi(viewerId = "0xme", graphqlBase = "http://sb/graphql") {
  const replies: Array<(value: Unread) => void> = [];
  return {
    graphqlBase,
    viewerId,
    unread: vi.fn(
      () => new Promise<Unread>((resolve) => replies.push(resolve)),
    ),
    markRead: vi.fn(async () => true),
    /** Answers the oldest open request. */
    answer(value: Unread) {
      replies.shift()?.(value);
      return flush();
    },
  };
}
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
});
afterEach(() => vi.useRealTimers());

describe("the unread store", () => {
  it("asks once for every watcher of a server and shares the answer", async () => {
    const store = createUnreadStore(30_000);
    const api = fakeApi();
    const a = vi.fn();
    const b = vi.fn();
    store.watch(api, "s1", a);
    store.watch(api, "s1", b);
    expect(api.unread).toHaveBeenCalledTimes(1);
    await api.answer(counts(2, 1));
    expect(store.get(api, "s1")).toEqual(counts(2, 1));
    expect(a).toHaveBeenCalled();
    expect(b).toHaveBeenCalled();
  });

  it("asks again every 30 seconds while watched, and stops when nobody watches", async () => {
    const store = createUnreadStore(30_000);
    const api = fakeApi();
    const stop = store.watch(api, "s1", vi.fn());
    await api.answer(counts(0));
    vi.advanceTimersByTime(30_000);
    expect(api.unread).toHaveBeenCalledTimes(2);
    await api.answer(counts(1));
    stop();
    vi.advanceTimersByTime(90_000);
    expect(api.unread).toHaveBeenCalledTimes(2);
  });

  it("clears a channel at once when it is read, then tells the server and asks again", async () => {
    const store = createUnreadStore(30_000);
    const api = fakeApi();
    store.watch(api, "s1", vi.fn());
    await api.answer(counts(3, 2, 1));
    store.markRead(api, "s1", "general", "2026-12-21T10:00:00.000Z");
    expect(store.get(api, "s1")).toEqual(counts(0, 0, 1));
    expect(api.markRead).toHaveBeenCalledWith(
      "s1",
      "general",
      "2026-12-21T10:00:00.000Z",
    );
    await flush();
    expect(api.unread).toHaveBeenCalledTimes(2);
  });

  it("drops an answer to a question asked before a channel was read", async () => {
    const store = createUnreadStore(30_000);
    const api = fakeApi();
    store.watch(api, "s1", vi.fn());
    await api.answer(counts(3, 2));
    vi.advanceTimersByTime(30_000);
    store.markRead(api, "s1", "general");
    await api.answer(counts(3, 2));
    expect(store.get(api, "s1")).toEqual(counts(0));
  });

  it("asks again after a read, even while an earlier question is open", async () => {
    const store = createUnreadStore(30_000);
    const api = fakeApi();
    store.watch(api, "s1", vi.fn());
    store.markRead(api, "s1", "general");
    await flush();
    await api.answer(counts(3, 1));
    expect(store.get(api, "s1")).toBeNull();
    expect(api.unread).toHaveBeenCalledTimes(2);
    await api.answer(counts(0));
    expect(store.get(api, "s1")).toEqual(counts(0));
  });

  it("doesn't ask again after reading a message that was never counted", async () => {
    const store = createUnreadStore(30_000);
    const api = fakeApi();
    store.watch(api, "s1", vi.fn());
    await api.answer(counts(0, 0, 1));
    store.markRead(api, "s1", "general", "2026-12-21T10:00:00.000Z");
    await flush();
    expect(api.markRead).toHaveBeenCalledTimes(1);
    expect(api.unread).toHaveBeenCalledTimes(1);
    expect(store.get(api, "s1")).toEqual(counts(0, 0, 1));
  });

  it("doesn't ask again after opening a channel with unread messages", async () => {
    const store = createUnreadStore(30_000);
    const api = fakeApi();
    store.watch(api, "s1", vi.fn());
    await api.answer(counts(3, 2, 1));
    store.markRead(api, "s1", "general");
    expect(store.get(api, "s1")).toEqual(counts(0, 0, 1));
    await flush();
    expect(api.markRead).toHaveBeenCalledTimes(1);
    expect(api.unread).toHaveBeenCalledTimes(1);
  });

  it("brings back a mention that came before a late mark for an older message", async () => {
    const store = createUnreadStore(30_000);
    const api = fakeApi();
    store.watch(api, "s1", vi.fn());
    await api.answer(counts(0));
    store.bump(api, "s1", "general", true);
    store.markRead(api, "s1", "general", "2026-12-21T10:00:00.000Z");
    await flush();
    expect(api.unread).toHaveBeenCalledTimes(2);
    await api.answer(counts(1, 1));
    expect(store.get(api, "s1")).toEqual(counts(1, 1));
  });

  it("asks once more when a poll came while the mark was on its way", async () => {
    const store = createUnreadStore(30_000);
    const api = fakeApi();
    let marked = (_: boolean) => {};
    api.markRead.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => (marked = resolve)),
    );
    store.watch(api, "s1", vi.fn());
    await api.answer(counts(3, 2));
    store.markRead(api, "s1", "general");
    vi.advanceTimersByTime(30_000);
    await api.answer(counts(3, 2));
    expect(api.unread).toHaveBeenCalledTimes(2);
    marked(true);
    await flush();
    expect(api.unread).toHaveBeenCalledTimes(3);
    await api.answer(counts(0));
    expect(store.get(api, "s1")).toEqual(counts(0));
    expect(api.unread).toHaveBeenCalledTimes(3);
  });

  it("asks again after reading a channel that the counts don't have yet", async () => {
    const store = createUnreadStore(30_000);
    const api = fakeApi();
    store.watch(api, "s1", vi.fn());
    await api.answer(counts(0));
    store.markRead(api, "s1", "brand-new");
    await flush();
    expect(api.unread).toHaveBeenCalledTimes(2);
  });

  it("asks nothing after a mark that failed: the next poll puts it right", async () => {
    const store = createUnreadStore(30_000);
    const api = fakeApi();
    api.markRead.mockRejectedValueOnce(new Error("offline"));
    store.watch(api, "s1", vi.fn());
    await api.answer(counts(3, 2));
    store.markRead(api, "s1", "general", "2026-12-21T10:00:00.000Z");
    await flush();
    expect(api.unread).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(30_000);
    await api.answer(counts(3, 2));
    expect(store.get(api, "s1")).toEqual(counts(3, 2));
  });

  it("takes down the notifications of channels with nothing unread", async () => {
    const down: string[] = [];
    const tags = ["s1:general", "s1:random", "s2:general", "call:s1"];
    const store = createUnreadStore(30_000, {
      async askTidily(ask, isRead) {
        const answer = await ask();
        down.push(...tags.filter((tag) => isRead(answer, tag)));
        return answer;
      },
      takeDown: async (tag) => void down.push(tag),
    });
    const api = fakeApi();
    store.watch(api, "s1", vi.fn());
    await api.answer(counts(2));
    expect(down).toEqual(["s1:random"]);
    store.markRead(api, "s1", "general");
    expect(down).toEqual(["s1:random", "s1:general"]);
  });

  it("asks again when another device read something, not when this one did", async () => {
    const store = createUnreadStore(30_000);
    const api = fakeApi();
    store.watch(api, "s1", vi.fn());
    await api.answer(counts(2, 0, 1));
    store.heardOfRead(api, "s1", "general");
    expect(api.unread).toHaveBeenCalledTimes(2);
    await api.answer(counts(0, 0, 1));
    expect(store.get(api, "s1")).toEqual(counts(0, 0, 1));
    store.markRead(api, "s1", "random");
    await flush();
    store.heardOfRead(api, "s1", "random");
    expect(api.unread).toHaveBeenCalledTimes(2);
  });

  it("counts a new message at once, and a mention", async () => {
    const store = createUnreadStore(30_000);
    const api = fakeApi();
    store.watch(api, "s1", vi.fn());
    await api.answer(counts(0));
    store.bump(api, "s1", "random", false);
    store.bump(api, "s1", "general", true);
    expect(store.get(api, "s1")).toEqual(counts(1, 1, 1));
  });

  it("shows nothing any more to someone who is banned, but keeps it while offline", async () => {
    const store = createUnreadStore(30_000);
    const api = fakeApi();
    store.watch(api, "s1", vi.fn());
    await api.answer(counts(2, 1));
    api.unread.mockRejectedValueOnce(
      Object.assign(new Error(), { code: "UNREACHABLE" }),
    );
    store.refresh(api, "s1");
    await flush();
    expect(store.get(api, "s1")).toEqual(counts(2, 1));
    api.unread.mockRejectedValueOnce(
      Object.assign(new Error(), { code: "BANNED" }),
    );
    store.refresh(api, "s1");
    await flush();
    expect(store.get(api, "s1")).toBeNull();
  });

  it("keeps servers and viewers apart", async () => {
    const store = createUnreadStore(30_000);
    const me = fakeApi("0xme");
    const bob = fakeApi("0xbob");
    store.watch(me, "s1", vi.fn());
    store.watch(bob, "s1", vi.fn());
    expect(me.unread).toHaveBeenCalledTimes(1);
    expect(bob.unread).toHaveBeenCalledTimes(1);
    await me.answer(counts(4));
    await bob.answer(counts(0));
    expect(store.get(me, "s1")?.unread).toBe(4);
    expect(store.get(bob, "s1")?.unread).toBe(0);
  });

  it("keeps a muted channel out of the total, but not its mentions", async () => {
    const store = createUnreadStore(30_000);
    const api = fakeApi();
    store.watch(api, "s1", () => {});
    const value = counts(0);
    await api.answer({
      ...value,
      channels: value.channels.map((c) => ({ ...c, muted: true })),
    });
    store.bump(api, "s1", "general", false);
    expect(store.get(api, "s1")).toMatchObject({ unread: 0, mentions: 0 });
    store.bump(api, "s1", "general", true);
    expect(store.get(api, "s1")).toMatchObject({ unread: 0, mentions: 1 });
    // Still counted for the channel, so opening it marks it read.
    expect(store.get(api, "s1")?.channels[0].unread).toBe(2);
  });
});
