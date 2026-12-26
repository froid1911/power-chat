/**
 * A bot's longer work in the chat: one card that says how far it is, and one
 * line once it is over. What came of it is a message of its own.
 */
import { type ReactNode, useContext, useEffect, useRef, useState } from "react";
import type { BotTask } from "../lib/api.js";
import { isOver } from "../lib/bot-tasks.js";
import { useBotRoom, useBotTask, useChat } from "../lib/chat.js";
import { count } from "../lib/format.js";
import { useKeepsFocus } from "../lib/keep-focus.js";
import type { TaskCard } from "../lib/message-text.js";
import { useNames } from "../lib/profiles.js";
import { TaskDeskContext } from "../lib/task-desk.js";
import { answerTo, atNow, endingOf, progressOf } from "../lib/task-words.js";
import { CheckIcon, CloseIcon, StopIcon } from "./icons.js";
import { AskOptions, Bar, Facts, RAISED, StopTask } from "./task-parts.js";

const openButton = (card: HTMLElement) =>
  card.querySelector<HTMLElement>("[data-task-open]");

export function BotTaskCard({
  card,
  words,
}: {
  card: TaskCard;
  /** The message as it is written, for where nothing is known of the task. */
  words: ReactNode;
}) {
  const { tasks, features } = useChat();
  const desk = useContext(TaskDeskContext);
  const { taskId, title, ending } = card;
  const ref = useRef<HTMLDivElement>(null);
  // Null while the server hasn't said what it offers.
  const has = features && !!features.botTasks;
  // Not only once it is in sight: those of a page of messages are asked for
  // together then, and none grows while someone scrolls.
  useEffect(
    () => (has ? tasks.draw(taskId, ending !== "") : undefined),
    [has, tasks, taskId, ending],
  );
  const task = useBotTask(taskId);
  const keeps = useKeepsFocus(ref, openButton);
  if (!desk || has === false || task === null) return words;
  return (
    <div ref={ref} {...keeps}>
      {task ? (
        isOver(task) ? (
          <Ended {...{ title, ending, task }} />
        ) : (
          <Working task={task} />
        )
      ) : ending ? (
        <Ended {...{ title, ending }} />
      ) : (
        <Frame title={title} />
      )}
    </div>
  );
}

/** The parts of a card, which keep their places whatever is in them. */
function Frame({
  title,
  facts = "\u00a0",
  share = 0,
  more,
  at = "\u00a0",
  acts,
}: {
  title: string;
  facts?: ReactNode;
  share?: number;
  more?: ReactNode;
  at?: string;
  acts?: ReactNode;
}) {
  return (
    <section aria-label={`Task: ${title}`} className="pc-task">
      <div>
        <p className="pc-task-title">{title}</p>
        <p className="pc-task-facts">{facts}</p>
        <div className="pc-task-bar">
          <Bar share={share} />
        </div>
        {more && <div className="pc-task-more">{more}</div>}
        <p className="pc-task-at" title={at.trim() || undefined}>
          {at}
        </p>
        <div className="pc-task-acts">
          {acts ?? (
            <span aria-hidden="true" className={`${RAISED} invisible`}>
              Open
            </span>
          )}
        </div>
      </div>
    </section>
  );
}

function Working({ task }: { task: BotTask }) {
  const desk = useContext(TaskDeskContext)!;
  const { ask, title } = task;
  const answered = useAnswered(task);
  return (
    <Frame
      title={title}
      facts={<Facts task={task} />}
      share={progressOf(task.steps).share}
      at={atNow(task, desk.isMine(task))}
      more={
        ask ? (
          <div className="space-y-2.5">
            <p className="text-[14.5px] whitespace-pre-wrap [overflow-wrap:anywhere]">
              {ask.question}
            </p>
            <AskOptions task={task} ask={ask} />
          </div>
        ) : (
          answered && (
            <p className="truncate text-[13.5px] text-[var(--pc-text-2)]">
              {answered}
            </p>
          )
        )
      }
      acts={
        <>
          <OpenRoom task={task} className={RAISED} />
          <StopTask task={task} />
        </>
      }
    />
  );
}

function OpenRoom({ task, className }: { task: BotTask; className: string }) {
  const desk = useContext(TaskDeskContext);
  return (
    <button
      type="button"
      data-task-open={task.id}
      aria-label={`Open ${task.title}`}
      aria-expanded={desk?.openId === task.id}
      className={className}
      onClick={() => desk?.open(task.id)}
    >
      Open
    </button>
  );
}

const ENDS = {
  DONE: { Icon: CheckIcon, color: "text-[var(--pc-teal)]" },
  FAILED: { Icon: CloseIcon, color: "text-[var(--pc-danger)]" },
  STOPPED: { Icon: StopIcon, color: "text-[var(--pc-text-3)]" },
};
/** What the stored words alone tell; the server writes them. */
const endIn = (ending: string): keyof typeof ENDS =>
  /^done\b/.test(ending)
    ? "DONE"
    : /^stopped\b/.test(ending)
      ? "STOPPED"
      : "FAILED";

function Ended({
  title,
  ending,
  task,
}: {
  title: string;
  ending: string;
  /** Not there yet: its words are, and the rest follows on the same line. */
  task?: BotTask;
}) {
  const state = task && isOver(task) ? task.state : endIn(ending);
  const { Icon, color } = ENDS[state as keyof typeof ENDS];
  return (
    <p className="text-[14.5px] text-[var(--pc-text-2)] [overflow-wrap:anywhere]">
      <Icon
        size={16}
        strokeWidth={2.4}
        className={`mr-1.5 inline-block align-[-3px] ${color}`}
      />
      <span className="text-[var(--pc-text)]">{title}</span>
      {`, ${task ? endingOf(task, ending) : ending}`}
      {task && (
        <>
          {task.files > 0 && ` · ${count(task.files, "file")}`}{" "}
          <span className="whitespace-nowrap">
            {"· "}
            <OpenRoom
              task={task}
              // For a finger it is larger than what one sees.
              className="relative font-semibold text-[var(--pc-amber)] after:absolute after:-inset-x-3 after:-inset-y-1.5 hover:underline pointer-coarse:after:-inset-y-3!"
            />
          </span>
        </>
      )}
    </p>
  );
}

/** Who shows a card doesn't all ask at the same moment. */
const SPREAD_MS = 800;

/** Once a question that was seen here is answered: by whom, and what. */
function useAnswered({ id, ask }: BotTask): string | null {
  const { rooms } = useChat();
  const nameOf = useNames();
  const { room } = useBotRoom(id);
  const [askId, setAskId] = useState(ask?.id ?? null);
  if (ask && ask.id !== askId) setAskId(ask.id);
  const answer = askId && !ask && room ? answerTo(room.entries, askId) : null;
  const wanted = askId !== null && !ask && !answer;
  useEffect(() => {
    if (!wanted) return;
    const timer = setTimeout(
      () => void rooms.load(id),
      Math.random() * SPREAD_MS,
    );
    return () => clearTimeout(timer);
  }, [wanted, rooms, id]);
  return answer
    ? `${nameOf(answer.authorId, answer.name)} answered: ${answer.text}`
    : null;
}
