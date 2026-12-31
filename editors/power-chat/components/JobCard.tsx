/**
 * A bot proposes to do something later, or again and again: under its answer,
 * with what, when and where. Nothing happens before somebody says yes.
 */
import { useEffect, useId, useRef, useState } from "react";
import type { BotJob } from "../lib/api.js";
import { momentWritten, zoneHere } from "../lib/bot-jobs.js";
import { useChat, useJob } from "../lib/chat.js";
import { useClock24h } from "../lib/clock.js";
import { plainError } from "../lib/plain-error.js";
import { FoldPart } from "./BotMessage.js";
import { ClockIcon } from "./icons.js";
import { Facts, JobTask, JobWhenLine } from "./JobFacts.js";
import { GhostButton, PrimaryButton } from "./ui.js";

export function JobCard({ id, title }: { id: string; title: string }) {
  const { api } = useChat();
  const { book, job } = useJob(id);
  const is24h = useClock24h();
  const titleId = useId();
  const [busy, setBusy] = useState<"yes" | "no" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const outcome = useRef<HTMLParagraphElement>(null);
  const answered = useRef(false);
  const state = job?.state;
  useEffect(() => {
    // The button that was pressed is gone: the keyboard goes on here.
    // Between the lists it can be unknown for a moment, without an outcome.
    if (!answered.current || !state || state === "PROPOSED") return;
    answered.current = false;
    outcome.current?.focus({ preventScroll: true });
  }, [state]);
  const decide = async (yes: boolean) => {
    setBusy(yes ? "yes" : "no");
    setProblem(null);
    // Before the answer: the job book may hear of it first.
    answered.current = true;
    try {
      book.put(await api.decideBotJob(id, yes, zoneHere()));
    } catch (error) {
      answered.current = false;
      setProblem(plainError(error, "send your answer"));
      void book.refresh();
    } finally {
      setBusy(null);
    }
  };
  return (
    <section
      aria-labelledby={titleId}
      className="mt-2 max-w-[460px] rounded-xl border border-[var(--pc-line)] bg-[var(--pc-side)] p-3 text-[14px]"
    >
      <div className="flex items-start gap-2.5">
        <ClockIcon
          size={18}
          className="mt-px shrink-0 text-[var(--pc-text-3)]"
        />
        <div className="min-w-0 flex-1">
          <h4
            id={titleId}
            className="text-[14px] leading-5 font-semibold break-words"
          >
            {job?.title ?? title}
          </h4>
          {job === undefined ? (
            <div
              role="status"
              aria-label="Loading"
              className="pc-shimmer mt-1.5 h-9 rounded bg-[var(--pc-raised)]"
            />
          ) : job === null ? (
            <Facts>This job is gone.</Facts>
          ) : (
            <FoldPart
              enabled={job.state === "DONE" && !job.running && !job.pausedWhy}
            >
              <p className="mb-1 text-[13.5px]">
                <JobWhenLine job={job} is24h={is24h} />
              </p>
              <JobTask task={job.task} />
            </FoldPart>
          )}
        </div>
      </div>
      {job && (
        <div className="mt-2.5 pl-[28px]">
          {job.state === "PROPOSED" && job.mayChange && job.nextAt ? (
            <div className="flex flex-wrap gap-2">
              <PrimaryButton
                className="px-3! py-1.5! pointer-coarse:min-h-11"
                disabled={busy !== null}
                aria-describedby={titleId}
                onClick={() => void decide(true)}
              >
                {busy === "yes" ? "Setting it up…" : "Set it up"}
              </PrimaryButton>
              <GhostButton
                className="px-3! py-1.5! pointer-coarse:min-h-11"
                disabled={busy !== null}
                aria-describedby={titleId}
                onClick={() => void decide(false)}
              >
                Don't
              </GhostButton>
            </div>
          ) : (
            <p
              ref={outcome}
              tabIndex={-1}
              role="status"
              className="text-[13px] text-[var(--pc-text-2)] outline-none!"
            >
              {outcomeOf(job, is24h)}
            </p>
          )}
          {problem && (
            <p
              role="alert"
              className="mt-1.5 text-[13px] text-[var(--pc-danger)]"
            >
              {problem}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/** What became of it, or who can decide. */
export function outcomeOf(job: BotJob, is24h: boolean): string {
  const { state, kind, nextAt, madeByName, pausedWhy } = {
    ...job,
    kind: job.when.kind,
  };
  switch (state) {
    case "PROPOSED":
      if (!nextAt) return "That time is over. Ask for it again.";
      return kind === "ONCE"
        ? `${madeByName} or an administrator can set it up.`
        : "An administrator can set it up.";
    case "ON":
      return `Set up by ${madeByName}.${nextAt ? ` Next: ${momentWritten(nextAt, is24h)}.` : ""}`;
    case "PAUSED":
      return `Paused. ${pausedWhy ?? ""}`.trim();
    case "DONE":
      return pausedWhy ?? "Done.";
  }
}
