/**
 * Quick actions on a message, as in Discord: the reactions you use most, more
 * reactions, reply, edit your own, and the full menu. It shows while the
 * mouse or the keyboard's focus is on the message, or the arrow keys picked
 * it, and never for a tap: a finger has the menu. It stands above the message,
 * so that it covers neither its words nor the button on a block of code.
 */
import type { MouseEvent as ReactMouseEvent, ReactNode } from "react";
import { useQuickReactions } from "./EmojiPicker.js";
import {
  EditIcon,
  ForwardIcon,
  MoreIcon,
  ReplyIcon,
  SmileIcon,
} from "./icons.js";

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
      className="flex h-6 w-6 items-center justify-center rounded text-[var(--pc-text-2)] hover:bg-[var(--pc-hover)] hover:text-[var(--pc-text)]"
    >
      {children}
    </button>
  );
}

export function MessageToolbar({
  pinned,
  time,
  onReact,
  onAddReaction,
  onReply,
  onForward,
  onEdit,
  onMore,
}: {
  /** Shown wherever the mouse and the focus are. */
  pinned: boolean;
  /** When it was sent, if that shows nowhere else. */
  time?: string;
  onReact: (emoji: string) => void;
  onAddReaction: (anchor: HTMLElement) => void;
  onReply: () => void;
  /** Absent for messages that can't be forwarded. */
  onForward?: () => void;
  /** Absent for someone else's message. */
  onEdit?: () => void;
  onMore: (at: { x: number; y: number; keyboard: boolean }) => void;
}) {
  return (
    <div
      role="toolbar"
      aria-label="Message actions"
      // Displayed even unseen: Tab takes the focus off one thing before it is
      // on the next, and a browser skips what isn't displayed at that moment.
      // Only a button clicked with the mouse is hidden once the mouse is gone:
      // that takes the focus off it, or Space and Enter would press it unseen.
      className={`absolute -top-6 right-4 z-10 flex items-center rounded-md border border-[var(--pc-line)] bg-[var(--pc-side)] p-0.5 shadow-lg ${
        pinned
          ? ""
          : "pointer-events-none opacity-0 group-hover:pointer-events-auto! group-hover:opacity-100! group-has-[:focus-visible]:pointer-events-auto! group-has-[:focus-visible]:opacity-100! group-[:not(:hover)]:has-[:focus:not(:focus-visible)]:hidden!"
      }`}
    >
      {time && (
        <span className="pr-1 pl-1.5 text-[11px] whitespace-nowrap text-[var(--pc-text-3)]">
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
          className="flex h-6 w-6 items-center justify-center rounded text-[14px] transition-transform hover:scale-110 hover:bg-[var(--pc-hover)]"
        >
          {emoji}
        </button>
      ))}
      <span className="mx-0.5 h-4 w-px bg-[var(--pc-line)]" />
      <Action
        label="Add a reaction"
        onClick={(e) => onAddReaction(e.currentTarget)}
      >
        <SmileIcon size={15} />
      </Action>
      <Action label="Reply" onClick={onReply}>
        <ReplyIcon size={15} />
      </Action>
      {onForward && (
        <Action label="Forward" onClick={onForward}>
          <ForwardIcon size={15} />
        </Action>
      )}
      {onEdit && (
        <Action label="Edit" onClick={onEdit}>
          <EditIcon size={14} />
        </Action>
      )}
      <Action
        label="More"
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          // Pressed with a key, a button is clicked without a pointer.
          const keyboard = e.detail === 0;
          onMore({ x: rect.left, y: rect.bottom + 4, keyboard });
        }}
      >
        <MoreIcon size={15} />
      </Action>
    </div>
  );
}
