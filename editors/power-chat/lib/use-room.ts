/** What an area that scrolls has room for, and what is near its part on the screen. */
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Size } from "./zoom.js";

type Area = RefObject<HTMLElement | null>;

export function useRoom(area: Area): Size {
  const [room, setRoom] = useState<Size>({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const { current: el } = area;
    if (!el) return;
    const measure = () =>
      setRoom({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [area]);
  return room;
}

/** The size of an element that comes and goes, which gets the ref. */
export function useSize() {
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el) return undefined;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = el;
      setSize((was) =>
        was.width === width && was.height === height ? was : { width, height },
      );
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, size] as const;
}

/** Whether something is on the screen, or less than a screen away from it. */
export function useNear<T extends HTMLElement>(area: Area, atFirst: boolean) {
  const ref = useRef<T>(null);
  const [near, setNear] = useState(atFirst);
  useEffect(() => {
    const { current: el } = ref;
    if (!el) return;
    const watch = new IntersectionObserver(
      (entries) => setNear(entries.at(-1)!.isIntersecting),
      { root: area.current, rootMargin: "80% 0px" },
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, [area]);
  return [ref, near] as const;
}
