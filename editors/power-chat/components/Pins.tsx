/**
 * Pinned messages: the button in a chat's header with the list it opens, and
 * the mark on a message that is pinned. On a phone the list fills the screen.
 */
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { ChatMessage, Pin } from "../lib/api.js";
import { useBack } from "../lib/back.js";
import { useMeetsBots } from "../lib/chat.js";
import { gifOf, isImage } from "../lib/files.js";
import { isEmojiOnly, renderMessage, stamp } from "../lib/format.js";
import type { Mentioned } from "../lib/mentions.js";
import { useNarrow } from "../lib/narrow.js";
import { namesOf, type PinBook } from "../lib/pins.js";
import { useBot, useNames } from "../lib/profiles.js";
import { isBot } from "../lib/bots.js";
import { hasArrived, isWebhook } from "../lib/webhooks.js";
import { CloseIcon, FileIcon, PinIcon } from "./icons.js";
import { Shot } from "./LinkPreviews.js";
import { GifEmbed } from "./MessageFiles.js";
import { Avatar, GhostButton, IconButton, AuthorBadge } from "./ui.js";

/** On a message that is pinned: that it is, and who did it. */
export function PinMark({ pin }: { pin: Pin }) {
  const nameOf = useNames();
  return (
    // Beside a name it is what gets shorter, not the name.
    <span className="flex min-w-3 shrink-[999] items-baseline gap-1 text-[12px] text-[var(--pc-text-3)]">
      <PinIcon
        size={12}
        className="shrink-0 translate-y-[2px] text-[var(--pc-amber)]"
      />
      <span className="truncate">
        Pinned by {nameOf(pin.pinnedById, pin.pinnedByName)}
      </span>
    </span>
  );
}

type ListProps = {
  /** The newest first. */
  pins: readonly Pin[];
  /** Whether they couldn't be loaded just now. */
  failed: boolean;
  book: PinBook;
  /** The person looking, as @mentions in this author's messages read them. */
  whoFor: (authorId: string) => Mentioned;
  is24h: boolean;
  canPin: boolean;
  onUnpin: (message: ChatMessage) => void;
  onJump: (messageId: string, byKeyboard: boolean) => void;
};

export function PinnedMessages(props: ListProps) {
  const { pins } = props;
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback((giveBack = false) => {
    setOpen(false);
    if (giveBack) button.current?.focus({ preventScroll: true });
  }, []);
  useBack(useNarrow() && open, close);
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={
          pins.length > 0
            ? `Pinned messages (${pins.length})`
            : "Pinned messages"
        }
        title="Pinned messages"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={`relative inline-flex items-center justify-center rounded-md p-1.5 transition-colors hover:bg-[var(--pc-hover)] hover:text-[var(--pc-text)] ${
          open ? "text-[var(--pc-text)]" : "text-[var(--pc-text-2)]"
        }`}
      >
        <PinIcon size={20} />
        {pins.length > 0 && (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--pc-raised)] px-1 text-[10px] font-semibold tabular-nums text-[var(--pc-text)] ring-2 ring-[var(--pc-chat)]"
          >
            {pins.length}
          </span>
        )}
      </button>
      {open && <PinList {...props} button={button} onClose={close} />}
    </>
  );
}

function PinList({
  pins,
  failed,
  book,
  whoFor,
  is24h,
  canPin,
  onUnpin,
  onJump,
  button,
  onClose,
}: ListProps & {
  button: React.RefObject<HTMLButtonElement | null>;
  /** With `giveBack` the button that opened it gets the focus. */
  onClose: (giveBack?: boolean) => void;
}) {
  const narrow = useNarrow();
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => book.list(), [book]);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target) || button.current?.contains(target))
        return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose(true);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [button, onClose]);

  /** The arrow keys go from one message to the next. */
  const onKeyDown = (e: ReactKeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    const all = [
      ...(ref.current?.querySelectorAll<HTMLElement>("[data-pin]") ?? []),
    ];
    const at = all.findIndex((el) =>
      el.parentElement?.contains(document.activeElement),
    );
    const next = at < 0 ? (step > 0 ? 0 : all.length - 1) : at + step;
    if (!all[next]) return;
    e.preventDefault();
    all[next].focus();
  };

  const loaded = useMemo(
    () =>
      pins.flatMap(({ message, ...pin }) =>
        message ? [{ ...pin, message }] : [],
      ),
    [pins],
  );
  useMeetsBots(useMemo(() => loaded.map(({ message }) => message), [loaded]));
  const waiting = loaded.length < pins.length;

  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal={narrow}
      aria-labelledby={titleId}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className={`flex flex-col bg-[var(--pc-side)] text-[var(--pc-text)] outline-none! ${
        narrow
          ? "pc-sheet-in fixed inset-0 z-50 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
          : "pc-panel-in absolute top-[calc(100%+4px)] right-4 z-40 max-h-[min(640px,calc(100vh-140px))] w-[min(420px,calc(100%-32px))] overflow-hidden rounded-xl border border-[var(--pc-line)] shadow-[0_24px_80px_rgba(0,0,0,0.5)]"
      }`}
    >
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-black/25 px-4 max-md:pr-2!">
        <h2
          id={titleId}
          className="flex min-w-0 items-center gap-2 text-[15px] font-semibold"
        >
          <PinIcon size={18} className="shrink-0 text-[var(--pc-text-3)]" />
          Pinned messages
        </h2>
        <IconButton
          label="Close"
          onClick={() => onClose(true)}
          className="max-md:h-11! max-md:w-11!"
        >
          <CloseIcon size={18} />
        </IconButton>
      </div>
      <div className="pc-scroll min-h-0 flex-1 overflow-y-auto p-3">
        {pins.length === 0 && (
          <p className="px-1 py-6 text-center text-[14px] text-[var(--pc-text-2)]">
            {canPin
              ? `Nothing is pinned yet. ${narrow ? "Hold" : "Right-click"} a message and choose Pin message.`
              : "Nothing is pinned yet. Whoever manages messages here can pin some."}
          </p>
        )}
        <ul className="space-y-2">
          {loaded.map((pin) => (
            <PinEntry
              key={pin.messageId}
              pin={pin}
              who={whoFor(pin.message.authorId)}
              is24h={is24h}
              onJump={(byKeyboard) => {
                onClose();
                onJump(pin.messageId, byKeyboard);
              }}
              onUnpin={
                canPin
                  ? () => {
                      // The entry goes, and its button with the focus.
                      ref.current?.focus({ preventScroll: true });
                      onUnpin(pin.message);
                    }
                  : undefined
              }
            />
          ))}
        </ul>
        {waiting &&
          (failed ? (
            <p
              role="alert"
              className="py-4 text-center text-[14px] text-[var(--pc-text-2)]"
            >
              The messages didn't load.
              <GhostButton onClick={() => void book.refresh()}>
                Try again
              </GhostButton>
            </p>
          ) : (
            <div
              role="status"
              aria-label="Loading"
              className="pc-shimmer h-20 rounded-lg bg-[var(--pc-chat)]"
            />
          ))}
      </div>
    </div>
  );
}

