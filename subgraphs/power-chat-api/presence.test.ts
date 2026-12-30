import { describe, expect, it } from "vitest";
import { type Beat, PresenceBook } from "./presence.js";

const beat = (windowId: string, more: Partial<Beat> = {}): Beat => ({
  userId: "bob",
  userName: "Bob",
  avatarColor: null,
  voiceChannelId: null,
  muted: false,
  windowId,
  ...more,
});

describe("someone with a phone and a desktop open", () => {
  it("stays online when one of them closes", () => {
    const book = new PresenceBook();
    book.beat("s1", beat("desk"), 0);
    book.beat("s1", beat("phone"), 0);
    expect(book.live("s1", 0)).toHaveLength(1);
    book.leave("s1", "bob", "phone");
    expect(book.live("s1", 0).map((u) => u.userId)).toEqual(["bob"]);
    book.end("desk");
    expect(book.live("s1", 0)).toEqual([]);
  });

  it("stays in the voice room the other one isn't in", () => {
    const book = new PresenceBook();
    book.beat("s1", beat("desk", { voiceChannelId: "v1", muted: true }), 0);
    book.beat("s1", beat("phone"), 5_000);
    expect(book.live("s1", 5_000)[0]).toMatchObject({
      voiceChannelId: "v1",
      muted: true,
    });
    book.beat("s1", beat("desk"), 6_000);
    expect(book.live("s1", 6_000)[0].voiceChannelId).toBeNull();
  });

  it("goes offline 75 seconds after the last sign of any device", () => {
    const book = new PresenceBook();
    book.beat("s1", beat("desk"), 0);
    book.beat("s1", beat("phone"), 30_000);
    expect(book.live("s1", 105_000)).toHaveLength(1);
    expect(book.live("s1", 105_001)).toEqual([]);
  });
});

it("knows a report that a later one of the same window overtook", () => {
  const book = new PresenceBook();
  const talking = book.arrived("desk");
  const phone = book.arrived("phone");
  expect(talking()).toBe(true);
  const leaving = book.arrived("desk");
  expect(leaving()).toBe(true);
  expect(talking()).toBe(false);
  expect(phone()).toBe(true);
});

it("counts a window's reports for each chat, and all together", () => {
  const book = new PresenceBook();
  const leavingA = book.arrived("desk", "a");
  const anywhere = book.arrived("desk");
  const inB = book.arrived("desk", "b");
  book.arrived("desk");
  expect(leavingA()).toBe(true);
  expect(inB()).toBe(true);
  expect(anywhere()).toBe(false);
  book.arrived("desk", "a");
  expect(leavingA()).toBe(false);
  book.end("desk");
  expect(inB()).toBe(false);
});

it("doesn't believe a window that said it is open just after it closed", () => {
  const book = new PresenceBook();
  const before = book.arrived("desk", "", 1000);
  book.end("desk", 1000);
  const after = book.arrived("desk", "", 1004);
  expect(before()).toBe(false);
  expect(after()).toBe(false);
  expect(book.arrived("phone", "", 1004)()).toBe(true);
  // The browser's Back shows the same page again.
  expect(book.arrived("desk", "", 4000)()).toBe(true);
  for (let i = 0; i < 100; i++) book.end(`w${i}`, 10_000 + i * 1000);
  expect(book).toHaveProperty("closed.size", 3);
});

describe("a raised hand", () => {
  const up = (more: Partial<Beat> = {}) =>
    beat("call", { voiceChannelId: "v1", hand: true, ...more });
  const since = (book: PresenceBook, at: number) =>
    book.of("s1", "bob", at)?.handSince;

  it("keeps its place in the order until it goes down", () => {
    const book = new PresenceBook();
    book.beat("s1", up(), 1_000);
    book.beat("s1", up(), 16_000);
    book.beat("s1", beat("desk"), 17_000);
    expect(since(book, 17_000)).toBe(new Date(1_000).toISOString());
    book.beat("s1", up({ hand: false }), 18_000);
    expect(since(book, 18_000)).toBeNull();
    book.beat("s1", up(), 20_000);
    expect(since(book, 20_000)).toBe(new Date(20_000).toISOString());
  });

  it("belongs to one room", () => {
    const book = new PresenceBook();
    book.beat("s1", up(), 1_000);
    book.beat("s1", up({ voiceChannelId: "v2" }), 2_000);
    expect(since(book, 2_000)).toBe(new Date(2_000).toISOString());
    book.beat("s1", up({ voiceChannelId: null }), 3_000);
    expect(since(book, 3_000)).toBeNull();
  });
});
