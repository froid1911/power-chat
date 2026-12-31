import { webhookCardIn } from "../lib/webhook-card.js";
import { WebhookCard } from "./WebhookCard.js";
import { memo, useMemo, useRef, useState } from "react";
import type { ChatMessage, Pin } from "../lib/api.js";
import type { Work } from "../lib/bot-work.js";
import { isBot } from "../lib/bots.js";
import { isCallNote } from "../lib/call-note.js";
import { gifOf } from "../lib/files.js";
import { isForwardable } from "../lib/forward.js";
import {
  fullTime,
  isEmojiOnly,
  renderMessage,
  shortTime,
  stamp,
} from "../lib/format.js";
import { useBot, useNames } from "../lib/profiles.js";
import { mentions, type Mentioned } from "../lib/mentions.js";
import { JobCards } from "../lib/job-cards.js";
import { MyQuestion } from "../lib/private-question.js";
import { isWholePage, taskCardIn } from "../lib/message-text.js";
import { type PageActions, pageAt } from "../lib/page-actions.js";
import { isPinnable } from "../lib/pins.js";
import { LONG_PRESS_MS, usePull } from "../lib/swipe.js";
import { useUnsaved } from "../lib/unsaved.js";
import { isWebhook } from "../lib/webhooks.js";
import { BotsWaiting } from "./BotsWaiting.js";
import { BotMessage } from "./BotMessage.js";
import { BotTaskCard } from "./BotTaskCard.js";
import { CodeBlock } from "./CodeBlock.js";
import { CopiesCode } from "./CopyCode.js";
import { EmojiPicker, type PickerAnchor } from "./EmojiPicker.js";
import { MessageEditor } from "./MessageEditor.js";
import { EditIcon, ReplyIcon, SmileIcon } from "./icons.js";
import { GifEmbed, MessageFiles } from "./MessageFiles.js";
import { MessageMenu } from "./MessageMenu.js";
import { PinMark } from "./Pins.js";
import { PersonButton } from "./ProfileCard.js";
import { LinkPreviews } from "./LinkPreviews.js";
import { MessageToolbar } from "./MessageToolbar.js";
import { Reactions, ReactionsDialog } from "./Reactions.js";
import { CallNote } from "./TalkCall.js";
import { Avatar, AuthorBadge } from "./ui.js";

/** A quoted message's text, or what it sent when it was only files. */
function quoteOf(reply: NonNullable<ChatMessage["reply"]>): string {
  if (reply.content)
    // Its marks are gone already: any that are left are meant as they are.
    return gifOf(reply.content) ? "GIF" : reply.content;
  if (reply.attachmentCount > 0)
    return reply.attachmentCount === 1
      ? "Sent a file"
      : `Sent ${reply.attachmentCount} files`;
  return "";
}

