/** What the pages about standing jobs share: how one looks, and its buttons. */
import { type ReactNode, useState } from "react";
import type { BotJob } from "../lib/api.js";
import { lastWritten, momentWritten, whenWritten } from "../lib/bot-jobs.js";

const LONG = 240;

/** What it does each time. A long one is cut, until someone wants all of it. */
export function JobTask({ task }: { task: string }) {
  const [whole, setWhole] = useState(false);
  const letters = Array.from(task);
  const isLong = letters.length > LONG;
  return (
    <p className="text-[13.5px] leading-[1.45] break-words whitespace-pre-wrap text-[var(--pc-text-2)]">
      {isLong && !whole
        ? `${letters.slice(0, LONG).join("").trimEnd()}… `
        : task}
      {isLong && !whole && (
        <button
          type="button"
          className="font-medium text-[var(--pc-amber)] hover:underline"
          onClick={() => setWhole(true)}
        >
          Show all
        </button>
      )}
    </p>
  );
}

export const JobWhenLine = ({
  job,
  is24h,
}: {
  job: BotJob;
  is24h: boolean;
}) => <>{whenWritten(job.when, is24h)}</>;

/** Whether it goes on, when next, and why not. */
export function JobState({
  job,
  is24h,
}: {
  job: Pick<BotJob, "state" | "running" | "pausedWhy"> & {
    nextAt?: string | null;
  };
  is24h: boolean;
}) {
  const { state, running, nextAt, pausedWhy } = job;
  if (running)
    return <span className="text-[var(--pc-teal)]">At it right now</span>;
  if (state === "PAUSED")
    return (
      <span>
        <span className="font-medium text-[var(--pc-amber)]">Paused.</span>{" "}
        {pausedWhy}
      </span>
    );
  return nextAt ? <span>Next: {momentWritten(nextAt, is24h)}</span> : null;
}

/** How it went last time, with a way to what it wrote. */
export function JobLast({
  job,
  is24h,
  onJump,
}: {
  job: Pick<BotJob, "lastAt" | "lastResult" | "lastWhy" | "lastMessageId">;
  is24h: boolean;
  onJump?: (messageId: string) => void;
}) {
  const words = lastWritten(job, is24h);
  const { lastMessageId } = job;
  if (!words) return null;
  if (!onJump || !lastMessageId || job.lastResult !== "ANSWERED")
    return <span>{words}</span>;
  return (
    <button
      type="button"
      className="rounded text-left hover:text-[var(--pc-text)] hover:underline"
      onClick={() => onJump(lastMessageId)}
    >
      {words}
    </button>
  );
}

/** Facts beside each other, or below where there is no room. */
export const Facts = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[12.5px] leading-[1.45] text-[var(--pc-text-2)]">
    {children}
  </div>
);
