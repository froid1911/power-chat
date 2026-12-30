/**
 * A file, and a web page most of all, can be so heavy that the tab, or on a
 * phone the whole app, dies of it. Shown by itself again as soon as the chat
 * is back, it would keep everyone out of that channel. So one that was being
 * read or drawn when the app ended waits until someone asks for it, and a page
 * shows its code first.
 */
const KEY = "power-chat:pages";
/** After so long without an end, a file counts as drawn. */
const DRAWN_MS = 4000;
const MOST_KEPT = 50;

type Kept = { drawing: string[]; died: string[] };

const isList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((v) => typeof v === "string");

export function pageGuard(storage: () => Storage) {
  const load = (): Kept => {
    try {
      const { drawing, died } = JSON.parse(
        storage().getItem(KEY) ?? "{}",
      ) as Partial<Kept>;
      return {
        drawing: isList(drawing) ? drawing : [],
        died: isList(died) ? died : [],
      };
    } catch {
      return { drawing: [], died: [] };
    }
  };
  const save = (kept: Kept) => {
    try {
      if (kept.drawing.length + kept.died.length === 0)
        storage().removeItem(KEY);
      else storage().setItem(KEY, JSON.stringify(kept));
    } catch {
      // Without a storage, every page is drawn.
    }
  };
  const before = load();
  const died = new Set([...before.died, ...before.drawing].slice(-MOST_KEPT));
  if (before.drawing.length > 0) save({ drawing: [], died: [...died] });
  /** What this tab draws just now. Others share the storage. */
  let mine: string[] = [];
  const listeners = new Set<() => void>();
  const finish = (pages: string[]) => {
    const { drawing, died: known } = load();
    for (const page of pages) {
      const at = drawing.indexOf(page);
      if (at !== -1) drawing.splice(at, 1);
    }
    // A tab that opened meanwhile took them for what the app died of.
    const isWrong = (page: string) => pages.includes(page) && !died.has(page);
    save({ drawing, died: known.filter((page) => !isWrong(page)) });
  };
  return {
    diedOf: (page: string): boolean => died.has(page),
    /** From here on until it has lasted `ms`, or what it gives back is called. */
    drawing: (page: string, ms = DRAWN_MS): (() => void) => {
      const kept = load();
      save({ ...kept, drawing: [...kept.drawing, page] });
      mine.push(page);
      let over = false;
      const end = () => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        if (!mine.includes(page)) return;
        mine.splice(mine.indexOf(page), 1);
        finish([page]);
      };
      const timer = setTimeout(() => {
        // It went well this time.
        died.delete(page);
        end();
      }, ms);
      return end;
    },
    /** The app ends in order. */
    leave: () => {
      finish(mine);
      mine = [];
    },
    /**
     * The storage was changed by another tab. Only a tab that lives takes a
     * file out of it, so the app didn't die of that one.
     */
    heard: (key: string | null) => {
      if (key !== KEY) return;
      const kept = load();
      const still = new Set([...kept.drawing, ...kept.died]);
      const wrong = before.drawing.filter((p) => died.has(p) && !still.has(p));
      for (const page of wrong) died.delete(page);
      if (wrong.length > 0) for (const listener of [...listeners]) listener();
    },
    /** Tells when it was wrong about a file. */
    onWrong: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** Of these, what isn't closed goes on in the next paragraph, and the browser writes it there again. */
const GOES_ON = new Set(
  "a b big code em font i nobr s small strike strong tt u".split(" "),
);
/** More of them take a browser seconds, and the chat with it. */
const MOST_AGAIN = 200_000;

/**
 * Whether a browser would only read this page for minutes: 400 letters' styles
 * that nobody closes, before 12,000 paragraphs, are 5 million elements.
 */
export function isSlowToRead(html: string): boolean {
  let open = 0;
  let again = 0;
  for (const [, end, name] of html.matchAll(/<(\/?)([a-z][a-z0-9]*)/gi)) {
    if (GOES_ON.has(name.toLowerCase()))
      open = Math.max(0, open + (end ? -1 : 1));
    else if (!end) again += open;
    if (again > MOST_AGAIN) return true;
  }
  return false;
}

/** A short name for a page that has none, by what is written in it. */
export function shortName(text: string): string {
  let sum = 5381;
  for (let i = 0; i < text.length; i++)
    sum = ((sum << 5) + sum + text.charCodeAt(i)) >>> 0;
  return `${text.length.toString(36)}-${sum.toString(36)}`;
}
