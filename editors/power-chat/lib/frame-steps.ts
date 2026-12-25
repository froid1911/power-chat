/**
 * A web page in a frame adds steps of its own to the browser's history: one for
 * each link to a place in it that someone follows. "Back" goes through them
 * first, as in any browser. What closes the page another way has to get past
 * them, though: `history.go` counts them too, and would end among them.
 */
type Steps = {
  entries: () => Array<{ key: string }>;
  currentEntry: { index: number; key: string } | null;
  traverseTo: (key: string) => { finished: Promise<unknown> };
};

/** Where the last step led to. */
let there: string | null = null;

/**
 * Goes back by `count` of the app's own entries, whatever frames have added.
 * That closes what these stand for, just as "back" does; `refused` is called
 * if the browser stays where it is. Don't close anything when it has arrived:
 * Safari says so before the router hears of it, which would then take one more
 * step, out of the app. False where a browser doesn't know how to do this:
 * Safari before 26.2 and Firefox before 147.
 */
export function goBackPast(
  count: number,
  refused: () => void,
  steps = window.navigation as Steps | undefined,
): boolean {
  const now = steps?.currentEntry;
  if (!steps || !now) return false;
  // The second click of two, before the page is gone from the screen.
  if (now.key === there) return true;
  if (now.index < count) return false;
  there = steps.entries()[now.index - count].key;
  steps.traverseTo(there).finished.catch(refused);
  return true;
}
