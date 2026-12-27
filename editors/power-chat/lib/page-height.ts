/**
 * How high a web page in a message is. Only the page itself knows, and its
 * frame is closed to the chat, so a few lines of ours in there say it.
 */

/** The rest of a higher one scrolls in its frame. */
const MOST = 10_000;
const LEAST = 24;
/** What a page in a message takes for the height of the window. */
const WINDOW = 720;

/** It runs in the page's frame, so it uses nothing from outside of itself. */
export function sayHeight(): void {
  document.currentScript?.remove();
  let said = 0;
  const say = () => {
    const root = document.documentElement;
    const own = root.getBoundingClientRect().height;
    // Never less than the frame, so it doesn't tell when a page gets shorter.
    const all = root.scrollHeight;
    const height = Math.ceil(
      all > root.clientHeight ? Math.max(all, own) : own,
    );
    if (height === said) return;
    said = height;
    window.parent.postMessage({ powerChatHeight: height }, "*");
  };
  const watch = new ResizeObserver(say);
  watch.observe(document.documentElement);
  document.addEventListener("DOMContentLoaded", () => {
    if (document.body) watch.observe(document.body);
    say();
  });
  window.addEventListener("load", say);
  window.addEventListener("resize", say);
}

/**
 * Leads to places in the page without a step in the browser's history, which
 * "back" would have to go through before it leaves the chat. It runs in the
 * page's frame too.
 */
export function findPlaces(): void {
  document.currentScript?.remove();
  document.addEventListener("click", (e) => {
    const link =
      e.target instanceof Element &&
      e.target.closest<HTMLAnchorElement>("a, area");
    const [, name] =
      /^about:srcdoc#(.*)/s.exec((link && link.getAttribute("href")) || "") ??
      [];
    if (name === undefined) return;
    e.preventDefault();
    let place = name;
    try {
      place = decodeURIComponent(name);
    } catch {
      // As it is written.
    }
    const there =
      document.getElementById(place) ?? document.getElementsByName(place)[0];
    if (there || !place || place === "top")
      (there ?? document.documentElement).scrollIntoView();
  });
}

/** The height in what a frame says, which may be anything. */
export function heightIn(data: unknown): number | null {
  if (typeof data !== "object" || data === null) return null;
  const { powerChatHeight: height } = data as Record<string, unknown>;
  return typeof height === "number" && Number.isFinite(height) && height > 0
    ? height
    : null;
}

/** So many changes in so much time are a page that never comes to rest. */
const MOST_CHANGES = 12;
const WITHIN_MS = 10_000;

/**
 * Follows the height that a page says. One that sizes itself by its frame
 * would grow with it for ever, and one that keeps moving would shake all
 * messages below it: those stay as they are at some point, until they get
 * another width. That is never the page's doing.
 */
export function follower(): (
  said: number,
  now: number,
  width: number,
) => number {
  const changes: number[] = [];
  let height = 0;
  let rests = false;
  let last = 0;
  return (said, now, width) => {
    if (width !== last) {
      last = width;
      rests = false;
      changes.length = 0;
    }
    const next = Math.min(MOST, Math.max(LEAST, Math.ceil(said)));
    if (rests || next === height) return height;
    while (changes.length > 0 && now - changes[0] > WITHIN_MS) changes.shift();
    changes.push(now);
    rests = changes.length > MOST_CHANGES;
    height = rests ? Math.max(height, next) : next;
    return height;
  };
}

/** Names in styles that only look like a height: `.h-\[100vh\]`, `.h-100vh`. */
const BY_WINDOW =
  /((?:\\.[\w-]*)+)|(?<![\w[-])(-?(?:\d*\.)?\d+)[dsl]?v[hb]\b/gi;

/** Heights that go by the window, which a page in a message doesn't have. */
export const withoutWindow = (css: string): string =>
  css.replace(BY_WINDOW, (_, name?: string, size?: string) =>
    name === undefined
      ? `${Number(((Number(size) * WINDOW) / 100).toFixed(2))}px`
      : name,
  );

/** Whether a page that runs goes by the height of its frame. */
export const asksWindow = (html: string): boolean =>
  /\d[dsl]?v[hb]\b|\binnerHeight\b/i.test(html);
