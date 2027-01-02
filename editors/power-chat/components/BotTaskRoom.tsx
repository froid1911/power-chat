/**
 * The room of a bot's longer work: its steps, what it noted, its questions,
 * its files, and a box to tell it something. Beside the chat where there is
 * room for both, and over it where there isn't.
 */
import {
  memo,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Attachment, BotEntry, BotTask, ChatMessage } from "../lib/api.js";
import type { InlineVideo } from "../lib/playback.js";
import { useBack } from "../lib/back.js";
import { isOver } from "../lib/bot-tasks.js";
import { useBotRoom, useBotTask, useChat } from "../lib/chat.js";
import { usd } from "../lib/bots.js";
import { useClock24h } from "../lib/clock.js";
import { drafts } from "../lib/drafts.js";
import { isSendKey } from "../lib/enter.js";
import { inGallery } from "../lib/file-kinds.js";
import { dayKey, renderMessage, shortTime, stamp } from "../lib/format.js";
import { useKeepsFocus } from "../lib/keep-focus.js";
import { followsEnd, watchSizes } from "../lib/keep-place.js";
import type { Mentioned } from "../lib/mentions.js";
import { useNarrow, useRoomy } from "../lib/narrow.js";
import { useBotFaces, useNames } from "../lib/profiles.js";
import { useSwipe } from "../lib/swipe.js";
import { type Rights, TaskDeskContext } from "../lib/task-desk.js";
import {
  answerTo,
  atNow,
  endingOf,
  progressOf,
  saidOf,
} from "../lib/task-words.js";
import { CodeBlock } from "./CodeBlock.js";
import { CopiesCode } from "./CopyCode.js";
import {
  ArrowDownIcon,
  CheckIcon,
  ChevronIcon,
  CloseIcon,
  MinusIcon,
  SendIcon,
} from "./icons.js";
import { MessageFiles, OpenPicture } from "./MessageFiles.js";
import { PictureViewer } from "./parts.js";
import { AskOptions, Bar, Facts, StopTask } from "./task-parts.js";
import { Avatar, GhostButton, IconButton } from "./ui.js";

const itself = (panel: HTMLElement) => panel;
/** As long as the server takes. */
const MAX_WORDS = 1000;

type Colors = (userId: string) => string | null;

