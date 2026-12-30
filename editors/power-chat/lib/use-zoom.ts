/**
 * Zooms what is in a part of the page, and never the page itself: with two
 * fingers, with Ctrl and the wheel, on a touchpad, and by a button. What is
 * under the fingers stays there.
 */
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { type Point, wheelZoom } from "./zoom.js";

export type Limits = { least: number; most: number };

/** By how much a button zooms. */
const STEP = 1.25;

export const withLimits = (zoom: number, { least, most }: Limits): number =>
  // Coming close to its usual size, it takes it.
  Math.abs(zoom - 1) < 0.03 ? 1 : Math.min(most, Math.max(least, zoom));

/** What scrolls in there: a part marked for it, or all of it. */
const scrollerIn = (area: HTMLElement) =>
  area.querySelector<HTMLElement>("[data-scrolls]") ?? area;

/** Remembers what is at a spot, and gets it back there after a change. */
function hold(area: HTMLElement, at: Point): () => void {
  const scroller = scrollerIn(area);
  const box = scroller.getBoundingClientRect();
  const { scrollLeft, scrollTop, scrollWidth, scrollHeight } = scroller;
  const x = at.x - box.left;
  const y = at.y - box.top;
  const found = document.elementFromPoint(at.x, at.y);
  const inside = found !== scroller && scroller.contains(found) ? found : null;
  const was = inside?.getBoundingClientRect();
  const part = was && {
    x: was.width ? (at.x - was.left) / was.width : 0,
    y: was.height ? (at.y - was.top) / was.height : 0,
  };
  return () => {
    if (inside?.isConnected && part) {
      const now = inside.getBoundingClientRect();
      scroller.scrollLeft += now.left + part.x * now.width - at.x;
      scroller.scrollTop += now.top + part.y * now.height - at.y;
    } else {
      // It was drawn anew. As a share of everything, the spot is about there.
      scroller.scrollLeft =
        ((scrollLeft + x) / scrollWidth) * scroller.scrollWidth - x;
      scroller.scrollTop =
        ((scrollTop + y) / scrollHeight) * scroller.scrollHeight - y;
    }
  };
}

export function useZoom(area: RefObject<HTMLElement | null>, limits: Limits) {
  const [zoom, setZoom] = useState(1);
  const now = useRef(zoom);
  /** Where a pinch has come to, even while it shows the usual size for that. */
  const reached = useRef(zoom);
  const then = useRef<(() => void) | null>(null);
  const { least, most } = limits;

  const zoomTo = useCallback(
    (to: number, at?: Point) => {
      reached.current = Math.min(most, Math.max(least, to));
      const next = withLimits(to, { least, most });
      const { current: el } = area;
      if (!el || next === now.current) return;
      const box = el.getBoundingClientRect();
      const middle = {
        x: box.left + box.width / 2,
        y: box.top + box.height / 2,
      };
      then.current = hold(el, at ?? middle);
      now.current = next;
      setZoom(next);
    },
    [area, least, most],
  );
  useLayoutEffect(() => {
    then.current?.();
    then.current = null;
  }, [zoom]);
  // Another view of the same file may have other limits.
  useLayoutEffect(() => zoomTo(now.current), [zoomTo]);

  useEffect(() => {
    const { current: el } = area;
    if (!el) return;
    const gone = new AbortController();
    // The browser zooms the page unless it is told not to.
    const own = { signal: gone.signal, passive: false };
    el.addEventListener(
      "wheel",
      (e) => {
        if (!e.ctrlKey) return;
        e.preventDefault();
        zoomTo(reached.current * wheelZoom(e), {
          x: e.clientX,
          y: e.clientY,
        });
      },
      own,
    );
    let pinch: { far: number; zoom: number } | null = null;
    const between = ([a, b]: Touch[]) => ({
      far: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
      at: { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 },
    });
    const touched = (e: TouchEvent) => {
      if (e.touches.length !== 2) return (pinch = null);
      if (e.cancelable) e.preventDefault();
      const { far, at } = between([...e.touches]);
      if (!pinch || e.type === "touchstart")
        pinch = { far: Math.max(1, far), zoom: now.current };
      else zoomTo((pinch.zoom * far) / pinch.far, at);
    };
    for (const type of ["touchstart", "touchmove", "touchend"] as const)
      el.addEventListener(type, touched, own);
    // Safari's own events: all that a touchpad's pinch tells there. They come
    // for fingers on a screen too, which are followed already.
    let started = 1;
    const gesture = (e: Event) => {
      e.preventDefault();
      if (matchMedia("(pointer: coarse)").matches) return;
      const {
        scale,
        clientX: x,
        clientY: y,
      } = e as Event & Record<"scale" | "clientX" | "clientY", number>;
      if (e.type === "gesturestart") started = now.current;
      zoomTo(started * scale, { x, y });
    };
    el.addEventListener("gesturestart", gesture, own);
    el.addEventListener("gesturechange", gesture, own);
    return () => gone.abort();
  }, [area, zoomTo]);

  return {
    zoom,
    zoomTo,
    closer: useCallback(() => zoomTo(now.current * STEP), [zoomTo]),
    further: useCallback(() => zoomTo(now.current / STEP), [zoomTo]),
  };
}
