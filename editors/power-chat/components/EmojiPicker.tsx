import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useBackInHand } from "../lib/back.js";
import { loadAgain } from "../lib/load-part.js";
import type { EmojiGroup } from "./emoji-data.js";

/** The reactions offered before someone has used any. */
const QUICK_REACTIONS = ["🔥", "👍", "😂", "🚀"];

// ── recently used, shared by every picker and message toolbar ─────────────

const RECENT_KEY = "power-chat:recent-emoji";
const RECENT_MAX = 24;
const listeners = new Set<() => void>();

const storage = (): Storage | undefined =>
  typeof localStorage === "undefined" ? undefined : localStorage;

// After `storage`, which it reads right away.
let recent: string[] = loadRecent();

function loadRecent(): string[] {
  try {
    const stored: unknown = JSON.parse(storage()?.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(stored)
      ? stored
          .filter((e): e is string => typeof e === "string")
          .slice(0, RECENT_MAX)
      : [];
  } catch {
    return [];
  }
}

/** Moves an emoji to the front of the recently used list. */
export function rememberEmoji(emoji: string): void {
  recent = [emoji, ...recent.filter((e) => e !== emoji)].slice(0, RECENT_MAX);
  try {
    storage()?.setItem(RECENT_KEY, JSON.stringify(recent));
  } catch {
    // Private mode: remember for this session only.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function useRecentEmoji(): string[] {
  return useSyncExternalStore(
    subscribe,
    () => recent,
    () => recent,
  );
}

/** The one-click reactions: the ones you use most, then the defaults. */
export function useQuickReactions(count = 4): string[] {
  const used = useRecentEmoji();
  return useMemo(
    () => [...new Set([...used, ...QUICK_REACTIONS])].slice(0, count),
    [used, count],
  );
}

// ── the picker ─────────────────────────────────────────────────────────────

/** Every emoji, which is a lot to load: it comes with the first picker. */
type Emoji = { groups: EmojiGroup[]; names: Map<string, string> };
const NONE_YET: Emoji = { groups: [], names: new Map() };
let all: Emoji | null = null;
let loading: Promise<Emoji> | null = null;

export const loadEmoji = (): Promise<Emoji> =>
  (loading ??= loadAgain(() => import("./emoji-data.js")).then(
    ({ EMOJI_GROUPS: groups }) =>
      (all = {
        groups,
        names: new Map(
          groups.flatMap(({ emojis }) =>
            emojis.map(([emoji, words]) => [emoji, words.split(" ")[0]]),
          ),
        ),
      }),
    (error: unknown) => {
      // The next picker tries again.
      loading = null;
      throw error;
    },
  ));

function useEmoji() {
  const [state, setState] = useState<"loading" | "there" | "failed">(
    all ? "there" : "loading",
  );
  useEffect(() => {
    if (all) return;
    let gone = false;
    loadEmoji().then(
      () => !gone && setState("there"),
      () => !gone && setState("failed"),
    );
    return () => {
      gone = true;
    };
  }, []);
  return { ...(all ?? NONE_YET), state: all ? "there" : state };
}

/** Where a picker opens: beside an element, or at a point such as a long-press. */
export type PickerAnchor = HTMLElement | { x: number; y: number };

const WIDTH = 372;
const HEIGHT = 404;
const GAP = 8;

/** Where a popover goes: below its anchor if it fits, else above, inside the window. It is smaller where the window is. */
export function placePopover(
  anchor: PickerAnchor,
  align: "left" | "right",
  mostWide: number,
  mostHigh: number,
) {
  const width = Math.min(mostWide, window.innerWidth - 2 * GAP);
  const height = Math.min(mostHigh, window.innerHeight - 2 * GAP);
  const rect =
    anchor instanceof HTMLElement
      ? anchor.getBoundingClientRect()
      : new DOMRect(anchor.x, anchor.y, 0, 0);
  const below = window.innerHeight - rect.bottom - GAP;
  const top =
    below >= height
      ? rect.bottom + GAP
      : rect.top - GAP >= height
        ? // What it belongs to may be under a keyboard that just came.
          Math.min(rect.top, window.innerHeight) - GAP - height
        : Math.max(GAP, window.innerHeight - height - GAP);
  const left = align === "right" ? rect.right - width : rect.left;
  return {
    top,
    left: Math.min(Math.max(GAP, left), window.innerWidth - width - GAP),
    width,
    height,
  };
}

const place = (anchor: PickerAnchor, align: "left" | "right") =>
  placePopover(anchor, align, WIDTH, HEIGHT);

function matches(words: string, query: string[]): boolean {
  const list = words.split(/[ _]/);
  return query.every((q) => list.some((w) => w.startsWith(q)));
}

export function EmojiPicker({
  anchor,
  onPick,
  onClose,
  align = "left",
}: {
  anchor: PickerAnchor;
  onPick: (emoji: string) => void;
  onClose: () => void;
  align?: "left" | "right";
}) {
  const [query, setQuery] = useState("");
  const [hover, setHover] = useState<string | null>(null);
  const [active, setActive] = useState("recent");
  const [pos, setPos] = useState(() => place(anchor, align));
  const ref = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const used = useRecentEmoji();
  const { groups, names, state } = useEmoji();
  useBackInHand(true, onClose);

  useLayoutEffect(() => {
    const update = () => setPos(place(anchor, align));
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [anchor, align]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target)) return;
      // The button that opened the picker toggles it itself.
      if (anchor instanceof HTMLElement && anchor.contains(target)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [anchor, onClose]);

  const results = useMemo(() => {
    // Also as the line at the bottom writes a name, such as :red_heart:
    const terms = query
      .toLowerCase()
      .split(/[\s_:]+/)
      .filter(Boolean);
    if (terms.length === 0) return null;
    const found: string[] = [];
    for (const group of groups) {
      for (const [emoji, words] of group.emojis) {
        if (matches(words, terms)) found.push(emoji);
      }
    }
    return found;
  }, [query, groups]);

  const sections = [
    ...(used.length > 0
      ? [{ id: "recent", label: "Recently used", emojis: used }]
      : []),
    ...groups.map((g) => ({
      id: g.id,
      label: g.label,
      emojis: g.emojis.map(([emoji]) => emoji),
    })),
  ];

  const pick = (emoji: string) => {
    rememberEmoji(emoji);
    onPick(emoji);
  };

  const jumpTo = (id: string) => {
    setQuery("");
    setActive(id);
    requestAnimationFrame(() => {
      const grid = gridRef.current;
      const section = grid?.querySelector<HTMLElement>(
        `[data-section="${id}"]`,
      );
      if (grid && section) grid.scrollTop = section.offsetTop;
    });
  };

  const onScroll = () => {
    const grid = gridRef.current;
    if (!grid || results) return;
    let current = sections[0]?.id ?? "recent";
    for (const el of grid.querySelectorAll<HTMLElement>("[data-section]")) {
      if (el.offsetTop <= grid.scrollTop + 4) {
        current = el.dataset.section ?? current;
      }
    }
    setActive(current);
  };

  const cell = (emoji: string, key: string) => (
    <button
      key={key}
      type="button"
      aria-label={names.get(emoji)?.replace(/_/g, " ") ?? emoji}
      onClick={() => pick(emoji)}
      onMouseEnter={() => setHover(emoji)}
      onFocus={() => setHover(emoji)}
      className="flex h-[34px] w-[34px] items-center justify-center rounded-md text-[22px] leading-none transition-transform hover:scale-110 hover:bg-[var(--pc-hover)] focus-visible:bg-[var(--pc-hover)]"
    >
      {emoji}
    </button>
  );

  const shown = hover ?? results?.[0] ?? null;

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Pick an emoji"
      className="pc-panel-in fixed z-50 flex flex-col overflow-hidden rounded-xl border border-[var(--pc-line)] bg-[var(--pc-side)] shadow-[0_16px_48px_rgba(0,0,0,0.45)]"
      style={pos}
    >
      <div className="border-b border-[var(--pc-line)] p-2.5">
        <input
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setHover(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && results?.[0]) {
              e.preventDefault();
              pick(results[0]);
            }
          }}
          placeholder="Find an emoji"
          aria-label="Find an emoji"
          className="w-full rounded-md bg-[var(--pc-rail)] px-3 py-2 text-sm outline-none placeholder:text-[var(--pc-text-3)]"
        />
      </div>
      <div className="flex min-h-0 flex-1">
        <nav
          aria-label="Emoji categories"
          className="flex w-11 shrink-0 flex-col items-center gap-0.5 overflow-y-auto border-r border-[var(--pc-line)] py-1.5"
        >
          {sections.map((s) => (
            <button
              key={s.id}
              type="button"
              title={s.label}
              aria-label={s.label}
              aria-current={!results && active === s.id}
              onClick={() => jumpTo(s.id)}
              className={`flex h-8 w-8 items-center justify-center rounded-md text-[17px] transition ${
                !results && active === s.id
                  ? "bg-[var(--pc-hover)] grayscale-0"
                  : "opacity-70 grayscale hover:opacity-100! hover:grayscale-0!"
              }`}
            >
              {s.id === "recent" ? "🕘" : s.emojis[0]}
            </button>
          ))}
        </nav>
        <div
          ref={gridRef}
          onScroll={onScroll}
          onMouseLeave={() => setHover(null)}
          onBlur={() => setHover(null)}
          className="pc-scroll relative min-w-0 flex-1 overflow-y-auto px-1.5 pb-2"
        >
          {results && state === "there" ? (
            results.length > 0 ? (
              <>
                <p className="sticky top-0 bg-[var(--pc-side)] px-1 pb-1 pt-2 text-[12px] font-semibold text-[var(--pc-text-3)]">
                  {results.length === 1
                    ? "1 match"
                    : `${results.length} matches`}
                </p>
                <div className="grid grid-cols-9">
                  {results.map((emoji) => cell(emoji, emoji))}
                </div>
              </>
            ) : (
              <p className="px-2 py-6 text-center text-sm text-[var(--pc-text-3)]">
                No emoji matches “{query.trim()}”.
              </p>
            )
          ) : (
            <>
              {!results &&
                sections.map((s) => (
                  <section key={s.id} data-section={s.id}>
                    <p className="sticky top-0 z-[1] bg-[var(--pc-side)] px-1 pb-1 pt-2 text-[12px] font-semibold text-[var(--pc-text-3)]">
                      {s.label}
                    </p>
                    <div className="grid grid-cols-9">
                      {s.emojis.map((emoji) => cell(emoji, `${s.id}-${emoji}`))}
                    </div>
                  </section>
                ))}
              {state !== "there" && (
                <p className="px-2 py-6 text-center text-sm text-[var(--pc-text-3)]">
                  {state === "failed"
                    ? "The emoji couldn’t be loaded. Look at your connection, and open this again."
                    : "Loading…"}
                </p>
              )}
            </>
          )}
        </div>
      </div>
      <div className="flex h-11 shrink-0 items-center gap-2.5 border-t border-[var(--pc-line)] bg-[var(--pc-rail)] px-3">
        {shown ? (
          <>
            <span className="text-[24px] leading-none">{shown}</span>
            <span className="truncate text-[13.5px] font-medium text-[var(--pc-text-2)]">
              :{names.get(shown) ?? "emoji"}:
            </span>
          </>
        ) : (
          <span className="text-[13px] text-[var(--pc-text-3)]">
            Pick an emoji, or type to find one
          </span>
        )}
      </div>
    </div>
  );
}
