/** A standing job: what, when and where, in as few words as it takes. */
import { type FormEvent, type ReactNode, useId, useState } from "react";
import {
  checkedWhen,
  type Day,
  DAY_NAMES,
  DAYS,
  type JobWhen,
  LAST_DAY,
  nextAfter,
  placeOf,
  sameClock,
} from "../../../subgraphs/power-chat-api/bots/when.js";
import type { BotJob, BotJobInput } from "../lib/api.js";
import {
  asKind,
  dateHere,
  momentWritten,
  newWhen,
  SHORT_DAYS,
  whenWritten,
  withDay,
  zoneHere,
} from "../lib/bot-jobs.js";
import { useClock24h } from "../lib/clock.js";
import { plainError } from "../lib/plain-error.js";
import type { Channel } from "../lib/server.js";
import { useHeld } from "./settings-parts.js";
import { Field, GhostButton, inputClass, PrimaryButton } from "./ui.js";

export const MAX_TITLE = 60;
export const MAX_TASK = 1000;

const KINDS: Record<JobWhen["kind"], string> = {
  WEEKLY: "Every week",
  MONTHLY: "Every month",
  ONCE: "Once",
};
export const CHOICE =
  "rounded-lg border text-[13px] font-medium transition disabled:opacity-60 pointer-coarse:min-h-11";
export const look = (chosen: boolean) =>
  chosen
    ? "border-[var(--pc-amber)] bg-[var(--pc-amber-glow)] text-[var(--pc-text)]"
    : "border-[var(--pc-line)] text-[var(--pc-text-2)] hover:bg-[var(--pc-hover)]";

/** What is wrong with a time, or when it comes first. */
export function firstTime(
  when: JobWhen,
  now: number,
): { next: string } | { problem: string } {
  try {
    const next = nextAfter(checkedWhen(when, now), now);
    if (next !== null) return { next: new Date(next).toISOString() };
    return { problem: "That time is over already. Choose a later one." };
  } catch (error) {
    return { problem: plainError(error, "read this time") };
  }
}

/** Starts at its top: it opens below the others, often out of sight. */
export const begin = (heading: HTMLElement | null) => {
  heading?.focus({ preventScroll: true });
  heading?.scrollIntoView({ block: "start" });
};

