/**
 * Says when this page runs an app that is out of date, and loads the new one.
 *
 * Connect fetches a package when its page loads, and not again. A page that
 * stays open, or an app on a phone's Home Screen that is only put away,
 * keeps the version it started with for days. The server meanwhile moves on:
 * the first calls rang for an app that had none, and showed there as a line
 * of text. Nothing told either side.
 *
 * So the page asks the server for its version, and compares. Older, it says
 * so, and reloads by itself as soon as that costs nobody anything: never in
 * a call, never while someone writes, has files to send or a dialog open, and
 * only when nobody looks at the page or it was just opened. And only once the
 * page's own address answers: without a connection, or while Connect restarts,
 * the browser would show its error page, and nothing would bring the chat back.
 * If the reload didn't bring the new app, the page says so instead, and tries
 * again a few times, much later: a registry may be a few minutes behind, and a
 * Connect that names the version of its packages stays where it is until
 * someone changes that.
 *
 * Like the card of a call that rings, the bar is plain DOM with its own
 * styles, outside every component: the page may show any other app.
 */
import { useEffect } from "react";
import type { ChatApi } from "./api.js";
import { APP_VERSION, isNewer } from "./app-version.js";
import { calls } from "./calls.js";
import { replies } from "./drafts.js";
import { talkStore, type TalkSource } from "./talks.js";
import { unsaved } from "./unsaved.js";
import { voice } from "./voice.js";

type Source = TalkSource & Pick<ChatApi, "call">;
type Keep = Pick<Storage, "getItem" | "setItem">;

export type UpdateState = {
  /** The server's version, while this page's is older; else null. */
  newer: string | null;
  /** A reload for it didn't help: this Connect still loads the old app. */
  stuck: boolean;
  /** Its button was pressed, and the page couldn't be loaded. */
  away: boolean;
};

type Deps = {
  now: () => number;
  /** This page's version. */
  version: string;
  /** The server's; null from one that can't say, or can't be reached. */
  ask: (source: Source) => Promise<string | null>;
  /** Something would be lost, or broken off, with the page. */
  busy: () => boolean;
  /** Nobody sees the page. */
  hidden: () => boolean;
  /** The page was opened or brought back just now, and not touched since. */
  fresh: () => boolean;
  storage: () => Keep | undefined;
  /** Whether the page would load now. */
  loads: () => Promise<boolean>;
  reload: () => void;
};

/**
 * For which versions a reload was tried, when last, and how often; for this
 * tab. All of them: a page that talks to two servers of different versions
 * would else forget the one with each reload for the other.
 */
const KEY = "power-chat:updated-for";
type Tried = Record<string, { at: number; tries: number }>;
/** Versions to remember. */
const KEPT = 20;
/** How long after a reload the page does no other by itself, whatever for. */
export const APART_MS = 5 * 60_000;
/** How long after a reload that didn't help the page tries another. */
export const RETRY_MS = 10 * 60_000;
/** How often it tries by itself for one version. */
export const TRIES = 3;
/** How often to look whether the page can be loaded again. */
export const LOOK_MS = 5_000;
/** How often to ask a server that says nothing of it by itself. */
export const ASK_MS = 15 * 60_000;

