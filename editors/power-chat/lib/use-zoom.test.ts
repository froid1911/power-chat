import { createElement } from "react";
import { expect, it, vi } from "vitest";
import { draw } from "./test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./test-draw.js")).hooks,
}));
vi.stubGlobal("document", { elementFromPoint: () => null });
const { useZoom, withLimits } = await import("./use-zoom.js");

const LIMITS = { least: 0.5, most: 3 };

it("zooms no further than allowed", () => {
  expect(withLimits(2, LIMITS)).toBe(2);
  expect(withLimits(9, LIMITS)).toBe(3);
  expect(withLimits(0.1, LIMITS)).toBe(0.5);
});

it("takes the usual size when it comes close to it", () => {
  expect(withLimits(1.02, LIMITS)).toBe(1);
  expect(withLimits(0.98, LIMITS)).toBe(1);
  expect(withLimits(1.04, LIMITS)).toBe(1.04);
});

it("adds up the small steps of a slow pinch, also through the usual size", () => {
  const area = Object.assign(new EventTarget(), {
    querySelector: () => null,
    contains: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1, height: 1 }),
  });
  const ref = { current: area as unknown as HTMLElement };
  const zoomed = draw(() => createElement("p", useZoom(ref, LIMITS)), {});
  const pinch = (deltaY: number, times: number) => {
    for (let i = 0; i < times; i++) {
      const step = new Event("wheel", { cancelable: true });
      area.dispatchEvent(
        Object.assign(step, { deltaY, deltaMode: 0, ctrlKey: true }),
      );
    }
    return zoomed.now()[0].props.zoom as number;
  };
  expect(pinch(-1, 2)).toBe(1);
  expect(pinch(-1, 18)).toBeCloseTo(Math.exp(0.2));
  expect(pinch(1, 40)).toBeCloseTo(Math.exp(-0.2));
  // At the end of the way it turns around at once.
  pinch(-20, 30);
  expect(pinch(1, 5)).toBeCloseTo(3 * Math.exp(-0.05));
});

it("comes within the limits of another view at once", () => {
  const area = Object.assign(new EventTarget(), {
    querySelector: () => null,
    contains: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1, height: 1 }),
  });
  const ref = { current: area as unknown as HTMLElement };
  const picture = { least: 1, most: 8 };
  const zoomed = draw(
    ({ limits }: { limits: typeof LIMITS }) =>
      createElement("p", useZoom(ref, limits)),
    { limits: picture },
  );
  const now = () =>
    zoomed.now()[0].props as { zoom: number; zoomTo: (to: number) => void };
  now().zoomTo(8);
  expect(now().zoom).toBe(8);
  zoomed.change({ limits: LIMITS });
  expect(now().zoom).toBe(3);
  now().zoomTo(0.5);
  zoomed.change({ limits: picture });
  expect(now().zoom).toBe(1);
});
