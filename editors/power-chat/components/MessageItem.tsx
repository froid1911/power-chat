import { memo, useEffect, useRef, useState } from "react";
import type { ChatMessage } from "../lib/api.js";
import { gifOf } from "../lib/files.js";
import { isEmojiOnly, renderMessage, shortTime, stamp } from "../lib/format.js";
import { useNames } from "../lib/profiles.js";
import { mentions, type Mentioned } from "../lib/mentions.js";
import { LONG_PRESS_MS, usePull } from "../lib/swipe.js";
import {
  EmojiPicker,
  useQuickReactions,
  type PickerAnchor,
} from "./EmojiPicker.js";
import { EditIcon, MoreIcon, ReplyIcon, SmileIcon } from "./icons.js";
import { GifEmbed, MessageFiles } from "./MessageFiles.js";
import { MessageMenu } from "./MessageMenu.js";
import { Avatar } from "./ui.js";

/** A quoted message's text, or what it sent when it was only files. */
function quoteOf(reply: NonNullable<ChatMessage["reply"]>): string {
  if (reply.content) return gifOf(reply.content) ? "GIF" : reply.content;
  if (reply.attachmentCount > 0)
    return reply.attachmentCount === 1
      ? "Sent a file"
      : `Sent ${reply.attachmentCount} files`;
  return "";
}

export type MessageActions = {
  onReply: (message: ChatMessage) => void;
  onReact: (message: ChatMessage, emoji: string, add: boolean) => void;
  onEdit: (message: ChatMessage, content: string) => Promise<void>;
  /** `skipConfirm` is true for a Shift-click, which deletes without asking. */
  onDelete: (message: ChatMessage, skipConfirm: boolean) => void;
  onJump: (messageId: string) => void;
  onCopy: (message: ChatMessage) => void;
  /** Sends a refused message once more. */
  onRetry: (messageId: string) => void;
  /** Drops a message that wasn't delivered. */
  onDiscard: (messageId: string) => void;
};

function UnsentAction(props: { onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className="font-medium text-[var(--pc-text)] underline underline-offset-2"
    >
      {props.children}
    </button>
  );
}

