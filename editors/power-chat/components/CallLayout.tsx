/** How the pictures of a call are arranged: the choice, and what opens it. */
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
} from "react";
import { useBackInHand } from "../lib/back.js";
import {
  type Layout,
  layoutAfter,
  LAYOUTS,
  limitsTiles,
  tileCounts,
} from "../lib/call-layout.js";
import { useVoiceOptions, voiceOptions } from "../lib/voice-options.js";
import { Field, Switch } from "./ui.js";

/** A tile in a drawing. */
const Box = (at: { x: number; y: number; width: number; height: number }) => (
  <rect rx={2} {...at} />
);

const DRAWINGS: Record<Layout, ReactNode> = {
  auto: (
    <>
      <Box x={3} y={3} width={24} height={14} />
      <Box x={29} y={3} width={24} height={14} />
      <Box x={16} y={19} width={24} height={14} />
    </>
  ),
  tiled: (
    <>
      {[3, 21, 39].map((x) =>
        [6, 19].map((y) => (
          <Box key={`${x}/${y}`} x={x} y={y} width={16} height={11} />
        )),
      )}
    </>
  ),
  spotlight: <Box x={3} y={3} width={50} height={30} />,
  sidebar: (
    <>
      <Box x={3} y={3} width={36} height={30} />
      {[3, 13.5, 24].map((y) => (
        <Box key={y} x={41} y={y} width={12} height={9} />
      ))}
    </>
  ),
};

/** The same in the call and in its settings. */
export function LayoutChoice({
  onChoose,
}: {
  /** Also called for the layout that is on already. */
  onChoose?: () => void;
}) {
  const { layout, tiles, hideEmpty } = useVoiceOptions();
  const counts = tileCounts(voiceOptions.phone);
  const isLimited = limitsTiles(layout);
  const id = useId();
  const choose = (next: Layout) => {
    voiceOptions.set({ layout: next });
    onChoose?.();
  };
  return (
    <>
      <div
        role="radiogroup"
        aria-label="Layout"
        className="mb-4 grid grid-cols-2 gap-2"
      >
        {LAYOUTS.map((one) => {
          const isChosen = one.id === layout;
          return (
            <button
              key={one.id}
              type="button"
              role="radio"
              data-layout={one.id}
              aria-checked={isChosen}
              aria-label={one.name}
              aria-describedby={`${id}-${one.id}`}
              tabIndex={isChosen ? 0 : -1}
              onClick={() => choose(one.id)}
              onKeyDown={(e) => {
                const next = layoutAfter(one.id, e.key);
                if (!next) return;
                e.preventDefault();
                choose(next);
                e.currentTarget.parentElement
                  ?.querySelector<HTMLElement>(`[data-layout="${next}"]`)
                  ?.focus();
              }}
              className={`flex min-w-0 flex-col items-start rounded-lg border-2 bg-[var(--pc-side)] p-2.5 text-left ${isChosen ? "border-[var(--pc-amber)]" : "border-transparent"}`}
            >
              <svg
                viewBox="0 0 56 36"
                width={56}
                height={36}
                fill="currentColor"
                aria-hidden="true"
                className={`mb-1.5 ${isChosen ? "text-[var(--pc-amber)]" : "text-[var(--pc-text-3)]"}`}
              >
                {DRAWINGS[one.id]}
              </svg>
              <span className="text-[14px] font-semibold text-[var(--pc-text)]">
                {one.name}
              </span>
              <span
                id={`${id}-${one.id}`}
                className="text-[12.5px] leading-4 text-[var(--pc-text-2)]"
              >
                {one.line}
              </span>
            </button>
          );
        })}
      </div>
      {/* The other two show as many as there is room for. */}
      <div className={isLimited ? undefined : "opacity-50"}>
        <Field label={`Tiles at most · ${tiles}`}>
          <input
            type="range"
            min={0}
            max={counts.length - 1}
            value={counts.indexOf(tiles)}
            disabled={!isLimited}
            aria-valuetext={`${tiles}`}
            className="w-full accent-[var(--pc-amber)]"
            onChange={(e) =>
              voiceOptions.set({ tiles: counts[e.target.valueAsNumber] })
            }
          />
        </Field>
      </div>
      <div className="flex min-h-8 items-center justify-between gap-4 text-sm">
        <span>Hide people without video</span>
        <Switch
          label="Hide people without video"
          checked={hideEmpty}
          onChange={(on) => voiceOptions.set({ hideEmpty: on })}
        />
      </div>
    </>
  );
}

/** The choice above the buttons of a call. */
export function LayoutMenu({
  button,
  onChoose,
  onClose,
}: {
  /** Around what opened it, and closes it itself. */
  button: RefObject<HTMLElement | null>;
  onChoose: () => void;
  onClose: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  // Going back closes this, never the call it belongs to.
  useBackInHand(true, onClose);
  useLayoutEffect(() => {
    const box = menu.current;
    const opener = button.current?.querySelector("button");
    box?.querySelector<HTMLElement>("[aria-checked=true]")?.focus();
    return () => {
      const { activeElement } = document;
      if (activeElement === document.body || box?.contains(activeElement))
        opener?.focus({ preventScroll: true });
    };
  }, [button]);
  useEffect(() => {
    const onDown = (e: Event) => {
      const target = e.target as Node;
      if (menu.current?.contains(target) || button.current?.contains(target))
        return;
      onClose();
      // The press itself takes the focus away once more, where it leads to
      // nothing that could have it.
      setTimeout(() => {
        if (document.activeElement === document.body)
          button.current?.querySelector("button")?.focus();
      });
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    const gone = new AbortController();
    const { signal } = gone;
    document.addEventListener("pointerdown", onDown, { signal });
    document.addEventListener("keydown", onKey, { signal, capture: true });
    return () => gone.abort();
  }, [button, onClose]);
  return (
    <div
      ref={menu}
      role="dialog"
      aria-label="Layout"
      className="pc-scroll absolute bottom-full left-1/2 z-20 mb-3 max-h-[60dvh] w-80 max-w-[calc(100vw-24px)] -translate-x-1/2 overflow-y-auto rounded-2xl bg-[var(--pc-raised)] p-4 text-left shadow-2xl"
    >
      <LayoutChoice onChoose={onChoose} />
    </div>
  );
}
