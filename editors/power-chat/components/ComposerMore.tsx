/**
 * While somebody writes on a phone, the buttons for files, GIFs and emoji give
 * their room to the words and wait behind this one. The field keeps the focus
 * all along: without it the phone's keyboard would close.
 */
import { type ReactNode, useEffect, useRef } from "react";
import { FileIcon, PlusCircleIcon, SmileIcon } from "./icons.js";

/** As a button of the field, and in the list here. */
export const GifBadge = () => (
  <span className="rounded-[5px] border-2 border-current px-1 text-[11px] leading-[15px] font-extrabold tracking-wide">
    GIF
  </span>
);

/** `at` is the button that opened the list, for what opens there next. */
type Choose = (at: HTMLElement) => void;

/** Taps here take nothing from the field, so its keyboard stays. */
const keepsFocus = {
  onMouseDown: (e: { preventDefault: () => void }) => e.preventDefault(),
};

export function ComposerMore({
  open,
  disabled,
  onOpen,
  onFiles,
  onGif,
  onEmoji,
}: {
  open: boolean;
  disabled: boolean;
  onOpen: (open: boolean) => void;
  /** Left out where the chat takes no files, or has no GIFs. */
  onFiles?: () => void;
  onGif?: Choose;
  onEmoji: Choose;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onOpen(false);
    };
    const gone = new AbortController();
    const { signal } = gone;
    for (const type of ["mousedown", "touchstart"])
      document.addEventListener(type, outside, { signal });
    document.addEventListener("keydown", onKey, { signal, capture: true });
    return () => gone.abort();
  }, [open, onOpen]);

  const pick = (choose: Choose) => {
    onOpen(false);
    if (button.current) choose(button.current);
  };

  return (
    <div ref={ref} className="flex">
      <button
        ref={button}
        type="button"
        data-more=""
        aria-label="Files, GIFs and emoji"
        title="Files, GIFs and emoji"
        aria-expanded={open}
        disabled={disabled}
        {...keepsFocus}
        onClick={() => onOpen(!open)}
        className={`relative rounded-md p-1 transition after:absolute after:-inset-1.5 ${open ? "rotate-45 text-[var(--pc-text)]" : "text-[var(--pc-text-2)]"}`}
      >
        <PlusCircleIcon size={22} />
      </button>
      {open && (
        <div
          role="group"
          aria-label="Files, GIFs and emoji"
          {...keepsFocus}
          className="pc-panel-in absolute bottom-full left-0 z-20 mb-2 w-[200px] rounded-xl border border-[var(--pc-line)] bg-[var(--pc-side)] p-1.5 shadow-[0_16px_48px_rgba(0,0,0,0.45)]"
        >
          {onFiles && (
            <Choice label="Files" onChoose={() => pick(onFiles)}>
              <FileIcon size={20} />
            </Choice>
          )}
          {onGif && (
            <Choice label="GIF" onChoose={() => pick(onGif)}>
              <GifBadge />
            </Choice>
          )}
          <Choice label="Emoji" onChoose={() => pick(onEmoji)}>
            <SmileIcon size={20} />
          </Choice>
        </div>
      )}
    </div>
  );
}

function Choice({
  label,
  onChoose,
  children,
}: {
  label: string;
  onChoose: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onChoose}
      className="flex min-h-11 w-full items-center gap-3 rounded-md px-2.5 text-left text-[15px] font-medium text-[var(--pc-text)] transition active:bg-[var(--pc-hover)]"
    >
      <span
        aria-hidden="true"
        className="flex w-8 justify-center text-[var(--pc-text-2)]"
      >
        {children}
      </span>
      {label}
    </button>
  );
}
