/**
 * The jobs of a channel or conversation: a button in its header, where there
 * are any, and the list it opens. Whoever sees the place sees what bots do
 * there by themselves. On a phone the list fills the screen.
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { BotJob, BotTaskNow } from "../lib/api.js";
import { useBack } from "../lib/back.js";
import { jobsCount, standingIn } from "../lib/bot-jobs.js";
import { useChat, useChatEvents, useJobs } from "../lib/chat.js";
import { useClock24h } from "../lib/clock.js";
import { useNarrow } from "../lib/narrow.js";
import { useBotFaces, useNames } from "../lib/profiles.js";
import { ClockIcon, CloseIcon } from "./icons.js";
import { Facts, JobLast, JobState, JobTask, JobWhenLine } from "./JobFacts.js";
import { Confirm } from "./settings-parts.js";
import { Avatar, GhostButton, IconButton } from "./ui.js";

type ListProps = {
  channelId: string;
  jobs: readonly BotJob[];
  notify: (text: string) => void;
  onJump: (messageId: string) => void;
};

export function ChannelJobs(props: Omit<ListProps, "jobs">) {
  const { jobs: all } = useJobs();
  const jobs = standingIn(all, props.channelId);
  return jobs.length > 0 && <JobsButton {...props} jobs={jobs} />;
}

function JobsButton(props: ListProps) {
  const { jobs } = props;
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback((giveBack = false) => {
    setOpen(false);
    if (giveBack) button.current?.focus({ preventScroll: true });
  }, []);
  useBack(useNarrow() && open, close);
  const label = jobsCount(jobs.length);
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={`${label} of bots here`}
        title="What bots do here by themselves"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={`relative inline-flex shrink-0 items-center gap-1.5 rounded-md p-1.5 text-[13px] font-medium whitespace-nowrap transition-colors hover:bg-[var(--pc-hover)] hover:text-[var(--pc-text)] ${
          open ? "text-[var(--pc-text)]" : "text-[var(--pc-text-2)]"
        }`}
      >
        <ClockIcon size={20} />
        <span aria-hidden="true" className="@max-[640px]:hidden!">
          {label}
        </span>
        <span
          aria-hidden="true"
          className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--pc-raised)] px-1 text-[10px] font-semibold text-[var(--pc-text)] tabular-nums ring-2 ring-[var(--pc-chat)] @min-[640px]:hidden!"
        >
          {jobs.length}
        </span>
      </button>
      {open && <JobList {...props} button={button} onClose={close} />}
    </>
  );
}

function JobList({
  channelId,
  jobs,
  notify,
  onJump,
  button,
  onClose,
}: ListProps & {
  button: React.RefObject<HTMLButtonElement | null>;
  /** With `giveBack` the button that opened it gets the focus. */
  onClose: (giveBack?: boolean) => void;
}) {
  const narrow = useNarrow();
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const tasks = useTasksHere(channelId);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target) || button.current?.contains(target))
        return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose(true);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [button, onClose]);

  /** The arrow keys go from one job to the next. */
  const onKeyDown = (e: ReactKeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    const all = [
      ...(ref.current?.querySelectorAll<HTMLElement>("[data-job]") ?? []),
    ];
    const at = all.findIndex((el) => el.contains(document.activeElement));
    const next = at < 0 ? (step > 0 ? 0 : all.length - 1) : at + step;
    if (!all[next]) return;
    e.preventDefault();
    all[next].focus();
  };
  const jump = (messageId: string) => {
    onClose();
    onJump(messageId);
  };

  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal={narrow}
      aria-labelledby={titleId}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className={`flex flex-col bg-[var(--pc-side)] text-[var(--pc-text)] outline-none! ${
        narrow
          ? "pc-sheet-in fixed inset-0 z-50 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
          : "pc-panel-in absolute top-[calc(100%+4px)] right-4 z-40 max-h-[min(640px,calc(100vh-140px))] w-[min(420px,calc(100%-32px))] overflow-hidden rounded-xl border border-[var(--pc-line)] shadow-[0_24px_80px_rgba(0,0,0,0.5)]"
      }`}
    >
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-black/25 px-4 max-md:pr-2!">
        <h2
          id={titleId}
          className="flex min-w-0 items-center gap-2 text-[15px] font-semibold"
        >
          <ClockIcon size={18} className="shrink-0 text-[var(--pc-text-3)]" />
          Jobs
        </h2>
        <IconButton
          label="Close"
          onClick={() => onClose(true)}
          className="max-md:h-11! max-md:w-11!"
        >
          <CloseIcon size={18} />
        </IconButton>
      </div>
      <div className="pc-scroll min-h-0 flex-1 overflow-y-auto p-3">
        {tasks.length > 0 && (
          <>
            <Part>Now</Part>
            <ul className="mb-4 space-y-2">
              {tasks.map((task) => (
                <Task key={task.id} task={task} onJump={jump} />
              ))}
            </ul>
            <Part>At set times</Part>
          </>
        )}
        <ul className="space-y-2">
          {jobs.map((job) => (
            <Entry
              key={job.id}
              job={job}
              notify={notify}
              onJump={jump}
              onGone={() => ref.current?.focus({ preventScroll: true })}
            />
          ))}
        </ul>
      </div>
    </div>
  );
}

