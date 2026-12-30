/**
 * A phone's keyboard lies over the page, and the browser pushes the page up
 * under it, header and all. While the chat is open the page gets as high as
 * what the keyboard leaves free. Older iPhones don't know this, and do as ever,
 * and so does a phone on its side, where next to nothing would be left.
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

export function useRoomForKeyboard(on: boolean): void {
  useEffect(() => (on ? makeRoom() : undefined), [on]);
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
  const onScroll = (e: Event) => {
    if (menu.current?.contains(e.target as Node)) return;
    if (performance.now() < settled) follow();
    else gone();
  };
  const left = new AbortController();
  const { signal } = left;
  window.addEventListener("resize", onResize, { signal });
  document.addEventListener("scroll", onScroll, { signal, capture: true });
  return () => left.abort();
}
