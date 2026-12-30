import { expect, it } from "vitest";
import { initials, tintOf } from "./initials.js";

it("takes the first letters of a name", () => {
  expect(initials("Ann Lee Smith")).toBe("AL");
  expect(initials("ann")).toBe("AN");
  expect(initials("0xabab (12ef)")).toBe("0X");
  expect(initials("  ")).toBe("?");
});

it("never takes half of an emoji", () => {
  expect(initials("🚀 Deploys")).toBe("🚀D");
  expect(initials("Team 🚀")).toBe("T🚀");
  expect(initials("a🚀")).toBe("A🚀");
  expect(initials("🚀")).toBe("🚀");
});

it("takes only what a browser knows as a color", () => {
  for (const color of ["#abc", "#abcd", "#aabbcc", "#AABBCCDD"])
    expect(tintOf(color)).toBe(color);
  for (const color of ["#ab", "#abcde", "#aabbccd", "#aabbccdde", "red", null])
    expect(tintOf(color)).toBe("#7a7290");
});