export function BotTaskRoom({
  taskId,
  who,
  colorOf,
  onClose,
  onJump,
}: {
  taskId: string;
  /** The person looking, as @mentions read them. */
  who: Mentioned;
  colorOf: Colors;
  onClose: () => void;
  /** Shows a message of the chat. */
  onJump: (messageId: string) => void;
}) {
  const { rooms } = useChat();
  const desk = useContext(TaskDeskContext)!;
  const nameOf = useNames();
  const roomy = useRoomy();
  const narrow = useNarrow();
  useBack(!roomy, onClose);
  useEffect(() => rooms.open(taskId), [rooms, taskId]);
  const { room, failed } = useBotRoom(taskId);
  // The task is told live, and the rest is asked for once it has changed.
  const heard = useBotTask(taskId);
  const task = heard === null ? null : (heard ?? room?.task);
  const gone = task === null || room === null;
  const titleId = useId();

  const ref = useRef<HTMLElement>(null);
  const [opener] = useState(() => document.activeElement);
  const hadFocus = useRef(false);
  useLayoutEffect(() => {
    const panel = ref.current;
    panel?.focus({ preventScroll: true });
    // Asked while it is still in the page, and given back once it isn't: until
    // then the chat behind it takes no focus.
    return () => {
      hadFocus.current = !!panel?.contains(document.activeElement);
    };
  }, [taskId]);
  useEffect(
    () => () => {
      if (!hadFocus.current) return;
      // The card may have become a line since, with another button.
      const back =
        opener instanceof HTMLElement &&
        opener !== document.body &&
        opener.isConnected
          ? opener
          : document.querySelector<HTMLElement>(
              `[data-task-open="${CSS.escape(taskId)}"]`,
            );
      back?.focus({ preventScroll: true });
    },
    [opener, taskId],
  );
  const keeps = useKeepsFocus(ref, itself);
  const swipe = useSwipe(narrow, (to) => {
    if (to === "right") onClose();
  });
  const { ref: follow, ...swiping } = swipe;
  const setRef = useCallback(
    (panel: HTMLElement | null) => {
      ref.current = panel;
      return follow(panel);
    },
    [follow],
  );

  return (
    <aside
      ref={setRef}
      {...swiping}
      aria-labelledby={titleId}
      tabIndex={-1}
      {...keeps}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        // A picture or a file that is open over it closes first.
        if ((e.target as HTMLElement).closest("[role=dialog], [role=menu]"))
          return;
        e.stopPropagation();
        onClose();
      }}
      className={`pc-panel-in flex min-w-0 flex-col bg-[var(--pc-side)] outline-none! ${
        roomy
          ? "w-[400px] shrink-0 border-l border-black/25"
          : "pc-low absolute inset-0 z-30"
      }`}
    >
      <header className="pc-head flex min-h-14 shrink-0 items-center gap-1 border-b border-black/25 py-1 pr-2 pl-4 max-md:pl-1!">
        {!roomy && (
          <IconButton
            label="Back to the chat"
            onClick={onClose}
            className="-ml-2 h-11 w-11 shrink-0 max-md:ml-0!"
          >
            <ChevronIcon size={22} className="rotate-90" />
          </IconButton>
        )}
        <h2
          id={titleId}
          className="line-clamp-2 min-w-0 flex-1 text-[15px] leading-[1.3] font-semibold [overflow-wrap:anywhere]"
        >
          {task?.title ?? (gone ? "Not here any more" : "\u00a0")}
        </h2>
        {task && !gone && !isOver(task) && <StopTask task={task} />}
        {roomy && (
          <IconButton
            label="Close this task"
            onClick={onClose}
            className="h-9 w-9 shrink-0"
          >
            <CloseIcon size={18} />
          </IconButton>
        )}
      </header>
      {gone ? (
        <Said>This task was deleted, or you can't see it any more.</Said>
      ) : task && room ? (
        <Inside
          {...{ task, who, colorOf, onJump, nameOf }}
          entries={room.entries}
          openThen={room.task.ask?.id}
          rights={desk.may(task)}
          mine={desk.isMine(task)}
        />
      ) : failed ? (
        <Said>
          The task didn't load.{" "}
          <GhostButton onClick={() => void rooms.load(taskId)}>
            Try again
          </GhostButton>
        </Said>
      ) : (
        <div role="status" aria-label="Loading" className="space-y-3 p-4">
          {[70, 85, 55].map((width) => (
            <div
              key={width}
              className="pc-shimmer h-4 rounded bg-[var(--pc-raised)]"
              style={{ width: `${width}%` }}
            />
          ))}
        </div>
      )}
    </aside>
  );
}

const Said = ({ children }: { children: ReactNode }) => (
  <p className="p-4 text-[14px] text-[var(--pc-text-2)]">{children}</p>
);

