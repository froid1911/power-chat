/**
 * Whether the mouse is over a web page in a message. A frame like that has its
 * mouse to itself, and some browsers tell nothing of it to the chat around it,
 * where ":hover" then says no. So a line of ours in the page says it.
 */

/** It runs in the page's frame, so it uses nothing from outside of itself. */
export function sayPointed(): void {
  document.currentScript?.remove();
  const root = document.documentElement;
  const say = (on: boolean) =>
    window.parent.postMessage({ powerChatPointed: on }, "*");
  // Every now and then, and not only when it comes in: a page may never hear
  // that the mouse has left it, and then it doesn't come in a second time.
  let last = -Infinity;
  root.addEventListener("mousemove", ({ timeStamp }) => {
    if (timeStamp - last < 100) return;
    last = timeStamp;
    say(true);
  });
  root.addEventListener("mouseleave", () => {
    last = -Infinity;
    say(false);
  });
}

/** What a page says about it, or nothing. */
export function pointedIn(data: unknown): boolean | null {
  if (typeof data !== "object" || data === null) return null;
  const { powerChatPointed: on } = data as Record<string, unknown>;
  return typeof on === "boolean" ? on : null;
}
