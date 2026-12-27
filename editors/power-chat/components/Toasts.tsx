/** What just happened, or why it didn't, for a moment. */
import type { Toast } from "../lib/use-toasts.js";

export function Toasts({ toasts }: { toasts: readonly Toast[] }) {
  return (
    <div
      className="pointer-events-none absolute bottom-20 right-6 z-40 flex flex-col items-end gap-2"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pc-panel-in pointer-events-auto max-w-sm rounded-lg border px-4 py-2.5 text-[14px] shadow-xl ${
            t.good
              ? "border-white/15 bg-[var(--pc-raised)]"
              : "border-[var(--pc-danger)]/40 bg-[#2b1d2a]"
          }`}
        >
          {t.text}
        </div>
      ))}
    </div>
  );
}
