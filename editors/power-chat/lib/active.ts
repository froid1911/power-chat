/**
 * Whether someone is using this window now: it has the focus and saw input in
 * the last two minutes. While it does, their phone stays quiet.
 */
import { useEffect, useState } from "react";

const IDLE_MS = 2 * 60_000;
const INPUT = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"];

type PageLike = EventTarget & { hidden: boolean; hasFocus(): boolean };

/** Reports the state now and whenever it changes, until told to stop. */
export function watchActivity(
  page: PageLike,
  win: EventTarget,
  onChange: (active: boolean) => void,
): () => void {
  let last: boolean | null = null;
  let lastInput = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const check = () => {
    clearTimeout(timer);
    const left = lastInput + IDLE_MS - Date.now();
    const active = !page.hidden && page.hasFocus() && left > 0;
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

  for (const type of INPUT) {
    win.addEventListener(type, onInput, { passive: true });
  }
  win.addEventListener("focus", onFocus);
  win.addEventListener("blur", check);
  page.addEventListener("visibilitychange", check);
  check();
  return () => {
    clearTimeout(timer);
    for (const type of INPUT) win.removeEventListener(type, onInput);
    win.removeEventListener("focus", onFocus);
    win.removeEventListener("blur", check);
    page.removeEventListener("visibilitychange", check);
  };
}

export function useActive(): boolean {
  const [active, setActive] = useState(false);
  useEffect(() => watchActivity(document, window, setActive), []);
  return active;
}
