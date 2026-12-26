import { expect, it } from "vitest";
import { fromFound } from "./found.js";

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
  const [one] = [fromFound(`${"x".repeat(300)}call`, ["call"])];
  expect(one).toContain("call");
});

it("takes the words as they are", () => {
  expect(fromFound(`${"a\n".repeat(9)}c++ (new)`, ["c++"])).toBe("… c++ (new)");
});
