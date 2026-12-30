import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { movesForever, PLAY_MS, playWhenBack, restLater } from "./gif-rest.js";
import { ENDLESS, FRAME, gifUrl, repeats } from "./test-gif.js";

let see: (isIntersecting: boolean) => void;
let watching = 0;

beforeEach(() => {
  vi.useFakeTimers();
  watching = 0;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(tell: (entries: { isIntersecting: boolean }[]) => void) {
        see = (isIntersecting) => tell([{ isIntersecting }]);
      }
      observe() {
        watching++;
      }
      disconnect() {
        watching--;
      }
    },
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const picture = (loaded: boolean) => {
  const target = new EventTarget() as EventTarget & Record<string, unknown>;
  target.complete = loaded;
  target.naturalWidth = loaded ? 480 : 0;
  return target as unknown as HTMLImageElement & Record<string, unknown>;
};

describe("restLater", () => {
  it("lets a GIF in view play, then rests it", () => {
    const rest = vi.fn();
    restLater(picture(true), rest);
    see(true);
    vi.advanceTimersByTime(PLAY_MS - 1);
    expect(rest).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(rest).toHaveBeenCalledOnce();
  });

  it("counts from when it has loaded, not from when it came into view", () => {
    const rest = vi.fn();
    const image = picture(false);
    restLater(image, rest);
    see(true);
    vi.advanceTimersByTime(PLAY_MS * 3);
    expect(rest).not.toHaveBeenCalled();
    Object.assign(image, { complete: true, naturalWidth: 480 });
    image.dispatchEvent(new Event("load"));
    vi.advanceTimersByTime(PLAY_MS);
    expect(rest).toHaveBeenCalledOnce();
  });

  it("begins anew when it was scrolled away", () => {
    const rest = vi.fn();
    restLater(picture(true), rest);
    see(true);
    vi.advanceTimersByTime(PLAY_MS - 1);
    see(false);
    vi.advanceTimersByTime(PLAY_MS);
    expect(rest).not.toHaveBeenCalled();
    see(true);
    vi.advanceTimersByTime(PLAY_MS);
    expect(rest).toHaveBeenCalledOnce();
  });

  it("leaves nothing behind", () => {
    const rest = vi.fn();
    const stop = restLater(picture(true), rest);
    see(true);
    stop();
    vi.advanceTimersByTime(PLAY_MS);
    expect(rest).not.toHaveBeenCalled();
    expect(watching).toBe(0);
  });
});

describe("playWhenBack", () => {
  it("plays again only after it was out of view", () => {
    const play = vi.fn();
    playWhenBack({} as Element, play);
    see(true);
    expect(play).not.toHaveBeenCalled();
    see(false);
    see(true);
    expect(play).toHaveBeenCalledOnce();
  });
});

describe("movesForever", () => {
  /** Colors of its own, which may hold any byte. */
  const COLORED = [
    ...[0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0x80],
    ...[0x2c, 0x21, 0x3b, 0x2c, 0x21, 0x3b],
    ...[2, 1, 0, 0],
  ];
  const PAUSE = [0x21, 0xf9, 4, 0, 10, 0, 0, 0];

  it.each([
    ["one that repeats", true, [ENDLESS, PAUSE, FRAME, PAUSE, FRAME]],
    ["one with colors for each picture", true, [ENDLESS, COLORED, COLORED]],
    ["a single picture", false, [ENDLESS, PAUSE, FRAME]],
    ["a single picture with colors", false, [ENDLESS, COLORED]],
    ["one that plays once", false, [FRAME, FRAME]],
    ["one that plays three times", false, [repeats(3), FRAME, FRAME]],
  ])("knows %s", async (_, moves, blocks) => {
    expect(await movesForever(gifUrl(...blocks))).toBe(moves);
  });

  it("isn't misled by a name", async () => {
    expect(await movesForever("data:image/gif;base64,iVBORw0KGgo=")).toBe(
      false,
    );
  });
});
