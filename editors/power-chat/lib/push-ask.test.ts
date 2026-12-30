import { beforeEach, describe, expect, it } from "vitest";
import { createPushAsk, questionFor } from "./push-ask.js";

describe("what is asked about notifications", () => {
  const usual = { level: "MENTIONS", chosen: false, mutedUntil: null };
  const ask = (more: Partial<Parameters<typeof questionFor>[0]>) =>
    questionFor({
      support: "ready",
      here: "off",
      settings: usual,
      alone: false,
      ...more,
    });

  it("is whether to turn them on, where nobody has", () => {
    expect(ask({})).toBe("turn-on");
    // Before the server has said what they chose.
    expect(ask({ settings: null })).toBe("turn-on");
    expect(ask({ settings: { ...usual, chosen: true } })).toBe("turn-on");
    expect(ask({ support: "install-first" })).toBe("install");
  });
  it("is what to hear of, for someone who has them on and never chose", () => {
    expect(ask({ here: "on" })).toBe("what-about");
    expect(
      ask({ here: "on", settings: { ...usual, chosen: true } }),
    ).toBeNull();
  });
  it("is whether to go on, when the browser stopped them", () => {
    expect(ask({ here: "not-allowed" })).toBe("again");
    // Then only its own settings can change it.
    expect(ask({ here: "not-allowed", support: "denied" })).toBe("blocked");
  });
  it("is nothing where it can't work, or where nobody wants or needs it", () => {
    expect(ask({ support: "denied" })).toBeNull();
    expect(
      ask({ here: "open-only", settings: { ...usual, chosen: true } }),
    ).toBeNull();
    expect(ask({ support: "unsupported" })).toBeNull();
    expect(ask({ alone: true })).toBeNull();
    expect(ask({ settings: { ...usual, mutedUntil: "forever" } })).toBeNull();
    expect(
      ask({ settings: { ...usual, chosen: true, level: "NOTHING" } }),
    ).toBeNull();
  });
});

describe("a question", () => {
  const stored = new Map<string, string>();
  const open = () =>
    createPushAsk({
      getItem: (key) => stored.get(key) ?? null,
      setItem: (key, value) => void stored.set(key, value),
    });
  beforeEach(() => stored.clear());

  it("isn't asked again once it was answered, also after a reload", () => {
    expect(open().isAnswered("0xme", "s1", "turn-on")).toBe(false);
    open().answered("0xme", "s1", "turn-on");
    expect(open().isAnswered("0xme", "s1", "turn-on")).toBe(true);
    expect(open().isAnswered("0xme", "s1", "again")).toBe(false);
  });
  it("is asked in each chat, unless they want none on this device", () => {
    open().answered("0xme", "s1", "turn-on");
    // Turned on in one chat, they are still off in the other.
    expect(open().isAnswered("0xme", "s2", "turn-on")).toBe(false);
    open().answered("0xme", null, "turn-on");
    expect(open().isAnswered("0xme", "s2", "turn-on")).toBe(true);
  });
  it("stops nobody where the browser's storage is full", () => {
    const full = createPushAsk({
      getItem: () => null,
      setItem: () => {
        throw new DOMException("full", "QuotaExceededError");
      },
    });
    expect(() => full.shown("0xme", "s1", "turn-on")).not.toThrow();
    expect(() => full.answered("0xme", "s1", "turn-on")).not.toThrow();
  });
  it("goes away by itself after three visits without an answer", () => {
    for (let visit = 1; visit <= 3; visit++) {
      expect(open().isAnswered("0xme", "s1", "turn-on")).toBe(false);
      open().shown("0xme", "s1", "turn-on");
    }
    expect(open().isAnswered("0xme", "s1", "turn-on")).toBe(true);
  });
  it("comes back when what it was about happens again", () => {
    open().answered("0xme", "s1", "turn-on");
    open().answered("0xme", null, "again");
    open().shown("0xme", "s1", "again");
    open().forget("0xme", "s1", "again");
    expect(open().isAnswered("0xme", "s1", "again")).toBe(false);
    expect(open().isAnswered("0xme", "s1", "turn-on")).toBe(true);
  });
  it("is asked everyone who signs in here, and only the last is remembered", () => {
    open().answered("0xme", null, "turn-on");
    expect(open().isAnswered("0xother", "s1", "turn-on")).toBe(false);
    open().answered("0xother", null, "turn-on");
    expect([...stored.values()].join()).not.toContain("0xme");
  });
  it("survives a storage that holds something else", () => {
    stored.set("power-chat:push-asked", "{");
    expect(open().isAnswered("0xme", "s1", "turn-on")).toBe(false);
  });
});
