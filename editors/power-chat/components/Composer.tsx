import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Attachment, ChatMessage, Gif } from "../lib/api.js";
import type { ServiceBot } from "../lib/bot-directory.js";
import { pageName } from "../lib/code-block.js";
import { useNarrow } from "../lib/narrow.js";
import { drafts } from "../lib/drafts.js";
import { isForWord, isSendKey } from "../lib/enter.js";
import { after, prompts } from "../lib/prompts.js";
import { useEmoticons } from "../lib/use-emoticons.js";
import { watchSizes } from "../lib/keep-place.js";
import { showCaret } from "../lib/keyboard.js";
import { isWholePage } from "../lib/message-text.js";
import { useNames } from "../lib/profiles.js";
import { activeMention, insertMention } from "../lib/mentions.js";
import type { Uploads } from "../lib/uploads.js";
import { CloseIcon, PlusCircleIcon, SendIcon, SmileIcon } from "./icons.js";
import { AuthorBadge } from "./ui.js";
import { ComposerMore, GifBadge } from "./ComposerMore.js";
import { EmojiPicker } from "./EmojiPicker.js";
import { GifPicker } from "./GifPicker.js";
import { DropField } from "./DropField.js";
import { UploadTray } from "./UploadTray.js";
import {
  candidatesFor,
  handleOf,
  MENTION_LIST_ID,
  MentionSuggestions,
  mentionOptionId,
  type MentionCandidate,
} from "./MentionSuggestions.js";

const MAX = 4000;

