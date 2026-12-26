/** What the card of a bot's longer work and its room share. */
import { useContext, useState } from "react";
import type { BotAsk, BotTask } from "../lib/api.js";
import { TaskDeskContext } from "../lib/task-desk.js";
import { factsOf, workedBy } from "../lib/task-words.js";
import { useTicking } from "../lib/ticking.js";

/** As large as a finger under one. */
export const ACT =
  "shrink-0 rounded-lg px-3 py-1.5 text-[13.5px] leading-5 font-semibold transition disabled:cursor-default pointer-coarse:min-h-11! pointer-coarse:px-4!";
export const QUIET = `${ACT} text-[var(--pc-text-2)] enabled:hover:bg-[var(--pc-hover)] enabled:hover:text-[var(--pc-text)] disabled:opacity-60`;
export const RAISED = `${ACT} bg-[var(--pc-raised)] text-[var(--pc-text)] enabled:hover:brightness-125`;

/** How long it has worked, and what it cost. It counts on while it works. */
export function Facts({ task }: { task: BotTask }) {
  return useTicking(task.state === "WORKING", () =>
    factsOf(task, workedBy(task, Date.now())),
  );
}

export function Bar({ share }: { share: number }) {
  return (
    <span
      aria-hidden="true"
      className="block h-[5px] overflow-hidden rounded-full bg-[var(--pc-raised)]"
    >
      <span
        className="block h-full rounded-full bg-[var(--pc-amber)] transition-[width] duration-500"
        style={{ width: `${Math.round(share * 100)}%` }}
      />
    </span>
  );
}

/** Ends it at once, for those who may. */
export function StopTask({ task }: { task: BotTask }) {
  const desk = useContext(TaskDeskContext);
  const [stopping, setStopping] = useState(false);
  if (!desk?.may(task).stop) return null;
  return (
    <button
      type="button"
      className={QUIET}
      disabled={stopping}
      aria-label={`Stop ${task.title}`}
      onClick={() => {
        setStopping(true);
        void desk.stop(task).finally(() => setStopping(false));
      }}
    >
      {/* Both take the same room, so that nothing beside it moves. */}
      <span className="grid">
        <span className={`[grid-area:1/1] ${stopping ? "invisible" : ""}`}>
          Stop
        </span>
        <span className={`[grid-area:1/1] ${stopping ? "" : "invisible"}`}>
          …
        </span>
      </span>
    </button>
  );
}

/** What one can answer with a press. The bot has put its own guess first. */
export function AskOptions({ task, ask }: { task: BotTask; ask: BotAsk }) {
  const desk = useContext(TaskDeskContext);
  if (!desk?.may(task).answer) return null;
  const answering =
    desk.answering?.askId === ask.id ? desk.answering : undefined;
  return (
    <div
      role="group"
      aria-label="Answers"
      className="flex flex-wrap items-start gap-2"
    >
      {ask.options.map((option, i) => (
        <button
          key={i}
          type="button"
          disabled={!!answering}
          onClick={() => void desk.answer(task, { option: i })}
          className={`max-w-full rounded-lg px-3 py-1.5 text-left text-[13.5px] leading-5 font-semibold [overflow-wrap:anywhere] transition disabled:cursor-default pointer-coarse:min-h-11! ${
            i === 0
              ? "bg-[var(--pc-amber)] text-[var(--pc-amber-ink)] enabled:hover:brightness-110"
              : "bg-[var(--pc-raised)] text-[var(--pc-text)] enabled:hover:brightness-125"
          } ${answering && answering.option !== i ? "opacity-50" : ""}`}
        >
          {option}
        </button>
      ))}
    </div>
  );
}
