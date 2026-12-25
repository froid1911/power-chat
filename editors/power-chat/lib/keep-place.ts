/**
 * Calls back whenever a list in a box that scrolls gets another size, or the
 * box does: what links lead to comes after the messages and makes them higher,
 * and what is above or below the box, such as a question, takes room from it.
 */
export function watchSizes(
  { box, list }: { box: Element; list: Element },
  changed: () => void,
): () => void {
  const observer = new ResizeObserver(changed);
  observer.observe(list);
  observer.observe(box);
  return () => observer.disconnect();
}

/** Closer to its end than this, a list shows its end. */
const NEAR_PX = 80;

/**
 * Whether a list that was just scrolled goes on showing its newest message.
 * The browser tells of the app's own scrolling a moment later, when something
 * may have grown below, such as a preview. Only who scrolls up wants to stay.
 */
export function followsEnd(
  now: { fromEnd: number; top: number },
  before: { followed: boolean; top: number },
): boolean {
  if (now.fromEnd < NEAR_PX) return true;
  return before.followed && now.top >= before.top;
}
