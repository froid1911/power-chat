/**
 * Whether someone is using this window now: it has the focus and saw input in
 * the last two minutes. While it does, their other devices stay quiet, and
 * what it shows counts as read.
 */
import { getPHStore } from "@powerhousedao/reactor-browser";
import { useEffect, useState } from "react";

const IDLE_MS = 2 * 60_000;
/**
 * Where the focus follows the mouse, as in many Linux desktops, a pointer on
 * its way elsewhere gives it to every window it crosses. Nobody has read what
 * such a window shows. So only one that keeps the focus for this long is in
 * use, unless they click, type or scroll in it.
 */
const PASSING_MS = 1_000;
/** What they do on purpose; a mouse also moves on its way elsewhere. */
const DEEDS = ["pointerdown", "keydown", "wheel", "touchstart"];

type PageLike = EventTarget & { hidden: boolean; hasFocus(): boolean };

/**
 * A phone or a tablet. The page it shows is the one in use: an iPhone says
 * that it has the focus only once someone tapped it, not while they read.
 */
export const isHandheld = (): boolean =>
  window.matchMedia("(pointer: coarse)").matches;

/**
 * Connect's dialog for a file that was opened from the computer. It comes by
 * itself, also over the chat that the installed app has just opened, and
 * nobody has read what lies behind it.
 */
const isCovered = (): boolean =>
  getPHStore()?.modal?.type === "openFileDocuments";

export const hasFocus = (): boolean => document.hasFocus() && !isCovered();

/** Whether this window is the one before them, idle or not. */
export const isInFront = (): boolean =>
  !document.hidden && !isCovered() && (isHandheld() || document.hasFocus());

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
  /** Until then the focus may only be passing. */
  let settledAt = 0;

  const check = () => {
    clearTimeout(timer);
    const now = Date.now();
    const inFront =
      !page.hidden && !isCovered() && (handheld || page.hasFocus());
    const passing = inFront && !last ? settledAt - now : 0;
    if (passing > 0) {
      timer = setTimeout(check, passing);
      return;
    }
    const left = lastInput + IDLE_MS - now;
    const active = inFront && left > 0;
    if (active) timer = setTimeout(check, left);
    if (active === last) return;
    last = active;
    onChange(active);
  };
  const onMove = () => {
    lastInput = Date.now();
    // Every mouse move comes by here: only a change needs a closer look.
    if (!last) check();
  };
  const onDeed = () => {
    settledAt = 0;
    onMove();
  };
  const onFocus = () => {
    lastInput = Date.now();
    if (!last) settledAt = Math.max(settledAt, lastInput + PASSING_MS);
    check();
  };

  const onShown = () => {
    // Whoever brings it back looks at it.
    if (!page.hidden) {
      lastInput = Date.now();
      settledAt = 0;
    }
    check();
  };

  win.addEventListener("pointermove", onMove, { passive: true });
  for (const type of DEEDS) {
    win.addEventListener(type, onDeed, { passive: true });
  }
  win.addEventListener("focus", onFocus);
  // Like the focus: after an import, Connect is on its way to another drive.
  win.addEventListener("ph:modalUpdated", onFocus);
  win.addEventListener("blur", check);
  page.addEventListener("visibilitychange", onShown);
  check();
  return () => {
    clearTimeout(timer);
    win.removeEventListener("pointermove", onMove);
    for (const type of DEEDS) win.removeEventListener(type, onDeed);
    win.removeEventListener("focus", onFocus);
    win.removeEventListener("ph:modalUpdated", onFocus);
    win.removeEventListener("blur", check);
    page.removeEventListener("visibilitychange", onShown);
  };
}

export function useActive(): boolean {
  // What the watch says first: a start with false would be reported as well.
  const [active, setActive] = useState(isInFront);
  useEffect(() => watchActivity(document, window, setActive, isHandheld()), []);
  return active;
}