function Inside({
  task,
  entries,
  openThen,
  rights,
  mine,
  who,
  colorOf,
  nameOf,
  onJump,
}: {
  task: BotTask;
  entries: readonly BotEntry[];
  /** The question that was open when these were asked for. */
  openThen: string | undefined;
  rights: Rights;
  mine: boolean;
  who: Mentioned;
  colorOf: Colors;
  nameOf: (userId: string, name: string) => string;
  onJump: (messageId: string) => void;
}) {
  const is24h = useClock24h();
  const face = useBotFaces().get(task.botId);
  const over = isOver(task);
  const { ask } = task;
  const { box, content, onScroll, toEnd, newBelow } = useList(entries.length);
  const carrier = useCarrier(task, entries, face?.name ?? "");
  const bot = face?.name ?? "The bot";
  return (
    <OpenPicture.Provider value={carrier.openPicture}>
      <div className="shrink-0 border-b border-black/20 px-4 pt-3 pb-3">
        <p className="flex items-baseline justify-between gap-3 text-[13px] text-[var(--pc-text-2)]">
          <span className="min-w-0 truncate">
            {over ? sentence(endingOf(task, "")) : atNow(task, mine)}
          </span>
          <span className="shrink-0">
            {over && task.state !== "FAILED" ? (
              // How long it took is said beside it.
              task.costUsd > 0 && usd(task.costUsd)
            ) : (
              <Facts task={task} />
            )}
          </span>
        </p>
        <div className="mt-2">
          <Bar
            share={task.state === "DONE" ? 1 : progressOf(task.steps).share}
          />
        </div>
      </div>
      {/* Only what matters, once: a step, a question, the end. */}
      <p role="status" className="sr-only">
        {saidOf(task, mine)}
      </p>
      <div className="relative min-h-0 flex-1">
        <div
          ref={box}
          onScroll={onScroll}
          tabIndex={0}
          aria-label={`What went on in ${task.title}`}
          className="pc-scroll absolute inset-0 overflow-x-hidden overflow-y-auto px-4 pt-3 pb-3 outline-none focus-visible:shadow-[inset_0_0_0_2px_rgba(255,181,71,0.35)]"
        >
          <div ref={content}>
            <Steps steps={task.steps} />
            {entries.map((entry, i) => {
              const before = entries[i - 1];
              const open = entry.kind === "ASKED" && entry.askId === ask?.id;
              return (
                <Entry
                  key={entry.id}
                  entry={entry}
                  first={!goesOn(before, entry)}
                  name={nameOf(entry.authorId, entry.authorName)}
                  color={
                    entry.authorId === task.botId
                      ? (face?.color ?? null)
                      : colorOf(entry.authorId)
                  }
                  who={who}
                  is24h={is24h}
                  carrier={carrier.message}
                >
                  {open && ask && (
                    <div className="mt-2">
                      {rights.answer ? (
                        <AskOptions task={task} ask={ask} />
                      ) : (
                        <p className="text-[13px] text-[var(--pc-text-2)]">
                          {atNow(task, mine)}
                        </p>
                      )}
                    </div>
                  )}
                  {entry.kind === "ASKED" &&
                    !open &&
                    // Its answer may be on its way still.
                    entry.askId !== openThen &&
                    !(entry.askId && answerTo(entries, entry.askId)) && (
                      <p className="mt-1 text-[13px] text-[var(--pc-text-3)]">
                        Nobody answered.
                      </p>
                    )}
                </Entry>
              );
            })}
            {over && task.resultId && (
              <button
                type="button"
                onClick={() => onJump(task.resultId!)}
                className="mt-4 rounded-lg bg-[var(--pc-raised)] px-3 py-1.5 text-[13.5px] leading-5 font-semibold hover:brightness-125 pointer-coarse:min-h-11! pointer-coarse:px-4!"
              >
                Show the result
              </button>
            )}
          </div>
        </div>
        {newBelow && (
          <div className="pointer-events-none absolute inset-x-4 bottom-2 flex justify-center">
            <button
              type="button"
              onClick={toEnd}
              className="pointer-events-auto flex items-center gap-1.5 rounded-full bg-[var(--pc-amber)] px-3.5 py-1.5 text-[13px] font-semibold text-[var(--pc-amber-ink)] shadow-lg hover:brightness-110 pointer-coarse:min-h-11!"
            >
              <ArrowDownIcon size={15} />
              New below
            </button>
          </div>
        )}
      </div>
      <Foot {...{ task, rights, bot }} onSent={toEnd} />
      {carrier.viewer}
    </OpenPicture.Provider>
  );
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Its newest is at the bottom, and stays in sight unless someone scrolls up. */
function useList(length: number) {
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const followedTo = useRef(0);
  const [atEnd, setAtEnd] = useState(true);
  const [seenLength, setSeenLength] = useState(length);
  if (atEnd && seenLength !== length) setSeenLength(length);
  const keep = useCallback(() => {
    const el = box.current;
    if (!el || !stick.current) return;
    el.scrollTop = el.scrollHeight;
    followedTo.current = el.scrollTop;
  }, []);
  const toEnd = useCallback(() => {
    stick.current = true;
    setAtEnd(true);
    keep();
  }, [keep]);
  useLayoutEffect(keep, [keep, length]);
  useEffect(
    () =>
      box.current && content.current
        ? watchSizes({ box: box.current, list: content.current }, keep)
        : undefined,
    [keep],
  );
  const onScroll = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const fromEnd = el.scrollHeight - el.scrollTop - el.clientHeight;
    stick.current = followsEnd(
      { fromEnd, top: el.scrollTop },
      { followed: stick.current, top: followedTo.current },
    );
    if (stick.current) followedTo.current = el.scrollTop;
    setAtEnd(stick.current);
  }, []);
  return {
    ...{ box, content, onScroll, toEnd },
    newBelow: !atEnd && length > seenLength,
  };
}

/**
 * Files belong to a message: to the card while it works, and then to the one
 * with the result. This is that message, for the parts that show files.
 */
