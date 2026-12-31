/**
 * "Back" closes what is open over the chat instead of leaving the chat:
 * Android's button and gesture, the swipe from an iPhone's edge, and the
 * browser's arrow. For each thing that opens, the history gets an entry with
 * the same address, which says how many are open there. Closed another way,
 * the entry goes too, so nobody presses back for nothing.
 *
 * The browsers' own way for this, CloseWatcher, is missing on iPhones, which
 * would need the entries all the same.
 */
import { type RouterHistory, useRouter } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef } from "react";
import { isHandheld } from "./active.js";
import { useNarrow } from "./narrow.js";

/** In an entry's state: how many things are open over the page there. */
const OPEN = "powerChatOpen";
/** None of this leaves the page, so nobody has to be asked about it. */
const UNASKED = { ignoreBlocker: true };
/** How long a step in the history may take. A browser asked too often drops one. */
const PATIENCE_MS = 1500;

type Entries = Pick<
  RouterHistory,
  "location" | "push" | "replace" | "go" | "flush" | "subscribe"
>;

export function createBack(history: Entries, patience = PATIENCE_MS) {
  /** Closes what is open, the last one on top. */
  const open: Array<() => void> = [];
  /** Our own step is on its way, by so many entries: the browser takes a moment. */
  let leaving: { by: number; timer: ReturnType<typeof setTimeout> } | null =
    null;
  /** Someone went elsewhere before that step was taken, which it then undoes. */
  let diverted = false;
  /** What waits for that step. */
  let next: (() => void) | null = null;
  /** What this writes itself tells it nothing. */
  let writing = false;

  /** Which entry this is, and how many things are open over the page there. */
  const placeNow = () => {
    const { state } = history.location;
    const level =
      OPEN in state && typeof state[OPEN] === "number" ? state[OPEN] : 0;
    return { index: state.__TSR_index, level };
  };
  let here = placeNow();
  /** The last entry known to be there. */
  let last = here.index;
  /**
   * An address someone wrote while something was open. It went into the entry
   * of what is open; the ones below get it when one comes by.
   */
  let under: { href: string; state: object; base: number } | null = null;

  const write = (
    how: "push" | "replace",
    level: number,
    { href, state }: { href: string; state: object } = history.location,
  ) => {
    writing = true;
    // The router writes an entry a moment later, and two of them as one. So
    // the last one is written first: a step back would leave the page.
    history.flush();
    history[how](href, { ...state, [OPEN]: level }, UNASKED);
    writing = false;
    here = placeNow();
    if (how === "push") last = here.index;
  };
  // An entry that is spare already, as after a step the browser dropped, is
  // taken instead of another one.
  const addEntry = () =>
    write(here.level >= open.length ? "replace" : "push", open.length);
  const step = (by: number) => {
    history.flush();
    const timer = setTimeout(() => {
      // It never came. Whatever is spare now goes with the next step.
      if (by > 0) last = here.index;
      leaving = null;
      diverted = false;
      settle();
    }, patience);
    leaving = { by, timer };
    history.go(by, UNASKED);
  };
  /**
   * Leaves entries of what is closed, also of what a reload has closed.
   * `onward` after a step forward: there it leads on to what came after.
   */
  const dropEntries = (onward = false) => {
    const spare = here.level - open.length;
    if (leaving || spare <= 0) return;
    step(onward && here.index < last ? 1 : -spare);
  };
  const settle = () => {
    if (here.level < open.length) addEntry();
    if (leaving) return;
    const then = next;
    next = null;
    then?.();
  };

  history.subscribe(({ action }) => {
    if (writing) return;
    const from = here;
    here = placeNow();
    last = action.type === "PUSH" ? here.index : Math.max(last, here.index);
    const ours = leaving !== null && action.type === "GO";
    if (ours && leaving) {
      const { by, timer } = leaving;
      clearTimeout(timer);
      leaving = null;
      if (diverted) {
        // The step was counted from where they went: back there.
        diverted = false;
        step(-by);
        return;
      }
    }
    if (action.type === "REPLACE") {
      // The page's address was rewritten. What is open stays open, and keeps
      // its entry, which the address was written into.
      if (from.level > 0) {
        const { href, state } = history.location;
        under = { href, state, base: here.index - from.level };
        write("replace", from.level);
      }
    } else if (!ours) {
      if (leaving && action.type === "PUSH") diverted = true;
      // Someone went back, or somewhere else.
      while (open.length > here.level) open.pop()?.();
    }
    if (under && here.index - here.level === under.base) {
      if (history.location.href !== under.href)
        write("replace", here.level, under);
      if (here.level === 0) under = null;
    } else if (under && here.index < under.base) under = null;
    dropEntries(
      action.type === "FORWARD" || (action.type === "GO" && action.index > 0),
    );
    settle();
  });
  dropEntries();

  return {
    /** Back calls `close` from now on, until the returned call. */
    cover(close: () => void): () => void {
      open.push(close);
      if (!leaving) addEntry();
      return () => {
        const at = open.lastIndexOf(close);
        if (at === -1) return;
        open.splice(at, 1);
        dropEntries();
      };
    },
    /**
     * Closes everything, and calls `then` once its entries are gone: whoever
     * replaced one of them would leave the entry below it in the way back.
     */
    clear(then: () => void) {
      while (open.length > 0) open.pop()?.();
      dropEntries();
      if (leaving) next = then;
      else then();
    },
  };
}

const known = new WeakMap<Entries, ReturnType<typeof createBack>>();

/** One for the page, whoever opens something. */
export function backOf(history: Entries) {
  let back = known.get(history);
  if (!back) known.set(history, (back = createBack(history)));
  return back;
}

/**
 * While `open`, "back" calls `onClose` instead of leaving the page. With a new
 * `turn` it counts again for what was closed and opened anew meanwhile.
 */
export function useBack(open: boolean, onClose: () => void, turn = 0): void {
  const { history } = useRouter();
  const close = useRef(onClose);
  useLayoutEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const back = backOf(history);
    return open ? back.cover(() => close.current()) : undefined;
  }, [history, open, turn]);
}

/**
 * The same for a small menu or picker, where one holds the device in the
 * hand. On a computer such a thing closes at a click anywhere else, which may
 * well lead somewhere: a step back for it then would undo that.
 */
export function useBackInHand(open: boolean, onClose: () => void): void {
  const narrow = useNarrow();
  useBack(open && (narrow || isHandheld()), onClose);
}
