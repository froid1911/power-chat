import { useEffect, useRef, useState } from "react";
import type { ChatMessage } from "../lib/api.js";
import { expandShortcodes } from "../lib/format.js";
import { CloseIcon, SendIcon, SmileIcon } from "./icons.js";
import { EmojiPicker } from "./EmojiPicker.js";

const MAX = 4000;

export function Composer({
  channelName,
  disabledReason,
  replyTo,
  onCancelReply,
  onSend,
  onTyping,
  typingNames,
}: {
  channelName: string;
  disabledReason: string | null;
  replyTo: ChatMessage | null;
  onCancelReply: () => void;
  onSend: (content: string) => void;
  onTyping: () => void;
  typingNames: string[];
}) {
  const [text, setText] = useState("");
  const [picking, setPicking] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const lastTyping = useRef(0);

  useEffect(() => {
    if (replyTo) ref.current?.focus();
  }, [replyTo]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  }, [text]);

  const send = () => {
    const content = expandShortcodes(text).trim();
    if (!content || content.length > MAX) return;
    onSend(content);
    setText("");
  };

  const typingLine =
    typingNames.length === 0
      ? null
      : typingNames.length === 1
        ? `${typingNames[0]} is typing`
        : typingNames.length === 2
          ? `${typingNames[0]} and ${typingNames[1]} are typing`
          : "Several people are typing";

  return (
    <div className="shrink-0 px-4 pb-1">
      {replyTo && (
        <div className="flex items-center justify-between rounded-t-xl bg-[#231e33] px-4 py-2 text-[13.5px] text-[var(--pc-text-2)]">
          <span className="truncate">
            Replying to{" "}
            <span className="font-semibold text-[var(--pc-text)]">
              {replyTo.authorName}
            </span>
          </span>
          <button
            type="button"
            onClick={onCancelReply}
            aria-label="Cancel reply"
            className="rounded p-0.5 hover:bg-[var(--pc-hover)] hover:text-[var(--pc-text)]"
          >
            <CloseIcon size={16} />
          </button>
        </div>
      )}
      <div
        className={`relative flex items-end gap-2 bg-[var(--pc-input)] px-3 py-2 ${replyTo ? "rounded-b-xl" : "rounded-xl"} ${
          disabledReason ? "opacity-60" : ""
        }`}
      >
        <textarea
          ref={ref}
          value={text}
          disabled={!!disabledReason}
          rows={1}
          maxLength={MAX + 200}
          onChange={(e) => {
            setText(e.target.value);
            const now = Date.now();
            if (e.target.value && now - lastTyping.current > 3000) {
              lastTyping.current = now;
              onTyping();
            }
          }}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              send();
            }
            if (e.key === "Escape" && replyTo) onCancelReply();
          }}
          placeholder={disabledReason ?? `Message #${channelName}`}
          aria-label={`Message #${channelName}`}
          className="pc-scroll max-h-[240px] min-h-[26px] flex-1 resize-none bg-transparent py-[3px] text-[15px] leading-[1.45] outline-none placeholder:text-[var(--pc-text-3)]"
        />
        {text.length > MAX - 400 && (
          <span
            className={`pb-1 text-[12px] tabular-nums ${text.length > MAX ? "text-[var(--pc-danger)]" : "text-[var(--pc-text-3)]"}`}
          >
            {MAX - text.length}
          </span>
        )}
        <div className="relative">
          <button
            type="button"
            aria-label="Insert emoji"
            title="Insert emoji"
            disabled={!!disabledReason}
            onClick={() => setPicking((v) => !v)}
            className="rounded-md p-1 text-[var(--pc-text-2)] transition hover:text-[var(--pc-amber)]"
          >
            <SmileIcon size={22} />
          </button>
          {picking && (
            <EmojiPicker
              onPick={(emoji) => {
                setText((t) => t + emoji);
                setPicking(false);
                ref.current?.focus();
              }}
              onClose={() => setPicking(false)}
            />
          )}
        </div>
        <button
          type="button"
          aria-label="Send message"
          title="Send"
          disabled={!text.trim() || !!disabledReason || text.length > MAX}
          onClick={send}
          className="rounded-lg bg-[var(--pc-amber)] p-1.5 text-[var(--pc-amber-ink)] transition enabled:hover:brightness-110 disabled:bg-transparent disabled:text-[var(--pc-text-3)]"
        >
          <SendIcon size={18} />
        </button>
      </div>
      <div
        className="flex h-6 items-center gap-1.5 px-1 text-[12.5px] text-[var(--pc-text-2)]"
        aria-live="polite"
      >
        {typingLine && (
          <>
            <span className="flex items-center gap-[3px]">
              <span className="pc-typing-dot" />
              <span className="pc-typing-dot" />
              <span className="pc-typing-dot" />
            </span>
            <span>
              <span className="font-semibold text-[var(--pc-text)]">
                {typingLine}
              </span>
            </span>
          </>
        )}
      </div>
    </div>
  );
}