function useCarrier(
  task: BotTask,
  entries: readonly BotEntry[],
  authorName: string,
) {
  const { id, resultId, messageId, serverId, channelId, botId, startedAt } =
    task;
  const files = useMemo(
    () => entries.flatMap(({ file }) => (file ? [file] : [])),
    [entries],
  );
  const message = useMemo(
    (): ChatMessage => ({
      id: resultId ?? messageId,
      serverId,
      channelId,
      bucketId: "",
      authorId: botId,
      authorName,
      authorColor: null,
      content: "",
      createdAt: startedAt,
      editedAt: null,
      deleted: false,
      replyToId: null,
      reply: null,
      reactions: [],
      attachments: [],
    }),
    [resultId, messageId, serverId, channelId, botId, authorName, startedAt],
  );
  const [viewed, setViewed] = useState<{
    fileId: string;
    from: HTMLElement;
    inline?: InlineVideo;
  } | null>(null);
  const openPicture = useCallback(
    (
      _: ChatMessage,
      file: Attachment,
      from: HTMLElement,
      inline?: InlineVideo,
    ) => setViewed({ fileId: file.id, from, inline }),
    [],
  );
  const close = useCallback(() => setViewed(null), []);
  useBack(viewed !== null, close);
  const is24h = useClock24h();
  const pictures = files.filter(inGallery).map((file) => ({ message, file }));
  const at = pictures.findIndex(({ file }) => file.id === viewed?.fileId);
  return {
    message,
    openPicture,
    viewer: viewed && at >= 0 && (
      <PictureViewer
        key={id}
        pictures={pictures}
        at={at}
        from={viewed.from}
        inline={viewed.inline}
        who={NOBODY}
        is24h={is24h}
        onMove={({ file }) => setViewed({ ...viewed, fileId: file.id })}
        onClose={close}
        onReply={null}
      />
    ),
  };
}
const NOBODY: Mentioned = { name: "", former: [], others: [] };

