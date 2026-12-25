import { expect, it } from "vitest";
import { reactedWith } from "./format.js";

it("says who reacted, and counts whoever doesn't fit", () => {
  const people = Array.from({ length: 13 }, (_, i) => `P${i + 1}`);
  const said = (n: number) => reactedWith(people.slice(0, n), "🎅");
  expect(said(1)).toBe("P1 reacted with 🎅");
  expect(said(2)).toBe("P1 and P2 reacted with 🎅");
  expect(said(3)).toBe("P1, P2 and P3 reacted with 🎅");
  // Naming the last one is as short as counting them.
  expect(said(11)).toMatch(/, P10 and P11 reacted/);
  expect(said(13)).toMatch(/, P9, P10 and 3 more reacted/);
});