function PinEntry({
  pin,
  who,
  is24h,
  onJump,
  onUnpin,
}: {
  pin: Pin & { message: ChatMessage };
  who: Mentioned;
  is24h: boolean;
  onJump: (byKeyboard: boolean) => void;
  onUnpin?: () => void;
}) {
  const { message } = pin;
  const nameOf = useNames();
  const isKnownBot = !!useBot(message.authorId);
  const bot = isKnownBot || isBot(message.authorId);
  const name = nameOf(message.authorId, message.authorName);
  const at = stamp(message.createdAt, is24h);
  const gif = gifOf(message.content);
  const pictures = message.attachments.filter((f) => isImage(f.mimeType));
  const [picture] = pictures;
  const others = message.attachments.filter((file) => file !== picture);
  return (
    <li className="relative rounded-lg bg-[var(--pc-chat)] transition hover:bg-[var(--pc-hover)]">
      {/* All of it leads to the message, but for the links in its text. */}
      <button
        type="button"
        data-pin
        aria-label={`Go to the message from ${name}${hasArrived(message.id) ? " (incoming)" : bot ? " (bot)" : isWebhook(message.authorId) ? " (webhook)" : ""}, ${at}`}
        // Pressed with a key, a button is clicked without a pointer.
        onClick={(e) => onJump(e.detail === 0)}
        className="absolute inset-0 rounded-lg"
      />
      <div className="pointer-events-none relative flex gap-3 p-3">
        <Avatar
          userId={message.authorId}
          name={name}
          color={message.authorColor}
          size={32}
        />
        <div className="min-w-0 flex-1">
          <div className={`flex items-baseline gap-2 ${onUnpin ? "pr-7" : ""}`}>
            <span className="truncate text-[14px] font-semibold">{name}</span>
            <AuthorBadge authorId={message.authorId} messageId={message.id} />
            <time
              dateTime={message.createdAt}
              className="shrink-0 text-[11.5px] text-[var(--pc-text-3)]"
            >
              {at}
            </time>
          </div>
          {gif ? (
            <GifEmbed url={gif} />
          ) : (
            message.content && (
              <div
                className={`pc-message-text line-clamp-8 max-h-[260px] [&_a]:pointer-events-auto! ${
                  isEmojiOnly(message.content)
                    ? "text-[28px] leading-[1.2]"
                    : "text-[14px]"
                }`}
              >
                {renderMessage(message.content, who)}
              </div>
            )
          )}
          {picture && <Shot message={message} file={picture} />}
          {others.length > 0 && (
            <p className="mt-1.5 flex items-center gap-1.5 text-[13px] text-[var(--pc-text-2)]">
              <FileIcon size={15} className="shrink-0" />
              <span className="min-w-0 break-words">{namesOf(others)}</span>
            </p>
          )}
          <p className="mt-1.5 truncate text-[12px] text-[var(--pc-text-3)]">
            Pinned by {nameOf(pin.pinnedById, pin.pinnedByName)},{" "}
            {stamp(pin.pinnedAt, is24h)}
          </p>
        </div>
      </div>
      {onUnpin && (
        <button
          type="button"
          aria-label={`Unpin the message from ${name}`}
          title="Unpin"
          onClick={onUnpin}
          className="absolute top-1.5 right-1.5 flex h-7 w-7 items-center justify-center rounded-md text-[var(--pc-text-3)] transition hover:bg-[var(--pc-raised)] hover:text-[var(--pc-text)] max-md:top-0! max-md:right-0! max-md:h-11! max-md:w-11!"
        >
          <CloseIcon size={15} />
        </button>
      )}
    </li>
  );
}
