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

  it("doesn't bring a count back that was asked for before the server knew it was read", async () => {
    const store = createUnreadStore(30_000);
    const api = fakeApi();
    let known = (_: boolean): void => undefined;
    api.markRead.mockReturnValueOnce(new Promise((done) => (known = done)));
    store.watch(api, "s1", vi.fn());
    await api.answer(counts(2, 1, 3));
    store.markRead(api, "s1", "general");
    // The window came to the front: it asks at once.
    store.refresh(api, "s1");
    await api.answer(counts(2, 1, 3));
    expect(store.get(api, "s1")).toEqual(counts(0, 0, 3));
    known(true);
    await flush();
    // The server knows now: what it counts is new.
    await api.answer(counts(1, 1, 3));
    expect(store.get(api, "s1")).toEqual(counts(1, 1, 3));
  });

  it("keeps counting what came after the mark, whatever an older answer says", async () => {
    const store = createUnreadStore(30_000);
    const api = fakeApi();
    api.markRead.mockReturnValueOnce(new Promise(() => undefined));
    store.watch(api, "s1", vi.fn());
    await api.answer(counts(2, 1));
    store.markRead(api, "s1", "general", "2026-12-22T10:30:00.000Z");
    store.bump(api, "s1", "general", false);
    store.refresh(api, "s1");
    await api.answer(counts(3, 1, 3));
    expect(store.get(api, "s1")).toEqual(counts(1, 0, 3));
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

  it("keeps the counts while someone reads down, until the server says the new ones", async () => {
    const store = createUnreadStore(30_000);
    const api = fakeApi();
    const seen: (number | undefined)[] = [];
    store.watch(api, "s1", () => seen.push(store.get(api, "s1")?.mentions));
    await api.answer(counts(9, 3));
    store.markRead(api, "s1", "general", "2026-12-21T10:00:00.000Z", true);
    expect(store.get(api, "s1")).toEqual(counts(9, 3));
    await flush();
    await api.answer(counts(4, 1));
    expect(store.get(api, "s1")).toEqual(counts(4, 1));
    expect(seen).not.toContain(0);
    // The end shows: gone at once.
    store.markRead(api, "s1", "general", "2026-12-21T11:00:00.000Z");
    expect(store.get(api, "s1")).toEqual(counts(0));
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
    await api.answer(counts(0));
    store.heardOfRead(api, "s1", "random");
    expect(api.unread).toHaveBeenCalledTimes(3);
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

  it("asks again soon when a message overtook the answer", async () => {
    vi.useFakeTimers();
    const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
    const store = createUnreadStore(30_000);
    const api = fakeApi();
    const answer = (value: Unread) => {
      void api.answer(value);
      return settle();
    };
    const stop = store.watch(api, "s1", vi.fn());
    await answer(counts(2));
    // Read on another device, and a message comes elsewhere meanwhile.
    store.heardOfRead(api, "s1", "general");
    store.bump(api, "s1", "random", false);
    await answer(counts(0));
    expect(store.get(api, "s1")).toEqual(counts(2, 0, 1));
    await settle(1_000);
    expect(api.unread).toHaveBeenCalledTimes(3);
    await answer(counts(0, 0, 1));
    expect(store.get(api, "s1")).toEqual(counts(0, 0, 1));
    // Not where nobody looks any more.
    store.refresh(api, "s1");
    store.bump(api, "s1", "random", false);
    await answer(counts(0, 0, 1));
    stop();
    await settle(60_000);
    expect(api.unread).toHaveBeenCalledTimes(4);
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
