/** A small chat with a bot that only the administrator trying it sees. */
import {
  type FormEvent,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { BotTrial as Answer, ChatMessage } from "../lib/api.js";
import { usd } from "../lib/bots.js";
import { isSendKey } from "../lib/enter.js";
import { renderMessage } from "../lib/format.js";
import { showsEnd, watchSizes } from "../lib/keep-place.js";
import { BotAvatar, type BotPageProps } from "./bot-parts.js";
import { CodeBlock } from "./CodeBlock.js";
import { countOf, useLeave } from "./settings-parts.js";
import { SourceDoor } from "../lib/open-source.js";
import { plainError } from "../lib/plain-error.js";
import { GhostButton, inputClass, PrimaryButton } from "./ui.js";

type Turn = { mine: true; text: string } | { mine: false; answer: Answer };

/** How much of it the bot is reminded of. */
const REMEMBERS = 12;
const SHOWN = /^data:image\/(png|jpeg|webp|gif);base64,/;

/** What was said so far, for the bot. */
export const beforeOf = (turns: readonly Turn[]) =>
  turns
    .flatMap((turn) =>
      turn.mine
        ? [{ mine: true, text: turn.text }]
        : turn.answer.text
          ? [{ mine: false, text: turn.answer.text }]
          : [],
    )
    .slice(-REMEMBERS);

export function BotTrial({
  me,
  api,
  serverId,
  bot,
}: Pick<BotPageProps, "me" | "api" | "serverId" | "bot">) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Counts the talks: an answer to an ended one isn't shown any more. */
  const talk = useRef(0);
  const list = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [turns, waiting, error]);
  /** The last answer stays in sight when a phone's keyboard takes its room. */
  const atEnd = useRef(true);
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    return watchSizes({ box: el, list: el }, () => {
      if (atEnd.current) el.scrollTop = el.scrollHeight;
    });
  }, []);
  // Somebody's own computer answers nobody else here, either.
  const isClosed =
    !!bot.ai?.computer &&
    bot.owner !== me.id &&
    (bot.ai.provider === "CHATGPT" ||
      bot.askers === "OWNER" ||
      (bot.askers === "PEOPLE" && !bot.askerIds.includes(me.id)));
  const ready = bot.ai !== null && bot.model !== null && !isClosed;
  // A source leads out of the settings, where something may not be saved yet.
  const leave = useLeave();
  const door = useContext(SourceDoor);
  const careful = useMemo(
    () =>
      door && {
        ...door,
        open: (...to: Parameters<typeof door.open>) =>
          leave(() => door.open(...to)),
      },
    [door, leave],
  );
  const ask = (words: string) => {
    const question = words.trim();
    if (!question || waiting) return;
    const nth = talk.current;
    const before = beforeOf(turns);
    setTurns([...turns, { mine: true, text: question }]);
    setText("");
    setError(null);
    setWaiting(true);
    api
      .tryBot(serverId, me.id, bot.id, question, before)
      .then((answer) => {
        if (talk.current === nth)
          setTurns((all) => [...all, { mine: false, answer }]);
      })
      .catch((e: Error) => {
        if (talk.current !== nth) return;
        // It wasn't answered: the words go back into the box.
        setTurns((all) => all.slice(0, -1));
        setText((now) => now || question);
        setError(plainError(e, "get an answer"));
      })
      .finally(() => {
        if (talk.current === nth) setWaiting(false);
      });
  };
  const startOver = () => {
    talk.current++;
    setTurns([]);
    setError(null);
    setWaiting(false);
    box.current?.focus();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    ask(text);
  };
  return (
    <section
      aria-label={`Try ${bot.name}`}
      className="flex h-[min(560px,70vh)] min-w-0 flex-col rounded-xl border border-[var(--pc-line)] bg-[var(--pc-side)]"
    >
      <div className="flex min-h-11 items-center justify-between gap-2 border-b border-[var(--pc-line)] py-1 pr-1 pl-3">
        <span className="min-w-0">
          <span className="block text-[14px] font-semibold">Try it</span>
          <span className="block text-[12px] text-[var(--pc-text-3)]">
            Only you see this
          </span>
        </span>
        {turns.length > 0 && (
          <GhostButton className="px-3! py-1.5!" onClick={startOver}>
            Start over
          </GhostButton>
        )}
      </div>
      <div
        ref={list}
        onScroll={(e) => {
          atEnd.current = showsEnd(e.currentTarget);
        }}
        role="log"
        aria-label="What you tried"
        tabIndex={0}
        className="pc-scroll min-h-0 flex-1 space-y-3 overflow-x-hidden overflow-y-auto p-3"
      >
        {turns.length === 0 && (
          <div className="text-[13.5px] text-[var(--pc-text-2)]">
            <p className="mb-3">
              {isClosed
                ? bot.askers === "PEOPLE" && bot.ai?.provider !== "CHATGPT"
                  ? `It answers only people ${bot.ownerName} chose.`
                  : `It answers only ${bot.ownerName}.`
                : !ready
                  ? "It has no AI yet. Choose one, and you can try it here."
                  : `It reads what you may read and answers here, not in the chat.${bot.ai?.computer ? "" : " It costs what an answer costs."}`}
            </p>
            {ready &&
              bot.examples.map((example) => (
                <button
                  key={example}
                  type="button"
                  onClick={() => ask(example)}
                  className="mb-1.5 block w-full rounded-lg border border-[var(--pc-line)] px-3 py-2 text-left break-words text-[var(--pc-text)] hover:bg-[var(--pc-hover)]"
                >
                  {example}
                </button>
              ))}
          </div>
        )}
        {turns.map((turn, i) =>
          turn.mine ? (
            <p
              key={i}
              className="ml-8 rounded-xl bg-[var(--pc-raised)] px-3 py-2 text-[14px] break-words whitespace-pre-wrap"
            >
              <span className="sr-only">You: </span>
              {turn.text}
            </p>
          ) : (
            <div key={i} className="flex gap-2">
              <BotAvatar bot={bot} size={26} />
              <SourceDoor value={careful}>
                <Said
                  answer={turn.answer}
                  name={bot.name}
                  isPaid={!bot.ai?.computer}
                />
              </SourceDoor>
            </div>
          ),
        )}
        {waiting && (
          <p
            role="status"
            className="flex items-center gap-1.5 text-[13px] text-[var(--pc-text-2)]"
          >
            <span aria-hidden="true" className="flex items-center gap-[3px]">
              <span className="pc-typing-dot" />
              <span className="pc-typing-dot" />
              <span className="pc-typing-dot" />
            </span>
            {bot.name} is thinking
          </p>
        )}
        {error && (
          <p role="alert" className="text-[13.5px] text-[var(--pc-danger)]">
            {error}
          </p>
        )}
      </div>
      <form
        onSubmit={submit}
        className="flex items-end gap-2 border-t border-[var(--pc-line)] p-2"
      >
        <textarea
          ref={box}
          rows={1}
          className={`${inputClass} field-sizing-content max-h-32 resize-none`}
          value={text}
          disabled={!ready}
          aria-label={`Ask ${bot.name}`}
          placeholder={`Ask ${bot.name}`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (!isSendKey(e)) return;
            e.preventDefault();
            ask(text);
          }}
        />
        <PrimaryButton
          type="submit"
          className="mb-1"
          disabled={!ready || waiting || !text.trim()}
        >
          Ask
        </PrimaryButton>
      </form>
    </section>
  );
}

