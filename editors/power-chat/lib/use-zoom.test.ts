import { expect, it } from "vitest";
import { withLimits } from "./use-zoom.js";

const LIMITS = { least: 0.5, most: 3 };

it("zooms no further than allowed", () => {
  expect(withLimits(2, LIMITS)).toBe(2);
  expect(withLimits(9, LIMITS)).toBe(3);
  expect(withLimits(0.1, LIMITS)).toBe(0.5);
});

it("takes the usual size when it comes close to it", () => {
  expect(withLimits(1.02, LIMITS)).toBe(1);
  expect(withLimits(0.98, LIMITS)).toBe(1);
  expect(withLimits(1.04, LIMITS)).toBe(1.04);
});
