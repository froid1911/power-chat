/**
 * Sideways swipes on a phone. The screen's open and close the panels at its
 * edges, from anywhere, not only from the edge of the screen: Android and iOS
 * keep that for their own "back". A message pulled to the left is replied to
 * or edited.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { RefObject, TouchEvent } from "react";

export type Swipe = "left" | "right";

/** How long a finger rests on a message until its menu opens. */
export const LONG_PRESS_MS = 450;
/** Movement up to here is a finger's tremble, in pixels. */
const SLOP = 10;
/**
 * Up to here a finger that goes sideways trembles. A phone's browser tells of
 * one from its eighth pixel on, and what we let pass then is its scroll until
 * the finger is lifted. That still glides when the swipe is done, and the next
 * tap only halts it: the sidebar needed two taps to go. So a step at a slant is
 * kept from it too, until it is sure; the browser can still scroll after that.
 */
const SIDE_SLOP = 6;
/** How far a finger goes sideways until it is a swipe, in pixels. */
const DISTANCE = 56;

/** Follows one finger, and says how far sideways it is once it moves that way. */
function trackFinger() {
  let from: { x: number; y: number; at: number } | null = null;
  let moving = false;
  let leans: Swipe | null = null;
  const stop = () => {
    from = null;
    moving = false;
    leans = null;
  };
  return {
    start(x: number, y: number, at: number) {
      from = { x, y, at };
      moving = false;
      leans = null;
    },
    /** The side it may still turn out to go to, at a slant so far. */
    leans: () => leans,
    move(x: number, y: number, at: number): number | null {
      if (!from) return null;
      const dx = x - from.x;
      if (moving) return dx;
      const across = Math.abs(dx);
      const along = Math.abs(y - from.y);
      const goesSide = across > along * 1.5;
      leans = null;
      if (Math.max(across, along) <= (goesSide ? SIDE_SLOP : SLOP)) {
        if (across > SIDE_SLOP && across >= along)
          leans = dx > 0 ? "right" : "left";
        return null;
      }
      // It scrolls, or it was held first and has opened a message's menu.
      if (!goesSide || at - from.at >= LONG_PRESS_MS) {
        stop();
        return null;
      }
      moving = true;
      return dx;
    },
    stop,
  };
}

/** Follows one finger, and says once when it has swiped. */
export function followFinger() {
  const finger = trackFinger();
  let side: Swipe | null = null;
  return {
    start(x: number, y: number, at: number) {
      side = null;
      finger.start(x, y, at);
    },
    move(x: number, y: number, at: number): Swipe | null {
      const dx = finger.move(x, y, at);
      if (dx === null) return null;
      side ??= dx > 0 ? "right" : "left";
      if (Math.abs(dx) < DISTANCE) return null;
      finger.stop();
      return dx > 0 ? "right" : "left";
    },
    /**
     * The side it went to, from its first step sideways until it is lifted:
     * for that long the touch is no scroll.
     */
    side: () => side,
    leans: finger.leans,
    stop() {
      side = null;
      finger.stop();
    },
  };
}

/** What uses a sideways finger itself, such as a player's time line. */
const OWN_TOUCH =
  "input[type=range], select, audio, video[controls], [role=dialog], [role=menu], [data-small-picture]";

/** Whether a finger moving `to` a side scrolls `element`. */
function scrolls(element: Element, to: Swipe): boolean {
  const { scrollLeft, scrollWidth, clientWidth } = element;
  const room =
    to === "right" ? scrollLeft : scrollWidth - clientWidth - scrollLeft;
  return room >= 1 && /auto|scroll/.test(getComputedStyle(element).overflowX);
}

/** Whether a finger put down on `target` may swipe `area` `to` a side. */
function maySwipe(target: Element, area: Element, to: Swipe): boolean {
  // Zoomed in, a finger moves the picture.
  if ((window.visualViewport?.scale ?? 1) > 1.01) return false;
  if (target.closest(OWN_TOUCH)) return false;
  if (area.querySelector("[aria-modal=true]")) return false;
  for (
    let element: Element | null = target;
    element && element !== area;
    element = element.parentElement
  ) {
    if (scrolls(element, to)) return false;
  }
  return true;
}

/**
 * The touches that may pull a message, by the event they began with. The
 * screen hears of every move before the message does, so the message couldn't
 * keep one from it.
 */
const pulling = new WeakSet<globalThis.Event>();

/**
 * Props for an element whose surface can be swiped. In an area within an
 * area, the inner one gets the swipe.
 */