/** What it says here is no message, but is drawn like one. */
const asMessage = (authorName: string, content: string): ChatMessage => ({
  id: "trial",
  serverId: "",
  channelId: "",
  bucketId: "",
  authorId: "bot:trial",
  authorName,
  authorColor: null,
  content,
  createdAt: "",
  editedAt: null,
  deleted: false,
  replyToId: null,
  reply: null,
  reactions: [],
  attachments: [],
});

function Said({
  answer,
  name,
  isPaid,
}: {
  answer: Answer;
  name: string;
  /** Whether its answers cost money. */
  isPaid: boolean;
}) {
  const { text, reaction, silent, failed, read, documents, costUsd, seconds } =
    answer;
  const files = answer.files.filter((file) => file.dataUrl.startsWith("data:"));
  return (
    <div className="min-w-0 flex-1 text-[14px]">
      {text && (
        <div className="pc-message-text text-[14px]! break-words">
          {renderMessage(text, undefined, (code, language) => (
            <CodeBlock
              code={code}
              language={language}
              message={asMessage(name, text)}
            />
          ))}
        </div>
      )}
      {reaction && (
        <p>
          {name} reacted with <span className="text-[18px]">{reaction}</span>
        </p>
      )}
      {silent && (
        <p className="text-[var(--pc-text-2)]">
          {reaction ? silent : `Said nothing. ${silent}`}
        </p>
      )}
      {failed && <p className="text-[var(--pc-danger)]">{failed}</p>}
      {files.map((file, i) => (
        <div key={i} className="mt-2">
          {SHOWN.test(file.dataUrl) && (
            <img
              src={file.dataUrl}
              alt={file.fileName}
              className="mb-1 max-h-64 max-w-full rounded-lg"
            />
          )}
          <a
            href={file.dataUrl}
            download={file.fileName}
            className="inline-block max-w-full truncate rounded-lg border border-[var(--pc-line)] px-3 py-1.5 text-[13px] hover:bg-[var(--pc-hover)]"
          >
            {file.fileName}
          </a>
        </div>
      ))}
      <p className="mt-1 text-[12px] text-[var(--pc-text-3)]">
        Read {countOf(read, "message")}
        {documents ? ` and ${countOf(documents, "document")}` : ""},{" "}
        {isPaid && `${usd(costUsd)}, `}
        {Math.max(1, Math.round(seconds))}&nbsp;s
      </p>
    </div>
  );
}
