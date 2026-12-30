import { runInNewContext } from "node:vm";
import { afterEach, expect, it, vi } from "vitest";
import { helpOlderBrowsers } from "./older-browsers.js";

afterEach(() => vi.resetModules());

it("gives an older browser what Powerhouse asks for, as soon as our package loads", async () => {
  const own = Object.getOwnPropertyDescriptor(Error, "isError");
  try {
    Reflect.deleteProperty(Error, "isError");
    await import("../module.js");
    expect(Error).toHaveProperty("isError");
  } finally {
    if (own) Object.defineProperty(Error, "isError", own);
  }
});

it("knows an error, one from another window too, and nothing else", () => {
  const old: { isError?: (value: unknown) => boolean } = {};
  helpOlderBrowsers(old);
  expect(old.isError?.(runInNewContext("new RangeError('no')"))).toBe(true);
  for (const value of [null, undefined, "Error", { name: "Error" }])
    expect(old.isError?.(value)).toBe(false);
});

it("leaves alone what a newer browser has", () => {
  const isError = () => true;
  const errors = { isError };
  helpOlderBrowsers(errors);
  expect(errors.isError).toBe(isError);
});
