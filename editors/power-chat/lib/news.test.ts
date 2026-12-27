import { beforeEach, describe, expect, it } from "vitest";
import { type News, tell, type TellDeps, withNews, without } from "./news.js";
import { noticeText, noticeWords } from "./notice-words.js";

const news = (more: Partial<News> = {}): News => ({
  place: "channel",
  serverId: "s1",
  channelId: "c1",
  messageId: "m1",
  name: "general",
  author: { id: "0xann", name: "Ann", color: null },
  text: "lunch?",
  mention: false,
  count: 1,
  ...more,
});

let w: {
  front: boolean;
  handheld: boolean;
  allowed: { hideText: boolean } | null;
  chimes: boolean;
  answer: boolean;
  /** What happens while the server is asked. */
  meanwhile: () => void;
};
let did: string[];
beforeEach(() => {
  did = [];
  w = {
    front: false,
    handheld: false,
    allowed: { hideText: false },
    chimes: true,
    answer: true,
    meanwhile: () => undefined,
  };
});
const deps: TellDeps = {
  isInFront: () => w.front,
  isHandheld: () => w.handheld,
  fromPage: () => w.allowed,
  canChime: () => w.chimes,
  ask: (_news, inFront) => {
    did.push(inFront ? "ask in front" : "ask");
    w.meanwhile();
    return Promise.resolve(w.answer);
  },
  chime: (_news, isLeft) => void did.push(isLeft ? "chime anyway" : "chime"),
  note: () => void did.push("note"),
  putUp: (_news, { silent }) =>
    void did.push(silent ? "silent notification" : "notification"),
};

describe("a message elsewhere in the chat", () => {
  it("is a note in the app while the window is before them", async () => {
    w.front = true;
    await tell(deps, news(), false);
    expect(did).toEqual(["ask in front", "note", "chime"]);
  });

  it("is a notification while it isn't, with one sound", async () => {
    await tell(deps, news(), false);
    expect(did).toEqual(["ask", "silent notification", "chime anyway"]);
    // Its channel is open in this tab, but nobody sees the tab.
    did = [];
    w.chimes = false;
    await tell(deps, news(), true);
    expect(did).toEqual(["ask", "notification", "chime anyway"]);
  });

  it("is nothing in the channel they have before them", async () => {
    w.front = true;
    await tell(deps, news(), true);
    expect(did).toEqual(["ask in front"]);
  });

  it("is told once: not where another page or a push did", async () => {
    w.answer = false;
    await tell(deps, news(), false);
    w.front = true;
    await tell(deps, news(), false);
    expect(did).toEqual(["ask", "ask in front"]);
  });

  it("goes by where they are once the server has answered", async () => {
    w.front = true;
    w.meanwhile = () => (w.front = false);
    await tell(deps, news(), false);
    expect(did.slice(1)).toEqual(["silent notification", "chime anyway"]);
    did = [];
    w.meanwhile = () => (w.front = true);
    await tell(deps, news(), false);
    expect(did.slice(1)).toEqual(["note", "chime"]);
  });

  it("is only heard where the browser allows no notifications", async () => {
    w.allowed = null;
    await tell(deps, news(), false);
    expect(did).toEqual(["ask", "chime anyway"]);
  });

  it("is left to a push where this page can't say a word", async () => {
    w.allowed = null;
    w.chimes = false;
    await tell(deps, news(), false);
    w.allowed = { hideText: false };
    w.handheld = true;
    await tell(deps, news(), false);
    expect(did).toEqual([]);
  });
});

it("keeps one note for each channel, and three at most", () => {
  let notes: News[] = [];
  for (const channelId of ["a", "b", "a", "c", "d"]) {
    notes = withNews(notes, news({ channelId, messageId: `in ${channelId}` }));
  }
  expect(notes.map((n) => n.channelId)).toEqual(["d", "c", "a"]);
  expect(without(notes, "c").map((n) => n.channelId)).toEqual(["d", "a"]);
  expect(without(notes, "x")).toBe(notes);
});

it("says who, where and what, or none of it", () => {
  const said = {
    place: "channel" as const,
    name: "general",
    author: "Ann",
    text: "lunch?",
    count: 1,
    hideText: false,
  };
  expect(noticeWords(said)).toEqual({
    title: "Ann in #general",
    body: "lunch?",
  });
  expect(noticeWords({ ...said, count: 3 })).toEqual({
    title: "#general: 3 new messages",
    body: "Ann: lunch?",
  });
  expect(noticeWords({ ...said, place: "direct", count: 2 })).toEqual({
    title: "Ann: 2 new messages",
    body: "lunch?",
  });
  for (const place of ["channel", "group", "direct"] as const) {
    const hidden = noticeWords({ ...said, place, count: 2, hideText: true });
    expect(JSON.stringify(hidden)).not.toMatch(/Ann|lunch/);
  }
  expect(noticeText("**Bold** words", false)).toBe("Bold words");
  expect(noticeText("", true)).toBe("Sent a file");
});
