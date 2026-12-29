import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLAY_MS, playWhenBack, restLater } from "./gif-rest.js";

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
