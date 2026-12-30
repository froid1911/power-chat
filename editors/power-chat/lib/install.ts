/**
 * Installing Connect as an app, from the chat: the browser's own question
 * where it has one, and else the steps in its menus.
 */
import { type InstallOffer, installOffer } from "./install-offer.js";
import type { PushAdvice, PushEnv } from "./push-problem.js";
import { keep } from "./where.js";

export type InstallSteps = Pick<PushAdvice, "steps" | "address" | "note">;

const steps = (all: string[], note: string | null = null): InstallSteps => ({
  ...{ steps: all, note, address: null },
});
const ONCE =
  "Your browser doesn't offer it? Then it may be installed already: look for its icon.";

/** Where this browser keeps it; null where it can't, or nobody knows. */
export function installSteps(
  env: PushEnv,
  userAgent: string,
): InstallSteps | null {
  const { browser, system } = env;
  // The page inside another app: it has no such menu.
  if (browser === "other" || /; wv\)/.test(userAgent)) return null;
  if (system === "ios") {
    return steps([
      "Tap Share (the square with the arrow). If you don't see it, tap ⋯ first.",
      "Tap Add to Home Screen, then Add.",
      "Open it from there.",
    ]);
  }
  if (system === "android") {
    switch (browser) {
      case "firefox":
        return steps([
          "Tap the browser's menu (⋮).",
          "Tap Add app to Home screen, or Install.",
          "Open it from your Home screen.",
        ]);
      case "samsung":
        return steps(
          [
            "Tap the browser's menu (☰).",
            "Tap Add page to, then Home screen.",
            "Open it from there.",
          ],
          ONCE,
        );
      case "edge":
        return steps(
          [
            "Tap the browser's menu.",
            "Tap Add to phone, then Install.",
            "Open it from your Home screen.",
          ],
          ONCE,
        );
      default:
        return steps(
          [
            "Tap the browser's menu (⋮).",
            "Tap Install app. It can also be under Install and create shortcut, or Add to Home screen.",
            "Open it from your Home screen.",
          ],
          ONCE,
        );
    }
  }
  if (browser === "chrome") {
    return steps(
      [
        "Click the browser's menu (⋮), then Cast, save, and share.",
        "Click Install page as app.",
      ],
      ONCE,
    );
  }
  if (browser === "edge") {
    return steps(
      [
        "Click the browser's menu (…), then More tools, then Apps.",
        "Click Install this site as an app.",
      ],
      ONCE,
    );
  }
  // From 26 on Safari needs a macOS that can do it; the user agent hides which.
  const safari = Number(/Version\/(\d+)/.exec(userAgent)?.[1]);
  if (browser === "safari" && safari >= 26) {
    return steps([
      "In the menu bar, click File, then Add to Dock.",
      "Open it from the Dock.",
    ]);
  }
  return null;
}

/** An iPhone, or a phone with Android: a tablet's browser leaves out "Mobile". */
export const isPhone = (userAgent: string): boolean =>
  /iPhone|iPod|Android.+Mobile/.test(userAgent);

/** Browsers that never offer it to the page: one can only say how. */
export const neverOffers = ({ browser, system }: PushEnv): boolean =>
  system === "ios" || browser === "firefox" || browser === "safari";

export type AppManifest = {
  /** What the app is called under its icon. */
  name: string;
  /** Without an id in it, `navigator.install()` always fails. */
  hasId: boolean;
};

const manifestLink = () =>
  document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
/** A Connect built without offline support has none, and can't be installed. */
export const hasManifest = (): boolean => !!manifestLink();

const text = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

/** Connect ends each page's title with its own name. */
const titled = (): string =>
  document.title
    .replace(/^\(\d+\+?\) /, "")
    .split(" · ")
    .at(-1) || "this app";

let read: AppManifest | null = null;
/** At once: nothing on the screen waits for the answer. */
export const manifestNow = (): AppManifest =>
  read ?? { name: titled(), hasId: false };

/** Reads it once a page, and again only where that failed. */
export async function readManifest(): Promise<AppManifest> {
  if (read) return read;
  try {
    const answer = await fetch(manifestLink()!.href, {
      signal: AbortSignal.timeout(5_000),
    });
    const manifest = (await answer.json()) as Record<string, unknown>;
    read = {
      name: text(manifest.short_name) || text(manifest.name) || titled(),
      hasId: !!text(manifest.id),
    };
  } catch {
    // Offline: the title has to do.
  }
  return manifestNow();
}

type Installer = { install?: () => Promise<unknown> };

/** Whether pressing the button opens a question of the browser. */
export const canAskBrowser = (
  offer: InstallOffer | null,
  manifest: AppManifest | null,
): boolean =>
  !!offer || (!!manifest?.hasId && !!(navigator as Installer).install);

const used = new WeakSet<InstallOffer>();

/**
 * Opens the browser's own question, straight from a click. "no-question" is
 * where it has none, or none any more.
 */
export async function askBrowser(
  manifest: AppManifest | null,
): Promise<"accepted" | "dismissed" | "no-question"> {
  const browser = navigator as Installer;
  try {
    if (manifest?.hasId && browser.install) {
      await browser.install();
      return "accepted";
    }
    const offer = installOffer.get();
    // Each opens it once. The browser sends a new one after a "no".
    if (!offer || used.has(offer)) return "no-question";
    used.add(offer);
    await offer.prompt();
    return (await offer.userChoice).outcome;
  } catch (error) {
    return (error as Error).name === "AbortError" ? "dismissed" : "no-question";
  }
}

const KEY = "power-chat:install";
/** As with the question about notifications. */
const VISITS = 3;
type Asked = { day?: string; visits?: number; answered?: boolean };

/** Whether the bar shows in the chat, on this device. */
export function createInstallAsk(
  storage: () => Pick<Storage, "getItem" | "setItem">,
  today: () => string,
) {
  /** The chat it shows in, or null: decided once, until the page is left. */
  let place: string | null | undefined;
  const asked = (): Asked => {
    try {
      return (JSON.parse(storage().getItem(KEY) ?? "null") ?? {}) as Asked;
    } catch {
      return {};
    }
  };
  const note = (more: Asked) => keep(storage, KEY, { ...asked(), ...more });
  return {
    /**
     * A chat is drawn. Only the first one in a page decides: later the bar
     * would push down what somebody reads.
     */
    drawn(chat: string, mayShow: () => boolean): void {
      if (place !== undefined) return;
      const { day, visits = 0, answered } = asked();
      const isBack = !!day && day !== today();
      const shows = isBack && !answered && visits < VISITS && mayShow();
      place = shows ? chat : null;
      if (!day) note({ day: today() });
      if (shows) note({ visits: visits + 1 });
    },
    showsIn: (chat: string): boolean => place === chat && !asked().answered,
    answered(): void {
      place = null;
      note({ answered: true });
    },
  };
}

export const installAsk = createInstallAsk(
  () => localStorage,
  () => new Date().toDateString(),
);

let asksToKeep = false;
/**
 * Asks the browser, once a page, not to clear away what it keeps for us when
 * space runs low. Firefox would ask the person, who couldn't know what for.
 */
export async function keepData(env: PushEnv): Promise<void> {
  if (asksToKeep) return;
  if (env.browser === "firefox" && env.system !== "ios") return;
  asksToKeep = true;
  try {
    if (!(await navigator.storage.persisted()))
      await navigator.storage.persist();
  } catch {
    // An old browser, or a page that may keep nothing.
  }
}