const MARKS = {
  DONE: { says: "Done", text: "" },
  NOW: { says: "Now", text: "" },
  TODO: { says: "Not yet", text: "text-[var(--pc-text-2)]" },
  SKIPPED: { says: "Left out", text: "text-[var(--pc-text-3)] line-through" },
};
function Steps({ steps }: { steps: BotTask["steps"] }) {
  if (steps.length === 0) return null;
  return (
    <ol aria-label="Steps" className="space-y-1.5 pb-1 text-[14.5px]">
      {steps.map(({ text, state }, i) => (
        <li
          key={i}
          aria-current={state === "NOW" ? "step" : undefined}
          className="flex gap-2.5"
        >
          <span
            aria-hidden="true"
            className="flex h-[21px] w-4 shrink-0 items-center justify-center"
          >
            {state === "DONE" ? (
              <CheckIcon
                size={16}
                strokeWidth={2.4}
                className="text-[var(--pc-teal)]"
              />
            ) : state === "SKIPPED" ? (
              <MinusIcon size={14} className="text-[var(--pc-text-3)]" />
            ) : (
              <span
                className={`rounded-full ${state === "NOW" ? "h-2 w-2 bg-[var(--pc-amber)]" : "h-2 w-2 border border-[var(--pc-text-3)]"}`}
              />
            )}
          </span>
          <span
            className={`min-w-0 [overflow-wrap:anywhere] ${MARKS[state].text}`}
          >
            <span className="sr-only">{MARKS[state].says}: </span>
            {text}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Closer together than this, the same author isn't named again. */
const GROUP_MS = 7 * 60_000;
/** Whether an entry goes on under the name of the one before. */
const goesOn = (before: BotEntry | undefined, entry: BotEntry): boolean =>
  !!before &&
  before.authorId === entry.authorId &&
  Date.parse(entry.at) - Date.parse(before.at) < GROUP_MS;

const Entry = memo(function Entry({
  entry,
  first,
  name,
  color,
  who,
  is24h,
  carrier,
  children,
}: {
  entry: BotEntry;
  first: boolean;
  name: string;
  color: string | null;
  who: Mentioned;
  is24h: boolean;
  carrier: ChatMessage;
  children?: ReactNode;
}) {
  const { kind, text, file, at, authorId } = entry;
  const message = useMemo(
    () => file && { ...carrier, attachments: [file] },
    [carrier, file],
  );
  const today = dayKey(at) === dayKey(new Date().toISOString());
  return (
    <div className={`flex gap-3 ${first ? "mt-4" : "mt-2"}`}>
      <div className="w-[26px] shrink-0">
        {first && (
          <Avatar userId={authorId} name={name} color={color} size={26} />
        )}
      </div>
      <div className="min-w-0 flex-1">
        {first && (
          <p className="mb-0.5 flex items-baseline gap-2">
            <span className="min-w-0 truncate text-[14px] font-semibold">
              {name}
            </span>
            <time
              dateTime={at}
              className="shrink-0 text-[11.5px] text-[var(--pc-text-3)]"
            >
              {today ? shortTime(at, is24h) : stamp(at, is24h)}
            </time>
          </p>
        )}
        {message ? (
          <MessageFiles message={message} />
        ) : (
          <div
            className={`pc-message-text text-[14.5px] ${kind === "ENDED" ? "text-[var(--pc-text-2)]" : ""}`}
          >
            {kind === "NOTE" ? (
              <CopiesCode value={true}>
                {renderMessage(text, who, (code, language) => (
                  <CodeBlock
                    code={code}
                    language={language}
                    message={carrier}
                  />
                ))}
              </CopiesCode>
            ) : (
              text
            )}
          </div>
        )}
        {children}
      </div>
    </div>
  );
});

/** The box, or why there is none. */
function Foot({
  task,
  rights,
  bot,
  onSent,
}: {
  task: BotTask;
  rights: Rights;
  bot: string;
  onSent: () => void;
}) {
  const desk = useContext(TaskDeskContext)!;
  const { writer } = useChat();
  const key = `${writer}|task|${task.id}`;
  const [text, setText] = useState(() => drafts.get(key));
  useEffect(() => drafts.set(key, text), [key, text]);
  const [sending, setSending] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);
  if (isOver(task))
    return (
      <Closed>
        This task is over. To ask for something else, reply in the chat.
      </Closed>
    );
  if (!rights.answer && !rights.add)
    return <Closed>Only people who may ask {bot} can write here.</Closed>;
  const { ask } = task;
  const words = text.trim();
  const canSend = words.length > 0 && words.length <= MAX_WORDS && !sending;
  const label =
    ask && rights.answer
      ? "Answer in your own words"
      : "Add something to this task";
  const send = async () => {
    if (!canSend) return;
    setSending(true);
    const taken =
      ask && rights.answer
        ? await desk.answer(task, { text: words })
        : await desk.add(task, words);
    setSending(false);
    if (!taken) return;
    // Here too: the room may be closed by now, and keeps nothing any more.
    if (drafts.get(key).trim() === words) drafts.set(key, "");
    // What was typed meanwhile stays.
    setText((now) => (now.trim() === words ? "" : now));
    onSent();
  };
  return (
    <div className="shrink-0 px-4 pb-1 max-md:px-2!">
      <div className="flex items-end gap-2 rounded-xl bg-[var(--pc-input)] px-3 py-2">
        <textarea
          ref={ref}
          value={text}
          rows={1}
          maxLength={MAX_WORDS + 200}
          placeholder={label}
          aria-label={label}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (!isSendKey(e)) return;
            e.preventDefault();
            void send();
          }}
          className="pc-scroll max-h-[160px] min-h-[26px] flex-1 resize-none bg-transparent py-[3px] text-[15px] leading-[1.45] outline-none placeholder:text-[var(--pc-text-3)] max-md:max-h-[min(140px,40dvh)]! max-md:text-base! max-md:leading-6!"
        />
        {text.length > MAX_WORDS - 200 && (
          <span
            className={`pb-1 text-[12px] tabular-nums ${text.length > MAX_WORDS ? "text-[var(--pc-danger)]" : "text-[var(--pc-text-3)]"}`}
          >
            {MAX_WORDS - text.length}
          </span>
        )}
        <button
          type="button"
          aria-label="Send to the task"
          title="Send"
          disabled={!canSend}
          onClick={() => void send()}
          className="rounded-lg bg-[var(--pc-amber)] p-1.5 text-[var(--pc-amber-ink)] transition enabled:hover:brightness-110 disabled:bg-transparent disabled:text-[var(--pc-text-3)]"
        >
          <SendIcon size={18} />
        </button>
      </div>
      <p className="flex min-h-6 items-center gap-1.5 px-1 text-[12.5px] text-[var(--pc-text-2)]">
        {task.state === "WORKING" && (
          <>
            <span aria-hidden="true" className="flex items-center gap-[3px]">
              <span className="pc-typing-dot" />
              <span className="pc-typing-dot" />
              <span className="pc-typing-dot" />
            </span>
            <span className="min-w-0 truncate font-semibold text-[var(--pc-text)]">
              {bot} {task.doing ?? "is working"}
            </span>
          </>
        )}
      </p>
    </div>
  );
}

const Closed = ({ children }: { children: ReactNode }) => (
  <p className="shrink-0 border-t border-black/20 px-4 py-3 text-[13px] text-[var(--pc-text-2)]">
    {children}
  </p>
);
