import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Talk } from "./api.js";
import { createTalkStore, type TalkSource } from "./talks.js";
import {
  type Arrival,
  comeBack,
  createWhereabouts,
  follow,
  GIVE_UP_MS,
  keep,
  mayTalk,
  returning,
  showing,
} from "./where.js";

/** A browser's storage, which several windows share. */
function browser(kept: Record<string, string> = {}) {
  const stored = new Map(Object.entries(kept));
  return {
    stored,
    storage: () => ({
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    }),
  };
}

const ADA = "0xada";
const BOB = "0xbob";

describe("what the browser keeps", () => {
  it("finds the channel and the conversation again after the browser was closed", () => {
    const { storage } = browser();
    createWhereabouts(storage).set(ADA, "chat", {
      channelId: "random",
      talkId: "with-bob",
    });
    expect(createWhereabouts(storage).get(ADA, "chat")).toEqual({
      channelId: "random",
      talkId: "with-bob",
    });
  });

  it("keeps a place for each chat", () => {
    const { storage } = browser();
    const book = createWhereabouts(storage);
    book.set(ADA, "chat", { channelId: "random", talkId: "with-bob" });
    book.set(ADA, "other", { channelId: "design", talkId: null });
    expect(book.get(ADA, "chat").talkId).toBe("with-bob");
    expect(book.get(ADA, "other")).toEqual({
      channelId: "design",
      talkId: null,
    });
  });

  it("gives the next person on a shared device their own place", () => {
    const { storage } = browser();
    const book = createWhereabouts(storage);
    book.set(ADA, "chat", { channelId: "random", talkId: "with-bob" });
    expect(book.get(BOB, "chat")).toEqual({ channelId: null, talkId: null });
    book.set(BOB, "chat", { channelId: "design", talkId: null });
    expect(book.get(ADA, "chat").talkId).toBe("with-bob");
    expect(book.get(BOB, "chat").channelId).toBe("design");
  });

  it("doesn't lose what another window wrote about another chat", () => {
    const { storage } = browser();
    // Both are open before either goes anywhere.
    const one = follow(createWhereabouts(storage), ADA, "chat");
    const two = follow(createWhereabouts(storage), ADA, "other");
    one.go({ channelId: "random" });
    two.go({ channelId: "design" });
    one.go({ talkId: "with-bob" });
    const later = createWhereabouts(storage);
    expect(later.get(ADA, "other").channelId).toBe("design");
    expect(later.get(ADA, "chat")).toEqual({
      channelId: "random",
      talkId: "with-bob",
    });
  });

  it("goes on when the storage is full or refuses", () => {
    const full = () => ({
      getItem: () => null,
      setItem: () => {
        throw new DOMException("full", "QuotaExceededError");
      },
    });
    expect(keep(full, "any", true)).toBe(false);
    const book = createWhereabouts(full);
    const way = follow(book, ADA, "chat");
    expect(() => way.go({ channelId: "random" })).not.toThrow();
    // For as long as the page lasts.
    expect(follow(book, ADA, "chat").get().channelId).toBe("random");
    const off = createWhereabouts(() => {
      throw new Error("off");
    });
    off.set(ADA, "chat", { channelId: "random", talkId: null });
    expect(off.get(ADA, "chat").channelId).toBe("random");
  });

  it("starts anew from something it can't read", () => {
    for (const kept of ["not json", "[]", '"text"', '{"0xada":7}']) {
      const { storage } = browser({ "power-chat:where": kept });
      const book = createWhereabouts(storage);
      expect(book.get(ADA, "chat")).toEqual({ channelId: null, talkId: null });
      book.set(ADA, "chat", { channelId: "random", talkId: null });
      expect(book.get(ADA, "chat").channelId).toBe("random");
    }
  });

  it("hands the channel of an earlier version to the first person who comes, once", () => {
    const { storage, stored } = browser({
      "power-chat:channels": JSON.stringify({ chat: "random", other: "news" }),
    });
    const book = createWhereabouts(storage);
    expect(book.get(ADA, "chat")).toEqual({
      channelId: "random",
      talkId: null,
    });
    expect(book.get(BOB, "chat")).toEqual({ channelId: null, talkId: null });
    expect(book.get(ADA, "chat").channelId).toBe("random");
    // The other chat's is still to be had.
    expect(JSON.parse(stored.get("power-chat:channels") ?? "")).toEqual({
      other: "news",
    });
    expect(book.get(BOB, "other").channelId).toBe("news");
  });
});

