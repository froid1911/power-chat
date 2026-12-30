/** What a bot may spend, and how much one person may ask it. */
import { type FormEvent, useId, useState } from "react";
import {
  moneyProblem,
  questionsProblem,
  sumIn,
  taskMinutesProblem,
  taskMoneyProblem,
  typedSince,
  usd,
} from "../lib/bots.js";
import { PLAN_PAGE } from "../lib/computers.js";
import type { BotPageProps } from "./bot-parts.js";
import { Note, useHeld } from "./settings-parts.js";
import { Field, GhostButton, inputClass, PrimaryButton } from "./ui.js";
import { Hint, Problem } from "./WebhookForm.js";

type Typed = {
  month: string;
  day: string;
  questions: string;
  task: string;
  minutes: string;
};

export function BotLimits({ bot, busy, save }: BotPageProps) {
  const ids = useId();
  const now: Typed = {
    month: String(bot.monthlyLimitUsd),
    day: String(bot.dailyLimitUsd),
    questions: String(bot.questionsPerPerson),
    task: String(bot.taskLimitUsd),
    minutes: String(bot.taskMinutes),
  };
  // An older Switchboard has no longer work, and says nothing of its limits.
  /** A plan or a model on somebody's computer costs nothing by the answer. */
  const hasMoney = !bot.ai?.computer;
  const hasTasks = typeof bot.taskMinutes === "number";
  const [typed, setTyped] = useState<Partial<Typed>>({});
  const [saved, setSaved] = useState(false);
  const all = { ...now, ...typed };
  const { month, day, questions, task, minutes } = all;
  const dirty = (Object.keys(now) as Array<keyof Typed>).some(
    (what) => all[what] !== now[what],
  );
  useHeld(dirty);
  const problems = {
    month: moneyProblem(month),
    day: moneyProblem(day),
    questions: questionsProblem(questions),
    task: hasTasks ? taskMoneyProblem(task) : null,
    minutes: hasTasks ? taskMinutesProblem(minutes) : null,
  };
  const put = (more: Partial<Typed>) => {
    setSaved(false);
    setTyped({ ...typed, ...more });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy || Object.values(problems).some(Boolean)) return;
    void save({
      monthlyLimitUsd: sumIn(month)!,
      dailyLimitUsd: sumIn(day)!,
      questionsPerPerson: Number(questions),
      ...(hasTasks && {
        taskLimitUsd: sumIn(task)!,
        taskMinutes: Number(minutes),
      }),
    }).then((ok) => {
      if (!ok) return;
      setTyped((now) => typedSince(now, typed));
      setSaved(true);
    });
  };
  const field = (
    what: keyof Typed,
    label: string,
    value: string,
    hint: string,
  ) => (
    <>
      <Field label={label}>
        <input
          className={inputClass}
          value={value}
          inputMode={
            what === "questions" || what === "minutes" ? "numeric" : "decimal"
          }
          autoComplete="off"
          maxLength={8}
          aria-invalid={problems[what] ? true : undefined}
          aria-describedby={`${ids}-${what}`}
          onChange={(e) => put({ [what]: e.target.value })}
        />
      </Field>
      {problems[what] ? (
        <Problem id={`${ids}-${what}`}>{problems[what]}</Problem>
      ) : (
        <Hint id={`${ids}-${what}`}>{hint}</Hint>
      )}
    </>
  );
  return (
    <form onSubmit={submit} className="max-w-sm">
      <Note>
        When a limit is reached, the bot says so and waits. Trying it out here
        counts, too.
      </Note>
      {bot.ai?.provider === "CHATGPT" && bot.ai.computer?.isMine && (
        <Note>
          The limits of your ChatGPT plan hold, too.{" "}
          <a
            href={PLAN_PAGE}
            target="_blank"
            rel="noreferrer noopener"
            className="text-[var(--pc-amber)] hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
          >
            See what is left of it
          </a>
        </Note>
      )}
      {hasMoney && (
        <>
          {field(
            "month",
            "Dollars in a month",
            month,
            `${usd(bot.spentMonthUsd)} spent this month.`,
          )}
          {field(
            "day",
            "Dollars in a day",
            day,
            `${usd(bot.spentTodayUsd)} spent today.`,
          )}
        </>
      )}
      {field(
        "questions",
        "Questions from one person in a day",
        questions,
        bot.questionsToday === 1
          ? "1 question from everyone together today."
          : `${bot.questionsToday} questions from everyone together today.`,
      )}
      {hasTasks && (
        <>
          <p className="mt-6 mb-1 text-[14px] font-semibold">Longer tasks</p>
          <Note>
            Work that takes a while gets a card in the chat. It counts for the
            limits above, too.
          </Note>
          {hasMoney &&
            field(
              "task",
              "A task may cost at most, in dollars",
              task,
              "Then it ends with what it has.",
            )}
          {field(
            "minutes",
            "A task may work at most, in minutes",
            minutes,
            "Waiting for an answer from someone doesn't count.",
          )}
        </>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <PrimaryButton
          className="pointer-coarse:min-h-11"
          type="submit"
          disabled={busy || !dirty || Object.values(problems).some(Boolean)}
        >
          Save limits
        </PrimaryButton>
        {dirty && (
          <GhostButton
            className="pointer-coarse:min-h-11"
            disabled={busy}
            onClick={() => setTyped({})}
          >
            Undo
          </GhostButton>
        )}
        <span
          role="status"
          className="text-[13px] text-[var(--pc-text-2)] empty:hidden"
        >
          {saved && !dirty ? "Saved" : ""}
        </span>
      </div>
    </form>
  );
}
