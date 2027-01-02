/**
 * A phone's keyboard lies over the page, and the browser pushes the page up
 * under it, header and all. While the chat is open the page gets as high as
 * what the keyboard leaves free. iPhones don't know this, so there `fitPage`
 * does it. A phone on its side does as ever: next to nothing would be left.
 */
import { type RefObject, useEffect } from "react";
import { onPhone } from "./on-phone.js";

const WISH = "interactive-widget";

/** By the screen: an open keyboard makes an upright window wider than high. */
const isUpright = (): boolean =>
  screen.orientation?.type.startsWith("portrait") ??
  screen.width < screen.height;

/** Until the returned call, which puts Connect's own line back. */
function askForRoom(): () => void {
  const meta = document.head.querySelector<HTMLMetaElement>(
    'meta[name="viewport"]',
  );
  if (!meta || meta.content.includes(WISH)) return () => undefined;
  const before = meta.content;
  const ours = `${before}, ${WISH}=resizes-content`;
  meta.content = ours;
  return () => {
    // Whoever wrote another one meanwhile keeps it.
    if (meta.content === ours) meta.content = before;
  };
}

/** Until the returned call, and only while the phone is held upright. */
export function makeRoom(): () => void {
  let putBack: (() => void) | null = null;
  const onTurn = () => {
    if (isUpright()) putBack ??= askForRoom();
    else {
      putBack?.();
      putBack = null;
    }
  };
  onTurn();
  const left = new AbortController();
  const { signal } = left;
  screen.orientation?.addEventListener("change", onTurn, { signal });
  window.addEventListener("resize", onTurn, { signal });
  return () => {
    left.abort();
    putBack?.();
  };
}

/** iPhones and iPads. Only they know -webkit-touch-callout. */
const isApple = (): boolean =>
  globalThis.CSS?.supports?.("-webkit-touch-callout", "none") ?? false;

/** As long as an iPhone's keyboard takes to come and to go, about. */
const GLIDE_MS = 250;
const GLIDE = `height ${GLIDE_MS}ms cubic-bezier(0.38, 0.7, 0.125, 1)`;
/** Less than this isn't a keyboard. */
const LEAST_PX = 60;
const WRITES =
  "textarea, [contenteditable=true], input:not([type=checkbox], [type=radio], [type=range], [type=file], [type=button], [type=submit])";

const isApart = (field: Element) => !!field.closest("dialog, [role=dialog]");

/**
 * Gives a field the keyboard. An iPhone would move the whole page to where the
 * field is now, heading and all, while the page makes room for it.
 */
export function write(field: HTMLElement | null | undefined): void {
  field?.focus({
    preventScroll: isApple() && isUpright() && !isApart(field),
  });
}

/** The box that a finger scrolls from here, going that way, or none. */
function scrollsFrom(at: Element | null, page: Element, dy: number): boolean {
  for (let el = at; el && el !== page; el = el.parentElement) {
    const rest = el.scrollHeight - el.clientHeight;
    if (rest <= 1 || !/auto|scroll/.test(getComputedStyle(el).overflowY))
      continue;
    if (dy < 0 ? el.scrollTop < rest - 1 : el.scrollTop > 0) return true;
  }
  return false;
}

/**
 * While the keyboard is there a finger could move the page under it: wherever
 * nothing scrolls, and at the end of what does.
 */
function holdStill(page: HTMLElement): () => void {
  /** Where the finger came down, until it is clear what it moves. */
  let from: { x: number; y: number } | null = null;
  let stays = false;
  const onStart = ({ touches }: TouchEvent) => {
    const [touch] = Array.from(touches);
    from = touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null;
    stays = false;
  };
  const onMove = (e: TouchEvent) => {
    if (from) {
      const [touch] = Array.from(e.touches);
      const dx = touch.clientX - from.x;
      const dy = touch.clientY - from.y;
      const at = e.target as Element;
      from = null;
      stays =
        page.contains(at) &&
        !isApart(at) &&
        Math.abs(dy) >= Math.abs(dx) &&
        !scrollsFrom(at, page, dy);
    }
    if (stays && e.cancelable) e.preventDefault();
  };
  const left = new AbortController();
  const { signal } = left;
  document.addEventListener("touchstart", onStart, { signal, passive: true });
  document.addEventListener("touchmove", onMove, { signal, passive: false });
  return () => left.abort();
}

/**
 * The same for an iPhone, until the returned call: Connect's page gets as high
 * as what one sees of it, and stays where it is. A dialog lies over the page,
 * and is left to iOS.
 */