export function createUpdate(deps: Deps) {
  let state: UpdateState = { newer: null, stuck: false, away: false };
  const listeners = new Set<() => void>();
  const set = (change: Partial<UpdateState>) => {
    const next = { ...state, ...change };
    if (
      next.newer === state.newer &&
      next.stuck === state.stuck &&
      next.away === state.away
    )
      return;
    state = next;
    for (const listener of listeners) listener();
  };
  const tried = (): Tried => {
    try {
      return JSON.parse(deps.storage()?.getItem(KEY) ?? "{}") as Tried;
    } catch {
      return {};
    }
  };

  /** Whether a reload is due, and costs nobody anything. */
  const isTime = (): boolean => {
    const { newer } = state;
    if (!newer || deps.busy()) return false;
    const all = tried();
    const since = (at: number) => deps.now() - at;
    if (Object.values(all).some(({ at }) => since(at) < APART_MS)) return false;
    const before = all[newer];
    if (before && (before.tries >= TRIES || since(before.at) < RETRY_MS)) {
      return false;
    }
    // In front of someone only right as they open it.
    return deps.hidden() || deps.fresh();
  };

  let looking = false;
  /** Loads the page again if it is time to, and it would load. */
  const look = async (): Promise<void> => {
    if (looking || !isTime()) return;
    looking = true;
    const loads = await deps.loads().catch(() => false);
    looking = false;
    // Someone may have begun something meanwhile.
    if (loads && isTime()) reload();
  };

  const reload = (byHand = false): void => {
    const { newer } = state;
    if (!newer) return;
    try {
      const storage = deps.storage();
      if (!storage) throw new Error("No storage.");
      const { [newer]: before, ...others } = tried();
      const now = { at: deps.now(), tries: (before?.tries ?? 0) + 1 };
      const kept = Object.entries(others).slice(1 - KEPT);
      storage.setItem(
        KEY,
        JSON.stringify({ ...Object.fromEntries(kept), [newer]: now }),
      );
    } catch {
      // Without a memory there is no telling when to stop: only the button
      // does it then.
      if (!byHand) return;
    }
    deps.reload();
  };

  const check = async (source: Source): Promise<void> => {
    const theirs = await deps.ask(source).catch(() => null);
    if (!theirs) return;
    if (!isNewer(theirs, deps.version)) {
      set({ newer: null, stuck: false, away: false });
      return;
    }
    set({ newer: theirs, stuck: theirs in tried(), away: false });
    await look();
  };

  return {
    get: (): UpdateState => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    check,
    look,
    /** From the button: at once, whatever the page shows, if it would load. */
    async reload(): Promise<void> {
      const loads = await deps.loads().catch(() => false);
      set({ away: !loads });
      if (loads) reload(true);
    },
  };
}

/** A field with text in it, or a dialog or menu that is open. */
function writing(): boolean {
  if (typeof document === "undefined") return false;
  if (document.querySelector("[role=dialog], [role=menu], [aria-modal=true]")) {
    return true;
  }
  const fields = document.querySelectorAll<
    HTMLTextAreaElement | HTMLInputElement
  >("textarea, input:not([type]), input[type=text], input[type=search]");
  for (const field of fields) if (field.value.trim()) return true;
  const focused = document.activeElement as HTMLElement | null;
  return !!focused?.isContentEditable;
}

/** How long the page's own address may take to answer. */
const LOADS_WITHIN_MS = 8_000;

/** Whether this page would load now: asked of its server, not of a cache. */
async function pageLoads(): Promise<boolean> {
  if (navigator.onLine === false) return false;
  const answer = await fetch(location.href, {
    cache: "no-store",
    signal: AbortSignal.timeout(LOADS_WITHIN_MS),
  });
  // What stands in front of a Connect that restarts answers too.
  return answer.ok;
}

/** How long after it was opened a page may still start over by itself. */
const FRESH_MS = 10_000;
let touchedAt = -Infinity;
let shownAt = 0;
if (typeof document !== "undefined") {
  const touch = () => {
    touchedAt = performance.now();
  };
  for (const kind of ["pointerdown", "keydown"]) {
    document.addEventListener(kind, touch, { capture: true, passive: true });
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") shownAt = performance.now();
  });
}

export const update = createUpdate({
  now: () => Date.now(),
  version: APP_VERSION,
  ask: async (source) => {
    try {
      const data = await source.call<{ powerChatVersion: string }>(
        "{ powerChatVersion }",
      );
      return data.powerChatVersion;
    } catch {
      // A server from before it said so, or one that is away.
      return null;
    }
  },
  busy: () =>
    voice.get().phase !== "idle" ||
    calls.get().incoming.length > 0 ||
    unsaved.any() ||
    replies.any() ||
    writing(),
  hidden: () => typeof document !== "undefined" && document.hidden,
  fresh: () => touchedAt < shownAt && performance.now() - shownAt < FRESH_MS,
  storage: () => {
    try {
      return globalThis.sessionStorage;
    } catch {
      return undefined;
    }
  },
  loads: pageLoads,
  reload: () => location.reload(),
});

