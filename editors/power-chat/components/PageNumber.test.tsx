import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { draw } from "../lib/test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
const { PageNumber } = await import("./PageNumber.js");

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("requestAnimationFrame", (call: () => void) => {
    call();
    return 0;
  });
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("stays until one has rested, however long one scrolls in a page", () => {
  const area = Object.assign(new EventTarget(), {
    clientHeight: 600,
    getBoundingClientRect: () => ({ top: 0 }),
  });
  const number = draw(PageNumber, {
    pages: { current: null },
    area: { current: area },
    of: 3,
  });
  const shows = () =>
    !String(number.find(({ type }) => type === "p")?.props.className).includes(
      "opacity-0",
    );
  for (let i = 0; i < 5; i++) {
    vi.advanceTimersByTime(1000);
    area.dispatchEvent(new Event("scroll"));
    expect(shows()).toBe(true);
  }
  vi.advanceTimersByTime(1700);
  expect(shows()).toBe(true);
  vi.advanceTimersByTime(100);
  expect(shows()).toBe(false);
});