describe("one window's way through a chat", () => {
  const before = () => {
    const { storage, stored } = browser();
    createWhereabouts(storage).set(ADA, "chat", {
      channelId: "random",
      talkId: "with-bob",
    });
    const kept = () => createWhereabouts(storage).get(ADA, "chat");
    return {
      way: follow(createWhereabouts(storage), ADA, "chat"),
      kept,
      stored,
    };
  };

  it("holds last time's conversation back until it is confirmed", () => {
    const { way } = before();
    expect(way.get()).toEqual({
      channelId: "random",
      talkId: null,
      pending: "with-bob",
    });
  });

  it("opens it once it is there, and writes nothing for that", () => {
    const { way, stored } = before();
    const written = stored.get("power-chat:where");
    let told = 0;
    way.subscribe(() => told++);
    way.settle("open");
    expect(way.get()).toEqual({
      channelId: "random",
      talkId: "with-bob",
      pending: null,
    });
    expect(told).toBe(1);
    expect(stored.get("power-chat:where")).toBe(written);
  });

  it("forgets a conversation that is gone, and shows the channel", () => {
    const { way, kept } = before();
    way.settle("gone");
    expect(way.get()).toEqual({
      channelId: "random",
      talkId: null,
      pending: null,
    });
    expect(kept()).toEqual({ channelId: "random", talkId: null });
  });

  it("tries again next time when it couldn't tell", () => {
    const { way, kept } = before();
    way.settle("skip");
    expect(way.get().talkId).toBeNull();
    expect(way.get().pending).toBeNull();
    expect(kept().talkId).toBe("with-bob");
    // What comes later doesn't open it after all.
    way.settle("open");
    expect(way.get().talkId).toBeNull();
  });

  it("lets a place someone goes to win over the one of last time", () => {
    const { way, kept } = before();
    way.go({ channelId: "design", talkId: null });
    way.settle("open");
    expect(way.get()).toEqual({
      channelId: "design",
      talkId: null,
      pending: null,
    });
    expect(kept()).toEqual({ channelId: "design", talkId: null });
  });

  it("shows a channel that was just made while a conversation is open", () => {
    const { way, kept } = before();
    way.go({ talkId: "trio" });
    way.go({ channelId: "new" });
    expect(way.get()).toEqual({
      channelId: "new",
      talkId: null,
      pending: null,
    });
    expect(kept()).toEqual({ channelId: "new", talkId: null });
  });

  it("keeps the channel behind a conversation", () => {
    const { way, kept } = before();
    way.go({ channelId: "design", talkId: null });
    way.go({ talkId: "trio" });
    expect(kept()).toEqual({ channelId: "design", talkId: "trio" });
    way.go({ talkId: null });
    expect(kept()).toEqual({ channelId: "design", talkId: null });
  });
});