// ── the bar ───────────────────────────────────────────────────────────────

let bar: HTMLElement | null = null;
/** Put away by its owner, until the server has yet another version. */
let dismissed: string | null = null;

function button(label: string, css: string, onClick: () => void) {
  const made = document.createElement("button");
  made.type = "button";
  made.textContent = label;
  made.style.cssText = `flex:none;border:0;border-radius:999px;min-height:40px;padding:0 16px;font:600 14px system-ui,sans-serif;white-space:nowrap;cursor:pointer;${css}`;
  made.addEventListener("click", onClick);
  return made;
}

function render(): void {
  const { newer, stuck, away } = update.get();
  bar?.remove();
  bar = null;
  if (!newer || dismissed === newer) return;
  bar = document.createElement("div");
  bar.id = "power-chat-update";
  bar.setAttribute("role", "status");
  // Under the card of a call that rings, which is what counts then.
  bar.style.cssText =
    "position:fixed;z-index:2147483000;top:calc(12px + env(safe-area-inset-top));left:50%;transform:translateX(-50%);width:min(520px,calc(100vw - 24px));box-sizing:border-box;display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px 12px;padding:12px 12px 12px 16px;border-radius:18px;background:#1d1829;color:#f3eefc;border:1px solid rgb(255 255 255 / .1);box-shadow:0 12px 40px rgb(0 0 0 / .5);font:14px/1.45 system-ui,sans-serif";
  const text = document.createElement("div");
  // Wide enough that on a phone the buttons go under it, side by side.
  text.style.cssText = "flex:1 1 260px;min-width:0";
  const title = document.createElement("div");
  title.style.cssText = "font-weight:700";
  const more = document.createElement("div");
  more.style.cssText = "color:#b9afcd;font-size:13px";
  if (stuck) {
    title.textContent = "This Power Chat is out of date";
    more.textContent = `It is version ${APP_VERSION}; the server has ${newer}. Loading the page again didn't bring the new one. Right after an update that can take a few minutes; if it stays, whoever runs this Connect has to update it.`;
  } else {
    title.textContent = "A new version of Power Chat is here";
    more.textContent =
      "Until this page is loaded again, what is new may not work here, and a call may not ring.";
  }
  if (away) {
    more.textContent =
      "It can't be loaded right now: there is no connection, or Connect is starting again. Try once more in a moment.";
  }
  text.append(title, more);
  bar.append(text);
  bar.append(
    button(
      stuck ? "Try again" : "Reload",
      stuck
        ? "background:#352e47;color:#f3eefc"
        : "background:#3dd6c4;color:#06231f",
      () => void update.reload(),
    ),
  );
  const later = button(
    stuck ? "Close" : "Later",
    stuck
      ? "background:transparent;color:#b9afcd"
      : "background:#352e47;color:#f3eefc",
    () => {
      dismissed = newer;
      render();
    },
  );
  bar.append(later);
  document.body.append(bar);
}
update.subscribe(render);

/**
 * Keeps this page's app up to date with the server it talks to, until the
 * returned call. Asks at the start, whenever the live connection comes back,
 * which it does after the server was updated, when the page is looked at
 * again, and now and then.
 */
function keepUpToDate(source: Source): () => void {
  const ask = () => void update.check(source);
  ask();
  let connected = talkStore.connected(source);
  const unwatch = talkStore.watch(source, () => {
    const now = talkStore.connected(source);
    if (now && !connected) ask();
    connected = now;
  });
  const seen = () => {
    if (document.visibilityState === "visible") ask();
    else void update.look();
  };
  document.addEventListener("visibilitychange", seen);
  const asking = setInterval(ask, ASK_MS);
  const looking = setInterval(() => void update.look(), LOOK_MS);
  return () => {
    unwatch();
    document.removeEventListener("visibilitychange", seen);
    clearInterval(asking);
    clearInterval(looking);
  };
}

/** The same for as long as a part of the page shows; null for nobody. */
export function useUpToDate(source: Source | null): void {
  useEffect(() => (source ? keepUpToDate(source) : undefined), [source]);
}