export function useSwipe(enabled: boolean, onSwipe: (swipe: Swipe) => void) {
  const [finger] = useState(followFinger);
  const may = useRef({ left: false, right: false });
  /** To the left, the finger pulls a message. */
  const pulls = useRef(false);
  const act = useRef(onSwipe);
  useLayoutEffect(() => {
    act.current = onSwipe;
  });
  // React listens to touches in a way that can't keep the browser out of
  // them. It has to stay out of a sideways one: else it takes a quick swipe
  // for a scroll that still glides when the finger is gone, and the tap that
  // follows it, on what the swipe brought in, only for a halt.
  const follow = useCallback(
    (area: HTMLElement | null) => {
      if (!area) return;
      const onMove = (e: globalThis.TouchEvent) => {
        const [touch] = Array.from(e.touches);
        const swipe = finger.move(touch.clientX, touch.clientY, e.timeStamp);
        const side = finger.side() ?? finger.leans();
        if (side && may.current[side] && e.cancelable) e.preventDefault();
        if (swipe === "left" && pulls.current) return;
        if (swipe && may.current[swipe]) act.current(swipe);
      };
      area.addEventListener("touchmove", onMove, { passive: false });
      return () => area.removeEventListener("touchmove", onMove);
    },
    [finger],
  );
  return {
    "data-swipe": "",
    ref: follow,
    onTouchStart: (e: TouchEvent<HTMLElement>) => {
      finger.stop();
      if (!enabled || e.touches.length !== 1) return;
      const target = e.target as Element;
      const area = e.currentTarget;
      if (target.closest("[data-swipe]") !== area) return;
      may.current = {
        left: maySwipe(target, area, "left"),
        right: maySwipe(target, area, "right"),
      };
      pulls.current = pulling.has(e.nativeEvent);
      const [touch] = Array.from(e.touches);
      finger.start(touch.clientX, touch.clientY, e.timeStamp);
    },
    onTouchEnd: finger.stop,
    onTouchCancel: finger.stop,
  };
}

/** What letting go of a pulled message does. */
export type Pull = "reply" | "edit";

/** How far a message is pulled to reply to it, and further to edit it. */
const REPLY_AT = 56;
const EDIT_AT = 132;
/** How long a message takes back to its place, as in style.css. */
const PULL_BACK_MS = 180;

/** How far a message follows a finger: closely, and slower past its last step. */
export function pulledBy(dx: number, canEdit: boolean): number {
  const distance = Math.max(0, -dx - SLOP);
  const last = (canEdit ? EDIT_AT : REPLY_AT) + 16;
  return distance <= last ? distance : last + (distance - last) * 0.2;
}

export function pullAt(pulled: number, canEdit: boolean): Pull | null {
  if (canEdit && pulled >= EDIT_AT) return "edit";
  return pulled >= REPLY_AT ? "reply" : null;
}

/**
 * Lets a finger pull a message to the left. The message's style follows it
 * directly, as `--pc-pull`; React draws only the steps, in `pull`.
 */
export function usePull(
  row: RefObject<HTMLElement | null>,
  { enabled, canEdit }: { enabled: boolean; canEdit: boolean },
  onPull: (pull: Pull) => void,
) {
  const [finger] = useState(trackFinger);
  /** The step the finger is at; `undefined` while it pulls nothing. */
  const step = useRef<Pull | null | undefined>(undefined);
  const resting = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [pull, setPull] = useState<{
    step: Pull | null;
    letGo: boolean;
  } | null>(null);
  useEffect(() => () => clearTimeout(resting.current), []);

  const follow = (pixels: number) =>
    row.current?.style.setProperty("--pc-pull", `${pixels}px`);
  const letGo = (): Pull | null => {
    finger.stop();
    const last = step.current;
    if (last === undefined) return null;
    step.current = undefined;
    follow(0);
    setPull({ step: last, letGo: true });
    resting.current = setTimeout(() => setPull(null), PULL_BACK_MS);
    return last;
  };

  return {
    pull,
    onTouchStart: (e: TouchEvent<HTMLElement>) => {
      letGo();
      if (!enabled || e.touches.length !== 1) return;
      if (!maySwipe(e.target as Element, e.currentTarget, "left")) return;
      pulling.add(e.nativeEvent);
      const [touch] = Array.from(e.touches);
      finger.start(touch.clientX, touch.clientY, e.timeStamp);
    },
    onTouchMove: (e: TouchEvent<HTMLElement>) => {
      const [touch] = Array.from(e.touches);
      const dx = finger.move(touch.clientX, touch.clientY, e.timeStamp);
      if (dx === null) return;
      if (step.current === undefined && dx > 0) {
        // To the right it is the screen's swipe.
        finger.stop();
        return;
      }
      const pulled = pulledBy(dx, canEdit);
      const next = pullAt(pulled, canEdit);
      follow(pulled);
      if (next === step.current) return;
      if (next && "vibrate" in navigator) navigator.vibrate(10);
      step.current = next;
      clearTimeout(resting.current);
      setPull({ step: next, letGo: false });
    },
    onTouchEnd: () => {
      const last = letGo();
      if (last) onPull(last);
    },
    onTouchCancel: () => void letGo(),
  };
}
