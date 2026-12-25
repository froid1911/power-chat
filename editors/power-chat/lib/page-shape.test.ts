import { expect, it } from "vitest";
import { canBeSeen } from "./page-shape.js";

it("knows pages that would be only a line, or without end", () => {
  const seen = (width: number, height: number) => canBeSeen({ width, height });
  expect(seen(595, 842)).toBe(true);
  expect(seen(227, 14_400)).toBe(true);
  expect(seen(14_400, 300)).toBe(true);
  expect(seen(99_999_999, 100)).toBe(false);
  expect(seen(1, 99_999_999)).toBe(false);
  expect(seen(0, 100)).toBe(false);
  expect(seen(100, 0)).toBe(false);
  expect(seen(NaN, 100)).toBe(false);
});
