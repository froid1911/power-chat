/** What a bot does whenever an incoming webhook writes, among its jobs. */
import { type FormEvent, type ReactNode, useId, useState } from "react";
import type { Bot, BotTrigger, BotTriggerInput, Webhook } from "../lib/api.js";
import { sumIn, usd } from "../lib/bots.js";
import { useClock24h } from "../lib/clock.js";
import { useNames } from "../lib/profiles.js";
import type { ServerState } from "../lib/server.js";
import { Facts, JobLast, JobState, JobTask } from "./JobFacts.js";
import { begin, MAX_TASK, MAX_TITLE } from "./JobForm.js";
import { Confirm, Note, useHeld } from "./settings-parts.js";
import { Field, GhostButton, inputClass, PrimaryButton } from "./ui.js";
import { ChannelName } from "./webhook-parts.js";

export const MAX_TRIGGERS = 10;
const RUNS_AN_HOUR = 6;
const SMALL = "px-2! py-1! pointer-coarse:min-h-11";
/** What one may cost in a day, unless somebody sets something else. */
const A_DAY = 1;

/** Whether its answers cost money: not on a plan, or somebody's computer. */
const costs = (bot: Bot) => !bot.ai?.computer;

/** What one may cost in a day, as the server has it. */
export function dayProblem(typed: string): string | null {
  const sum = sumIn(typed);
  return sum !== null && sum >= 0.1 && sum <= 100
    ? null
    : "Say what it may cost in a day, from $0.10 to $100.";
}

export function TriggerRow({
  state,
  bot,
  trigger,
  busy,
  onEdit,
  onPause,
  onDelete,
}: {
  state: ServerState;
  bot: Bot;
  trigger: BotTrigger;
  busy: boolean;
  onEdit: () => void;
  onPause: (paused: boolean) => void;
  onDelete: () => void;
}) {
  const is24h = useClock24h();
  const nameOf = useNames();
  const { title, webhookName, channelId, movesTo } = trigger;
  const isPaused = trigger.state === "PAUSED";
  return (
    <>
      <h4 className="text-[14px] leading-5 font-semibold break-words">
        {title}
      </h4>
      <div className="flex flex-wrap items-center gap-x-3 text-[13.5px]">
        <span className="min-w-0 break-words">
          {webhookName
            ? `When ${webhookName} writes`
            : "When a webhook writes that is gone"}
        </span>
        <span className="min-w-0 text-[var(--pc-text-2)]">
          <ChannelName state={state} id={movesTo ?? channelId} />
        </span>
      </div>
      <Facts>
        <JobState job={trigger} is24h={is24h} />
      </Facts>
      <div className="my-1.5">
        <JobTask task={trigger.task} />
      </div>
      <Facts>
        <span>Set up by {nameOf(trigger.madeBy, trigger.madeByName)}</span>
        <JobLast job={trigger} is24h={is24h} />
        {costs(bot) && (
          <span>
            {usd(trigger.spentTodayUsd)} of {usd(trigger.dailyLimitUsd)} today
          </span>
        )}
      </Facts>
      <div className="mt-1.5 -ml-2 flex flex-wrap">
        <GhostButton
          className={SMALL}
          aria-label={`Change ${title}`}
          disabled={busy}
          onClick={onEdit}
        >
          Change
        </GhostButton>
        <GhostButton
          className={SMALL}
          aria-label={isPaused ? `Let ${title} go on` : `Pause ${title}`}
          disabled={busy}
          onClick={() => onPause(!isPaused)}
        >
          {isPaused ? "Let it go on" : "Pause"}
        </GhostButton>
        <Confirm
          label="Delete"
          describe={`Delete ${title}`}
          className={SMALL}
          question={`Delete “${title}”? What it wrote stays, and so does the webhook.`}
          confirm="Delete"
          busy={busy}
          onConfirm={onDelete}
        />
      </div>
    </>
  );
}

