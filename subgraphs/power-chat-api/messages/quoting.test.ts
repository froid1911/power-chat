import { expect, it } from "vitest";
import { quoted } from "./quoting.js";

it("cuts a quote short without leaving half an emoji", () => {
  expect(quoted(`${"x".repeat(199)}😀 and more`)).toBe("x".repeat(199));
  expect(quoted(`${"x".repeat(198)}😀 and more`)).toBe(`${"x".repeat(198)}😀`);
  expect(quoted("Hi 😀")).toBe("Hi 😀");
});
