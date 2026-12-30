/**
 * The menu of a message that is a web page. A right click or a long press on
 * the page stays in its frame, where the browser would open its own menu, so a
 * few lines of ours in there ask the chat for the message's.
 */

/** It runs in the page's frame, so it uses nothing from outside of itself. */
export function askMenu(): void {
  document.currentScript?.remove();
  const ask = (x: number, y: number) =>
    window.parent.postMessage({ powerChatMenu: [x, y] }, "*");
  /** The browser's own menu copies what is selected, and opens links. */
  const isTheirs = (target: EventTarget | null) =>
    !!window.getSelection()?.toString() ||
    (target instanceof Element &&
      !!target.closest("a, input, textarea, select, audio, video"));
  let press = 0;
  /** The finger that opened it is still there. */
  let held = false;
  document.addEventListener("contextmenu", (e) => {
    if (!held && isTheirs(e.target)) return;
    e.preventDefault();
    if (!held) ask(e.clientX, e.clientY);
    // Where the browser calls it itself after a long press.
    window.clearTimeout(press);
  });
  document.addEventListener(
    "touchstart",
    (e) => {
      window.clearTimeout(press);
      held = false;
      if (e.touches.length > 1 || isTheirs(e.target)) return;
      const { clientX, clientY } = e.touches[0];
      press = window.setTimeout(() => {
        held = true;
        ask(clientX, clientY);
      }, 450);
    },
    { passive: true },
  );
  for (const end of ["touchmove", "touchcancel"])
    document.addEventListener(end, () => window.clearTimeout(press), {
      passive: true,
    });
  // A touch that the browser took over never says that it ended.
  document.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse") held = false;
  });
  document.addEventListener(
    "touchend",
    (e) => {
      window.clearTimeout(press);
      // Lifting that finger is no tap on the page.
      if (held && e.cancelable) e.preventDefault();
      held = false;
    },
    { passive: false },
  );
}

/** Where in its frame a page wants the menu, in what it says, which may be anything. */
export function menuIn(data: unknown): { x: number; y: number } | null {
  if (typeof data !== "object" || data === null) return null;
  const { powerChatMenu: at } = data as Record<string, unknown>;
  if (!Array.isArray(at) || at.length !== 2) return null;
  const [x, y] = at as unknown[];
  return Number.isFinite(x) && Number.isFinite(y)
    ? { x: x as number, y: y as number }
    : null;
}
