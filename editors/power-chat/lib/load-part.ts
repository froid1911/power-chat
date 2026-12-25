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
