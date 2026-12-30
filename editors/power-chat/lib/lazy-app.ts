/**
 * An app that Connect loads ahead, on a phone only for the people who use it.
 *
 * Connect fetches and runs the app of every installed package on every page,
 * in its idle time (`useEditorPreloader`): with nine packages that is 290
 * files and 20 MB of code, each time the page starts, on a phone too. It asks
 * a component's own `preload` first, where there is one. This one loads ahead
 * when the person opened the app in the last two weeks, or has just clicked
 * or tapped, which is when Connect preloads the app it is about to open. For
 * everybody else the app comes when it is shown, as `React.lazy` does it.
 *
 * Code that came ahead is shown at once, without the loading state of
 * `React.lazy` in between: that state alone cost a slow phone half a second
 * on every open.
 */
import {
  type ComponentProps,
  type ComponentType,
  createElement,
  lazy,
  useState,
} from "react";
import { onPhone } from "./on-phone.js";

/** Somebody who didn't open the app for this long no longer gets it ahead. */
export const USED_MS = 14 * 24 * 60 * 60_000;

/** React draws a failed app again at once to show the failure; later, somebody opened it anew. */
const FAILURE_MS = 1000;

type Page = {
  /** On a computer the app comes ahead for everybody, as Connect wants it. */
  phone: () => boolean;
  /** Whether somebody has just clicked or tapped; undefined where the browser can't tell. */
  tapped: () => boolean | undefined;
  store: () => Pick<Storage, "getItem" | "setItem"> | undefined;
  now: () => number;
};

const browser: Page = {
  phone: onPhone,
  tapped: () => globalThis.navigator?.userActivation?.isActive,
  store: () => globalThis.localStorage,
  now: () => Date.now(),
};

export function lazyWhenOpened<T extends ComponentType<any>>(
  name: string,
  load: () => Promise<{ default: T }>,
  page: Page = browser,
) {
  const key = `workos:app-used:${name}`;
  let loaded: T | undefined;
  let loading: Promise<{ default: T }> | undefined;
  let failedAt: number | undefined;
  const fetched = () =>
    (loading ??= load().then(
      (module) => {
        loaded = module.default;
        return module;
      },
      (error: unknown) => {
        // The next try fetches again.
        loading = undefined;
        failedAt = page.now();
        throw error;
      },
    ));
  let Later = lazy(fetched);

  const usedLately = () => {
    try {
      const at = Number(page.store()?.getItem(key));
      return at > 0 && page.now() - at < USED_MS;
    } catch {
      return false;
    }
  };
  const used = () => {
    try {
      page.store()?.setItem(key, String(page.now()));
    } catch {
      // Storage is closed: the app then comes when it is opened, each time.
    }
  };

  function App(props: ComponentProps<T>) {
    // Chosen once: changing it later would start the app anew.
    const [Shown] = useState<ComponentType<any>>(() => {
      used();
      // React.lazy keeps a failure for good. A new one at once would fetch without end.
      if (failedAt !== undefined && page.now() - failedAt > FAILURE_MS) {
        failedAt = undefined;
        Later = lazy(fetched);
      }
      return loaded ?? Later;
    });
    return createElement(Shown, props);
  }
  /** What Connect calls before it opens the app, and for every app when it is idle. */
  const preload = (): Promise<unknown> | undefined => {
    if (loaded) return undefined;
    // A browser that can't tell a tap is treated as before: it loads.
    return !page.phone() || usedLately() || page.tapped() !== false
      ? fetched()
      : undefined;
  };
  return Object.assign(App, { preload });
}
