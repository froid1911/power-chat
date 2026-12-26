/** What a bot does by itself, at times that an administrator sets here. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { BotJob, BotJobInput } from "../lib/api.js";
import { zoneHere } from "../lib/bot-jobs.js";
import { useChatEvents, useJobs } from "../lib/chat.js";
import { useClock24h } from "../lib/clock.js";
import { useNames } from "../lib/profiles.js";
import { visibleChannels } from "../lib/server.js";
import type { BotPageProps } from "./bot-parts.js";
import { outcomeOf } from "./JobCard.js";
import { Facts, JobLast, JobState, JobTask, JobWhenLine } from "./JobFacts.js";
import { JobForm } from "./JobForm.js";
import { Confirm, Note, useLeave } from "./settings-parts.js";
import { GhostButton, PrimaryButton } from "./ui.js";
import { ChannelName } from "./webhook-parts.js";

export const MAX_JOBS = 10;
const GATHER_MS = 300;

export function BotJobs(props: BotPageProps) {
  const { state, me, api, serverId, bot, run, busy } = props;
  const { memberId } = bot;
  const { book } = useJobs();
  const [jobs, setJobs] = useState<BotJob[] | null>(null);
  const [failed, setFailed] = useState(false);
  /** Which one is changed; one without an id is new. */
  const [editing, setEditing] = useState<{ id: string | null } | null>(null);
  const leave = useLeave();
  const add = useRef<HTMLButtonElement>(null);
  /** Counts what is changed here: a slower answer can't undo it. */
  const changes = useRef(0);
  const load = useCallback(async () => {
    const before = changes.current;
    const all = await api.botJobs(serverId, zoneHere(), memberId);
    if (before === changes.current) setJobs(all);
  }, [api, serverId, memberId]);
  const loadFirst = useCallback(() => {
    void run(load).then((ok) => setFailed(!ok));
  }, [run, load]);
  useEffect(loadFirst, [loadFirst]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useChatEvents(({ kind }) => {
    if (kind !== "BOT_JOB" && kind !== "SERVER_UPDATED") return;
    clearTimeout(timer.current);
    timer.current = setTimeout(
      () => void load().catch(() => undefined),
      GATHER_MS,
    );
  });
  // Paused or let work again above, or its channels are others now.
  const { standing, channels: listed } = bot;
  useEffect(() => {
    void load().catch(() => undefined);
  }, [load, standing, listed]);

  const change = (work: () => Promise<BotJob>, isNew = false) =>
    run(async () => {
      changes.current++;
      const now = await work().finally(() => changes.current++);
      setJobs((all) => {
        const rest = all ?? [];
        if (now.state === "DONE") return rest.filter((j) => j.id !== now.id);
        return isNew && !rest.some((j) => j.id === now.id)
          ? [...rest, now]
          : rest.map((j) => (j.id === now.id ? now : j));
      });
      void book.refresh();
    });
  const remove = (id: string) =>
    run(async () => {
      changes.current++;
      await api.deleteBotJob(id).finally(() => changes.current++);
      setJobs((all) => all?.filter((j) => j.id !== id) ?? null);
      void book.refresh();
    });
  const close = () => {
    setEditing(null);
    requestAnimationFrame(() => add.current?.focus({ preventScroll: true }));
  };
  const save = (id: string | null) => (input: BotJobInput) =>
    void change(() => api.saveBotJob(serverId, id, input), !id).then(
      (ok) => ok && close(),
    );
  if (!jobs)
    return failed && !busy ? (
      <GhostButton onClick={loadFirst}>Try again</GhostButton>
    ) : (
      <Note>Loading…</Note>
    );
  const writes = new Set(
    bot.channels
      .filter(({ listening }) => listening === "MENTIONED")
      .map(({ channelId }) => channelId),
  );
  const channels = visibleChannels(state, me.id, false).filter(({ id }) =>
    writes.has(id),
  );
  const count = jobs.filter(({ state }) => state !== "PROPOSED").length;
  const form = (job: BotJob | null) => (
    <JobForm
      key={job?.id ?? "new"}
      botId={bot.id}
      job={job}
      channels={channels}
      busy={busy}
      onSave={save(job?.id ?? null)}
      onCancel={close}
    />
  );
  return (
    <>
      <Note>
        What it does by itself, at a set time. It writes only when there is
        something to tell. People can also ask it for a job in the chat.
      </Note>
      {jobs.length > 0 && (
        <ul className="mb-3 divide-y divide-[var(--pc-line)] rounded-xl border border-[var(--pc-line)]">
          {jobs.map((job) => (
            <li key={job.id} className="p-3">
              {editing?.id === job.id ? (
                form(job)
              ) : (
                <Row
                  {...props}
                  job={job}
                  onEdit={() => leave(() => setEditing({ id: job.id }))}
                  onChange={(work) => void change(work)}
                  onDelete={() => void remove(job.id)}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && editing.id === null ? (
        form(null)
      ) : channels.length === 0 ? (
        <Note>
          It writes in no channel yet. Add one under Reads and speaks first.
        </Note>
      ) : count >= MAX_JOBS ? (
        <Note>It has {MAX_JOBS} jobs, as many as a bot can have.</Note>
      ) : (
        <GhostButton
          ref={add}
          className="bg-[var(--pc-raised)] text-[var(--pc-text)]"
          disabled={busy}
          onClick={() => leave(() => setEditing({ id: null }))}
        >
          Add a job
        </GhostButton>
      )}
    </>
  );
}

const SMALL = "px-2! py-1! pointer-coarse:min-h-11";

function Row({
  state,
  api,
  busy,
  job,
  onEdit,
  onChange,
  onDelete,
}: BotPageProps & {
  job: BotJob;
  onEdit: () => void;
  onChange: (work: () => Promise<BotJob>) => void;
  onDelete: () => void;
}) {
  const is24h = useClock24h();
  const nameOf = useNames();
  const { id, title } = job;
  const isPaused = job.state === "PAUSED";
  const isProposed = job.state === "PROPOSED";
  const decide = (yes: boolean) =>
    onChange(() => api.decideBotJob(id, yes, zoneHere()));
  return (
    <>
      <h4 className="text-[14px] leading-5 font-semibold break-words">
        {title}
      </h4>
      <div className="flex flex-wrap items-center gap-x-3 text-[13.5px]">
        <span>
          <JobWhenLine job={job} is24h={is24h} />
        </span>
        <span className="min-w-0 text-[var(--pc-text-2)]">
          <ChannelName state={state} id={job.channelId} />
        </span>
      </div>
      <Facts>
        {isProposed ? (
          <span>
            Proposed when {nameOf(job.madeBy, job.madeByName)} asked.
            {!job.nextAt && ` ${outcomeOf(job, is24h)}`}
          </span>
        ) : (
          <JobState job={job} is24h={is24h} />
        )}
      </Facts>
      <div className="my-1.5">
        <JobTask task={job.task} />
      </div>
      {!isProposed && (
        <Facts>
          <span>Set up by {nameOf(job.madeBy, job.madeByName)}</span>
          <JobLast job={job} is24h={is24h} />
        </Facts>
      )}
      {isProposed ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {job.nextAt && (
            <PrimaryButton
              className="px-3! py-1.5! pointer-coarse:min-h-11"
              aria-label={`Set up ${title}`}
              disabled={busy}
              onClick={() => decide(true)}
            >
              Set it up
            </PrimaryButton>
          )}
          <GhostButton
            className="px-3! py-1.5! pointer-coarse:min-h-11"
            aria-label={`Don't set up ${title}`}
            disabled={busy}
            onClick={() => decide(false)}
          >
            Don't
          </GhostButton>
        </div>
      ) : (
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
            onClick={() => onChange(() => api.pauseBotJob(id, !isPaused))}
          >
            {isPaused ? "Let it go on" : "Pause"}
          </GhostButton>
          <GhostButton
            className={SMALL}
            aria-label={`Run ${title} now`}
            disabled={busy || job.running}
            onClick={() => onChange(() => api.runBotJob(id))}
          >
            Run now
          </GhostButton>
          <Confirm
            label="Delete"
            describe={`Delete ${title}`}
            className={SMALL}
            question={`Delete “${title}”? What it wrote stays.`}
            confirm="Delete"
            busy={busy}
            onConfirm={onDelete}
          />
        </div>
      )}
    </>
  );
}
