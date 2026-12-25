import { afterEach, describe, expect, it, vi } from "vitest";
import { followsEnd, watchSizes } from "./keep-place.js";

afterEach(() => vi.unstubAllGlobals());

it("hears of a list that grows, and of less room for it", () => {
  const observed = new Map<unknown, () => void>();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly heard: () => void) {}
      observe(element: unknown) {
        observed.set(element, this.heard);
      }
      disconnect() {
        observed.clear();
      }
    },
  );
  const [box, list] = [{}, {}] as Element[];
  const changed = vi.fn();
  const stop = watchSizes({ box, list }, changed);
  observed.get(list)?.();
  expect(changed).toHaveBeenCalledTimes(1);
  // Such as when a question comes above it: the newest message stays in sight.
  observed.get(box)?.();
  expect(changed).toHaveBeenCalledTimes(2);
  stop();
  expect(observed.size).toBe(0);
});

describe("following the newest message", () => {
  const before = { followed: true, top: 1000 };

  it("goes on when a preview grows below, before the browser tells", () => {
    expect(followsEnd({ fromEnd: 370, top: 1000 }, before)).toBe(true);
    expect(followsEnd({ fromEnd: 370, top: 1100 }, before)).toBe(true);
  });

  it("ends when someone scrolls up, and not by a little", () => {
    expect(followsEnd({ fromEnd: 40, top: 960 }, before)).toBe(true);
    expect(followsEnd({ fromEnd: 120, top: 880 }, before)).toBe(false);
  });

  it("begins at the end, and not on the way there", () => {
    const away = { followed: false, top: 1000 };
    expect(followsEnd({ fromEnd: 370, top: 1200 }, away)).toBe(false);
    expect(followsEnd({ fromEnd: 0, top: 1570 }, away)).toBe(true);
  });
});
