import { describe, expect, it } from "vitest";
import { mentions } from "./format.js";
import {
  activeMention,
  insertMention,
  mentionHandle,
  suggestMembers,
} from "./mentions.js";

const people = [
  { id: "f", name: "Frank Pfeift" },
  { id: "w", name: "Wes" },
  { id: "a", name: "Alfred" },
  { id: "o", name: "O'Neil Ray" },
  { id: "r", name: "Fred" },
];
const names = (list: Array<{ name: string }>) => list.map((p) => p.name);

describe("@mention autocomplete", () => {
  it("finds the @word at the caret, only at a word start", () => {
    expect(activeMention("hi @fr", 6)).toEqual({ start: 3, query: "fr" });
    expect(activeMention("@", 1)).toEqual({ start: 0, query: "" });
    expect(activeMention("hi @fr there", 6)).toEqual({ start: 3, query: "fr" });
    expect(activeMention("mail a@b.com", 12)).toBeNull();
    expect(activeMention("hi @fr there", 12)).toBeNull();
  });

  it("ranks name starts, then word starts, then the rest, recent speakers first", () => {
    expect(names(suggestMembers(people, "fr", []))).toEqual([
      "Frank Pfeift",
      "Fred",
      "Alfred",
    ]);
    expect(names(suggestMembers(people, "fr", ["r"]))).toEqual([
      "Fred",
      "Frank Pfeift",
      "Alfred",
    ]);
    expect(names(suggestMembers(people, "pf", []))).toEqual(["Frank Pfeift"]);
    expect(names(suggestMembers(people, "", ["w"], 2))).toEqual([
      "Wes",
      "Alfred",
    ]);
    expect(suggestMembers(people, "zz", [])).toEqual([]);
  });

  it("inserts a handle that mentions the person, spaces and symbols dropped", () => {
    expect(mentionHandle("O'Neil Ray")).toBe("ONeilRay");
    const typed = insertMention("hey @o", 4, 6, mentionHandle("O'Neil Ray"));
    expect(typed).toEqual({ text: "hey @ONeilRay ", caret: 14 });
    expect(mentions(typed.text, "O'Neil Ray")).toBe(true);
    expect(mentions("@FrankPfeift look", "Frank Pfeift")).toBe(true);
    expect(mentions("@FrankPfeift look", "Wes")).toBe(false);
  });

  it("reuses a space that already follows the caret", () => {
    expect(insertMention("hi @w there", 3, 5, "Wes")).toEqual({
      text: "hi @Wes there",
      caret: 8,
    });
  });
});
