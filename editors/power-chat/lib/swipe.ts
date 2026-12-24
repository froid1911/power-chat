/**
 * Sideways swipes on a phone, which open and close the panels at its edges.
 * They count from anywhere, not only from the edge of the screen: Android and
 * iOS keep that for their own "back".
 */
import { useState } from "react";
import type { TouchEvent } from "react";

export type Swipe = "left" | "right";

/** How long a finger rests on a message until its menu opens. */
export const LONG_PRESS_MS = 450;
/** Movement up to here is a finger's tremble, in pixels. */
const SLOP = 10;
/** How far a finger goes sideways until it is a swipe, in pixels. */
const DISTANCE = 56;

/** Follows one finger, and says once when it has swiped. */
export function followFinger() {
  let from: { x: number; y: number; at: number } | null = null;
  let moving = false;
  const stop = () => {
    from = null;
    moving = false;
  };
  return {
    start(x: number, y: number, at: number) {
      from = { x, y, at };
      moving = false;
    },
    move(x: number, y: number, at: number): Swipe | null {
      if (!from) return null;
      const dx = x - from.x;
      const across = Math.abs(dx);
      const along = Math.abs(y - from.y);
      if (!moving) {
        if (Math.max(across, along) <= SLOP) return null;
        // It scrolls, or it was held first and has opened a message's menu.
        if (across <= along * 1.5 || at - from.at >= LONG_PRESS_MS) {
          stop();
          return null;
        }
        moving = true;
      }
      if (across < DISTANCE) return null;
      stop();
      return dx > 0 ? "right" : "left";
    },
    stop,
  };
}

/** What uses a sideways finger itself, such as a text field or a player. */
const OWN_TOUCH =
  "input, textarea, select, audio, video[controls], [role=dialog], [role=menu]";

function scrollsSideways(element: Element): boolean {
  return (
    element.scrollWidth > element.clientWidth &&
    /auto|scroll/.test(getComputedStyle(element).overflowX)
  );
}

/** Whether a finger put down on `target` may swipe `area`. */
function maySwipe(target: Element, area: Element): boolean {
  // Zoomed in, a finger moves the picture.
  if ((window.visualViewport?.scale ?? 1) > 1.01) return false;
  if (target.closest("[data-swipe]") !== area) return false;
  if (target.closest(OWN_TOUCH)) return false;
  if (area.querySelector("[aria-modal=true]")) return false;
  for (
    let element: Element | null = target;
    element && element !== area;
    element = element.parentElement
  ) {
    if (scrollsSideways(element)) return false;
  }
  return true;
}

/**
 * Props for an element whose surface can be swiped. In an area within an
 * area, the inner one gets the swipe.
 */
export function useSwipe(enabled: boolean, onSwipe: (swipe: Swipe) => void) {
  const [finger] = useState(followFinger);
  return {
    "data-swipe": "",
    onTouchStart: (e: TouchEvent<HTMLElement>) => {
      finger.stop();
      if (!enabled || e.touches.length !== 1) return;
      if (!maySwipe(e.target as Element, e.currentTarget)) return;
      const [touch] = Array.from(e.touches);
      finger.start(touch.clientX, touch.clientY, e.timeStamp);
    },
    onTouchMove: (e: TouchEvent<HTMLElement>) => {
      const [touch] = Array.from(e.touches);
      const swipe = finger.move(touch.clientX, touch.clientY, e.timeStamp);
      if (swipe) onSwipe(swipe);
    },
    onTouchEnd: finger.stop,
    onTouchCancel: finger.stop,
  };
}
