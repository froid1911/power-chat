import { afterEach, expect, it, vi } from "vitest";
import { filmAddress, forgetFilm, loadedUntil } from "./films.js";

afterEach(() => vi.useRealTimers());

it("asks once for an address, and again when it gets old or is forgotten", async () => {
  vi.useFakeTimers();
  let n = 0;
  const ask = vi.fn(async () => `film-${++n}`);
  expect(await filmAddress("a", ask)).toBe("film-1");
  expect(await filmAddress("a", ask)).toBe("film-1");
  vi.advanceTimersByTime(2 * 60 * 60_000);
  expect(await filmAddress("a", ask)).toBe("film-2");
  forgetFilm("a");
  expect(await filmAddress("a", ask)).toBe("film-3");
});

it("tries again next time when there was none", async () => {
  expect(await filmAddress("b", async () => null)).toBeNull();
  expect(
    await filmAddress("b", () => Promise.reject(new Error("offline"))),
  ).toBeNull();
  expect(await filmAddress("b", async () => "film")).toBe("film");
});

it("says how far a film is loaded from where it is", () => {
  const parts = [
    [0, 5],
    [40, 60],
  ];
  const at = (currentTime: number) =>
    loadedUntil({
      currentTime,
      buffered: {
        length: parts.length,
        start: (i) => parts[i][0],
        end: (i) => parts[i][1],
      },
    });
  expect(at(2)).toBe(5);
  expect(at(45)).toBe(60);
  // Moved to where nothing is loaded yet.
  expect(at(20)).toBe(20);
});