export type MessageActions = {
  onReply: (message: ChatMessage) => void;
  onForward?: (message: ChatMessage) => void;
  onReact: (message: ChatMessage, emoji: string, add: boolean) => void;
  /** Resolves to whether the server took it. */
  onEdit: (message: ChatMessage, content: string) => Promise<boolean>;
  /** `skipConfirm` is true for a Shift-click, which deletes without asking. */
  onDelete: (message: ChatMessage, skipConfirm: boolean) => void;
  onJump: (messageId: string) => void;
  /** The keys go on from this message in the list. */
  onKeysBack: (messageId: string) => void;
  onCopy: (message: ChatMessage) => void;
  /** Copies a web page in a message, as it is written. */
  onCopyHtml: (html: string | Blob) => void;
  /** Copies an address that opens this message. */
  onCopyLink: (message: ChatMessage) => void;
  /** Pins it, or takes its pin away. */
  onPin: (message: ChatMessage, pinned: boolean) => void;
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
  pin,
  canPin = false,
  newest = false,
  highlighted,
  active = false,
  is24h,
  wide,
  waiting,
  actions,
}: {
  message: ChatMessage;
  grouped: boolean;
  meId: string;
  /** The person looking, as @mentions read them. */
  who: Mentioned;
  roleColor?: string;
  canModerate: boolean;
  /** Set while it is pinned. */
  pin?: Pin;
  canPin?: boolean;
  newest?: boolean;
  highlighted: boolean;
  /** Picked with the arrow keys in the message list. */
  active?: boolean;
  is24h: boolean;
  /** Another day draws it anew, as it says "Today at". */
  today?: string;
  /** Below its author's picture and name, rather than beside a column of them. */
  wide: boolean;
  /** Bots that have seen it and answer something else first. */
  waiting?: Work;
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
    /** The web page in the message that it was opened on. */
    page: PageActions | null;
  } | null>(null);
  /** The emoji whose people are listed. */
  const [reaction, setReaction] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(false);
  useUnsaved(editing);
  const press = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Whether the finger on it opened the menu. */
  const held = useRef(false);
  /** The mouse or the focus is, or was, on it: only then it has a toolbar. */
  const [near, setNear] = useState(false);
  const nameOf = useNames();
  const authorName = nameOf(message.authorId, message.authorName);
  const replyName = message.reply
    ? nameOf(message.reply.authorId, message.reply.authorName)
    : "";
  const author = {
    id: message.authorId,
    name: authorName,
    color: message.authorColor,
  };
  const own = message.authorId === meId;
  /** What a call left here: nobody wrote it, so nobody corrects it. */
  const fromCall = isCallNote(message.id);
  const isKnownBot = !!useBot(message.authorId);
  const webhook = isWebhook(message.authorId);
  /** Nothing opens on a click: there is no more to know about it. */
  const noCard = webhook && !isKnownBot;
  const canEdit = own && !fromCall && !webhook;
  // A reply to you counts as a mention, as it does in the channel list.
  const mentioned =
    !own &&
    (mentions(message.content, who) || message.reply?.authorId === meId);
  // What a bot answers to one's own question may offer more, only to them.
  const { reply, authorId } = message;
  const mine = useMemo(
    () =>
      reply?.authorId === meId && isBot(authorId)
        ? { id: reply.id, botId: authorId, words: reply.content }
        : null,
    [reply, authorId, meId],
  );
  /** Longer work: only a bot's message can be the card of it. */
  const card = useMemo(
    () => (isBot(authorId) ? taskCardIn(message.content) : null),
    [authorId, message.content],
  );
  const update = useMemo(
    () => (webhook ? webhookCardIn(message.content) : null),
    [webhook, message.content],
  );
  const bigEmoji = isEmojiOnly(message.content);
  const gif = gifOf(message.content);
  const actionable =
    !message.deleted && !message.pending && !message.failed && !editing;
  const canForward = Boolean(actions.onForward && isForwardable(message));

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
  const startEdit = () => setEditing(true);
  const cancelPress = () => {
    if (press.current) clearTimeout(press.current);
    press.current = null;
  };
  // Pulled to the left by a finger, as in Discord: reply, or further, edit.
  const { pull, ...pulling } = usePull(
    rootRef,
    { enabled: actionable && !menu && !picker, canEdit },
    (to) => (to === "edit" ? startEdit() : actions.onReply(message)),
  );

  const foldable = isKnownBot || webhook || isBot(authorId);
  const foldId = JSON.stringify([
    message.serverId,
    message.channelId,
    message.id,
  ]);
  const text = () => (
    <div
      className={`pc-message-text ${bigEmoji ? "text-[40px] leading-[1.2]" : "text-[var(--pc-text)]/95"}`}
    >
      <JobCards value={isBot(message.authorId) ? message.authorId : null}>
        <MyQuestion value={mine}>
          <CopiesCode value={true}>
            {renderMessage(
              message.content,
              who,
              (code, language) => (
                <CodeBlock code={code} language={language} message={message} />
              ),
              foldable,
            )}
          </CopiesCode>
        </MyQuestion>
      </JobCards>
      {message.editedAt && (
        <span
          className="ml-1 align-baseline text-[11px] text-[var(--pc-text-3)]"
          title={stamp(message.editedAt, is24h)}
        >
          (edited)
        </span>
      )}
    </div>
  );
  const face = (
    <PersonButton
      person={author}
      aria-label={`Profile of ${authorName}`}
      // Their name next to it is the one that Tab stops at.
      tabIndex={-1}
      className={`block rounded-full ${noCard ? "" : "transition hover:brightness-110 active:translate-y-px"} ${
        wide
          ? // Small beside the name, but no smaller for a finger.
            `absolute h-7 after:absolute after:-inset-x-2.5 after:-top-2 after:bottom-0 ${message.reply ? "mt-6" : ""}`
          : `h-10 ${message.reply ? "mt-[22px]" : "mt-0.5"}`
      }`}
    >
      <Avatar
        userId={message.authorId}
        name={authorName}
        color={message.authorColor}
        size={wide ? 28 : 40}
      />
    </PersonButton>
  );

  return (
    <div
      ref={rootRef}
      id={`msg-${message.id}`}
      data-message-id={message.id}
      className={`group relative px-4 pr-12 ${
        wide
          ? "max-md:pr-4!"
          : "flex gap-4 max-md:gap-3! max-md:px-3! max-md:pr-3!"
      } ${grouped ? "py-[2px]" : "mt-[17px] pt-[2px] pb-[2px]"} ${
        mentioned
          ? "border-l-2 border-[var(--pc-amber)] bg-[var(--pc-mention)] pl-[14px]"
          : "hover:bg-black/[0.06]"
      } ${highlighted ? "pc-flash" : ""} ${message.pending ? "opacity-60" : ""} ${menu || active ? "bg-black/[0.06]" : ""} ${
        active ? "shadow-[inset_2px_0_0_var(--pc-amber)]" : ""
      } ${pull ? "pc-pull" : ""} ${pull?.letGo ? "pc-pull-back" : ""}`}
      onPointerEnter={(e) => {
        if (e.pointerType !== "touch") setNear(true);
      }}
      onPointerLeave={(e) => {
        if (!e.currentTarget.contains(document.activeElement)) setNear(false);
      }}
      onFocus={() => setNear(true)}
      onBlur={(e) => {
        const row = e.currentTarget;
        if (row.contains(e.relatedTarget) || row.matches(":hover")) return;
        setNear(false);
      }}
      onContextMenu={(e) => {
        // The finger that opened it is still there.
        if (held.current) return e.preventDefault();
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
        const page = pageAt(target, e.currentTarget);
        setMenu(
          keyboard
            ? { x: rect.left + 72, y: rect.top + 22, keyboard, page }
            : { x: e.clientX, y: e.clientY, keyboard, page },
        );
      }}
      onTouchStart={(e) => {
        pulling.onTouchStart(e);
        const target = e.target as HTMLElement;
        if (!actionable || target.closest("[role=menu], [role=dialog]")) return;
        const { emoji } =
          target.closest<HTMLElement>("[data-emoji]")?.dataset ?? {};
        const touch = e.touches[0];
        cancelPress();
        held.current = false;
        press.current = setTimeout(() => {
          held.current = true;
          if ("vibrate" in navigator) navigator.vibrate(10);
          if (emoji) setReaction(emoji);
          else
            setMenu({
              ...{ x: touch.clientX, y: touch.clientY, keyboard: false },
              page: pageAt(target, rootRef.current),
            });
        }, LONG_PRESS_MS);
      }}
      onTouchMove={(e) => {
        cancelPress();
        pulling.onTouchMove(e);
      }}
      onTouchEnd={(e) => {
        cancelPress();
        // Lifting the finger that opened the menu is no tap beside the menu.
        if (held.current && e.cancelable) e.preventDefault();
        held.current = false;
        pulling.onTouchEnd();
      }}
      onTouchCancel={() => {
        cancelPress();
        held.current = false;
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
      {!wide ? (
        <div className="w-10 shrink-0">
          {grouped ? (
            <span
              className={`block pt-[3px] text-right text-[11px] text-[var(--pc-text-3)] group-hover:visible! ${active || update ? "visible" : "invisible"}`}
            >
              {shortTime(message.createdAt, is24h)}
            </span>
          ) : (
            face
          )}
        </div>
      ) : (
        !grouped && face
      )}
      <div className="min-w-0 flex-1">
        {message.reply && !grouped && (
          <button
            type="button"
            onClick={() => actions.onJump(message.reply!.id)}
            className={`relative flex max-w-full items-center gap-1.5 text-left text-[13px] text-[var(--pc-text-2)] hover:text-[var(--pc-text)] ${wide ? "mb-1 pl-[38px]" : "-ml-12 mb-0.5 pl-12"}`}
          >
            <span
              className={`absolute top-[9px] h-[10px] rounded-tl-md border-l-2 border-t-2 border-[var(--pc-text-3)] ${wide ? "left-[13px] w-[21px]" : "left-[19px] w-[30px]"}`}
            />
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
            <AuthorBadge
              authorId={message.reply.authorId}
              messageId={message.reply.id}
            />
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
          <div
            className={`flex gap-2 ${wide ? "mb-0.5 h-7 items-center pl-[38px]" : "items-baseline"}`}
          >
            <PersonButton
              person={author}
              className={`truncate font-semibold ${noCard ? "" : "hover:underline"}`}
              style={{ color: roleColor ?? "var(--pc-text)" }}
            >
              {authorName}
            </PersonButton>
            <AuthorBadge authorId={message.authorId} messageId={message.id} />
            <time
              dateTime={message.createdAt}
              title={fullTime(message.createdAt, is24h)}
              className="shrink-0 text-[12px] text-[var(--pc-text-3)]"
            >
              {stamp(message.createdAt, is24h)}
            </time>
            {pin && !message.deleted && <PinMark pin={pin} />}
          </div>
        )}
        {grouped && pin && !message.deleted && <PinMark pin={pin} />}
        {editing ? (
          <MessageEditor
            content={message.content}
            hasFiles={message.attachments.length > 0}
            onSave={(content) => actions.onEdit(message, content)}
            onClose={() => setEditing(false)}
          />
        ) : message.deleted ? (
          <p className="text-[14px] italic text-[var(--pc-text-3)]">
            This message was deleted.
          </p>
        ) : fromCall ? (
          <CallNote id={message.id} content={message.content} own={own} />
        ) : gif ? (
          <GifEmbed url={gif} />
        ) : update ? (
          <WebhookCard
            foldId={foldId}
            newest={newest}
            highlighted={highlighted}
            card={update}
            when={stamp(message.createdAt, is24h)}
            time={
              wide && grouped ? shortTime(message.createdAt, is24h) : undefined
            }
          />
        ) : card ? (
          <BotTaskCard
            card={card}
            words={
              <div className="pc-message-text text-[var(--pc-text)]/95">
                {renderMessage(message.content, who)}
              </div>
            }
          />
        ) : message.content ||
          (message.editedAt && message.attachments.length === 0) ? (
          foldable ? (
            <BotMessage
              id={foldId}
              content={message.content}
              newest={newest}
              highlighted={highlighted}
            >
              {text()}
            </BotMessage>
          ) : (
            text()
          )
        ) : null}
        {message.waiting && (
          <p className="text-[12px] text-[var(--pc-text-3)]">
            Not sent yet. It goes out once the connection is back.{" "}
            <UnsentAction onClick={() => actions.onDiscard(message.id)}>
              Discard
            </UnsentAction>
          </p>
        )}
        {message.held && !message.waiting && (
          <p className="text-[12px] text-[var(--pc-text-2)]">
            That was a lot at once. Your messages will be sent in a moment.
          </p>
        )}
        {message.failed && (
          <p role="alert" className="text-[12px] text-[var(--pc-danger)]">
            Not sent. {message.reason}{" "}
            <UnsentAction onClick={() => actions.onRetry(message.id)}>
              Try again
            </UnsentAction>{" "}
            <UnsentAction onClick={() => actions.onDiscard(message.id)}>
              Discard
            </UnsentAction>
          </p>
        )}
        <MessageFiles message={message} />
        <LinkPreviews message={message} is24h={is24h} />
        {message.reactions.length > 0 && !message.deleted && (
          <Reactions message={message} meId={meId} onToggle={toggle}>
            {waiting && <BotsWaiting works={waiting} />}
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
          </Reactions>
        )}
        {waiting && message.reactions.length === 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            <BotsWaiting works={waiting} />
          </div>
        )}
      </div>

      {actionable &&
        !menu &&
        (near || active || picker?.from === "toolbar") && (
          <MessageToolbar
            pinned={active || picker?.from === "toolbar"}
            time={
              wide && grouped ? shortTime(message.createdAt, is24h) : undefined
            }
            onReact={toggle}
            onAddReaction={(anchor) => openPicker("toolbar", anchor, "right")}
            onReply={() => actions.onReply(message)}
            onForward={
              canForward ? () => actions.onForward!(message) : undefined
            }
            onEdit={canEdit ? startEdit : undefined}
            onMore={(at) => {
              setPicker(null);
              setMenu({ ...at, page: pageAt(null, rootRef.current) });
            }}
          />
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
      {reaction && !message.deleted && (
        <ReactionsDialog
          message={message}
          meId={meId}
          first={reaction}
          onClose={() => setReaction(null)}
        />
      )}
      {menu && actionable && (
        <MessageMenu
          at={menu}
          onReact={toggle}
          onAddReaction={() =>
            setPicker({
              anchor: { x: menu.x, y: menu.y },
              align: "left",
              from: "menu",
            })
          }
          onSeeReactions={
            message.reactions.length > 0
              ? () => setReaction(message.reactions[0].emoji)
              : undefined
          }
          onReply={() => actions.onReply(message)}
          onForward={canForward ? () => actions.onForward!(message) : undefined}
          onCopy={
            message.content && !isWholePage(message.content)
              ? () => actions.onCopy(message)
              : undefined
          }
          page={menu.page}
          onCopyHtml={actions.onCopyHtml}
          onCopyLink={() => actions.onCopyLink(message)}
          pinned={!!pin}
          onPin={
            canPin && isPinnable(message)
              ? () => actions.onPin(message, !pin)
              : undefined
          }
          onEdit={canEdit ? startEdit : undefined}
          onDelete={
            own || canModerate
              ? (skipConfirm) => actions.onDelete(message, skipConfirm)
              : undefined
          }
          onClose={() => {
            // Back to the message list for someone using the keyboard.
            if (menu.keyboard) actions.onKeysBack(message.id);
            setMenu(null);
          }}
        />
      )}
    </div>
  );
});
