import type { KeyboardEvent } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { isSendKey } from "./enter.js";

const press = (keys: object = {}, nativeEvent: object = { keyCode: 13 }) =>
  isSendKey({
    ...{ key: "Enter", shiftKey: false, ctrlKey: false, metaKey: false },
    ...keys,
    nativeEvent,
  } as unknown as KeyboardEvent<HTMLTextAreaElement>);
/** Safari on a Mac: the word is done for it, but the key was the keyboard's. */
const confirming = { isComposing: false, keyCode: 229 };
const on = (device: "phone" | "computer") =>
  vi.stubGlobal("window", {
    matchMedia: (query: string) => ({
      matches: query === "(pointer: coarse)" && device === "phone",
    }),
  });
afterEach(() => vi.unstubAllGlobals());

it("sends with Enter on a computer, and Shift+Enter makes a new line", () => {
  on("computer");
  expect(press()).toBe(true);
  expect(press({ shiftKey: true })).toBe(false);
  expect(press({}, { isComposing: true })).toBe(false);
  expect(press({}, confirming)).toBe(false);
  expect(press({ key: "a" })).toBe(false);
});

it("makes a new line with Enter on a phone, and sends with Ctrl or Cmd", () => {
  on("phone");
  expect(press()).toBe(false);
  expect(press({ ctrlKey: true })).toBe(true);
  expect(press({ metaKey: true })).toBe(true);
});
