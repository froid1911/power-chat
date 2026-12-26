/**
 * Quick actions on a message, as in Discord: the reactions you use most, more
 * reactions, reply, edit your own, and the full menu. It shows while the
 * mouse or the keyboard's focus is on the message, or the arrow keys picked
 * it, and never for a tap: a finger has the menu.
 */
import type { MouseEvent as ReactMouseEvent, ReactNode } from "react";
import { useQuickReactions } from "./EmojiPicker.js";
import { EditIcon, MoreIcon, ReplyIcon, SmileIcon } from "./icons.js";

function Action({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: (e: ReactMouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--pc-text-2)] hover:bg-[var(--pc-hover)] hover:text-[var(--pc-text)]"
    >
      {children}
    </button>
  );
}

export function MessageToolbar({
  pinned,
  high,
  time,
  onReact,
  onAddReaction,
  onReply,
  onEdit,
  onMore,
}: {
  /** Shown wherever the mouse and the focus are. */
  pinned: boolean;
  /** Clear of the button that a block of code has at its top. */
  high: boolean;
  /** When it was sent, if that shows nowhere else. */
  time?: string;
  onReact: (emoji: string) => void;
  onAddReaction: (anchor: HTMLElement) => void;
  onReply: () => void;
  /** Absent for someone else's message. */
  onEdit?: () => void;
  onMore: (at: { x: number; y: number }) => void;
}) {
  return (
    <div
      role="toolbar"
      aria-label="Message actions"
      className={`absolute right-4 z-10 items-center rounded-lg border border-[var(--pc-line)] bg-[var(--pc-side)] p-0.5 shadow-lg ${high ? "-top-8" : "-top-4"} ${
        pinned
          ? "flex"
          : "hidden group-hover:flex! group-has-[:focus-visible]:flex!"
      }`}
    >
      {time && (
        <span className="pr-1.5 pl-2 text-[11.5px] whitespace-nowrap text-[var(--pc-text-3)]">
          {time}
        </span>
      )}
      {useQuickReactions(3).map((emoji) => (
        <button
          key={emoji}
          type="button"
          aria-label={`React with ${emoji}`}
          title={`React with ${emoji}`}
          onClick={() => onReact(emoji)}
          className="flex h-8 w-8 items-center justify-center rounded-md text-[17px] transition-transform hover:scale-110 hover:bg-[var(--pc-hover)]"
        >
          {emoji}
        </button>
      ))}
      <span className="mx-0.5 h-5 w-px bg-[var(--pc-line)]" />
      <Action
        label="Add a reaction"
        onClick={(e) => onAddReaction(e.currentTarget)}
      >
        <SmileIcon size={18} />
      </Action>
      <Action label="Reply" onClick={onReply}>
        <ReplyIcon size={18} />
      </Action>
      {onEdit && (
        <Action label="Edit" onClick={onEdit}>
          <EditIcon size={17} />
        </Action>
      )}
      <Action
        label="More"
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          onMore({ x: rect.left, y: rect.bottom + 4 });
        }}
      >
        <MoreIcon size={18} />
      </Action>
    </div>
  );
}
