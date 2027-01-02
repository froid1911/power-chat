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

/**
 * Whether the very end of a list is in sight. Where the whole list fits, no
 * scroll event ever says so.
 */
export const showsEnd = (
  list: Pick<HTMLElement, "scrollHeight" | "scrollTop" | "clientHeight">,
): boolean => list.scrollHeight - list.scrollTop - list.clientHeight <= 1;

export function restoreRow(
  list: HTMLElement,
  row: HTMLElement,
  offset: number,
) {
  const now =
    row.getBoundingClientRect().top - list.getBoundingClientRect().top;
  list.scrollTop += now - offset;
}

/** Scrolls a list, and nothing around it, until something in it is in sight. */
export function keepInside(list: HTMLElement, what: Element): void {
  const { top, bottom } = what.getBoundingClientRect();
  const box = list.getBoundingClientRect();
  if (top < box.top) list.scrollTop += top - box.top;
  else if (bottom > box.bottom)
    list.scrollTop += Math.min(bottom - box.bottom, top - box.top);
}

const EDGE_PX = 8;

/**
 * Where a row goes that somebody opened: it stays, unless what opened would be
 * below the end of the list. Then it moves up, but its first line never leaves.
 */
export function inSight(list: HTMLElement, row: HTMLElement, offset: number) {
  const { height } = row.getBoundingClientRect();
  const highest = Math.max(EDGE_PX, list.clientHeight - height - EDGE_PX);
  return Math.min(offset, highest);
}

/** A deliberate resize holds the clicked row, even at the end of the list. */
export function cardAnchor(list: HTMLElement, target: Element) {
  const toggle = target.closest("[data-card-toggle]");
  if (!toggle) return null;
  const row = toggle.closest<HTMLElement>("[data-message-id]");
  if (!row) return null;
  const offset =
    row.getBoundingClientRect().top - list.getBoundingClientRect().top;
  return {
    id: row.id,
    card: true,
    offset:
      toggle.getAttribute("aria-expanded") === "true"
        ? Math.max(0, offset)
        : offset,
  };
}