describe("last time's conversation", () => {
  const listed: Arrival = {
    asked: false,
    canTalk: true,
    talks: [{ id: "with-bob" }],
    fresh: true,
    catchingUp: false,
  };

  it("opens when the list has it, also a list from a moment ago", () => {
    expect(returning("with-bob", listed)).toBe("open");
    expect(returning("with-bob", { ...listed, fresh: false })).toBe("open");
  });

  it("waits while the list isn't there, so the channel behind isn't read", () => {
    expect(
      returning("with-bob", { ...listed, canTalk: null, talks: null }),
    ).toBe("wait");
    expect(returning("with-bob", { ...listed, talks: null })).toBe("wait");
  });

  it("is forgotten when its person is no longer in it", () => {
    expect(returning("trio", listed)).toBe("gone");
  });

  it("isn't given up on a list from before, or while the server catches up", () => {
    expect(returning("trio", { ...listed, fresh: false })).toBe("wait");
    expect(returning("trio", { ...listed, catchingUp: true })).toBe("skip");
  });

  it("stands back for a link or a call, and where there are no conversations", () => {
    expect(returning("with-bob", { ...listed, asked: true })).toBe("skip");
    expect(
      returning("with-bob", { ...listed, canTalk: false, talks: null }),
    ).toBe("skip");
  });
});

