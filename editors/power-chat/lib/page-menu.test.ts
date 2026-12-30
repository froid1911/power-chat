import { afterEach, expect, it, vi } from "vitest";
import { askMenu, menuIn } from "./page-menu.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** A page with a finger and a mouse on it, and where it asked for the menu. */
function page() {
  vi.useFakeTimers();
  const hears = new Map<string, (e: object) => void>();
  const asked: unknown[] = [];
  vi.stubGlobal("Element", class {});
  vi.stubGlobal("document", {
    addEventListener: (type: string, hear: (e: object) => void) =>
      void hears.set(type, hear),
  });
  vi.stubGlobal("window", {
    parent: { postMessage: (what: unknown) => void asked.push(menuIn(what)) },
    getSelection: () => null,
    setTimeout,
    clearTimeout,
  });
  askMenu();
  const at = (x: number) => ({ clientX: x, clientY: 0 });
  const says = (type: string, about: object = {}) =>
    hears.get(type)?.({ preventDefault: () => {}, ...about });
  return {
    asked,
    says,
    longPress: (x: number) => {
      says("pointerdown", { pointerType: "touch" });
      says("touchstart", { touches: [at(x)] });
      vi.advanceTimersByTime(500);
    },
    rightClick: (x: number) => {
      says("pointerdown", { pointerType: "mouse" });
      says("contextmenu", at(x));
    },
  };
}

it("asks for the menu once for a long press", () => {
  const { asked, says, longPress } = page();
  longPress(1);
  // Where the browser calls it as well, before or after it takes the touch.
  says("contextmenu", { clientX: 1, clientY: 0 });
  says("touchcancel");
  says("contextmenu", { clientX: 1, clientY: 0 });
  expect(asked).toEqual([{ x: 1, y: 0 }]);
});

it("asks for it with the mouse after a touch that the browser took over", () => {
  const { asked, says, longPress, rightClick } = page();
  longPress(1);
  says("touchcancel");
  rightClick(2);
  expect(asked).toEqual([
    { x: 1, y: 0 },
    { x: 2, y: 0 },
  ]);
});