const Part = ({ children }: { children: string }) => (
  <h3 className="mb-1.5 px-1 text-[12.5px] font-medium text-[var(--pc-text-3)]">
    {children}
  </h3>
);

/** What bots are at in the channel, where the server tells of it. */
function useTasksHere(channelId: string): BotTaskNow[] {
  const { api, serverId, features } = useChat();
  const [tasks, setTasks] = useState<BotTaskNow[]>([]);
  const has = features?.botTasks === true;
  const load = useCallback(() => {
    if (!has) return;
    void api
      .botTasksNow(serverId, channelId)
      .then(setTasks)
      .catch(() => undefined);
  }, [api, serverId, channelId, has]);
  useEffect(load, [load]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useChatEvents(({ kind, channelId: at }) => {
    if (at !== channelId || !/^BOT_(?:TASK|WORK)$/.test(kind)) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(load, 500);
  });
  return tasks;
}

function Task({
  task,
  onJump,
}: {
  task: BotTaskNow;
  onJump: (messageId: string) => void;
}) {
  const nameOf = useNames();
  const name = nameOf(task.botId, useBotFaces().get(task.botId)?.name ?? "Bot");
  return (
    <li>
      <button
        type="button"
        data-job
        className="flex w-full gap-3 rounded-lg bg-[var(--pc-chat)] p-3 text-left hover:bg-[var(--pc-hover)]"
        onClick={() => onJump(task.messageId)}
      >
        <Avatar userId={task.botId} name={name} size={32} />
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-semibold break-words">
            {task.title}
          </span>
          <span className="block text-[12.5px] text-[var(--pc-text-2)]">
            {name} {task.doing ?? "is at it"}
          </span>
        </span>
      </button>
    </li>
  );
}

function Entry({
  job,
  notify,
  onJump,
  onGone,
}: {
  job: BotJob;
  notify: (text: string) => void;
  onJump: (messageId: string) => void;
  /** It was deleted here: the keyboard needs another place. */
  onGone: () => void;
}) {
  const { api } = useChat();
  const { book } = useJobs();
  const is24h = useClock24h();
  const nameOf = useNames();
  const face = useBotFaces().get(job.botId);
  const [busy, setBusy] = useState(false);
  const titleId = useId();
  const name = nameOf(job.botId, face?.name ?? "Bot");
  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      notify((error as Error).message);
      void book.refresh();
    } finally {
      setBusy(false);
    }
  };
  const isPaused = job.state === "PAUSED";
  return (
    <li
      data-job
      tabIndex={-1}
      aria-labelledby={titleId}
      className="rounded-lg bg-[var(--pc-chat)] p-3"
    >
      <div className="flex gap-3">
        <Avatar userId={job.botId} name={name} color={face?.color} size={32} />
        <div className="min-w-0 flex-1">
          <h3
            id={titleId}
            className="text-[14px] leading-5 font-semibold break-words"
          >
            {job.title}
          </h3>
          <p className="text-[13.5px]">
            <JobWhenLine job={job} is24h={is24h} />
          </p>
          <Facts>
            <JobState job={job} is24h={is24h} />
          </Facts>
          <div className="my-1.5">
            <JobTask task={job.task} />
          </div>
          <Facts>
            <span>
              {name}, set up by {nameOf(job.madeBy, job.madeByName)}
            </span>
            <JobLast job={job} is24h={is24h} onJump={onJump} />
          </Facts>
          {job.mayChange && (
            <div className="mt-1.5 -ml-2 flex flex-wrap">
              <GhostButton
                className="px-2! py-1! pointer-coarse:min-h-11"
                disabled={busy}
                aria-describedby={titleId}
                onClick={() =>
                  void act(async () =>
                    book.put(await api.pauseBotJob(job.id, !isPaused)),
                  )
                }
              >
                {isPaused ? "Let it go on" : "Pause"}
              </GhostButton>
              <Confirm
                label="Delete"
                describe={`Delete ${job.title}`}
                className="px-2! py-1! pointer-coarse:min-h-11"
                question={`Delete “${job.title}”? What it wrote stays.`}
                confirm="Delete"
                busy={busy}
                onConfirm={() =>
                  void act(async () => {
                    await api.deleteBotJob(job.id);
                    onGone();
                    book.drop(job.id);
                  })
                }
              />
            </div>
          )}
        </div>
      </div>
    </li>
  );
}