export function JobForm({
  botId,
  job,
  choice,
  channels,
  busy,
  onSave,
  onCancel,
}: {
  botId: string;
  /** Null for a new one. */
  job: BotJob | null;
  /** For a new one: whether a time starts it, or something that arrives. */
  choice?: ReactNode;
  /** Where the bot can write. */
  channels: Channel[];
  busy: boolean;
  onSave: (input: BotJobInput) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const is24h = useClock24h();
  const here = zoneHere();
  const [first] = channels;
  const [before] = useState<Omit<BotJobInput, "botId">>(() => ({
    title: job?.title ?? "",
    task: job?.task ?? "",
    channelId: job?.channelId ?? (channels.length === 1 ? first.id : ""),
    when: job?.when ?? newWhen(),
  }));
  const [typed, setTyped] = useState(before);
  const [tried, setTried] = useState(false);
  const { title, task, channelId, when } = typed;
  /** As of the last change: near enough for what is said here. */
  const [now, setNow] = useState(() => Date.now());
  const put = (more: Partial<typeof typed>) => {
    setNow(Date.now());
    setTyped({ ...typed, ...more });
  };
  const putWhen = (more: Partial<JobWhen>) =>
    put({ when: { ...when, ...more } });
  const dirty = JSON.stringify(typed) !== JSON.stringify(before);
  useHeld(dirty);
  const time = firstTime(when, now);
  const isElsewhere = !sameClock(when.zone, here, now);
  const isThere = channels.some((channel) => channel.id === channelId);
  const missing = !title.trim()
    ? "Give the job a name."
    : !task.trim()
      ? "Say what it should do."
      : "problem" in time
        ? time.problem
        : !isThere
          ? "Choose a channel."
          : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (busy || missing) return;
    onSave({ botId, ...typed, title: title.trim(), task: task.trim() });
  };
  return (
    <form
      onSubmit={submit}
      className={job ? "" : "rounded-xl border border-[var(--pc-line)] p-3"}
    >
      <h4
        ref={begin}
        tabIndex={-1}
        className="mb-2 scroll-mt-4 text-[14px] font-semibold outline-none!"
      >
        {job ? "Change this job" : "Add a job"}
      </h4>
      {choice}
      <Field label="Name">
        <input
          className={inputClass}
          value={title}
          maxLength={MAX_TITLE}
          autoComplete="off"
          placeholder="Weekly numbers"
          onChange={(e) => put({ title: e.target.value })}
        />
      </Field>
      <Field label="What it does each time">
        <textarea
          className={`${inputClass} pc-scroll resize-y`}
          rows={3}
          value={task}
          maxLength={MAX_TASK}
          placeholder="Sum up what was decided in #general this week"
          onChange={(e) => put({ task: e.target.value })}
        />
      </Field>
      <fieldset className="mb-3">
        <legend className="mb-1.5 text-[13px] font-medium text-[var(--pc-text-2)]">
          When
        </legend>
        <div className="mb-2 flex flex-wrap gap-1.5">
          {(Object.keys(KINDS) as Array<JobWhen["kind"]>).map((kind) => (
            <button
              key={kind}
              type="button"
              aria-pressed={when.kind === kind}
              className={`${CHOICE} px-3 py-1.5 ${look(when.kind === kind)}`}
              onClick={() => put({ when: asKind(when, kind) })}
            >
              {KINDS[kind]}
            </button>
          ))}
        </div>
        {when.kind === "WEEKLY" && (
          <Days
            days={when.days ?? []}
            onDay={(day) => putWhen({ days: withDay(when.days, day) })}
          />
        )}
        <div className="flex flex-wrap items-center gap-2 text-[13.5px]">
          {when.kind === "MONTHLY" && (
            <select
              className={`${inputClass} w-auto!`}
              aria-label="Day of the month"
              value={when.dayOfMonth ?? 1}
              onChange={(e) => putWhen({ dayOfMonth: Number(e.target.value) })}
            >
              {Array.from({ length: 28 }, (_, i) => (
                <option key={i} value={i + 1}>
                  Day {i + 1}
                </option>
              ))}
              <option value={LAST_DAY}>The last day</option>
            </select>
          )}
          {when.kind === "ONCE" && (
            <input
              type="date"
              className={`${inputClass} w-auto! [color-scheme:dark]`}
              aria-label="Day"
              value={when.date ?? ""}
              min={dateHere()}
              onChange={(e) => putWhen({ date: e.target.value })}
            />
          )}
          <label className="flex items-center gap-2">
            at
            <input
              type="time"
              className={`${inputClass} w-auto! [color-scheme:dark]`}
              aria-label="Time"
              value={when.time}
              onChange={(e) => putWhen({ time: e.target.value })}
            />
          </label>
        </div>
      </fieldset>
      <Field label="Where it writes">
        <select
          className={inputClass}
          value={isThere ? channelId : ""}
          onChange={(e) => put({ channelId: e.target.value })}
        >
          <option value="">Choose a channel</option>
          {channels.map((c) => (
            <option key={c.id} value={c.id}>
              {c.private ? `🔒 ${c.name} (private)` : `# ${c.name}`}
            </option>
          ))}
        </select>
      </Field>
      <div
        id={`${id}-first`}
        className="mb-3 text-[13px] leading-5 text-[var(--pc-text-2)]"
      >
        {"next" in time ? (
          <p>
            {whenWritten(when, is24h, here, now)}. Next:{" "}
            {momentWritten(time.next, is24h, now)}.
          </p>
        ) : (
          <p>{time.problem}</p>
        )}
        {isElsewhere && (
          <p>
            The time is that of {placeOf(when.zone)}.{" "}
            <button
              type="button"
              className="rounded text-[var(--pc-amber)] hover:underline"
              onClick={() => putWhen({ zone: here })}
            >
              Take the time of {placeOf(here)}
            </button>
          </p>
        )}
      </div>
      {tried && missing && (
        <p role="alert" className="mb-3 text-[13px] text-[var(--pc-danger)]">
          {missing}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton
          type="submit"
          disabled={busy || (!!job && !dirty)}
          aria-describedby={`${id}-first`}
        >
          {job ? "Save job" : "Add job"}
        </PrimaryButton>
        <GhostButton disabled={busy} onClick={onCancel}>
          Cancel
        </GhostButton>
      </div>
    </form>
  );
}

function Days({
  days,
  onDay,
}: {
  days: readonly Day[];
  onDay: (day: Day) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Days"
      className="mb-2 grid max-w-sm grid-cols-7 gap-1 max-[400px]:grid-cols-4!"
    >
      {DAYS.map((day) => (
        <button
          key={day}
          type="button"
          aria-pressed={days.includes(day)}
          aria-label={DAY_NAMES[day]}
          className={`${CHOICE} px-0 py-1.5 ${look(days.includes(day))}`}
          onClick={() => onDay(day)}
        >
          {SHORT_DAYS[day]}
        </button>
      ))}
    </div>
  );
}
