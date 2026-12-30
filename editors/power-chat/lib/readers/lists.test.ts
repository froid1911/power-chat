import { expect, it } from "vitest";
import {
  asLetters,
  asRoman,
  isSymbolFont,
  lettersAsSymbols,
  signsIn,
  symbolsIn,
} from "./lists.js";

it("counts in letters and in Roman numerals", () => {
  expect([1, 26, 27, 703].map(asLetters)).toEqual(["a", "z", "aa", "aaa"]);
  expect([4, 9, 14, 1999].map(asRoman)).toEqual(["IV", "IX", "XIV", "MCMXCIX"]);
  expect([0, -3, 1.5].map(asLetters)).toEqual(["0", "-3", "1.5"]);
});

it("doesn't fill the memory with numerals", () => {
  expect(asRoman(2_000_000_000)).toBe("2000000000");
});

it("shows signs that only Microsoft's fonts have", () => {
  expect(symbolsIn("\uf0b7 a \uf0fc")).toBe("• a ✓");
  expect(symbolsIn("\ue123")).toBe("•");
  expect(lettersAsSymbols("§ü", "Wingdings")).toBe("▪✓");
  expect(lettersAsSymbols("u", "Wingdings")).toBe("◆");
  expect(lettersAsSymbols("u", "Wingdings 3")).toBe("▶");
  expect(signsIn("ü§ A\uf075", "Wingdings")).toBe("✓▪ A◆");
  expect(signsIn("un\uf075", "Wingdings 3")).toBe("▶n▶");
  expect(signsIn("n·-", "Symbol")).toBe("n•-");
  expect(signsIn("n·", null)).toBe("n·");
  expect(signsIn("\uf0fc", "Wingdings 3")).toBe("•");
  expect(signsIn("\uf075", "Wingdings 2")).toBe("•");
  expect(signsIn("\uf075", "Webdings")).toBe("•");
  expect(signsIn("\uf0fc", "Wingdings-Regular")).toBe("✓");
  expect(signsIn("\uf0fc", null)).toBe("✓");
  expect(["Symbol", "wingdings 2", "Arial", null].map(isSymbolFont)).toEqual([
    ...[true, true, false, false],
  ]);
});

it("shows the signs of the font Symbol as what they are", () => {
  expect(signsIn("5\uf06d\uf0a3 \uf0b0\uf0de", " symbol ")).toBe("5μ≤ °⇒");
  expect(signsIn("\uf021\uf07e\uf0a1\uf0fe", "Symbol")).toBe("!∼ϒ⎭");
  expect(lettersAsSymbols("m = 10-3 \u2264", "Symbol")).toBe("μ = 10−3 ≤");
  expect(lettersAsSymbols("·", "Symbol")).toBe("•");
  expect(symbolsIn("\uf0a3")).toBe("•");
  expect(signsIn("\uf061\uf020\uf062", "Symbol")).toBe("α β");
  expect(lettersAsSymbols("\uf061\uf020\uf062", "Symbol")).toBe("α β");
  expect(signsIn("\uf0fc\uf020\uf0fc", "Wingdings")).toBe("✓ ✓");
});