describe("opening the chat again", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const GENERAL = { id: "general", kind: "TEXT" };
  /** A browser, and a server that answers after a while. */
  const setUp = () => {
    const { storage } = browser();
    const server = {
      talks: ["with-bob", "trio"],
      ms: 100,
      offline: false,
      catchingUp: false,
    };
    const talks = vi.fn(
      () =>
        new Promise<Talk[]>((done, fail) => {
          const answer = server.talks.map((id) => ({ id, unread: 0 }) as Talk);
          setTimeout(
            () => (server.offline ? fail(new Error("offline")) : done(answer)),
            server.ms,
          );
        }),
    );
    let online: (connected: boolean) => void = () => undefined;
    /** A page of Connect: its tile keeps the list from the start. */
    const page = (tile = true) => {
      const store = createTalkStore(60_000, 250);
      const source = {
        graphqlBase: "http://x",
        viewerId: ADA,
        talks,
        talksCatchingUp: () => Promise.resolve(server.catchingUp),
        calls: () => Promise.resolve(null),
        myEvents: (_: unknown, status: typeof online) => {
          online = status;
          return () => undefined;
        },
      } as unknown as TalkSource;
      if (tile) store.watch(source, () => undefined);
      /** The chat opens in it, as the app does it. */
      const open = (some: Partial<Arrival> = {}) => {
        const way = follow(createWhereabouts(storage), ADA, "chat");
        const back = comeBack(way, {
          renew: (since) => store.renew(source, since),
          listedAt: () => store.listedAt(source),
        });
        const now = { asked: false, canTalk: true, ...some };
        const talksNow = () => (now.canTalk ? store.get(source) : null);
        let unwatch: (() => void) | undefined;
        const know = () => {
          if (now.canTalk) unwatch ??= store.watch(source, know);
          const catchingUp = store.catchingUp(source);
          back.know({ ...now, talks: talksNow(), catchingUp });
        };
        know();
        /** What is on the screen, and the channel that counts as read. */
        const shows = () => {
          const at = showing(way.get(), talksNow(), GENERAL, now.asked);
          if (at.waiting && !at.readId) return "nothing yet";
          return at.talk?.id ?? at.readId;
        };
        return {
          way,
          shows,
          learn: (more: Partial<Arrival>) => {
            Object.assign(now, more);
            know();
          },
          leave: () => {
            back.stop();
            unwatch?.();
          },
        };
      };
      return { open };
    };
    const kept = () => createWhereabouts(storage).get(ADA, "chat").talkId;
    return { server, talks, page, kept, connect: () => online(true) };
  };
  const after = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  /** Someone was in a conversation, and the browser was closed. */
  const leftIn = async (talkId: string) => {
    const all = setUp();
    const chat = all.page().open();
    await after(100);
    chat.way.go({ talkId });
    expect(chat.shows()).toBe(talkId);
    chat.leave();
    all.talks.mockClear();
    return all;
  };

  it("brings back the conversation that was open, and nothing before it", async () => {
    const { server, page, talks } = await leftIn("with-bob");
    server.ms = 2000;
    const connect = page();
    await after(500);
    const chat = connect.open();
    await after(1499);
    expect(chat.shows()).toBe("nothing yet");
    await after(1);
    expect(chat.shows()).toBe("with-bob");
    // The tile had asked already.
    expect(talks).toHaveBeenCalledTimes(1);
  });

  it("does so on a slow connection too, up to the longest wait for an answer", async () => {
    const { server, page } = await leftIn("with-bob");
    server.ms = GIVE_UP_MS - 1;
    const chat = page(false).open();
    await after(GIVE_UP_MS - 2);
    expect(chat.shows()).toBe("nothing yet");
    await after(1);
    expect(chat.shows()).toBe("with-bob");
  });

  it("counts the wait from the last answer that came", async () => {
    const { server, page } = await leftIn("with-bob");
    server.ms = GIVE_UP_MS - 1;
    const chat = page(false).open({ canTalk: null });
    await after(GIVE_UP_MS - 1);
    // The features came, late: only now is it known that they may ask.
    chat.learn({ canTalk: true });
    await after(GIVE_UP_MS - 1);
    expect(chat.shows()).toBe("with-bob");
  });

  it("shows the channel when no answer comes, and tries again next time", async () => {
    const { server, page, kept } = await leftIn("with-bob");
    server.offline = true;
    const chat = page().open();
    await after(GIVE_UP_MS - 1);
    expect(chat.shows()).toBe("nothing yet");
    await after(1);
    expect(chat.shows()).toBe("general");
    expect(kept()).toBe("with-bob");
    // Nothing moves under their hands when it comes after all.
    server.offline = false;
    await after(120_000);
    expect(chat.shows()).toBe("general");
  });

  it("opens it when the connection comes back while it waits", async () => {
    const { server, page, connect } = await leftIn("with-bob");
    server.offline = true;
    const chat = page().open();
    await after(10_000);
    server.offline = false;
    connect();
    await after(350);
    expect(chat.shows()).toBe("with-bob");
  });

  it("lets someone go to the channel instead of waiting", async () => {
    const { server, page, kept } = await leftIn("with-bob");
    server.ms = 8000;
    const chat = page().open();
    await after(2000);
    chat.way.go({ channelId: "general", talkId: null });
    expect(chat.shows()).toBe("general");
    await after(60_000);
    expect(chat.shows()).toBe("general");
    expect(kept()).toBeNull();
  });

  /** On another page of Connect for a while, whose tile knows the list. */
  const awayFrom = async (talkId: string) => {
    const all = setUp();
    const connect = all.page();
    const chat = connect.open();
    await after(100);
    chat.way.go({ talkId });
    chat.leave();
    await after(30_000);
    return { ...all, connect };
  };

  it("doesn't wait for one they were taken out of meanwhile, and forgets it", async () => {
    const { server, connect, talks, kept } = await awayFrom("trio");
    server.talks = ["with-bob"];
    // The tile has heard of it, a while ago.
    await after(40_000);
    talks.mockClear();
    const chat = connect.open();
    expect(chat.shows()).toBe("nothing yet");
    await after(100);
    expect(chat.shows()).toBe("general");
    expect(talks).toHaveBeenCalledTimes(1);
    expect(kept()).toBeNull();
  });

  it("leaves one again that was closed on another device", async () => {
    const { server, connect, talks, kept } = await awayFrom("with-bob");
    server.talks = ["trio"];
    talks.mockClear();
    const chat = connect.open();
    // Nothing told of it. The list at hand still has it, so it shows at once.
    expect(chat.shows()).toBe("with-bob");
    await after(100);
    expect(chat.shows()).toBe("general");
    expect(chat.way.get().talkId).toBeNull();
    expect(talks).toHaveBeenCalledTimes(1);
    expect(kept()).toBeNull();
  });

  it("stays in the channel when one closed on another device is listed again", async () => {
    const { server, page, kept } = setUp();
    const chat = page().open();
    await after(100);
    chat.way.go({ talkId: "with-bob" });
    server.talks = ["trio"];
    await after(60_100);
    expect(chat.shows()).toBe("general");
    expect(kept()).toBeNull();
    // Bob writes.
    server.talks = ["with-bob", "trio"];
    await after(60_000);
    expect(chat.shows()).toBe("general");
  });

  it("comes back to one that the server couldn't list for a while", async () => {
    const { server, page, kept } = setUp();
    const chat = page().open();
    await after(100);
    chat.way.go({ talkId: "with-bob" });
    Object.assign(server, { talks: ["trio"], catchingUp: true });
    await after(60_100);
    expect(chat.shows()).toBe("general");
    expect(kept()).toBe("with-bob");
    Object.assign(server, { talks: ["with-bob", "trio"], catchingUp: false });
    await after(60_000);
    expect(chat.shows()).toBe("with-bob");
  });

  it("opens one that was just started before the list has it", async () => {
    const { server, page } = setUp();
    const chat = page().open();
    await after(100);
    chat.way.go({ talkId: "new" });
    await after(60_000);
    server.talks = ["new", "with-bob", "trio"];
    await after(60_000);
    expect(chat.shows()).toBe("new");
  });

  it("opens one that the list of before doesn't know yet", async () => {
    const { server, page } = await leftIn("with-bob");
    server.talks = ["trio"];
    const connect = page();
    await after(30_000);
    // Another window brought it back, and this one didn't hear of it.
    server.talks = ["trio", "with-bob"];
    const chat = connect.open();
    expect(chat.shows()).toBe("nothing yet");
    await after(100);
    expect(chat.shows()).toBe("with-bob");
  });

  it("goes where a link or a call leads, and reads no channel on the way", async () => {
    const { page, talks } = await leftIn("with-bob");
    const chat = page(false).open({ asked: true });
    expect(chat.way.get().pending).toBeNull();
    expect(chat.shows()).toBeNull();
    chat.way.go({ talkId: "trio" });
    chat.learn({ asked: false });
    await after(100);
    expect(chat.shows()).toBe("trio");
    expect(talks).toHaveBeenCalledTimes(1);
  });
});

