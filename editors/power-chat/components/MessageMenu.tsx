/** The menu a right-click or long-press on a message opens. */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  ReactNode,
} from "react";
import { useBackInHand } from "../lib/back.js";
import { watchPage } from "../lib/keyboard.js";
import type { PageActions } from "../lib/page-actions.js";
import { useQuickReactions } from "./EmojiPicker.js";
import {
  CopyIcon,
  EditIcon,
  ForwardIcon,
  PinIcon,
  ReplyIcon,
  SmileIcon,
  TrashIcon,
  UsersIcon,
} from "./icons.js";

type MenuAction = {
  label: string;
  icon: ReactNode;
  onSelect: (e: ReactMouseEvent) => void;
  danger?: boolean;
  title?: string;
};

const MARGIN = 8;

export function MessageMenu({
  at,
  onReact,
  onAddReaction,
  onSeeReactions,
  onReply,
  onForward,
  onCopy,
  page = null,
  onCopyHtml,
  onCopyLink,
  pinned = false,
  onPin,
  onEdit,
  onDelete,
  onClose,
}: {
  at: { x: number; y: number };
  onReact: (emoji: string) => void;
  onAddReaction: () => void;
  /** Absent for a message without any. */
  onSeeReactions?: () => void;
  onReply: () => void;
  /** Absent for messages that can't be forwarded. */
  onForward?: () => void;
  /** Absent for a message without text. */
  onCopy?: () => void;
  /** The web page in the message, if there is one. */
  page?: PageActions | null;
  onCopyHtml: (html: string | Blob) => void;
  onCopyLink: () => void;
  pinned?: boolean;
  /** Pins it, or takes its pin away. Absent for who may not. */
  onPin?: () => void;
  onEdit?: () => void;
  /** `skipConfirm` is true for a Shift-click, which deletes without asking. */
  onDelete?: (skipConfirm: boolean) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: at.y, left: at.x });
  useBackInHand(true, onClose);

  // Keep the menu inside the window, flipping it left or up near an edge.
  const place = useCallback(
    (moved = 0) => {
      const el = ref.current;
      if (!el) return;
      const { width, height } = el.getBoundingClientRect();
      const y = at.y + moved;
      setPos({
        left:
          at.x + width + MARGIN > window.innerWidth
            ? Math.max(MARGIN, at.x - width)
            : at.x,
        top:
          y + height + MARGIN > window.innerHeight
            ? Math.max(MARGIN, y - height)
            : y,
      });
    },
    [at],
  );
  useLayoutEffect(() => {
    place();
    ref.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
  }, [place]);

  const close = useRef(onClose);
  useLayoutEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const message = ref.current?.closest("[data-message-id]");
    const top = () => message?.getBoundingClientRect().top ?? 0;
    const before = top();
    return watchPage(
      ref,
      () => place(top() - before),
      () => close.current(),
    );
  }, [place]);

  useEffect(() => {
    const onDown = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onClose);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  const run =
    (action: (e: ReactMouseEvent) => void) => (e: ReactMouseEvent) => {
      onClose();
      action(e);
    };

  const items: MenuAction[] = [
    {
      label: "Add reaction",
      icon: <SmileIcon size={17} />,
      onSelect: onAddReaction,
    },
    ...(onSeeReactions
      ? [
          {
            label: "View reactions",
            icon: <UsersIcon size={17} />,
            onSelect: onSeeReactions,
          },
        ]
      : []),
    { label: "Reply", icon: <ReplyIcon size={17} />, onSelect: onReply },
    ...(onForward
      ? [
          {
            label: "Forward",
            icon: <ForwardIcon size={17} />,
            onSelect: onForward,
          },
        ]
      : []),
    ...(onCopy
      ? [{ label: "Copy text", icon: <CopyIcon size={17} />, onSelect: onCopy }]
      : []),
    ...(page
      ? [
          {
            label: "Copy HTML",
            icon: <CopyIcon size={17} />,
            onSelect: () => onCopyHtml(page.html),
          },
          ...page.others,
        ]
      : []),
    { label: "Copy link", icon: <LinkGlyph />, onSelect: onCopyLink },
    ...(onPin
      ? [
          {
            label: pinned ? "Unpin message" : "Pin message",
            icon: <PinIcon size={17} />,
            onSelect: onPin,
          },
        ]
      : []),
    ...(onEdit
      ? [
          {
            label: "Edit message",
            icon: <EditIcon size={17} />,
            onSelect: onEdit,
          },
        ]
      : []),
    ...(onDelete
      ? [
          {
            label: "Delete message",
            icon: <TrashIcon size={17} />,
            onSelect: (e: ReactMouseEvent) => onDelete(e.shiftKey),
            danger: true,
            title: "Shift-click to delete without the question",
          },
        ]
      : []),
  ];

  // Arrow keys move between every focusable entry, emoji row included.
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (
      ![
        "ArrowDown",
        "ArrowUp",
        "ArrowLeft",
        "ArrowRight",
        "Home",
        "End",
      ].includes(e.key)
    )
      return;
    const entries = [
      ...(ref.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []),
    ];
    const i = entries.indexOf(document.activeElement as HTMLElement);
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? entries.length - 1
          : e.key === "ArrowDown" || e.key === "ArrowRight"
            ? (i + 1) % entries.length
            : (i - 1 + entries.length) % entries.length;
    entries[next]?.focus();
    e.preventDefault();
  };

  return (
    <div
      ref={ref}
      role="menu"
      aria-label="Message actions"
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
      className="pc-panel-in fixed z-50 w-[216px] rounded-xl border border-[var(--pc-line)] bg-[var(--pc-side)] p-1.5 shadow-[0_16px_48px_rgba(0,0,0,0.45)]"
      style={{ top: pos.top, left: pos.left }}
    >
      <div className="mb-1 flex items-center justify-between gap-1 border-b border-[var(--pc-line)] px-0.5 pb-1.5">
        {useQuickReactions(4).map((emoji) => (
          <button
            key={emoji}
            type="button"
            role="menuitem"
            aria-label={`React with ${emoji}`}
            onClick={run(() => onReact(emoji))}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--pc-rail)] text-[19px] transition hover:scale-110 hover:bg-[var(--pc-hover)] focus-visible:bg-[var(--pc-hover)]"
          >
            {emoji}
          </button>
        ))}
      </div>
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          title={item.title}
          onClick={run(item.onSelect)}
          className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-[14px] font-medium outline-none transition ${
            item.danger
              ? "text-[var(--pc-danger)] hover:bg-[var(--pc-danger)] hover:text-[#2a0a10] focus-visible:bg-[var(--pc-danger)] focus-visible:text-[#2a0a10]"
              : "text-[var(--pc-text-2)] hover:bg-[var(--pc-amber)] hover:text-[var(--pc-amber-ink)] focus-visible:bg-[var(--pc-amber)] focus-visible:text-[var(--pc-amber-ink)]"
          }`}
        >
          {item.label}
          <span className="opacity-80">{item.icon}</span>
        </button>
      ))}
    </div>
  );
}

function LinkGlyph() {
  return (
    <svg
      width={17}
      height={17}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M10 14a4 4 0 0 0 5.7 0l3.6-3.6a4 4 0 0 0-5.7-5.7l-1.3 1.3" />
      <path d="M14 10a4 4 0 0 0-5.7 0l-3.6 3.6a4 4 0 0 0 5.7 5.7l1.3-1.3" />
    </svg>
  );
}
