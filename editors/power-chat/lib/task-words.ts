/** What the app says about a bot's longer work. */
import type { BotEntry, BotTask } from "./api.js";
import { isOver } from "./bot-tasks.js";
import { usd } from "./bots.js";

/**
 * "40 s", "6 min", "1 h 5 min", rounded as the server does in the words that
 * stay in the chat.
 */
export function lasted(seconds: number): string {
  const whole = Math.max(1, Math.round(seconds));
  if (whole < 60) return `${whole} s`;
  const minutes = Math.round(whole / 60);
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ""}`;
}

/** How long it has worked by `now`: waiting for people doesn't count. */
export function workedBy(
  {
    state,
    workedSeconds,
    updatedAt,
  }: Pick<BotTask, "state" | "workedSeconds" | "updatedAt">,
  now: number,
): number {
  if (state !== "WORKING") return workedSeconds;
  const since = (now - Date.parse(updatedAt)) / 1000;
  // The clocks of a phone and a server may differ.
  return workedSeconds + (since > 0 ? since : 0);
}

/** "6 min · $0.11"; what isn't there yet is left out. */
export function factsOf(
  { costUsd, state }: Pick<BotTask, "costUsd" | "state">,
  seconds: number,
): string {
  return [
    state === "WORKING" && seconds < 60
      ? // Whole minutes while it works, so that nothing flickers.
        "under 1 min"
      : seconds >= 1 && lasted(seconds),
    costUsd > 0 && usd(costUsd),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Where it is in its steps. Those that it left out don't count. */
export function progressOf(steps: BotTask["steps"]): {
  /** From 1; 0 before the first and without any. */
  at: number;
  of: number;
  /** From 0 to 1; half of a step counts once it has begun. */
  share: number;
  text: string | null;
} {
  const all = steps.filter(({ state }) => state !== "SKIPPED");
  const now = all.findIndex(({ state }) => state === "NOW");
  const done = all.filter(({ state }) => state === "DONE").length;
  const at = now >= 0 ? now + 1 : done;
  return {
    at,
    of: all.length,
    share: all.length ? (done + (now >= 0 ? 0.5 : 0)) / all.length : 0,
    text: all[now]?.text ?? null,
  };
}

/** "Step 2 of 4", or null where there is nothing to count yet. */
function stepOf(steps: BotTask["steps"]): string | null {
  const { at, of } = progressOf(steps);
  return at > 0 ? `Step ${at} of ${of}` : null;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** What it is at, in a line. `mine` where the person looking may answer. */
export function atNow(
  task: Pick<BotTask, "state" | "steps" | "doing" | "ask" | "askerName">,
  mine: boolean,
): string {
  if (task.state === "WAITING") return "Waits for its turn";
  if (task.state === "ASKING") {
    if (mine) return "Waits for your answer";
    return task.ask?.anyone
      ? "Waits for an answer"
      : `Waits for an answer from ${task.askerName}`;
  }
  const { text } = progressOf(task.steps);
  const step = stepOf(task.steps);
  if (step && text) return `${step}: ${text}`;
  return task.doing ? capital(task.doing) : (step ?? "Works on it");
}

/**
 * How it ended, after its title and a comma. The card's stored words say it
 * best, as they also know who stopped it.
 */
export function endingOf(
  task: Pick<BotTask, "state" | "workedSeconds">,
  stored: string,
): string {
  if (stored) return stored;
  if (task.state === "DONE") return `done in ${lasted(task.workedSeconds)}`;
  if (task.state === "STOPPED")
    return `stopped after ${lasted(task.workedSeconds)}`;
  return "didn't work out";
}

/** Who answered a question, and what; null while nobody has. */
export function answerTo(
  entries: readonly BotEntry[],
  askId: string,
): { authorId: string; name: string; text: string } | null {
  const found = entries.find(
    (entry) => entry.kind === "ANSWERED" && entry.askId === askId,
  );
  return (
    (found && {
      authorId: found.authorId,
      name: found.authorName,
      text: found.text,
    }) ||
    null
  );
}

/** The line over the text box, for the one whom bots ask. */
export function asksLine(
  tasks: readonly BotTask[],
  nameOf: (botId: string) => string,
): string | null {
  const [first] = tasks;
  if (!first) return null;
  if (tasks.length === 1)
    return `${nameOf(first.botId)} has a question about ${first.title}`;
  const bots = new Set(tasks.map(({ botId }) => botId));
  const names = new Set([...bots].map(nameOf));
  return names.size === 1
    ? `${nameOf(first.botId)} has ${tasks.length} questions for you`
    : `${bots.size} bots have questions for you`;
}

/** What a screen reader is told of an open room: a new step, a question, the end. */
export function saidOf(task: BotTask, mine: boolean): string {
  if (isOver(task)) return `${task.title}: ${endingOf(task, "")}`;
  if (task.state === "ASKING" && task.ask) return task.ask.question;
  return atNow(task, mine);
}
