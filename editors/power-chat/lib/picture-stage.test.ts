import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type Drawn, runStage } from "./picture-stage.js";

class Video {}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["performance"] });
  vi.advanceTimersByTime(1000);
  vi.stubGlobal("HTMLVideoElement", Video);
  vi.stubGlobal("document", new EventTarget());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The viewer with one of several files, and fingers beside what it shows. */
function open(video: boolean) {
  const look = new Map<string, string>();
  const over: { question: object | null } = { question: null };
  const screen = { width: 400, height: 800 };
  const view = Object.assign(new EventTarget(), {
    clientWidth: screen.width,
    toggleAttribute: () => true,
    querySelector: () => over.question,
    style: { setProperty: (name: string, to: string) => look.set(name, to) },
    getBoundingClientRect: () => ({ left: 0, top: 0, ...screen }),
  });
  const surface = Object.assign(new EventTarget(), {
    setPointerCapture: () => undefined,
    closest: () => null,
  });
  const onGo = vi.fn();
  const drawn: Drawn = {
    scene: {
      ...{ picture: screen, shown: screen, screen, room: screen },
      ...{ before: true, after: true },
    },
    ...{ video, scale: 1, onGo },
    ...{ onClose: vi.fn(), onTap: vi.fn(), onZoom: vi.fn() },
  };
  const stage = runStage(
    view as unknown as HTMLElement,
    surface as unknown as HTMLElement,
    () => drawn,
  );
  const finger = (type: string, pointerId: number, clientX: number) =>
    surface.dispatchEvent(
      Object.assign(new Event(`pointer${type}`), {
        ...{ pointerId, clientX, clientY: 400, button: 0 },
        ...{ isPrimary: pointerId === 1, pointerType: "touch" },
      }),
    );
  return {
    ...{ finger, onGo, over, end: () => stage.end() },
    /** As Safari tells of two fingers on a touchpad. */
    touchpad: (scale: number) => {
      for (const type of ["gesturestart", "gesturechange"])
        view.dispatchEvent(
          Object.assign(new Event(type), {
            ...{ clientX: 200, clientY: 400 },
            scale: type === "gesturestart" ? 1 : scale,
          }),
        );
    },
    zoom: () => Number(look.get("--pc-zoom")),
    pinch: () => {
      finger("down", 1, 180);
      finger("down", 2, 220);
      finger("move", 2, 340);
      finger("up", 2, 340);
      finger("up", 1, 180);
      // It has come to rest.
      vi.advanceTimersByTime(1000);
    },
    swipe: () => {
      finger("down", 1, 380);
      for (let x = 360; x >= 40; x -= 40) finger("move", 1, x);
      finger("up", 1, 40);
    },
  };
}

it("zooms a picture with two fingers, and one then moves it", () => {
  const { pinch, swipe, zoom, onGo, end } = open(false);
  pinch();
  expect(zoom()).toBeGreaterThan(2);
  swipe();
  expect(onGo).not.toHaveBeenCalled();
  end();
});

it("doesn't zoom a video, so that a swipe still leads to the next one", () => {
  const { pinch, swipe, zoom, onGo, end } = open(true);
  pinch();
  expect(zoom()).toBe(1);
  swipe();
  expect(onGo).toHaveBeenCalledExactlyOnceWith(1);
  end();
});

it("zooms with a touchpad in Safari, but not behind a question", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const { touchpad, over, zoom, end } = open(false);
  touchpad(2);
  expect(zoom()).toBe(2);
  over.question = {};
  touchpad(1.5);
  expect(zoom()).toBe(2);
  end();
});
