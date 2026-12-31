/** Small building blocks shared by the Power Chat components. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { useBack } from "../lib/back.js";
import { isBot } from "../lib/bots.js";
import { closeOnEscape } from "../lib/escape.js";
import { AVATAR_COLORS } from "../lib/identity.js";
import { initials, tintOf } from "../lib/initials.js";
import { useBot, usePicture } from "../lib/profiles.js";
import { hasArrived, isPicture, isWebhook } from "../lib/webhooks.js";
import { CloseIcon } from "./icons.js";

export function Avatar({
  name,
  color,
  size = 40,
  status,
  className = "",
  speaking = false,
  userId,
  picture: own,
}: {
  name: string;
  /** Whose it is, to show their picture. */
  userId?: string;
  color?: string | null;
  size?: number;
  status?: "online" | "offline" | null;
  className?: string;
  speaking?: boolean;
  /** A webhook's or bot's picture where it is at hand, as in its settings. */
  picture?: string | null;
}) {
  const bg = tintOf(color);
  const known = usePicture(userId);
  const picture = isPicture(own) ? own : known;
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
      {picture ? (
        <img
          src={picture}
          alt=""
          draggable={false}
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full! w-full! max-w-none! rounded-full object-cover"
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

/**
 * Beside the name of whoever is no person: a bot, whether an AI or somebody's
 * service answers for it, or a webhook, through which a program writes. With
 * the id of a message, also what others sent to a bot's own address: that has
 * the bot's name and picture, and isn't from it.
 */
export function AuthorBadge({
  authorId,
  messageId = "",
}: {
  authorId: string;
  messageId?: string;
}) {
  const bot = useBot(authorId);
  if (!bot && !isWebhook(authorId) && !isBot(authorId)) return null;
  const isIncoming = hasArrived(messageId);
  return (
    <span
      title={
        isIncoming
          ? "Sent to this bot's address from outside. The bot didn't write it."
          : undefined
      }
      className="inline-block shrink-0 self-center rounded bg-[var(--pc-raised)] px-1.5 text-[10.5px] leading-[16px] font-semibold text-[var(--pc-text-2)]"
    >
      {isIncoming ? "Incoming" : bot || isBot(authorId) ? "Bot" : "Webhook"}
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
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  ref?: Ref<HTMLButtonElement>;
}) {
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
  // Going back closes it, where it can be closed at all.
  useBack(!!onClose, () => onClose?.());
  // What had the focus gets it back, as the button does that opened this:
  // else the keys of whoever pressed it go to the page behind.
  const [opener] = useState(() => document.activeElement);
  useLayoutEffect(() => {
    const dialog = ref.current;
    return () => {
      if (!dialog?.contains(document.activeElement)) return;
      if (opener instanceof HTMLElement && opener.isConnected)
        opener.focus({ preventScroll: true });
    };
  }, [opener]);
  const close = useRef(onClose);
  useLayoutEffect(() => {
    close.current = onClose;
  });
  useEffect(() => closeOnEscape(() => close.current?.()), []);
  // Only as it opens: later it would take the focus from what is worked on.
  useEffect(() => {
    // Keep a field that asked for focus itself, such as a confirm button.
    if (!ref.current?.contains(document.activeElement)) {
      ref.current
        ?.querySelector<HTMLElement>("input, textarea, button")
        ?.focus();
    }
  }, []);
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
        // `relative`: a hidden input, as in a choice of modes, scrolls along
        // then. Else it stays where it would be without scrolling, below the
        // screen, and whoever clicks it pushes the whole app up.
        className="pc-panel-in pc-scroll relative max-h-full w-full overflow-y-auto rounded-2xl border border-[var(--pc-line)] bg-[var(--pc-chat)] p-6 shadow-[0_24px_80px_rgba(0,0,0,0.5)]"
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

/** Folded away: what only whoever sets this up or repairs it needs. */
export function TechnicalDetails({ children }: { children: ReactNode }) {
  return (
    <details className="mt-1.5 text-[12.5px] text-[var(--pc-text-2)]">
      <summary className="cursor-pointer pointer-coarse:py-3">
        Technical details
      </summary>
      <div className="mt-1 [overflow-wrap:anywhere]">{children}</div>
    </details>
  );
}

export const inputClass =
  "w-full rounded-lg border border-[var(--pc-line)] bg-[var(--pc-rail)] px-3 py-2.5 text-[15px] text-[var(--pc-text)] outline-none placeholder:text-[var(--pc-text-3)] focus:border-[var(--pc-amber)]";

export function Swatches({
  value,
  onChange,
}: {
  value: string;
  onChange: (color: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Color">
      {AVATAR_COLORS.map((color) => (
        <button
          key={color}
          type="button"
          role="radio"
          aria-checked={value === color}
          aria-label={color}
          onClick={() => onChange(color)}
          className="h-8 w-8 rounded-full transition pointer-coarse:h-11 pointer-coarse:w-11"
          style={{
            background: color,
            boxShadow:
              value === color
                ? `0 0 0 3px var(--pc-chat), 0 0 0 5px ${color}`
                : undefined,
          }}
        />
      ))}
    </div>
  );
}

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
      className={`relative h-6 w-10 shrink-0 rounded-full pointer-coarse:before:absolute pointer-coarse:before:-inset-2.5 pointer-coarse:before:content-[''] transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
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
