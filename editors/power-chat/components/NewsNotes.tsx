/**
 * What is new elsewhere in the chat, while someone uses it: a note for each
 * channel at the top right, which goes away by itself. It takes neither the
 * focus nor the place of the message box, and is read out by screen readers.
 */
import { useEffect, useState } from "react";
import type { News } from "../lib/news.js";
import { noticeWords } from "../lib/notice-words.js";
import { CloseIcon } from "./icons.js";
import { Avatar, IconButton } from "./ui.js";

const STAYS_MS = 7_000;

export function NewsNotes({
  notes,
  hideText,
  isUsed,
  isInCall,
  onOpen,
  onDismiss,
}: {
  notes: News[];
  /** Whether who wrote and what stays hidden for this one. */
  hideText: (news: News) => boolean;
  /** While nobody uses the window, the notes wait for them. */
  isUsed: boolean;
  /** Then the call's own buttons are where the notes would be. */
  isInCall: boolean;
  onOpen: (news: News) => void;
  onDismiss: (channelId: string) => void;
}) {
  return (
    <div
      role="log"
      aria-label="New messages elsewhere"
      aria-live="polite"
      aria-relevant="additions text"
      className={`pointer-events-none absolute right-2 z-40 flex w-[min(348px,calc(100%-16px))] flex-col gap-2 ${
        isInCall ? "top-[124px]" : "top-[60px]"
      }`}
    >
      {notes.map((news) => (
        <Note
          key={news.channelId}
          news={news}
          hideText={hideText(news)}
          isUsed={isUsed}
          onOpen={() => {
            onDismiss(news.channelId);
            onOpen(news);
          }}
          onDismiss={onDismiss}
        />
      ))}
    </div>
  );
}

function Note({
  news,
  hideText,
  isUsed,
  onOpen,
  onDismiss,
}: {
  news: News;
  hideText: boolean;
  isUsed: boolean;
  onOpen: () => void;
  onDismiss: (channelId: string) => void;
}) {
  const { channelId, messageId, author, text } = news;
  const count = news.mention ? 1 : news.count;
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (held || !isUsed) return;
    const timer = setTimeout(() => onDismiss(channelId), STAYS_MS);
    return () => clearTimeout(timer);
    // Each message starts it anew.
  }, [held, isUsed, onDismiss, channelId, messageId]);
  const { title, body } = noticeWords({
    place: news.place,
    name: news.name,
    author: author.name,
    text,
    count,
    hideText,
  });
  return (
    <div
      className="pc-panel-in pointer-events-auto relative rounded-xl border border-[var(--pc-line)] bg-[var(--pc-side)] text-[var(--pc-text)] shadow-[0_16px_48px_rgba(0,0,0,0.45)]"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full items-start gap-3 rounded-xl py-3 pl-3 pr-11 text-left hover:bg-[var(--pc-hover)]"
      >
        {!hideText && (
          <Avatar
            userId={author.id}
            name={author.name}
            color={author.color}
            size={36}
          />
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-semibold leading-5">
            {title}
          </span>
          {body && (
            <span className="line-clamp-2 break-words text-[13.5px] leading-5 text-[var(--pc-text-2)]">
              {body}
            </span>
          )}
        </span>
      </button>
      <IconButton
        label="Dismiss"
        onClick={() => onDismiss(channelId)}
        className="absolute! right-1.5 top-1.5"
      >
        <CloseIcon size={16} />
      </IconButton>
    </div>
  );
}
