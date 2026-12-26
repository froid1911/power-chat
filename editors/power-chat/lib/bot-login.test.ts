import { describe, expect, it } from "vitest";
import {
  answerIn,
  checkedAddress,
  createLeavings,
  firstTime,
  pastedAnswer,
  returnAddress,
  stateIn,
  withoutAnswer,
} from "./bot-login.js";

describe("back from OpenRouter", () => {
  it("finds both, and takes only them out of the address", () => {
    expect(answerIn("?a=1&code=c&state=s")).toEqual({ code: "c", state: "s" });
    expect(answerIn("?code=c")).toBeNull();
    expect(answerIn("")).toBeNull();
    expect(withoutAnswer("/d/team?a=1&code=c&state=s#x")).toBe("/d/team?a=1#x");
    expect(withoutAnswer("/d/team?state=s&code=c")).toBe("/d/team");
  });
  it("comes back to the chat, and to no message or older sign-in", () => {
    expect(
      returnAddress(
        "https://c.example/d/team?channel=g&message=m&a=1&code=x&state=y#z",
      ),
    ).toBe("https://c.example/d/team?a=1");
  });
  it("hands each code over once", () => {
    const answer = { code: "only-once", state: "s" };
    expect(firstTime(answer)).toBe(true);
    expect(firstTime(answer)).toBe(false);
  });
});

it("leaves for OpenRouter and for nowhere else", () => {
  const good = "https://openrouter.ai/auth?x=1";
  expect(checkedAddress(good)).toBe(good);
  for (const bad of [
    "https://openrouter.ai.evil.example/auth",
    "http://openrouter.ai/auth",
    "javascript:alert(1)",
  ])
    expect(() => checkedAddress(bad)).toThrow();
});

describe("a code that is pasted", () => {
  const back = encodeURIComponent("https://c.example/d/team?state=s1");
  const begun = `https://openrouter.ai/auth?callback_url=${back}`;
  it("belongs to the sign-in that was begun", () => {
    expect(stateIn(begun)).toBe("s1");
    expect(stateIn("https://openrouter.ai/auth?state=s2")).toBe("s2");
    expect(stateIn("https://openrouter.ai/auth")).toBeNull();
    expect(pastedAnswer(" abc ", "s1")).toEqual({ code: "abc", state: "s1" });
    expect(pastedAnswer("abc", null)).toBeNull();
  });
  it("may be the whole address of the page", () => {
    expect(
      pastedAnswer("https://c.example/d/team?state=s3&code=abc", "s1"),
    ).toEqual({ code: "abc", state: "s3" });
    expect(pastedAnswer("https://c.example/d/team", "s1")).toBeNull();
    expect(pastedAnswer("two words", "s1")).toBeNull();
    expect(pastedAnswer("", "s1")).toBeNull();
  });
});

describe("which bot it was for", () => {
  const store = () => {
    const kept = new Map<string, string>();
    return {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    };
  };
  const leaving = { serverId: "s", botId: "b", settingUp: true, at: 1000 };
  it("is told once, and only in its chat", () => {
    const kept = store();
    const leavings = createLeavings(() => kept);
    leavings.keep(leaving);
    expect(leavings.take("other", 2000)).toBeNull();
    expect(leavings.take("s", 2000)).toEqual(leaving);
    expect(leavings.take("s", 2000)).toBeNull();
  });
  it("is forgotten after an hour, and doesn't need a storage", () => {
    const kept = store();
    const leavings = createLeavings(() => kept);
    leavings.keep(leaving);
    expect(leavings.take("s", 1000 + 3_600_001)).toBeNull();
    const without = createLeavings(() => {
      throw new Error("no storage");
    });
    without.keep(leaving);
    expect(without.take("s")).toBeNull();
  });
});
