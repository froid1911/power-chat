/** In the background, only the app icon's count can show anything new. */
const HIDDEN_TURNS = 10;

/**
 * Calls `ask` again and again, and a tenth as often while nobody sees the
 * page. Ends with `clearInterval`.
 */
export function pollWhileSeen(
  ask: () => void,
  everyMs: number,
): ReturnType<typeof setInterval> {
  let turn = 0;
  return setInterval(() => {
    const hidden = typeof document !== "undefined" && document.hidden;
    turn = hidden ? turn + 1 : 0;
    if (turn % HIDDEN_TURNS === 0) ask();
  }, everyMs);
}
