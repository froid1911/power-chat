import { expect, it } from "vitest";
import { anyOf, foundCount, fromFound, wordsOf } from "./found.js";

it("begins with the message where the word comes early", () => {
  const text = "Plan\nfor today\nand the call\nand more";
  expect(fromFound(text, ["CALL"])).toBe(text);
  expect(fromFound(text, [])).toBe(text);
  // Found by its author, or by a word that isn't shown.
  expect(fromFound(text, ["ann"])).toBe(text);
});

it("begins with the line of the word where that comes later", () => {
  expect(fromFound("a\nb\nc\nd · call\ne", ["call"])).toBe("… d · call\ne");
});

it("begins shortly before the word in a long line", () => {
  const found = fromFound(`${"word ".repeat(100)}call now`, ["call"]);
  expect(found).toMatch(/^… word (word )*call now$/);
  expect(found.length).toBeLessThan(70);
  const [one] = [fromFound(`${"x".repeat(300)}-call`, ["call"])];
  expect(one).toContain("call");
});

it("begins shortly before the word also where a long line has no blanks", () => {
  const found = fromFound(`${"会議の予定。".repeat(50)}電話`, ["電話"]);
  expect(found).toMatch(/^… .+電話$/);
  expect(found.length).toBeLessThan(70);
  // Not with half of an emoji.
  expect(fromFound(`${"🚀".repeat(100)}call`, ["call"])).toMatch(
    /^… 🚀+call$/u,
  );
});

it("takes the words as they are", () => {
  expect(fromFound(`${"a\n".repeat(9)}c++ (new)`, ["c++"])).toBe("… c++ (new)");
});

it("begins at the beginning of a word, where the server finds it", () => {
  const text = `The party starts.${"\nand more".repeat(9)}\nModern art`;
  expect(fromFound(text, ["art"])).toBe("… Modern art");
  expect("party art_art".split(anyOf(["art"]))).toEqual([
    "party ",
    "art",
    "_",
    "art",
    "",
  ]);
});

it("looks for words as they are written, without the signs around them", () => {
  expect(wordsOf(`from:Ann "Power-Chat" (don't) 1.19.15, & c++`)).toEqual([
    "Power-Chat",
    "don't",
    "1.19.15",
    "c",
  ]);
  expect("I don’t".split(anyOf(["don't"]))).toEqual(["I ", "don’t", ""]);
});

it("finds a word with signs inside it also where it is written together", () => {
  const marked = (word: string, text: string) => text.match(anyOf([word]));
  expect(marked("e-mail", "An email or e-mail")).toEqual(["email", "e-mail"]);
  expect(marked("don't", "I dont, you don't")).toEqual(["dont", "don't"]);
  // The server ends these words there.
  expect(marked("I'd", "I'd an idea, id")).toEqual(["I'd", "id"]);
  expect(marked("o'rei", "O'Reilly")).toEqual(["O'Rei"]);
});

it("counts one message as one", () => {
  const found = (total: number, totalCapped = false) =>
    foundCount({ total, totalCapped, tookMs: 2 });
  expect(found(1)).toBe("1 message, found in 2.0 ms");
  expect(found(0)).toBe("0 messages, found in 2.0 ms");
  expect(found(2)).toBe("2 messages, found in 2.0 ms");
  expect(found(1, true)).toBe("1+ messages, found in 2.0 ms");
});