export const MessageItem = memo(function MessageItem({
  message,
  grouped,
  meId,
  who,
  roleColor,
  canModerate,
  highlighted,
  active = false,
  actions,
}: {
  message: ChatMessage;
  grouped: boolean;
  meId: string;
  /** The person looking, as @mentions read them. */
  who: Mentioned;
  roleColor?: string;
  canModerate: boolean;
  highlighted: boolean;
  /** Picked with the arrow keys in the message list. */
  active?: boolean;
  actions: MessageActions;
}) {
  const [picker, setPicker] = useState<{
    anchor: PickerAnchor;
    align: "left" | "right";
    from: "toolbar" | "pill" | "menu";
  } | null>(null);
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    keyboard: boolean;
  } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const editRef = useRef<HTMLTextAreaElement>(null);
  const press = useRef<ReturnType<typeof setTimeout> | null>(null);
  const quick = useQuickReactions(4);
  const nameOf = useNames();
  const authorName = nameOf(message.authorId, message.authorName);
  const replyName = message.reply
    ? nameOf(message.reply.authorId, message.reply.authorName)
    : "";
  const own = message.authorId === meId;
  // A reply to you counts as a mention, as it does in the channel list.
  const mentioned =
    !own &&
    (mentions(message.content, who) || message.reply?.authorId === meId);
  const bigEmoji = isEmojiOnly(message.content);
  const gif = gifOf(message.content);
  const actionable =
    !message.deleted && !message.pending && !message.failed && !editing;

  /** Reacting with an emoji you already used takes it back, as a click on its pill does. */
  const toggle = (emoji: string) => {
    const mine = message.reactions
      .find((r) => r.emoji === emoji)
      ?.userIds.includes(meId);
    actions.onReact(message, emoji, !mine);
  };
  const openPicker = (
    from: "toolbar" | "pill" | "menu",
    anchor: PickerAnchor,
    align: "left" | "right",
  ) =>
    setPicker((current) =>
      current?.from === from ? null : { anchor, align, from },
    );
  const startEdit = () => {
    setDraft(message.content);
    setEditing(true);
  };
  const cancelPress = () => {
    if (press.current) clearTimeout(press.current);
    press.current = null;
  };
  // Pulled to the left by a finger, as in Discord: reply, or further, edit.
  const { pull, ...pulling } = usePull(
    rootRef,
    { enabled: actionable && !menu && !picker, canEdit: own },
    (to) => (to === "edit" ? startEdit() : actions.onReply(message)),
  );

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
      ref={rootRef}
      id={`msg-${message.id}`}
      data-message-id={message.id}
      className={`group relative flex gap-4 px-4 pr-12 max-md:gap-3! max-md:px-3! max-md:pr-3! ${grouped ? "py-[2px]" : "mt-[17px] pt-[2px] pb-[2px]"} ${
        mentioned
          ? "border-l-2 border-[var(--pc-amber)] bg-[var(--pc-mention)] pl-[14px]"
          : "hover:bg-black/[0.06]"
      } ${highlighted ? "pc-flash" : ""} ${message.pending ? "opacity-60" : ""} ${menu || active ? "bg-black/[0.06]" : ""} ${
        active ? "shadow-[inset_2px_0_0_var(--pc-amber)]" : ""
      } ${pull ? "pc-pull" : ""} ${pull?.letGo ? "pc-pull-back" : ""}`}
      onContextMenu={(e) => {
        // Keep the browser's menu for copying a selection or a link, and
        // leave the open menu and picker, which sit inside this row, alone.
        const target = e.target as HTMLElement;
        const selected = window.getSelection()?.toString();
        if (
          !actionable ||
          selected ||
          target.closest("a, [role=menu], [role=dialog]")
        )
          return;
        e.preventDefault();
        setPicker(null);
        // The menu key, Shift+F10 or Enter in the message list: open it by
        // the message rather than at a pointer that isn't there.
        const keyboard = e.button !== 2 && !e.ctrlKey;
        const rect = e.currentTarget.getBoundingClientRect();
        setMenu(
          keyboard
            ? { x: rect.left + 72, y: rect.top + 22, keyboard }
            : { x: e.clientX, y: e.clientY, keyboard },
        );
      }}
      onTouchStart={(e) => {
        pulling.onTouchStart(e);
        if (
          !actionable ||
          (e.target as HTMLElement).closest("[role=menu], [role=dialog]")
        )
          return;
        const touch = e.touches[0];
        cancelPress();
        press.current = setTimeout(() => {
          if ("vibrate" in navigator) navigator.vibrate(10);
          setMenu({ x: touch.clientX, y: touch.clientY, keyboard: false });
        }, LONG_PRESS_MS);
      }}
      onTouchMove={(e) => {
        cancelPress();
        pulling.onTouchMove(e);
      }}
      onTouchEnd={() => {
        cancelPress();
        pulling.onTouchEnd();
      }}
      onTouchCancel={() => {
        cancelPress();
        pulling.onTouchCancel();
      }}
    >
      {pull && (
        <div aria-hidden="true" className="pc-pull-gap">
          <span
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition duration-150 ${
              pull.step
                ? "bg-[var(--pc-amber)] text-[var(--pc-amber-ink)]"
                : "scale-75 bg-[var(--pc-raised)] text-[var(--pc-text-2)]"
            }`}
          >
            {pull.step === "edit" ? (
              <EditIcon size={18} />
            ) : (
              <ReplyIcon size={19} />
            )}
          </span>
        </div>
      )}
      <div className="w-10 shrink-0">
        {grouped ? (
          <span
            className={`block pt-[3px] text-right text-[11px] text-[var(--pc-text-3)] group-hover:visible! ${active ? "visible" : "invisible"}`}
          >
            {shortTime(message.createdAt)}
          </span>
        ) : (
          <Avatar
            userId={message.authorId}
            name={authorName}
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
              userId={message.reply.authorId}
              name={replyName}
              color={message.reply.authorColor}
              size={16}
            />
            <span
              className="shrink-0 font-medium"
              style={{ color: message.reply.authorColor ?? undefined }}
            >
              {replyName}
            </span>
            <span className="truncate">
              {message.reply.deleted
                ? "Original message was deleted"
                : quoteOf(message.reply)}
            </span>
          </button>
        )}
        {message.reply && grouped && (
          <button
            type="button"
            onClick={() => actions.onJump(message.reply!.id)}
            className="mb-0.5 block max-w-full truncate text-left text-[13px] text-[var(--pc-text-2)] hover:text-[var(--pc-text)]"
          >
            Replying to {replyName}: {quoteOf(message.reply)}
          </button>
        )}
        {!grouped && (
          <div className="flex items-baseline gap-2">
            <span
              className="truncate font-semibold"
              style={{ color: roleColor ?? "var(--pc-text)" }}
            >
              {authorName}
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
        ) : gif ? (
          <GifEmbed url={gif} />
        ) : message.content || message.editedAt ? (
          <div
            className={`pc-message-text ${bigEmoji ? "text-[40px] leading-[1.2]" : "text-[var(--pc-text)]/95"}`}
          >
            {renderMessage(message.content, who)}
            {message.editedAt && (
              <span
                className="ml-1 align-baseline text-[11px] text-[var(--pc-text-3)]"
                title={stamp(message.editedAt)}
              >
                (edited)
              </span>
            )}
          </div>
        ) : null}
        {message.waiting && (
          <p className="text-[12px] text-[var(--pc-text-3)]">
            Not sent yet. It goes out once the connection is back.{" "}
            <UnsentAction onClick={() => actions.onDiscard(message.id)}>
              Discard
            </UnsentAction>
          </p>
        )}
        {message.failed && (
          <p role="alert" className="text-[12px] text-[var(--pc-danger)]">
            Not sent: {message.reason}{" "}
            <UnsentAction onClick={() => actions.onRetry(message.id)}>
              Try again
            </UnsentAction>{" "}
            <UnsentAction onClick={() => actions.onDiscard(message.id)}>
              Discard
            </UnsentAction>
          </p>
        )}
        <MessageFiles message={message} />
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
            {actionable && (
              <button
                type="button"
                aria-label="Add a reaction"
                title="Add a reaction"
                onClick={(e) => openPicker("pill", e.currentTarget, "left")}
                className={`flex h-[26px] items-center gap-0.5 rounded-lg border border-transparent bg-[var(--pc-raised)] px-1.5 text-[var(--pc-text-2)] transition hover:border-[var(--pc-line)] hover:text-[var(--pc-text)] focus-visible:opacity-100! ${
                  picker?.from === "pill" || active
                    ? "opacity-100"
                    : "opacity-0 group-hover:opacity-100!"
                }`}
              >
                <SmileIcon size={16} />
                <span className="text-[14px] font-semibold leading-none">
                  +
                </span>
              </button>
            )}
          </div>
        )}
      </div>

      {actionable && (
        // Quick actions on hover, as in Discord: the reactions you use most,
        // more reactions, reply, edit your own, and the full menu. Also shown
        // while focus is inside the message or the arrow keys picked it.
        <div
          role="toolbar"
          aria-label="Message actions"
          className={`absolute -top-4 right-4 z-10 items-center rounded-lg border border-[var(--pc-line)] bg-[var(--pc-side)] p-0.5 shadow-lg ${
            menu
              ? "hidden"
              : picker?.from === "toolbar" || active
                ? "flex"
                : "hidden group-focus-within:flex! group-hover:flex!"
          }`}
        >
          {quick.slice(0, 3).map((emoji) => (
            <button
              key={emoji}
              type="button"
              aria-label={`React with ${emoji}`}
              title={`React with ${emoji}`}
              onClick={() => toggle(emoji)}
              className="flex h-8 w-8 items-center justify-center rounded-md text-[17px] transition-transform hover:scale-110 hover:bg-[var(--pc-hover)]"
            >
              {emoji}
            </button>
          ))}
          <span className="mx-0.5 h-5 w-px bg-[var(--pc-line)]" />
          <button
            type="button"
            aria-label="Add a reaction"
            title="Add a reaction"
            onClick={(e) => openPicker("toolbar", e.currentTarget, "right")}
            className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--pc-text-2)] hover:bg-[var(--pc-hover)] hover:text-[var(--pc-text)]"
          >
            <SmileIcon size={18} />
          </button>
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
              onClick={startEdit}
              className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--pc-text-2)] hover:bg-[var(--pc-hover)] hover:text-[var(--pc-text)]"
            >
              <EditIcon size={17} />
            </button>
          )}
          <button
            type="button"
            aria-label="More"
            title="More"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              setPicker(null);
              setMenu({ x: rect.left, y: rect.bottom + 4, keyboard: false });
            }}
            className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--pc-text-2)] hover:bg-[var(--pc-hover)] hover:text-[var(--pc-text)]"
          >
            <MoreIcon size={18} />
          </button>
        </div>
      )}

      {picker && actionable && (
        <EmojiPicker
          anchor={picker.anchor}
          align={picker.align}
          onPick={(emoji) => {
            setPicker(null);
            toggle(emoji);
          }}
          onClose={() => setPicker(null)}
        />
      )}
      {menu && actionable && (
        <MessageMenu
          at={menu}
          quick={quick}
          onReact={toggle}
          onAddReaction={() =>
            setPicker({
              anchor: { x: menu.x, y: menu.y },
              align: "left",
              from: "menu",
            })
          }
          onReply={() => actions.onReply(message)}
          onCopy={message.content ? () => actions.onCopy(message) : undefined}
          onEdit={own ? startEdit : undefined}
          onDelete={
            own || canModerate
              ? (skipConfirm) => actions.onDelete(message, skipConfirm)
              : undefined
          }
          onClose={() => {
            // Back to the message list for someone using the keyboard.
            if (menu.keyboard) {
              rootRef.current
                ?.closest<HTMLElement>("[data-message-list]")
                ?.focus({ preventScroll: true });
            }
            setMenu(null);
          }}
        />
      )}
    </div>
  );
});