export function fitPage(page: HTMLElement): () => void {
  const seen = window.visualViewport;
  if (!seen) return () => undefined;
  const { style } = page;
  let width = 0;
  let full = 0;
  let held = 0;
  let glides: ReturnType<typeof setTimeout> | undefined;
  let letGo: (() => void) | null = null;

  const field = () => {
    const at = document.activeElement;
    return at && page.contains(at) && at.matches(WRITES) && !isApart(at)
      ? at
      : null;
  };
  const settle = () => {
    clearTimeout(glides);
    style.removeProperty("transition");
  };
  const change = (height: number) => {
    if (height === held) return;
    const comes = held === 0;
    held = height;
    settle();
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
      style.setProperty("transition", GLIDE);
    if (height) style.setProperty("height", `${height}px`, "important");
    else style.removeProperty("height");
    page.toggleAttribute("data-pc-keyboard", height > 0);
    if (height) letGo ??= holdStill(page);
    else {
      letGo?.();
      letGo = null;
    }
    glides = setTimeout(() => {
      settle();
      const at = comes && field();
      if (at && at.getBoundingClientRect().bottom > held)
        at.scrollIntoView({ block: "nearest" });
    }, GLIDE_MS + 50);
  };
  let fingers = 0;
  const putBack = () => {
    if (held && !fingers && seen.offsetTop > 0 && field())
      window.scrollTo(0, 0);
  };
  const onFingers = ({ touches }: TouchEvent) => {
    fingers = touches.length;
    putBack();
  };
  const fit = () => {
    const writes = field() !== null;
    if (!writes || width !== window.innerWidth) {
      width = window.innerWidth;
      full = Math.max(window.innerHeight, seen.height);
    }
    const room = Math.round(seen.height);
    const isOver =
      writes && isUpright() && seen.scale < 1.01 && full - room > LEAST_PX;
    // From a field of the page to one in a dialog: the keyboard stays.
    if (!isOver && !writes && full - room > LEAST_PX && held) return;
    change(isOver ? room : 0);
    putBack();
  };

  const left = new AbortController();
  const { signal } = left;
  seen.addEventListener("resize", fit, { signal });
  // It has all it needs in sight, so iOS has no reason to move it.
  seen.addEventListener("scroll", putBack, { signal });
  document.addEventListener("focusin", fit, { signal });
  document.addEventListener(
    "mousedown",
    (e) => {
      const at = (e.target as Element).closest<HTMLElement>(WRITES);
      // One in the upper part stays in sight, and iOS puts the caret right.
      if (!at || held || at === document.activeElement || !isUpright()) return;
      if (!page.contains(at) || isApart(at)) return;
      if (at.getBoundingClientRect().bottom < window.innerHeight * 0.4) return;
      e.preventDefault();
      write(at);
    },
    { signal },
  );
  for (const kind of ["touchstart", "touchend", "touchcancel"] as const)
    document.addEventListener(kind, onFingers, { signal, passive: true });
  fit();
  return () => {
    left.abort();
    letGo?.();
    settle();
    style.removeProperty("height");
    page.removeAttribute("data-pc-keyboard");
  };
}

export function useRoomForKeyboard(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    const page = isApple() && document.querySelector<HTMLElement>(".h-screen");
    return page ? fitPage(page) : makeRoom();
  }, [on]);
}

/**
 * Makes a field as high as what is in it. Only an empty height tells how much
 * that is, and meanwhile what is around it stays as high as it was: the
 * messages above would get more room for a moment, and not end at the newest.
 */
export function fitText(field: HTMLTextAreaElement, most: number): void {
  const around = field.parentElement;
  if (around) around.style.minHeight = `${around.offsetHeight}px`;
  field.style.height = "0px";
  field.style.height = `${Math.min(field.scrollHeight, most)}px`;
  if (around) around.style.minHeight = "";
}

/**
 * Scrolls a field that got lower to the line one writes in. Only a copy of the
 * field can say where that is.
 */
export function showCaret(field: HTMLTextAreaElement): void {
  if (document.activeElement !== field) return;
  if (field.scrollHeight <= field.clientHeight) return;
  const { value, selectionEnd, offsetWidth, clientHeight } = field;
  const copy = field.cloneNode() as HTMLTextAreaElement;
  // To the end of the word, which may stand on the next line as a whole.
  copy.value =
    value.slice(0, selectionEnd) + /^\S*/.exec(value.slice(selectionEnd))![0];
  copy.style.cssText = `position:absolute;visibility:hidden;height:0;min-height:0;width:${offsetWidth}px`;
  field.after(copy);
  const end = copy.scrollHeight;
  copy.remove();
  field.scrollTop = Math.max(field.scrollTop, end - clientHeight);
}

/** How long the lists take to find their place again, at most. */
const SETTLE_MS = 300;

/**
 * Calls `gone` when the page moves on under a menu. A menu takes the focus, so
 * on a phone the keyboard goes as it opens, and what it belongs to moves with
 * the page's end: then the menu only has to `follow`.
 */
export function watchPage(
  menu: RefObject<HTMLElement | null>,
  follow: () => void,
  gone: () => void,
): () => void {
  let { innerWidth: width, innerHeight: height } = window;
  let settled = 0;
  const onResize = () => {
    const isKeyboard =
      onPhone() && window.innerWidth === width && window.innerHeight > height;
    ({ innerWidth: width, innerHeight: height } = window);
    if (!isKeyboard) return gone();
    settled = performance.now() + SETTLE_MS;
    follow();
  };
  // An iPhone's window stays as high as it is, and the page gets higher.
  const seen = isApple() ? window.visualViewport : null;
  let free = seen?.height ?? 0;
  const onSeen = () => {
    const goes = seen!.height > free;
    free = seen!.height;
    if (!goes || window.innerWidth !== width) return;
    settled = performance.now() + GLIDE_MS + SETTLE_MS;
    follow();
  };
  const onScroll = (e: Event) => {
    if (menu.current?.contains(e.target as Node)) return;
    if (performance.now() < settled) follow();
    else gone();
  };
  const left = new AbortController();
  const { signal } = left;
  window.addEventListener("resize", onResize, { signal });
  seen?.addEventListener("resize", onSeen, { signal });
  document.addEventListener("scroll", onScroll, { signal, capture: true });
  return () => left.abort();
}
