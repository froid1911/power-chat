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
  load().catch((error: unknown) => {
    throw notLoaded(error);
  });

/**
 * Loads a part, also one that didn't load before. An older Chromium (153, no
 * more 159) remembers that while the page is open: it asks only elsewhere.
 */
export async function loadAgain<T>(
  load: () => Promise<T>,
  from = (url: string): Promise<T> => import(/* @vite-ignore */ url),
): Promise<T> {
  try {
    return await load();
  } catch (error) {
    const at = /imported module: (\S+)$/.exec((error as Error).message)?.[1];
    if (!at) throw error;
    const url = new URL(at);
    url.searchParams.set("again", String(Date.now()));
    return from(url.href);
  }
}