it("asks for conversations at once for who is signed in, and for guests where they may", () => {
  expect(mayTalk(true, null)).toBe(true);
  expect(mayTalk(true, { checksIdentity: true })).toBe(true);
  expect(mayTalk(false, null)).toBeNull();
  expect(mayTalk(false, { checksIdentity: false })).toBe(true);
  expect(mayTalk(false, { checksIdentity: true })).toBe(false);
});

it("doesn't count a voice room as read", () => {
  const here = { channelId: "lounge", talkId: null, pending: null };
  const lounge = { id: "lounge", kind: "VOICE" };
  expect(showing(here, [], lounge, false).readId).toBeNull();
});

const read = (file: string) =>
  readFileSync(new URL(`../components/${file}`, import.meta.url), "utf-8");
const APP = read("App.tsx") + read("ServerScreen.tsx");

it("is what the app goes by, which can't be opened in a test", () => {
  // Without these, the chat opens in the channel again and nothing fails.
  expect(APP).toMatch(/const openTalk = .{0,60}way\.go\(\{ talkId: id \}\)/s);
  expect(APP).toMatch(/\buseReturn\(way, api, \{/);
  expect(APP).toMatch(
    /= showing\(here, talks, channel, !!asked \|\| onTheWay\)/,
  );
  // And without this a reply in a deleted channel holds off every update.
  expect(APP).toMatch(/replies\.goBy\(\(chat\) =>\s+takesText\(chat, \{/);
});

it("writes to the browser's storage only where a refusal is caught", () => {
  expect(APP).not.toMatch(/localStorage\s*\.setItem/);
});
