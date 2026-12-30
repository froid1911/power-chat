import { describe, expect, it } from "vitest";
import type { ServerState } from "../permissions.js";
import { checkedName } from "../webhook-input.js";
import { checkedAction } from "./manage-rules.js";
import { nameRefusal } from "./naming.js";

const people = (...names: string[]) =>
  ({
    members: names.map((name, i) => ({ id: `guest-${i + 1}`, name })),
  }) as unknown as ServerState;

describe("a name that differs from another only by case", () => {
  it("is taken, in any alphabet", () => {
    const state = people("Мария");
    expect(nameRefusal(state, "guest-9", "мария")).toContain("already taken");
    expect(nameRefusal(state, "guest-1", "мария")).toBeUndefined();
    expect(nameRefusal(state, "guest-9", "Марина")).toBeUndefined();
  });
  it("stays with whoever had it before", () => {
    const state = people("Мария", "мария");
    expect(nameRefusal(state, "guest-2", "мария")).toBeUndefined();
    expect(nameRefusal(state, "guest-2", "МАРИЯ")).toContain("already taken");
  });
  it("is taken also where a member is changed by hand", () => {
    const state = { ...people("Мария", "Ada"), roles: [], channels: [] };
    const rename = (name: string) =>
      checkedAction(state as never, "guest-2", "UPDATE_MEMBER", {
        id: "guest-2",
        name,
      });
    expect(() => rename("мария")).toThrow("already taken");
    expect(rename("ADA")).toMatchObject({ input: { name: "ADA" } });
  });
  it("is none for a bot or a webhook, but one keeps what it has", () => {
    const { members } = people("Мария");
    expect(() => checkedName("мария", members, [])).toThrow("is called");
    expect(() => checkedName("мария", [], ["Мария"])).toThrow("was called");
    expect(checkedName("мария", members, [], "webhook", "мария")).toBe("мария");
  });
});

it("is refused when nobody can see it", () => {
  const state = people("Ada");
  for (const name of ["\u200b", "\u200c \u2060", "\u3164", "\u2800"])
    expect(nameRefusal(state, "guest-9", name)).toContain("can't be seen");
  for (const name of ["🦊", "❤️", "…", "你好", "नी"])
    expect(nameRefusal(state, "guest-9", name)).toBeUndefined();
});

it("says what kind of member holds a name", () => {
  const taken = (id: string) =>
    nameRefusal(
      { members: [{ id, name: "Robo" }] } as unknown as ServerState,
      "guest-9",
      "Robo",
    );
  expect(taken("bot:1")).toContain("by a bot.");
  expect(taken("guest-1")).toContain("by a guest.");
  expect(taken(`0x${"ab".repeat(20)}`)).toContain("by 0xabab…abab.");
});
