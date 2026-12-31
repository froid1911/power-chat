/**
 * GIFs from Giphy. Searches go through the Power Chat API, which keeps the
 * key and spends Giphy's few calls an hour carefully: a search starts after
 * a pause in typing, from two characters, and is remembered for the session.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Gif } from "../lib/api.js";
import { useBackInHand } from "../lib/back.js";
import { useChat } from "../lib/chat.js";
import { plainError } from "../lib/plain-error.js";
import { placePopover, type PickerAnchor } from "./EmojiPicker.js";

const WIDTH = 420;
const HEIGHT = 460;
const PAUSE_MS = 600;
const seen = new Map<string, Gif[]>();

export function GifPicker({
  anchor,
  onPick,
  onClose,
}: {
  anchor: PickerAnchor;
  onPick: (gif: Gif) => void;
  onClose: () => void;
}) {
  const { api, serverId } = useChat();
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");
  // Answers live in the session cache; this counter re-renders when one lands.
  const [, setLanded] = useState(0);
  const [failure, setFailure] = useState<{
    term: string;
    message: string;
  } | null>(null);
  const gifs = seen.get(term) ?? null;
  const error = failure?.term === term ? failure.message : null;
  const [pos, setPos] = useState(() =>
    placePopover(anchor, "right", WIDTH, HEIGHT),
  );
  const ref = useRef<HTMLDivElement>(null);
  useBackInHand(true, onClose);

  useLayoutEffect(() => {
    const update = () => setPos(placePopover(anchor, "right", WIDTH, HEIGHT));
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [anchor]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target)) return;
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

  // Wait for a pause, and for two characters, before asking.
  useEffect(() => {
    const words = query.trim().toLowerCase().replace(/\s+/g, " ");
    const next = words.length >= 2 ? words : "";
    const timer = setTimeout(() => setTerm(next), next === "" ? 0 : PAUSE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (seen.has(term)) return;
    let live = true;
    api
      .gifs(serverId, term)
      .then((found) => {
        seen.set(term, found);
        if (live) setLanded((n) => n + 1);
      })
      .catch((e: Error) => {
        if (live) setFailure({ term, message: plainError(e, "load the GIFs") });
      });
    return () => {
      live = false;
      // Asked for again, it gets another try.
      setFailure(null);
    };
  }, [api, serverId, term]);

  // Two columns, each GIF at its own height, filled shortest column first.
  const columns: Gif[][] = [[], []];
  const heights = [0, 0];
  for (const gif of gifs ?? []) {
    const col = heights[0] <= heights[1] ? 0 : 1;
    columns[col].push(gif);
    heights[col] += gif.height / gif.width;
  }

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Pick a GIF"
      className="pc-panel-in fixed z-50 flex flex-col overflow-hidden rounded-xl border border-[var(--pc-line)] bg-[var(--pc-side)] shadow-[0_16px_48px_rgba(0,0,0,0.45)]"
      style={pos}
    >
      <div className="border-b border-[var(--pc-line)] p-2.5">
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search Giphy"
          aria-label="Search Giphy"
          className="w-full rounded-md bg-[var(--pc-rail)] px-3 py-2 text-sm outline-none placeholder:text-[var(--pc-text-3)]"
        />
      </div>
      <div className="pc-scroll min-h-0 flex-1 overflow-y-auto p-2">
        <p className="px-1 pb-2 text-[12px] font-semibold text-[var(--pc-text-3)]">
          {term ? `GIFs for “${term}”` : "Trending"}
        </p>
        {error ? (
          <p className="px-2 py-8 text-center text-sm text-[var(--pc-text-2)]">
            {error}
          </p>
        ) : gifs === null ? (
          <div className="grid grid-cols-2 gap-1.5">
            {Array.from({ length: 8 }, (_, i) => (
              <div
                key={i}
                className="pc-shimmer h-28 rounded-md bg-[var(--pc-raised)]"
              />
            ))}
          </div>
        ) : gifs.length === 0 ? (
          <p className="px-2 py-8 text-center text-sm text-[var(--pc-text-2)]">
            No GIFs for “{term}”. Try other words.
          </p>
        ) : (
          <div className="flex gap-1.5">
            {columns.map((column, i) => (
              <div key={i} className="flex min-w-0 flex-1 flex-col gap-1.5">
                {column.map((gif) => (
                  <button
                    key={gif.id}
                    type="button"
                    title={gif.title}
                    aria-label={`Send ${gif.title}`}
                    onClick={() => onPick(gif)}
                    className="overflow-hidden rounded-md bg-[var(--pc-raised)] outline-none ring-[var(--pc-amber)] hover:ring-2 focus-visible:ring-2"
                    style={{ aspectRatio: `${gif.width} / ${gif.height}` }}
                  >
                    <img
                      src={gif.previewUrl}
                      alt=""
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="flex h-9 shrink-0 items-center justify-end border-t border-[var(--pc-line)] bg-[var(--pc-rail)] px-3 text-[11.5px] font-semibold text-[var(--pc-text-3)]">
        Powered by GIPHY
      </div>
    </div>
  );
}
