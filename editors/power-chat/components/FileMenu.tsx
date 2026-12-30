/** The menu behind … : what else can be done with a file. */
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { watchPage } from "../lib/keyboard.js";

export type Choice = {
  label: string;
  icon: ReactNode;
  /** `from` is the button that it was chosen with, or that opened the menu. */
  onSelect: (from: HTMLElement) => void;
};

const MARGIN = 8;

export function FileMenu({
  from,
  title,
  choices,
  onClose,
}: {
  /** The button it opens at. */
  from: HTMLElement;
  /** What it is about, where that stands nowhere else. */
  title?: { name: string; size: string };
  choices: Choice[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ top: 0, left: 0 });

  // Under the button with their right sides in line, or over it near the end of the window.
  const putIn = useCallback(() => {
    const { current: el } = ref;
    if (!el) return;
    const at = from.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = el;
    const below = at.bottom + 4 + height + MARGIN <= window.innerHeight;
    setPlace({
      left: Math.max(MARGIN, at.right - width),
      top: below ? at.bottom + 4 : Math.max(MARGIN, at.top - 4 - height),
    });
  }, [from]);
  useLayoutEffect(() => {
    putIn();
    ref.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus({
      preventScroll: true,
    });
    return () => from.focus({ preventScroll: true });
  }, [from, putIn]);
  useEffect(() => watchPage(ref, putIn, onClose), [putIn, onClose]);

  useEffect(() => {
    const outside = (e: Event) => {
      const target = e.target as Node;
      if (!ref.current?.contains(target) && !from.contains(target)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" && e.key !== "Tab") return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    const gone = new AbortController();
    const { signal } = gone;
    for (const type of ["mousedown", "touchstart"])
      document.addEventListener(type, outside, { signal });
    document.addEventListener("keydown", onKey, { signal, capture: true });
    return () => gone.abort();
  }, [from, onClose]);

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={title ? `${title.name}, ${title.size}` : "File actions"}
      onKeyDown={(e) => {
        const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const items = [
          ...e.currentTarget.querySelectorAll<HTMLElement>("[role=menuitem]"),
        ];
        const at = items.indexOf(document.activeElement as HTMLElement);
        items[(at + step + items.length) % items.length]?.focus();
      }}
      // The message has a menu of its own for this.
      onContextMenu={(e) => e.preventDefault()}
      className="pc-panel-in fixed z-[70] w-[216px] rounded-xl border border-[var(--pc-line)] bg-[var(--pc-side)] p-1.5 text-[var(--pc-text)] shadow-[0_16px_48px_rgba(0,0,0,0.45)]"
      style={place}
    >
      {title && (
        <p aria-hidden="true" className="px-2.5 pt-1.5 pb-2">
          <span className="line-clamp-2 text-[14px] font-semibold break-words">
            {title.name}
          </span>
          <span className="text-[12px] text-[var(--pc-text-3)]">
            {title.size}
          </span>
        </p>
      )}
      {choices.map(({ label, icon, onSelect }) => (
        <button
          key={label}
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            onSelect(from);
          }}
          className="flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-[14px] font-medium text-[var(--pc-text-2)] outline-none transition hover:bg-[var(--pc-amber)] hover:text-[var(--pc-amber-ink)] focus-visible:bg-[var(--pc-amber)] focus-visible:text-[var(--pc-amber-ink)] max-md:py-3!"
        >
          {label}
          <span className="opacity-80">{icon}</span>
        </button>
      ))}
    </div>
  );
}
