import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { watchActivity } from "./active.js";

class Page extends EventTarget {
  focused = true;
  hidden = false;
  hasFocus = () => this.focused;
}
let page: Page;
let win: EventTarget;
beforeEach(() => {
  vi.useFakeTimers();
  page = new Page();
  win = new EventTarget();
});
afterEach(() => vi.useRealTimers());

const watch = () => {
  const seen: boolean[] = [];
  const stop = watchActivity(page, win, (active) => seen.push(active));
  return { seen, stop };
};

it("is active in a focused window until two minutes without input", () => {
  const { seen } = watch();
  expect(seen).toEqual([true]);
  vi.advanceTimersByTime(100_000);
  win.dispatchEvent(new Event("keydown"));
  vi.advanceTimersByTime(119_000);
  expect(seen).toEqual([true]);
  vi.advanceTimersByTime(2_000);
  expect(seen).toEqual([true, false]);
  win.dispatchEvent(new Event("pointermove"));
  expect(seen).toEqual([true, false, true]);
});

it("ends at once when the window loses focus or is hidden", () => {
  const { seen } = watch();
  page.focused = false;
  win.dispatchEvent(new Event("blur"));
  expect(seen).toEqual([true, false]);
  page.focused = true;
  win.dispatchEvent(new Event("focus"));
  page.hidden = true;
  page.dispatchEvent(new Event("visibilitychange"));
  expect(seen).toEqual([true, false, true, false]);
});

it("isn't active when opened in the background, and stops when told", () => {
  page.focused = false;
  const { seen, stop } = watch();
  expect(seen).toEqual([false]);
  stop();
  page.focused = true;
  win.dispatchEvent(new Event("focus"));
  expect(seen).toEqual([false]);
});
