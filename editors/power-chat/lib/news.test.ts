import { beforeEach, describe, expect, it } from "vitest";
import { type News, tell, type TellDeps, wordsOf } from "./news.js";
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
  lit: boolean;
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
    lit: false,
    allowed: { hideText: false },
    chimes: true,
    answer: true,
    meanwhile: () => undefined,
  };
});
const deps: TellDeps = {
  isInFront: () => w.front,
  isHandheld: () => w.handheld,
  isLeftInCall: () => w.lit,
  fromPage: () => w.allowed,
  canChime: () => w.chimes,
  ask: (_news, inFront) => {
    did.push(inFront ? "ask in front" : "ask");
    w.meanwhile();
    return Promise.resolve(w.answer);
  },
  chime: (_news, isLeft) => void did.push(isLeft ? "chime anyway" : "chime"),
  putUp: (_news, { silent }) =>
    void did.push(silent ? "silent notification" : "notification"),
};

describe("a message elsewhere in the chat", () => {
  it("is only a sound while the window is before them", async () => {
    w.front = true;
    await tell(deps, news(), false);
    expect(did).toEqual(["ask in front", "chime"]);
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

  it("sounds there too on a phone that only a call keeps lit", async () => {
    w.front = w.handheld = w.lit = true;
    await tell(deps, news(), true);
    expect(did).toEqual(["ask in front", "chime"]);
    // They use the chat elsewhere, or were told by another page.
    did = [];
    w.answer = false;
    await tell(deps, news(), true);
    expect(did).toEqual(["ask in front"]);
  });

  it("is left to a push on such a phone with the message sound off", async () => {
    w.front = w.handheld = w.lit = true;
    w.chimes = false;
    await tell(deps, news(), true);
    await tell(deps, news(), false);
    // Nor do the other devices wait for a phone that says nothing.
    w.allowed = null;
    await tell(deps, news(), false);
    expect(did).toEqual([]);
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
    expect(did.slice(1)).toEqual(["chime"]);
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

it("marks what others sent to a bot's own address as incoming", () => {
  const bot = { id: "webhook:o1", name: "Fleet", color: null };
  const arrived = news({
    messageId: "wh-bot-1",
    name: "alerts",
    author: bot,
    text: "The disk is full",
  });
  expect(wordsOf(arrived, false)).toEqual({
    title: "Fleet · Incoming in #alerts",
    body: "The disk is full",
  });
  expect(wordsOf({ ...arrived, count: 3 }, false)).toEqual({
    title: "#alerts: 3 new messages",
    body: "Fleet · Incoming: The disk is full",
  });
  expect(wordsOf({ ...arrived, messageId: "out-1" }, false)).toEqual({
    title: "Fleet in #alerts",
    body: "The disk is full",
  });
  const hidden = wordsOf(arrived, true);
  expect(hidden).toEqual({ title: "New message in #alerts", body: "" });
  expect(JSON.stringify(hidden)).not.toMatch(/Fleet|Incoming|disk/);
});
