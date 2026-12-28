/**
 * Who is seen in a call with many people. Only pictures on the page are sent,
 * so the page's size is what a large call costs everyone's line.
 */

/** Three rows of three. */
export const PAGE_SIZE = 9;

export type Seats = {
  /** Everyone in the call, by user id; the first ones are on the first page. */
  order: readonly string[];
  /** Who has spoken, the last one at the end. */
  heard: readonly string[];
};

export const NO_SEATS: Seats = { order: [], heard: [] };

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, at) => id === b[at]);

/**
 * Brings whoever is `wanted`, by speaking or with their hand up, among the
 * first `size`. They take the seat of whoever has been silent longest, and
 * nobody else moves: faces that jump around are hard to follow. Returns the
 * same object when nothing changes.
 */
export function seat(
  was: Seats,
  here: readonly string[],
  wanted: ReadonlySet<string>,
  me: string,
  size: number,
): Seats {
  const present = new Set(here);
  const known = new Set(was.order);
  const order = [
    ...was.order.filter((id) => present.has(id)),
    ...here.filter((id) => !known.has(id)),
  ];
  const heard = [
    ...was.heard.filter((id) => present.has(id) && !wanted.has(id)),
    ...order.filter((id) => wanted.has(id)),
  ];
  for (const id of order.slice(size).filter((other) => wanted.has(other))) {
    // Never heard is -1, and so goes before everyone who was.
    const free = order
      .slice(0, size)
      .filter((other) => other !== me && !wanted.has(other))
      .sort((a, b) => heard.indexOf(a) - heard.indexOf(b))
      .at(0);
    if (free === undefined) break;
    const [from, to] = [order.indexOf(id), order.indexOf(free)];
    [order[from], order[to]] = [free, id];
  }
  return same(order, was.order) && same(heard, was.heard)
    ? was
    : { order, heard };
}

/** One page of the tiles; the last one there is, if people have left. */
export function pageOf<T>(all: readonly T[], wanted: number) {
  const pages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
  const page = Math.min(wanted, pages - 1);
  const start = page * PAGE_SIZE;
  return { items: all.slice(start, start + PAGE_SIZE), page, pages };
}
