/** Under the box: what bots are doing here, and Stop for whoever may end it. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { BotWork } from "../lib/api.js";
import { useBackInHand } from "../lib/back.js";
import { doing, workLine, type Work } from "../lib/bot-work.js";

/** As large as a finger under one, and no taller than the line under a mouse. */
const STOP =
  "shrink-0 rounded-md bg-[var(--pc-raised)] px-2.5 text-[12.5px] leading-5 font-semibold text-[var(--pc-text)] transition hover:brightness-125 disabled:opacity-50 pointer-coarse:min-h-11! pointer-coarse:px-5! pointer-coarse:text-[14px]!";

export function BotWorkLine({
  works,
  nameOf,
  mayStop,
  onStop,
}: {
  works: Work;
  nameOf: (botId: string) => string;
  mayStop: (work: BotWork) => boolean;
  /** Resolves once the server was told, whatever it said. */
  onStop: (work: BotWork) => Promise<void>;
}) {
  const [stopping, setStopping] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState(false);
  const said = useRef<HTMLSpanElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  /** The list went, and the keyboard was in it. */
  const isLost = useRef(false);
  // Only here it is known whether what opened the list is still there.
  useLayoutEffect(() => {
    if (open || !isLost.current) return;
    isLost.current = false;
    (opener.current ?? said.current)?.focus({ preventScroll: true });
  });
  const line = workLine(works, nameOf);
  const stoppable = works.filter(mayStop);
  const stop = async (work: BotWork) => {
    setStopping((now) => new Set(now).add(work.runId));
    await onStop(work);
    setStopping((now) => {
      const next = new Set(now);
      next.delete(work.runId);
      return next;
    });
  };
  const button = (work: BotWork, label: string) => (
    <button
      type="button"
      className={STOP}
      disabled={stopping.has(work.runId)}
      aria-label={`Stop ${nameOf(work.botId)}`}
      onClick={({ currentTarget: at }) => {
        // Switched off, it loses the keyboard. That goes to no other Stop,
        // which a key held down would press too.
        if (document.activeElement === at)
          (at.closest<HTMLElement>("[role=dialog]") ?? said.current)?.focus({
            preventScroll: true,
          });
        void stop(work);
      }}
    >
      {stopping.has(work.runId) ? "Stopping…" : label}
    </button>
  );
  const [one] = stoppable;
  const several = stoppable.length > 1;
  // Else it would open by itself when a second one can be stopped again.
  if (open && !several) setOpen(false);
  return (
    <>
      {/* There before it says something, and not hidden: else that isn't read out. */}
      <span
        ref={said}
        role="status"
        tabIndex={-1}
        className="min-w-0 truncate font-semibold text-[var(--pc-text)] outline-none! empty:absolute!"
      >
        {line}
      </span>
      {one &&
        !several &&
        button(one, works.length > 1 ? `Stop ${nameOf(one.botId)}` : "Stop")}
      {several && (
        <span className="shrink-0">
          <button
            ref={opener}
            type="button"
            className={STOP}
            aria-expanded={open}
            aria-haspopup="dialog"
            onClick={() => setOpen(!open)}
          >
            Stop…
          </button>
          {open && (
            <Several
              onClose={() => setOpen(false)}
              onLost={() => (isLost.current = true)}
            >
              {stoppable.map((work) => (
                <li key={work.runId} className="flex items-center gap-3 py-1">
                  <span className="min-w-0 flex-1 truncate">
                    {nameOf(work.botId)} {doing(work)}
                  </span>
                  {button(work, "Stop")}
                </li>
              ))}
            </Several>
          )}
        </span>
      )}
    </>
  );
}

function Several({
  onClose,
  onLost,
  children,
}: {
  onClose: () => void;
  /** It goes, and the keyboard was in it or nowhere. */
  onLost: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  const lost = useRef(onLost);
  useEffect(() => {
    close.current = onClose;
    lost.current = onLost;
  });
  useLayoutEffect(() => {
    const list = ref.current;
    return () => {
      const { activeElement: at, body } = document;
      if (at === body || list?.contains(at)) lost.current();
    };
  }, []);
  useBackInHand(true, onClose);
  useEffect(() => {
    ref.current?.querySelector("button")?.focus();
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.parentElement?.contains(e.target as Node))
        close.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close.current();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, []);
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Stop a bot"
      tabIndex={-1}
      className="pc-panel-in outline-none! absolute bottom-full left-0 z-30 mb-2 w-[min(320px,calc(100vw-32px))] rounded-xl border border-[var(--pc-line)] bg-[var(--pc-side)] px-3 py-2 text-[13.5px] text-[var(--pc-text)] shadow-[0_16px_48px_rgba(0,0,0,0.45)]"
    >
      <ul>{children}</ul>
    </div>
  );
}
