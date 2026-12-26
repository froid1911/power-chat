/** What a bot may spend, and how much one person may ask it. */
import { type FormEvent, useId, useState } from "react";
import { moneyProblem, questionsProblem, sumIn, usd } from "../lib/bots.js";
import type { BotPageProps } from "./bot-parts.js";
import { Note, useHeld } from "./settings-parts.js";
import { Field, GhostButton, inputClass, PrimaryButton } from "./ui.js";
import { Hint, Problem } from "./WebhookForm.js";

type Typed = { month: string; day: string; questions: string };

export function BotLimits({ bot, busy, save }: BotPageProps) {
  const ids = useId();
  const now: Typed = {
    month: String(bot.monthlyLimitUsd),
    day: String(bot.dailyLimitUsd),
    questions: String(bot.questionsPerPerson),
  };
  const [typed, setTyped] = useState<Partial<Typed>>({});
  const [saved, setSaved] = useState(false);
  const { month, day, questions } = { ...now, ...typed };
  const dirty =
    month !== now.month || day !== now.day || questions !== now.questions;
  useHeld(dirty);
  const problems = {
    month: moneyProblem(month),
    day: moneyProblem(day),
    questions: questionsProblem(questions),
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
    }).then((ok) => {
      if (!ok) return;
      setTyped({});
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
          inputMode={what === "questions" ? "numeric" : "decimal"}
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
      {field(
        "questions",
        "Questions from one person in a day",
        questions,
        bot.questionsToday === 1
          ? "1 question from everyone together today."
          : `${bot.questionsToday} questions from everyone together today.`,
      )}
      <div className="flex flex-wrap items-center gap-2">
        <PrimaryButton
          type="submit"
          disabled={busy || !dirty || Object.values(problems).some(Boolean)}
        >
          Save limits
        </PrimaryButton>
        {dirty && (
          <GhostButton disabled={busy} onClick={() => setTyped({})}>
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
