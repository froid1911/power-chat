import { describe, expect, it } from "vitest";
import type { Piece } from "./readers/highlight.js";
import { longestLine, partsOf } from "./text-parts.js";

const wordsIn = (pieces: Piece[]) =>
  pieces
    .map((piece) => (typeof piece === "string" ? piece : piece[1]))
    .join("");

describe("cutting a text into parts", () => {
  it("puts so many lines into each, and counts them on", () => {
    const parts = partsOf(["one\ntwo\nthree\nfour\nfive"], 2);
    expect(parts.map(({ from, lines }) => [from, lines])).toEqual([
      [1, 2],
      [3, 2],
      [5, 1],
    ]);
    // The break between two parts is where they meet, and in neither.
    expect(parts.map(({ pieces }) => wordsIn(pieces))).toEqual([
      ...["one\ntwo", "three\nfour", "five"],
    ]);
  });

  it("keeps the colour of a piece that goes over several parts", () => {
    const [first, second, ...more] = partsOf(
      ["a = ", ["string", "`x\ny\nz`"], ";\nend"],
      2,
    );
    const coloured = (pieces: Piece[]) =>
      wordsIn(pieces.filter((piece) => typeof piece !== "string"));
    expect(more).toEqual([]);
    expect(wordsIn(first.pieces)).toBe("a = `x\ny");
    expect(coloured(first.pieces)).toBe("`x\ny");
    expect(wordsIn(second.pieces)).toBe("z`;\nend");
    expect(coloured(second.pieces)).toBe("z`");
  });

  it("loses no letter, wherever the pieces and the breaks meet", () => {
    const text = "\n\na\n\n\nbb\nccc\n\n";
    for (const size of [1, 2, 3, 80])
      for (const cut of [0, 1, 2, 5, 9]) {
        const parts = partsOf([text.slice(0, cut), text.slice(cut)], size);
        expect(parts.map((part) => wordsIn(part.pieces)).join("\n")).toBe(text);
        expect(parts.reduce((sum, { lines }) => sum + lines, 0)).toBe(
          text.split("\n").length,
        );
      }
  });

  it("makes one part of an empty text", () => {
    expect(partsOf([], 80)).toEqual([{ pieces: [], lines: 1, from: 1 }]);
  });
});

describe("the longest line", () => {
  const longest = (...pieces: Piece[]) => longestLine(partsOf(pieces, 2));

  it("may consist of several pieces", () => {
    expect(longest("const ", ["string", "'abc'"], ";\nx")).toBe(12);
    expect(longest("x\nlonger\nxx\nxxx")).toBe(6);
  });

  it("counts tabs, and letters that take the room of two", () => {
    expect(longest("\tx")).toBe(5);
    expect(longest("\u6f22\u5b57")).toBe(4);
    expect(longest("")).toBe(0);
  });
});
