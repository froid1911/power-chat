/**
 * Loads a part of the app that shows files. What a browser says when that
 * fails is for programmers. Most often the connection is gone, or the tab is
 * older than the last release, whose parts have other names.
 */
export const NOT_LOADED =
  "What shows this file couldn't be loaded. Look at your connection and try again. If that doesn't help, reload the page: there may be a new version.";

export const notLoaded = (why: unknown): Error => {
  console.warn("[power-chat] A part didn't load:", why);
  return new Error(NOT_LOADED);
};

export const loadPart = <T>(load: () => Promise<T>): Promise<T> =>
  loadAgain(load).catch((error: unknown) => {
    throw notLoaded(error);
  });

/** The same file at an address that the browser hasn't asked for yet. */
export function newAddress(at: string): string {
  const url = new URL(at);
  url.searchParams.set("again", String(Date.now()));
  return url.href;
}

/** A build may put what a file gives into a single object inside of it. */
function insideOf<T>(part: T): T {
  const inner = Object.values(part as object).filter(
    (value: object | null) =>
      (value as { [Symbol.toStringTag]?: string } | null)?.[
        Symbol.toStringTag
      ] === "Module",
  );
  return inner.length === 1 ? (inner[0] as T) : part;
}

/** What came or is coming, by what loads it. */
const kept = new WeakMap<() => Promise<unknown>, Promise<unknown>>();
/** What came from another address, by its own: nothing is there a third time. */
const elsewhere = new Map<string, Promise<unknown>>();

/**
 * Loads a part, also one that didn't load before. An older Chromium (153, no
 * more 159) remembers that while the page is open: it asks only elsewhere.
 * `load` gives the part as it is imported: what is taken out of it comes after.
 * Not for a file that others import: they would get a second copy of it.
 * Where it is asked for often, `load` has to be the same function each time:
 * a browser that asks again would else get a second copy from the first address.
 */
export function loadAgain<T>(
  load: () => Promise<T>,
  from = (url: string): Promise<T> => import(/* @vite-ignore */ url),
): Promise<T> {
  const there = kept.get(load);
  if (there) return there as Promise<T>;
  const coming = hereOrElsewhere(load, from);
  kept.set(load, coming);
  coming.catch(() => kept.delete(load));
  return coming;
}

async function hereOrElsewhere<T>(
  load: () => Promise<T>,
  from: (url: string) => Promise<T>,
): Promise<T> {
  try {
    return await load();
  } catch (error) {
    const at = /imported module: (\S+)$/.exec((error as Error).message)?.[1];
    if (!at) throw error;
    const there = elsewhere.get(at);
    if (there) return there as Promise<T>;
    const coming = from(newAddress(at)).then(insideOf);
    elsewhere.set(at, coming);
    coming.catch(() => elsewhere.delete(at));
    return coming;
  }
}
