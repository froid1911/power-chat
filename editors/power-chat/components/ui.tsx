/** Small building blocks shared by the Power Chat components. */
import { useEffect, useRef, useState } from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { initials } from "../lib/format.js";
import { usePicture } from "../lib/profiles.js";
import { CloseIcon } from "./icons.js";

export function Avatar({
  name,
  color,
  size = 40,
  status,
  className = "",
  speaking = false,
  userId,
  picture,
}: {
  name: string;
  /** Whose it is, to show their picture. */
  userId?: string;
  /** Their picture in another place than the chat that is open. */
  picture?: { place: string; version: string | null };
  color?: string | null;
  size?: number;
  status?: "online" | "offline" | null;
  className?: string;
  speaking?: boolean;
}) {
  // Anyone may write a color into a document: nothing else gets into the style.
  const bg = /^#[\da-f]{3,8}$/i.test(color ?? "") ? color : "#7a7290";
  const url = usePicture(userId, picture);
  const [broken, setBroken] = useState<string | null>(null);
  return (
    <span
      className={`relative inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold ${speaking ? "pc-speaking" : ""} ${className}`}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, Math.round(size * 0.36)),
        background: `radial-gradient(120% 120% at 30% 20%, ${bg} 0%, color-mix(in oklab, ${bg} 55%, #1a1625) 100%)`,
        color: "#1a1625",
      }}
      aria-hidden="true"
    >
      {url && url !== broken ? (
        <img
          src={url}
          alt=""
          draggable={false}
          className="absolute inset-0 h-full! w-full! max-w-none! rounded-full object-cover"
          onError={() => setBroken(url)}
        />
      ) : (
        initials(name)
      )}
      {status && (
        <span
          className="absolute rounded-full border-[3px]"
          style={{
            width: Math.max(10, size * 0.32),
            height: Math.max(10, size * 0.32),
            right: -2,
            bottom: -2,
            borderColor: "var(--pc-side)",
            background: status === "online" ? "var(--pc-teal)" : "#5d5573",
          }}
        />
      )}
    </span>
  );
}

export function IconButton({
  label,
  active = false,
  children,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`inline-flex items-center justify-center rounded-md p-1.5 transition-colors ${
        active
          ? "text-[var(--pc-text)]"
          : "text-[var(--pc-text-2)] hover:text-[var(--pc-text)]"
      } hover:bg-[var(--pc-hover)] disabled:opacity-40 ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function PrimaryButton({
  children,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={`rounded-lg bg-[var(--pc-amber)] px-4 py-2 text-sm font-semibold text-[var(--pc-amber-ink)] transition hover:brightness-110 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function DangerButton({
  children,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={`rounded-lg bg-[var(--pc-danger)] px-4 py-2 text-sm font-semibold text-[#2a0a10] transition hover:brightness-110 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function GhostButton({
  children,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={`rounded-lg px-4 py-2 text-sm font-medium text-[var(--pc-text-2)] transition hover:bg-[var(--pc-hover)] hover:text-[var(--pc-text)] ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function Modal({
  title,
  onClose,
  children,
  width = 440,
  fixed = false,
}: {
  title: string;
  onClose?: () => void;
  children: ReactNode;
  width?: number;
  /** Cover the window: for a dialog opened from inside a message or a panel. */
  fixed?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && onClose) onClose();
    };
    window.addEventListener("keydown", onKey);
    // Keep a field that asked for focus itself, such as a confirm button.
    if (!ref.current?.contains(document.activeElement)) {
      ref.current
        ?.querySelector<HTMLElement>("input, textarea, button")
        ?.focus();
    }
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div
      className={`${fixed ? "fixed z-[60]" : "absolute z-50"} inset-0 flex items-center justify-center bg-[#0d0a14]/70 p-4 backdrop-blur-[2px]`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && onClose) onClose();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="pc-panel-in max-h-full w-full overflow-y-auto rounded-2xl border border-[var(--pc-line)] bg-[var(--pc-chat)] p-6 shadow-[0_24px_80px_rgba(0,0,0,0.5)]"
        style={{ maxWidth: width }}
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 className="pc-display text-lg font-semibold">{title}</h2>
          {onClose && (
            <IconButton label="Close" onClick={onClose}>
              <CloseIcon size={18} />
            </IconButton>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}

export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="mb-4 block">
      <span className="mb-1.5 block text-[13px] font-medium text-[var(--pc-text-2)]">
        {label}
      </span>
      {children}
    </label>
  );
}

export const inputClass =
  "w-full rounded-lg border border-[var(--pc-line)] bg-[var(--pc-rail)] px-3 py-2.5 text-[15px] text-[var(--pc-text)] outline-none placeholder:text-[var(--pc-text-3)] focus:border-[var(--pc-amber)]";

export function Switch({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-10 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
        checked ? "bg-[var(--pc-amber)]" : "bg-[var(--pc-line)]"
      }`}
    >
      <span
        className={`absolute top-1 left-1 h-4 w-4 rounded-full bg-[var(--pc-text)] transition-transform ${
          checked ? "translate-x-4" : ""
        }`}
      />
    </button>
  );
}
