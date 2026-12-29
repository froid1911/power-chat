import { afterEach, expect, it, vi } from "vitest";
import { paceSyncLater } from "./sync-pace-later.js";

afterEach(() => vi.unstubAllGlobals());

/** Whether it plans to fetch the rest. */
function plans(coarse: boolean, kept: string | null = null) {
  const requestIdleCallback = vi.fn();
  vi.stubGlobal("window", {
    localStorage: { getItem: () => kept },
    requestIdleCallback,
  });
  vi.stubGlobal("matchMedia", () => ({ matches: coarse }));
  paceSyncLater();
  return requestIdleCallback.mock.calls.length === 1;
}

it("slows Connect's asking on a phone, and never on a computer", () => {
  expect(plans(true)).toBe(true);
  expect(plans(false)).toBe(false);
});

it("can be switched off in one browser", () => {
  expect(plans(true, "off")).toBe(false);
});
