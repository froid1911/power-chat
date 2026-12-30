import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { overlay, RESTS_MS } from "./pair-view.js";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function over() {
  const at = { isUsed: false, shown: true };
  const buttons = overlay(
    (shown) => void (at.shown = shown),
    () => at.isUsed,
  );
  return { at, ...buttons };
}

it("takes the buttons off the picture once nobody does anything", () => {
  const { at, wake } = over();
  wake();
  vi.advanceTimersByTime(RESTS_MS - 1);
  wake();
  vi.advanceTimersByTime(RESTS_MS - 1);
  expect(at.shown).toBe(true);
  vi.advanceTimersByTime(1);
  expect(at.shown).toBe(false);
  wake();
  expect(at.shown).toBe(true);
});

it("leaves them while somebody is at them", () => {
  const { at, wake } = over();
  at.isUsed = true;
  wake();
  vi.advanceTimersByTime(3 * RESTS_MS);
  expect(at.shown).toBe(true);
  at.isUsed = false;
  vi.advanceTimersByTime(RESTS_MS);
  expect(at.shown).toBe(false);
});

it("sends them away with a tap on the picture, and brings them with the next", () => {
  const { at, toggle, stop } = over();
  toggle();
  expect(at.shown).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
  toggle();
  expect(at.shown).toBe(true);
  vi.advanceTimersByTime(RESTS_MS);
  expect(at.shown).toBe(false);
  toggle();
  stop();
  expect(vi.getTimerCount()).toBe(0);
});
