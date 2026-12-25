/**
 * Whether someone is using this window now: it has the focus and saw input in
 * the last two minutes. While it does, their other devices stay quiet, and
 * what it shows counts as read.
 */
import { useEffect, useState } from "react";

const IDLE_MS = 2 * 60_000;
const INPUT = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"];

type PageLike = EventTarget & { hidden: boolean; hasFocus(): boolean };

/**
 * A phone or a tablet. The page it shows is the one in use: an iPhone says
 * that it has the focus only once someone tapped it, not while they read.
 */
export const isHandheld = (): boolean =>
  window.matchMedia("(pointer: coarse)").matches;

/** Reports the state now and whenever it changes, until told to stop. */
export function watchActivity(
  page: PageLike,
  win: EventTarget,
  onChange: (active: boolean) => void,
  handheld = false,
): () => void {
  let last: boolean | null = null;
  let lastInput = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const check = () => {
    clearTimeout(timer);
    const left = lastInput + IDLE_MS - Date.now();
    const inFront = !page.hidden && (handheld || page.hasFocus());
    const active = inFront && left > 0;
    if (active) timer = setTimeout(check, left);
    if (active === last) return;
    last = active;
    onChange(active);
  };
  const onInput = () => {
    lastInput = Date.now();
    // Every mouse move comes by here: only a change needs a closer look.
    if (!last) check();
  };
  const onFocus = () => {
    lastInput = Date.now();
    check();
  };

  const onShown = () => {
    // Whoever brings it back looks at it.
    if (page.hidden) check();
    else onFocus();
  };

  for (const type of INPUT) {
    win.addEventListener(type, onInput, { passive: true });
  }
  win.addEventListener("focus", onFocus);
  win.addEventListener("blur", check);
  page.addEventListener("visibilitychange", onShown);
  check();
  return () => {
    clearTimeout(timer);
    for (const type of INPUT) win.removeEventListener(type, onInput);
    win.removeEventListener("focus", onFocus);
    win.removeEventListener("blur", check);
    page.removeEventListener("visibilitychange", onShown);
  };
}

export function useActive(): boolean {
  const [active, setActive] = useState(false);
  useEffect(() => watchActivity(document, window, setActive, isHandheld()), []);
  return active;
}
