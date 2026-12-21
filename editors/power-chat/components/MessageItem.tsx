import { memo, useEffect, useRef, useState } from "react";
import type { ChatMessage } from "../lib/api.js";
import {
  isEmojiOnly,
  mentions,
  renderMessage,
  shortTime,
  stamp,
} from "../lib/format.js";
import { EditIcon, ReplyIcon, SmileIcon, TrashIcon } from "./icons.js";
import { EmojiPicker, QUICK_REACTIONS } from "./EmojiPicker.js";
import { Avatar } from "./ui.js";

export type MessageActions = {
  onReply: (message: ChatMessage) => void;
  onReact: (message: ChatMessage, emoji: string, add: boolean) => void;
  onEdit: (message: ChatMessage, content: string) => Promise<void>;
  /** `skipConfirm` is true for a Shift-click, which deletes without asking. */
  onDelete: (message: ChatMessage, skipConfirm: boolean) => void;
  onJump: (messageId: string) => void;
};

export const MessageItem = memo(function MessageItem({
  message,
  grouped,
  meId,
  meName,
  roleColor,
  canModerate,
  highlighted,
  actions,
}: {
  message: ChatMessage;
  grouped: boolean;
  meId: string;
  meName: string;
  roleColor?: string;
  canModerate: boolean;
  highlighted: boolean;
  actions: MessageActions;
}) {
  const [picking, setPicking] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const editRef = useRef<HTMLTextAreaElement>(null);
  const own = message.authorId === meId;
  const mentioned = !own && mentions(message.content, meName);
  const bigEmoji = isEmojiOnly(message.content);

  useEffect(() => {
    if (editing) {
      const el = editRef.current;
      el?.focus();
      el?.setSelectionRange(el.value.length, el.value.length);
    }
  }, [editing]);

  const saveEdit = async () => {
    const content = draft.trim();
    if (!content || content === message.content) {
      setEditing(false);
      return;
    }
    await actions.onEdit(message, content);
    setEditing(false);
  };

  return (
    <div
      id={`msg-${message.id}`}
      className={`group relative flex gap-4 px-4 pr-12 ${grouped ? "py-[2px]" : "mt-[17px] pt-[2px] pb-[2px]"} ${
        mentioned
          ? "border-l-2 border-[var(--pc-amber)] bg-[var(--pc-mention)] pl-[14px]"
          : "hover:bg-black/[0.06]"
      } ${highlighted ? "pc-flash" : ""} ${message.pending ? "opacity-60" : ""}`}
    >
      <div className="w-10 shrink-0">
        {grouped ? (
          <span className="invisible block pt-[3px] text-right text-[11px] text-[var(--pc-text-3)] group-hover:visible">
            {shortTime(message.createdAt)}
          </span>
        ) : (
          <Avatar
            name={message.authorName}
            color={message.authorColor}
            size={40}
            className={message.reply ? "mt-[22px]" : "mt-0.5"}
          />
        )}
      </div>
      <div className="min-w-0 flex-1">
        {message.reply && !grouped && (
          <button
            type="button"
            onClick={() => actions.onJump(message.reply!.id)}
            className="relative -ml-12 mb-0.5 flex max-w-full items-center gap-1.5 pl-12 text-left text-[13px] text-[var(--pc-text-2)] hover:text-[var(--pc-text)]"
          >
            <span className="absolute left-[19px] top-[9px] h-[10px] w-[30px] rounded-tl-md border-l-2 border-t-2 border-[var(--pc-line)]" />
            <Avatar
              name={message.reply.authorName}
              color={message.reply.authorColor}
              size={16}
            />
            <span
              className="shrink-0 font-medium"
              style={{ color: message.reply.authorColor ?? undefined }}
            >
              {message.reply.authorName}
            </span>
            <span className="truncate">
              {message.reply.deleted
                ? "Original message was deleted"
                : message.reply.content}
            </span>
          </button>
        )}
        {message.reply && grouped && (
          <button
            type="button"
            onClick={() => actions.onJump(message.reply!.id)}
            className="mb-0.5 block max-w-full truncate text-left text-[13px] text-[var(--pc-text-2)] hover:text-[var(--pc-text)]"
          >
            Replying to {message.reply.authorName}: {message.reply.content}
          </button>
        )}
        {!grouped && (
          <div className="flex items-baseline gap-2">
            <span
              className="truncate font-semibold"
              style={{ color: roleColor ?? "var(--pc-text)" }}
            >
              {message.authorName}
            </span>
            <time
              dateTime={message.createdAt}
              title={new Date(message.createdAt).toLocaleString()}
              className="shrink-0 text-[12px] text-[var(--pc-text-3)]"
            >
              {stamp(message.createdAt)}
            </time>
          </div>
        )}
        {editing ? (
          <div className="mt-1">
            <textarea
              ref={editRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void saveEdit();
                }
                if (e.key === "Escape") setEditing(false);
              }}
              rows={Math.min(8, draft.split("\n").length)}
              aria-label="Edit message"
              className="w-full resize-none rounded-lg bg-[var(--pc-input)] px-3 py-2 text-[15px] outline-none"
            />
            <p className="mt-1 text-[12px] text-[var(--pc-text-3)]">
              Escape to cancel, Enter to save
            </p>
          </div>
        ) : message.deleted ? (
          <p className="text-[14px] italic text-[var(--pc-text-3)]">
            This message was deleted.
          </p>
        ) : (
          <div
            className={`pc-message-text ${bigEmoji ? "text-[40px] leading-[1.2]" : "text-[var(--pc-text)]/95"}`}
          >
            {renderMessage(message.content, meName)}
            {message.editedAt && (
              <span
                className="ml-1 align-baseline text-[11px] text-[var(--pc-text-3)]"
                title={stamp(message.editedAt)}
              >
                (edited)
              </span>
            )}
            {message.failed && (
              <span className="ml-2 text-[12px] text-[var(--pc-danger)]">
                Not sent. Check your connection.
              </span>
            )}
          </div>
        )}
        {message.reactions.length > 0 && !message.deleted && (
          <div className="mt-1 flex flex-wrap gap-1">
            {message.reactions.map((reaction) => {
              const mine = reaction.userIds.includes(meId);
              return (
                <button
                  key={reaction.emoji}
                  type="button"
                  onClick={() =>
                    actions.onReact(message, reaction.emoji, !mine)
                  }
                  aria-pressed={mine}
                  title={`${reaction.count} reacted with ${reaction.emoji}`}
                  className={`flex h-[26px] items-center gap-1.5 rounded-lg border px-2 text-[13px] transition ${
                    mine
                      ? "border-[var(--pc-amber)] bg-[var(--pc-amber-glow)] text-[#ffd08a]"
                      : "border-transparent bg-[var(--pc-raised)] text-[var(--pc-text-2)] hover:border-[var(--pc-line)]"
                  }`}
                >
                  <span className="text-[15px] leading-none">
                    {reaction.emoji}
                  </span>
                  <span className="font-semibold tabular-nums">
                    {reaction.count}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {!message.deleted && !message.pending && !editing && (
        <div
          className={`absolute -top-4 right-4 z-10 flex items-center rounded-lg border border-[var(--pc-line)] bg-[var(--pc-side)] p-0.5 shadow-lg ${
            picking ? "flex" : "hidden group-hover:flex group-focus-within:flex"
          }`}
        >
          {QUICK_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              aria-label={`React with ${emoji}`}
              onClick={() => actions.onReact(message, emoji, true)}
              className="flex h-8 w-8 items-center justify-center rounded-md text-[17px] hover:bg-[var(--pc-hover)]"
            >
              {emoji}
            </button>
          ))}
          <span className="mx-0.5 h-5 w-px bg-[var(--pc-line)]" />
          <div className="relative">
            <button
              type="button"
              aria-label="Add a reaction"
              title="Add a reaction"
              onClick={() => setPicking((v) => !v)}
              className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--pc-text-2)] hover:bg-[var(--pc-hover)] hover:text-[var(--pc-text)]"
            >
              <SmileIcon size={18} />
            </button>
            {picking && (
              <EmojiPicker
                onPick={(emoji) => {
                  setPicking(false);
                  actions.onReact(message, emoji, true);
                }}
                onClose={() => setPicking(false)}
              />
            )}
          </div>
          <button
            type="button"
            aria-label="Reply"
            title="Reply"
            onClick={() => actions.onReply(message)}
            className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--pc-text-2)] hover:bg-[var(--pc-hover)] hover:text-[var(--pc-text)]"
          >
            <ReplyIcon size={18} />
          </button>
          {own && (
            <button
              type="button"
              aria-label="Edit"
              title="Edit"
              onClick={() => {
                setDraft(message.content);
                setEditing(true);
              }}
              className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--pc-text-2)] hover:bg-[var(--pc-hover)] hover:text-[var(--pc-text)]"
            >
              <EditIcon size={17} />
            </button>
          )}
          {(own || canModerate) && (
            <button
              type="button"
              aria-label="Delete"
              title="Delete (Shift-click to skip the question)"
              onClick={(e) => actions.onDelete(message, e.shiftKey)}
              className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--pc-danger)] hover:bg-[var(--pc-hover)]"
            >
              <TrashIcon size={17} />
            </button>
          )}
        </div>
      )}
    </div>
  );
});