export function Composer({
  channelName,
  disabledReason,
  replyTo,
  onCancelReply,
  onSend,
  onTyping,
  typingNames,
  members = [],
  recentAuthors = [],
  services = [],
  uploads,
  filesOver = false,
  mostFiles = 10,
  gifs = false,
  onSendGif,
  mentionsAll,
  chat,
  above,
  asks,
  works,
  working = false,
}: {
  channelName: string;
  disabledReason: string | null;
  replyTo: ChatMessage | null;
  onCancelReply: () => void;
  /** `later`: it had waited for its files, and nobody pressed anything now. */
  onSend: (content: string, attachments: Attachment[], later: boolean) => void;
  onTyping: () => void;
  typingNames: string[];
  /** Who an @mention can name here: everyone who can see the channel. */
  members?: MentionCandidate[];
  /** Whether whoever writes here may use @everyone and @here. */
  mentionsAll?: boolean;
  /** Who spoke here lately, most recent first, to rank suggestions. */
  recentAuthors?: string[];
  /** The webhooks that a message here can start with. */
  services?: readonly ServiceBot[];
  /** Files waiting to go with the next message, when files are on. */
  uploads?: Uploads;
  /** Whether files are being dragged over the window. */
  filesOver?: boolean;
  /** So many go with one message. */
  mostFiles?: number;
  /** Whether GIF search is on. */
  gifs?: boolean;
  onSendGif?: (gif: Gif) => void;
  /** Which chat it writes in: what isn't sent waits there. */
  chat: string;
  /** What to tell whoever writes this, over the box. */
  above?: (text: string) => ReactNode;
  /** A bot that waits for whoever writes here, right on top of the box. */
  asks?: ReactNode;
  /** What bots are doing, beside who is typing. */
  works?: ReactNode;
  /** Whether one does. */
  working?: boolean;
}) {
  const [text, setText] = useState(() => drafts.get(chat));
  useEffect(() => drafts.set(chat, text), [chat, text]);
  const [caret, setCaret] = useState(0);
  const [selected, setSelected] = useState(0);
  // The @word whose suggestions Escape closed, until the caret leaves it.
  const [dismissed, setDismissed] = useState<number | null>(null);
  // The emoji button while its picker is open.
  const [picking, setPicking] = useState<HTMLElement | null>(null);
  // The GIF button while its picker is open.
  const [pickingGif, setPickingGif] = useState<HTMLElement | null>(null);
  const [focused, setFocused] = useState(false);
  // What was sent while its files go up. A change to it takes that back.
  const [going, setGoing] = useState<{
    text: string;
    files: string;
    replyId: string | undefined;
  } | null>(null);
  // Until then the browser's caret says nothing about where to write.
  const visited = useRef(false);
  // On a phone, whether the list with the other buttons is open.
  const [more, setMore] = useState(false);
  const narrow = useNarrow();
  const fileInput = useRef<HTMLInputElement>(null);
  const pendingCaret = useRef<number | null>(null);
  const files = uploads?.items ?? [];
  const ref = useRef<HTMLTextAreaElement>(null);
  const lastTyping = useRef(0);
  const emoticons = useEmoticons(ref, text, setText);

  const answering = useRef(replyTo);
  useEffect(() => {
    // Not for one kept from before: on a phone the keyboard would come up.
    if (replyTo && replyTo !== answering.current) ref.current?.focus();
    answering.current = replyTo;
  }, [replyTo]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  }, [text]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return watchSizes({ box: el, list: el }, () => showCaret(el));
  }, []);

  const nameOf = useNames();
  const mention = activeMention(text, caret);
  const open = mention !== null && mention.start !== dismissed;
  const suggestions = open
    ? candidatesFor(
        text,
        mention,
        members,
        recentAuthors,
        services,
        mentionsAll,
      )
    : [];
  const showing = suggestions.length > 0;
  const current = Math.min(selected, suggestions.length - 1);

  const track = (el: HTMLTextAreaElement) => {
    setCaret(el.selectionStart);
    // Leaving the @word forgets that its suggestions were closed.
    if (!activeMention(el.value, el.selectionStart)) setDismissed(null);
  };

  const choose = (item: MentionCandidate) => {
    if (!mention) return;
    const next = insertMention(text, mention.start, caret, handleOf(item));
    pendingCaret.current = next.caret;
    setText(next.text);
    setCaret(next.caret);
    setSelected(0);
  };

  const insertEmoji = (emoji: string) => {
    const el = ref.current;
    const [start, end] =
      el && visited.current
        ? [el.selectionStart, el.selectionEnd]
        : [text.length, text.length];
    const next = start + emoji.length;
    pendingCaret.current = next;
    setText(text.slice(0, start) + emoji + text.slice(end));
    setCaret(next);
  };

  // Put the caret after an inserted mention or emoji, before any further key
  // lands.
  useLayoutEffect(() => {
    const el = ref.current;
    const at = pendingCaret.current;
    if (!el || at === null) return;
    pendingCaret.current = null;
    el.focus();
    el.setSelectionRange(at, at);
  }, [text]);

  // A question from a bot's card lands here, and waits to be sent.
  useEffect(() => {
    if (disabledReason) return;
    return prompts.listen((words) => {
      const el = ref.current;
      if (!el) return;
      const next = after(el.value, words);
      pendingCaret.current = next.length;
      setText(next);
      setCaret(next.length);
      // The same words again change nothing, but the box takes the keyboard.
      el.focus();
    }, chat);
  }, [disabledReason, chat]);

  const hasFiles = uploads?.ready ?? false;
  const waiting =
    uploads && (uploads.uploading || uploads.making || uploads.asking);
  const canSend =
    !disabledReason &&
    !waiting &&
    text.length <= MAX &&
    (text.trim().length > 0 || hasFiles);
  /** Those that get smaller: an original is only looked into. */
  const shrinking = files.filter(
    ({ status, chosen }) => status === "making" && chosen !== "original",
  );
  const failed = files.some(({ status }) => status === "error");
  /** All that it waits for is on its way up. */
  const canGoLater =
    !disabledReason &&
    !!uploads?.uploading &&
    !uploads.making &&
    !uploads.asking &&
    !failed &&
    text.length <= MAX;
  const now = {
    text,
    files: files.map(({ key }) => key).join(" "),
    replyId: replyTo?.id,
  };

  const send = (later = false) => {
    const content = emoticons.finish(text).trim();
    if (content.length > MAX) return;
    if (canGoLater) return setGoing(now);
    if (!canSend) return;
    onSend(content, uploads?.take() ?? [], later);
    setText("");
    setCaret(0);
    emoticons.done();
  };

  // Before any further key lands, or that one could send it a second time.
  useLayoutEffect(() => {
    if (!going) return;
    const same =
      going.text === now.text &&
      going.files === now.files &&
      going.replyId === now.replyId;
    if (same && canGoLater) return;
    setGoing(null);
    if (same && !failed) send(true);
  });

  const withFiles = uploads?.enabled ?? false;
  const withGifs = gifs && onSendGif !== undefined;
  const chooseFiles = () => fileInput.current?.click();
  // While somebody writes on a phone, the words get the room of the buttons.
  // A picker that opened there has to keep its place, though the field lost
  // the focus to it. Emoji alone take no more room than the list would.
  const writing =
    focused ||
    text !== "" ||
    more ||
    [picking, pickingGif].some((at) => at?.dataset.more !== undefined);
  const folded = narrow && writing && (withFiles || withGifs);

  const typingLine =
    typingNames.length === 0
      ? null
      : typingNames.length === 1
        ? `${typingNames[0]} is typing`
        : typingNames.length === 2
          ? `${typingNames[0]} and ${typingNames[1]} are typing`
          : "Several people are typing";

  return (
    // Without room for all of it, files and text get lower and scroll, down to
    // one line. The lists that open above it are outside of what scrolls.
    <div className="relative flex min-h-0 flex-col justify-end px-4 pb-1 max-md:px-2!">
      {showing && mention && (
        <MentionSuggestions
          query={mention.query}
          items={suggestions}
          selected={current}
          onHover={setSelected}
          onChoose={choose}
        />
      )}
      {above?.(text)}
      {asks}
      <div className="relative flex min-h-0 flex-col justify-end">
        {filesOver && uploads?.enabled && !disabledReason && (
          <DropField most={mostFiles} onFiles={uploads.add} />
        )}
        {replyTo && (
          <div
            className={`flex items-center justify-between ${asks ? "" : "rounded-t-xl"} bg-[#231e33] px-4 py-2 text-[13.5px] text-[var(--pc-text-2)]`}
          >
            <span className="truncate">
              Replying to{" "}
              <span className="font-semibold text-[var(--pc-text)]">
                {nameOf(replyTo.authorId, replyTo.authorName)}
              </span>{" "}
              <AuthorBadge authorId={replyTo.authorId} messageId={replyTo.id} />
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
        {files.length > 0 && uploads && (
          <div
            className={`pc-scroll min-h-0 overflow-y-auto bg-[var(--pc-input)] ${replyTo || asks ? "" : "rounded-t-xl"} border-b border-[var(--pc-line)]`}
          >
            <UploadTray
              items={files}
              onRemove={uploads.remove}
              onChoose={uploads.choose}
              onSendAsIs={uploads.sendAsIs}
            />
            {waiting && (
              <p
                role="status"
                className="px-3 pb-2 text-[12px] text-[var(--pc-text-3)]"
              >
                {uploads.asking
                  ? "One file waits for your answer."
                  : uploads.making
                    ? shrinking.length === 0
                      ? "You can send once the files are ready."
                      : shrinking.every((f) => f.originalTooLarge)
                        ? "You can send once the files are smaller."
                        : "You can send once the files are smaller, or choose Original."
                    : going
                      ? "Stay here: the message goes out once the files are up. To stop it, change the text or remove a file."
                      : canGoLater
                        ? "Uploading… You can send already: the message goes out once the files are up."
                        : "You can send once the files are up."}
              </p>
            )}
          </div>
        )}
        <div
          className={`relative flex min-h-[46px] items-end gap-2 bg-[var(--pc-input)] px-3 py-2 ${asks || replyTo || files.length > 0 ? "rounded-b-xl" : "rounded-xl"} ${
            disabledReason ? "opacity-60" : ""
          }`}
        >
          {folded && (
            <ComposerMore
              open={more}
              disabled={!!disabledReason}
              onOpen={(open) => {
                // The picker leaves a tap on the button it came from to this.
                if (!picking && !pickingGif) return setMore(open);
                setPicking(null);
                setPickingGif(null);
              }}
              onFiles={withFiles ? chooseFiles : undefined}
              onGif={withGifs ? setPickingGif : undefined}
              onEmoji={setPicking}
            />
          )}
          {uploads && withFiles && (
            <>
              {!folded && (
                <button
                  type="button"
                  aria-label="Attach files"
                  title="Attach files"
                  disabled={!!disabledReason}
                  onClick={chooseFiles}
                  className="rounded-md p-1 text-[var(--pc-text-2)] transition hover:text-[var(--pc-text)]"
                >
                  <PlusCircleIcon size={22} />
                </button>
              )}
              <input
                ref={fileInput}
                type="file"
                multiple
                hidden
                tabIndex={-1}
                onChange={(e) => {
                  uploads.add([...(e.target.files ?? [])]);
                  e.target.value = "";
                  ref.current?.focus();
                }}
              />
            </>
          )}
          <div className="flex min-w-0 flex-1 flex-col justify-end self-stretch">
            <textarea
              ref={ref}
              value={text}
              disabled={!!disabledReason}
              rows={1}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={showing}
              aria-controls={showing ? MENTION_LIST_ID : undefined}
              aria-activedescendant={
                showing ? mentionOptionId(current) : undefined
              }
              onFocus={() => {
                visited.current = true;
                setFocused(true);
              }}
              onBlur={() => setFocused(false)}
              onSelect={(e) => track(e.currentTarget)}
              onPaste={(e) => {
                if (!uploads?.enabled) return;
                const pasted = [...e.clipboardData.files];
                const page = e.clipboardData.getData("text/plain");
                // Longer than a message may be, a web page goes along as a file.
                if (
                  pasted.length === 0 &&
                  page.length > MAX &&
                  isWholePage(page)
                )
                  pasted.push(
                    new File([page], pageName(page), { type: "text/html" }),
                  );
                if (pasted.length > 0) {
                  e.preventDefault();
                  uploads.add(pasted);
                }
              }}
              onChange={(e) => {
                emoticons.onChange(e);
                track(e.target);
                setSelected(0);
                const now = Date.now();
                if (e.target.value && now - lastTyping.current > 3000) {
                  lastTyping.current = now;
                  onTyping();
                }
              }}
              onKeyDown={(e) => {
                emoticons.onKeyDown(e);
                if (showing) {
                  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    const step = e.key === "ArrowDown" ? 1 : -1;
                    setSelected(
                      (current + step + suggestions.length) %
                        suggestions.length,
                    );
                    return;
                  }
                  if (
                    (e.key === "Enter" || e.key === "Tab") &&
                    !e.shiftKey &&
                    !isForWord(e)
                  ) {
                    e.preventDefault();
                    choose(suggestions[current]);
                    return;
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setDismissed(mention?.start ?? null);
                    return;
                  }
                }
                if (isSendKey(e)) {
                  e.preventDefault();
                  send();
                }
                if (e.key === "Escape" && replyTo) onCancelReply();
              }}
              placeholder={disabledReason ?? `Message ${channelName}`}
              aria-label={`Message ${channelName}`}
              className="pc-scroll max-h-[240px] min-h-[26px] w-full resize-none bg-transparent py-[3px] text-[15px] leading-[1.45] outline-none placeholder:text-[var(--pc-text-3)] max-md:max-h-[min(168px,40dvh,100dvh-210px)]! max-md:text-base! max-md:leading-6!"
            />
          </div>
          {text.length > MAX - 400 && (
            <span
              className={`pb-1 text-[12px] tabular-nums ${text.length > MAX ? "text-[var(--pc-danger)]" : "text-[var(--pc-text-3)]"}`}
            >
              {MAX - text.length}
            </span>
          )}
          {gifs && onSendGif && (
            <>
              {!folded && (
                <button
                  type="button"
                  aria-label="Send a GIF"
                  title="Send a GIF"
                  disabled={!!disabledReason}
                  onClick={(e) => {
                    const button = e.currentTarget;
                    setPickingGif((open) => (open ? null : button));
                  }}
                  // As tall as the icon buttons beside it, the badge centred in it.
                  className="flex h-[30px] items-center rounded-md px-0.5 text-[var(--pc-text-2)] transition hover:text-[var(--pc-amber)]"
                >
                  <GifBadge />
                </button>
              )}
              {pickingGif && (
                <GifPicker
                  anchor={pickingGif}
                  onPick={(gif) => {
                    setPickingGif(null);
                    onSendGif(gif);
                    ref.current?.focus();
                  }}
                  onClose={() => setPickingGif(null)}
                />
              )}
            </>
          )}
          {!folded && (
            <button
              type="button"
              aria-label="Insert emoji"
              title="Insert emoji"
              disabled={!!disabledReason}
              onClick={(e) => {
                const button = e.currentTarget;
                setPicking((open) => (open ? null : button));
              }}
              className="rounded-md p-1 text-[var(--pc-text-2)] transition hover:text-[var(--pc-amber)]"
            >
              <SmileIcon size={22} />
            </button>
          )}
          {picking && (
            <EmojiPicker
              anchor={picking}
              align="right"
              onPick={(emoji) => {
                insertEmoji(emoji);
                setPicking(null);
                ref.current?.focus();
              }}
              onClose={() => setPicking(null)}
            />
          )}
          <button
            type="button"
            aria-label="Send message"
            title="Send"
            disabled={!canSend && !canGoLater}
            // The field keeps the focus, and a phone its keyboard, for the next one.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => send()}
            className="rounded-lg bg-[var(--pc-amber)] p-1.5 text-[var(--pc-amber-ink)] transition enabled:hover:brightness-110 disabled:bg-transparent disabled:text-[var(--pc-text-3)]"
          >
            <SendIcon size={18} />
          </button>
        </div>
      </div>
      <div className="relative flex min-h-6 shrink-0 items-center gap-1.5 px-1 text-[12.5px] text-[var(--pc-text-2)]">
        {(typingLine || working) && (
          <span aria-hidden="true" className="flex items-center gap-[3px]">
            <span className="pc-typing-dot" />
            <span className="pc-typing-dot" />
            <span className="pc-typing-dot" />
          </span>
        )}
        <span
          aria-live="polite"
          className="min-w-0 truncate font-semibold text-[var(--pc-text)] empty:hidden"
        >
          {typingLine}
        </span>
        {works}
      </div>
    </div>
  );
}
