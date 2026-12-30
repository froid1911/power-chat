/**
 * Two people who see each other: what lies over the picture comes and goes,
 * and the small picture is dragged from corner to corner. The chat and the
 * calendar share it, so nothing of either app is here.
 */
import {
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  type Corner,
  cornerAfter,
  cornerAt,
  type Size,
} from "./call-layout.js";

/** How long the buttons stay over the picture once nobody does anything. */
export const RESTS_MS = 4000;
/** Movement up to here is a tap with a trembling finger, in pixels. */
const SLOP = 8;

/** On whatever lies over the picture and goes by itself. */
export const OVER = "[data-over-picture]";
/** On the small picture. */
export const SMALL = "[data-small-picture]";

/** Tells when what lies over the picture shows, and when it goes. */
export function overlay(
  tell: (shown: boolean) => void,
  /** Whether somebody is at it: then it stays. */
  isUsed: () => boolean,
) {
  let shown = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const say = (next: boolean) => {
    if (next !== shown) tell(next);
    shown = next;
  };
  const wake = () => {
    clearTimeout(timer);
    say(true);
    timer = setTimeout(() => (isUsed() ? wake() : say(false)), RESTS_MS);
  };
  return {
    wake,
    /** A tap on the picture. */
    toggle() {
      if (!shown) return wake();
      clearTimeout(timer);
      say(false);
    },
    stop: () => clearTimeout(timer),
  };
}

/**
 * The buttons over a picture. A mouse that moves brings them, a tap brings
 * them or sends them away, and so does the keyboard.
 */
export function useOverlay(
  area: RefObject<HTMLElement | null>,
  /** Whether they lie over a picture at all. */
  active: boolean,
  /** Something is to be read or answered there: they don't go. */
  stays: boolean,
) {
  const [isShown, setShown] = useState(true);
  // After a tap, a phone goes on saying that the finger is over the button.
  const points = useRef(false);
  const [over] = useState(() =>
    overlay(setShown, () => {
      const inUse = [
        `${OVER} :focus-visible`,
        // Something was opened from there.
        `${OVER} [role=dialog]`,
        ...(points.current ? [`${OVER}:hover`] : []),
      ];
      return !!area.current?.querySelector(inUse.join());
    }),
  );
  useEffect(() => {
    if (!active || stays) return;
    over.wake();
    return over.stop;
  }, [over, active, stays]);
  const wake = () => {
    if (active && !stays) over.wake();
  };
  return {
    shown: !active || stays || isShown,
    /** For the element that holds the pictures and the buttons. */
    on: {
      onPointerMove: (event: PointerEvent) => {
        if (event.pointerType === "touch") return;
        points.current = true;
        wake();
      },
      onPointerDown: (event: PointerEvent) => {
        points.current = event.pointerType !== "touch";
      },
      // Only by the keyboard: with a finger, the buttons would come between it
      // and the small picture it is on.
      onFocus: (event: FocusEvent) => {
        if (event.target.matches(":focus-visible")) wake();
      },
      onKeyDown: (_event: KeyboardEvent) => wake(),
      onClick: (event: MouseEvent<HTMLElement>) => {
        if (!active || stays) return;
        const isPicture = !(event.target as Element).closest(
          `${OVER}, ${SMALL}, button, dialog, [role=dialog]`,
        );
        // With a mouse, moving is enough.
        if (isPicture && !points.current) over.toggle();
        else over.wake();
      },
    },
  };
}

/**
 * For the button that is the small picture: a press swaps the two, a finger
 * or the mouse drags it to another corner, and so do the arrow keys.
 */
export function useSmallPicture(
  corner: Corner,
  onCorner: (corner: Corner) => void,
  onSwap: () => void,
) {
  const from = useRef<{ x: number; y: number } | null>(null);
  const isDragged = useRef(false);
  const pictureOf = (event: PointerEvent<HTMLElement>) =>
    event.currentTarget.closest<HTMLElement>(SMALL);
  const letGo = (picture: HTMLElement | null) => {
    from.current = null;
    // It glides on from here, by the same transition as to a new corner.
    picture?.style.removeProperty("transition");
    picture?.style.removeProperty("translate");
  };
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      isDragged.current = false;
      if (event.button !== 0) return;
      from.current = { x: event.clientX, y: event.clientY };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const picture = pictureOf(event);
      if (!from.current || !picture) return;
      const x = event.clientX - from.current.x;
      const y = event.clientY - from.current.y;
      if (!isDragged.current && Math.hypot(x, y) < SLOP) return;
      isDragged.current = true;
      picture.style.transition = "none";
      picture.style.translate = `${x}px ${y}px`;
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      const picture = pictureOf(event);
      const stage = picture?.parentElement?.getBoundingClientRect();
      if (isDragged.current && picture && stage) {
        const { left, top, width, height } = picture.getBoundingClientRect();
        const middle = {
          x: left + width / 2 - stage.left,
          y: top + height / 2 - stage.top,
        };
        onCorner(cornerAt(middle, stage));
      }
      letGo(picture);
    },
    onPointerCancel: (event: PointerEvent<HTMLElement>) =>
      letGo(pictureOf(event)),
    onClick: () => {
      // The browser calls the end of a drag a click too.
      if (!isDragged.current) onSwap();
      isDragged.current = false;
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      const next = cornerAfter(corner, event.key);
      if (!next) return;
      event.preventDefault();
      onCorner(next);
    },
  };
}

/** How large the picture is that comes in: a phone that is turned changes it. */
export function usePictureSize(
  video: RefObject<HTMLVideoElement | null>,
): Size | null {
  const [size, setSize] = useState<Size | null>(null);
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    const look = () => {
      const { videoWidth: width, videoHeight: height } = element;
      if (width > 0) setSize({ width, height });
    };
    look();
    element.addEventListener("loadedmetadata", look);
    element.addEventListener("resize", look);
    return () => {
      element.removeEventListener("loadedmetadata", look);
      element.removeEventListener("resize", look);
    };
  }, [video]);
  return size;
}

/** Puts the call, with its buttons, on the whole screen. An iPhone can't. */
export function useFullScreen(
  area: RefObject<HTMLElement | null>,
  active: boolean,
) {
  const [isFull, setFull] = useState(false);
  useEffect(() => {
    if (!active) return;
    const element = area.current;
    const look = () =>
      setFull(!!element && document.fullscreenElement === element);
    document.addEventListener("fullscreenchange", look);
    return () => {
      document.removeEventListener("fullscreenchange", look);
      setFull(false);
      if (element && document.fullscreenElement === element)
        void document.exitFullscreen().catch(() => undefined);
    };
  }, [area, active]);
  return {
    isFull,
    can:
      typeof document !== "undefined" &&
      "requestFullscreen" in document.documentElement,
    toggle: () => {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void area.current?.requestFullscreen().catch(() => undefined);
    },
  };
}