export function TriggerForm({
  bot,
  state,
  trigger,
  choice,
  hooks,
  busy,
  onSave,
  onCancel,
}: {
  bot: Bot;
  state: ServerState;
  /** Null for a new one. */
  trigger: BotTrigger | null;
  /** For a new one: whether a time starts it, or something that arrives. */
  choice?: ReactNode;
  /** Those that write where the bot may write. */
  hooks: Webhook[];
  busy: boolean;
  onSave: (input: BotTriggerInput) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [before] = useState(() => ({
    title: trigger?.title ?? "",
    task: trigger?.task ?? "",
    webhookId: trigger?.webhookId ?? (hooks.length === 1 ? hooks[0].id : ""),
    dollars: String(trigger?.dailyLimitUsd ?? A_DAY),
  }));
  const [typed, setTyped] = useState(before);
  const [tried, setTried] = useState(false);
  const { title, task, webhookId, dollars } = typed;
  const put = (more: Partial<typeof typed>) => setTyped({ ...typed, ...more });
  const dirty = JSON.stringify(typed) !== JSON.stringify(before);
  useHeld(dirty);
  const hook = hooks.find((one) => one.id === webhookId);
  const missing = !title.trim()
    ? "Give the job a name."
    : !hook
      ? "Choose a webhook."
      : !task.trim()
        ? "Say what it should do."
        : dayProblem(dollars);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (busy || missing) return;
    onSave({
      botId: bot.id,
      webhookId,
      title: title.trim(),
      task: task.trim(),
      dailyLimitUsd: sumIn(dollars) ?? A_DAY,
    });
  };
  const whereOf = (one: Webhook) => {
    const channel = state.channels.find(({ id }) => id === one.channelId);
    if (!channel) return "no channel";
    return channel.private ? `🔒 ${channel.name}` : `# ${channel.name}`;
  };
  return (
    <form
      onSubmit={submit}
      className={trigger ? "" : "rounded-xl border border-[var(--pc-line)] p-3"}
    >
      <h4
        ref={begin}
        tabIndex={-1}
        className="mb-2 scroll-mt-4 text-[14px] font-semibold outline-none!"
      >
        {trigger ? "Change this job" : "Add a job"}
      </h4>
      {choice}
      {hooks.length === 0 ? (
        <>
          <Note>
            No webhook writes in a channel where {bot.name} can write. Make one
            on the page Webhooks, or add its channel under Reads and speaks.
          </Note>
          <GhostButton disabled={busy} onClick={onCancel}>
            Cancel
          </GhostButton>
        </>
      ) : (
        <>
          <Field label="Name">
            <input
              className={inputClass}
              value={title}
              maxLength={MAX_TITLE}
              autoComplete="off"
              placeholder="Look at alerts"
              onChange={(e) => put({ title: e.target.value })}
            />
          </Field>
          <Field label="When this webhook writes">
            <select
              className={inputClass}
              value={hook ? webhookId : ""}
              onChange={(e) => put({ webhookId: e.target.value })}
            >
              <option value="">Choose a webhook</option>
              {hooks.map((one) => (
                <option key={one.id} value={one.id}>
                  {one.name} ({whereOf(one)})
                </option>
              ))}
            </select>
          </Field>
          <Field label={`What ${bot.name} does then`}>
            <textarea
              className={`${inputClass} pc-scroll resize-y`}
              rows={3}
              value={task}
              maxLength={MAX_TASK}
              placeholder="Say how bad it is, and what to look at first"
              onChange={(e) => put({ task: e.target.value })}
            />
          </Field>
          {costs(bot) && (
            <Field label="Dollars in a day, at most">
              <input
                className={`${inputClass} w-28!`}
                value={dollars}
                inputMode="decimal"
                autoComplete="off"
                maxLength={8}
                aria-invalid={
                  tried && dayProblem(dollars) !== null ? true : undefined
                }
                onChange={(e) => put({ dollars: e.target.value })}
              />
            </Field>
          )}
          <div
            id={`${id}-held`}
            className="mb-3 space-y-1.5 text-[13px] leading-5 text-[var(--pc-text-2)]"
          >
            <p>
              It waits half a minute, and answers what came by then together, at
              most {RUNS_AN_HOUR} times an hour.
            </p>
            <p>
              Whoever knows the webhook's address can start this. So {bot.name}{" "}
              reads only this one channel for it, and only writes a reply: it
              mentions nobody, and opens no files and no other apps.
            </p>
          </div>
          {tried && missing && (
            <p
              role="alert"
              className="mb-3 text-[13px] text-[var(--pc-danger)]"
            >
              {missing}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <PrimaryButton
              type="submit"
              disabled={busy || (!!trigger && !dirty)}
              aria-describedby={`${id}-held`}
            >
              {trigger ? "Save job" : "Add job"}
            </PrimaryButton>
            <GhostButton disabled={busy} onClick={onCancel}>
              Cancel
            </GhostButton>
          </div>
        </>
      )}
    </form>
  );
}
