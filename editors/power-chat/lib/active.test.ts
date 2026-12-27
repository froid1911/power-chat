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

const watch = (handheld?: boolean) => {
  const seen: boolean[] = [];
  const tell = (active: boolean) => void seen.push(active);
  const stop = watchActivity(page, win, tell, handheld);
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
  vi.advanceTimersByTime(1000);
  page.hidden = true;
  page.dispatchEvent(new Event("visibilitychange"));
  expect(seen).toEqual([true, false, true, false]);
});

it("isn't in use when the mouse only crosses it", () => {
  const { seen } = watch();
  page.focused = false;
  win.dispatchEvent(new Event("blur"));
  // Where the focus follows the mouse, it passes by on its way elsewhere.
  const enter = () => {
    page.focused = true;
    win.dispatchEvent(new Event("focus"));
    win.dispatchEvent(new Event("pointermove"));
  };
  enter();
  vi.advanceTimersByTime(600);
  page.focused = false;
  win.dispatchEvent(new Event("blur"));
  vi.advanceTimersByTime(5000);
  expect(seen).toEqual([true, false]);
  // It stays, or they do something there.
  enter();
  vi.advanceTimersByTime(1000);
  expect(seen).toEqual([true, false, true]);
  page.focused = false;
  win.dispatchEvent(new Event("blur"));
  enter();
  win.dispatchEvent(new Event("pointerdown"));
  expect(seen).toEqual([true, false, true, false, true]);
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

it("needs no focus on a phone, whose page is in front when it shows", () => {
  page.focused = false;
  const { seen } = watch(true);
  expect(seen).toEqual([true]);
  vi.advanceTimersByTime(121_000);
  expect(seen).toEqual([true, false]);
  // Read again after a while, without a touch.
  page.hidden = true;
  page.dispatchEvent(new Event("visibilitychange"));
  page.hidden = false;
  page.dispatchEvent(new Event("visibilitychange"));
  expect(seen).toEqual([true, false, true]);
});
