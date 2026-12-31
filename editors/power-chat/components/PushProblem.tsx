/**
 * What is wrong when notifications can't be switched on here, and what to do
 * about it: under the switch in the settings, and in the bar in the chat.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { type PushFailure, pushAttempts } from "../lib/push-attempts.js";
import {
  type EnvHints,
  explainPushFailure,
  explainSupport,
  type PushAdvice,
  type PushEnv,
  pushEnvOf,
  pushFailureBehind,
  waitingHint,
  wordsBehind,
} from "../lib/push-problem.js";
import { GhostButton, PrimaryButton, TechnicalDetails } from "./ui.js";
import { plainError } from "../lib/plain-error.js";

type Brands = { userAgentData?: { brands?: Array<{ brand: string }> } };

/** This browser and system, as far as a page can tell. */
export function pushEnvNow(): PushEnv {
  const hints: EnvHints = {
    brave: "brave" in navigator,
    brands: (navigator as Navigator & Brands).userAgentData?.brands?.map(
      (b) => b.brand,
    ),
    touchPoints: navigator.maxTouchPoints,
    installed:
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true,
  };
  return pushEnvOf(navigator.userAgent, hints);
}

/** An error in words, and what is behind it if it came from switching on. */
export type PushError = { message: string; failure: PushFailure | null };

/** Taken when it happens: the next renewal forgets what is behind it. */
export function pushErrorOf(error: { message: string }): PushError {
  const failure = pushFailureBehind(error.message, pushAttempts.get());
  // What is behind it is explained by itself.
  return {
    message: failure
      ? error.message
      : plainError(error, "change your notifications"),
    failure,
  };
}

export const adviceOn = (failure: PushFailure): PushAdvice =>
  explainPushFailure(
    failure,
    pushEnvNow(),
    typeof Notification === "undefined" ? null : Notification.permission,
  );

/** Seconds since a moment, counted while there is one. */
function useSecondsSince(since: number | null): number {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (since === null) return;
    const tick = () => setSeconds(Math.floor((Date.now() - since) / 1000));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [since]);
  return since === null ? 0 : seconds;
}

function CopyAddress({ address }: { address: string }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => {
    if (copied === null) return;
    const timer = setTimeout(() => setCopied(null), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <code className="min-w-0 break-all rounded bg-[var(--pc-input)] px-2 py-1 font-[family-name:var(--pc-mono)] text-[13px] text-[var(--pc-text)]">
        {address}
      </code>
      <GhostButton
        className="px-2! py-1!"
        aria-label={`Copy ${address}`}
        onClick={() =>
          void navigator.clipboard.writeText(address).then(
            () => setCopied(true),
            () => setCopied(false),
          )
        }
      >
        Copy
      </GhostButton>
      <span role="status" className="text-[12.5px] text-[var(--pc-text-3)]">
        {copied === null ? "" : copied ? "Copied" : "Couldn't copy it"}
      </span>
    </div>
  );
}

/** What to do about it, and where. */
export function PushSteps({
  advice,
}: {
  advice: Pick<PushAdvice, "steps" | "address" | "note">;
}) {
  return (
    <>
      {advice.steps.length > 0 && (
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-[13.5px] leading-5 text-[var(--pc-text)]">
          {advice.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      )}
      {advice.address && <CopyAddress address={advice.address} />}
      {advice.note && (
        <p className="mt-2 text-[12.5px] leading-5 text-[var(--pc-text-2)]">
          {advice.note}
        </p>
      )}
    </>
  );
}

function Advice({ advice }: { advice: PushAdvice }) {
  return (
    <>
      <p className="text-[14.5px] font-semibold text-[var(--pc-text)]">
        {advice.title}
      </p>
      <p className="mt-1 text-[var(--pc-text-2)]">{advice.text}</p>
      <PushSteps advice={advice} />
    </>
  );
}
const BOX =
  "mt-3 rounded-lg border border-[var(--pc-amber-dim)] bg-[var(--pc-hover)] p-3 text-[13.5px] leading-5";

/** Notifications can't be switched on here, and the switch can't be tried. */
export function PushBlocked({
  support,
}: {
  support: "denied" | "unsupported";
}) {
  const advice = explainSupport(support, pushEnvNow());
  return (
    <div data-push-problem={advice.kind} className={BOX}>
      <Advice advice={advice} />
    </div>
  );
}

/** What to say while the browser hasn't answered, which can take forever. */
export function PushWaiting({ className = "" }: { className?: string }) {
  const { pending, since } = useSyncExternalStore(
    pushAttempts.subscribe,
    pushAttempts.get,
  );
  const hint = waitingHint(
    useSecondsSince(pending ? since : null),
    pushEnvNow(),
  );
  return pending && hint ? (
    <p
      role="status"
      className={`text-[13.5px] leading-5 text-[var(--pc-text-2)] ${className}`}
    >
      {hint}
    </p>
  ) : null;
}

export function PushProblem({
  failure,
  busy,
  onRetry,
}: {
  /** What is behind the error of the settings. */
  failure: PushFailure | null;
  /** Something was clicked and is under way. */
  busy: boolean;
  onRetry: () => void;
}) {
  const { pending } = useSyncExternalStore(
    pushAttempts.subscribe,
    pushAttempts.get,
  );
  // A renewal by itself doesn't take the advice away.
  if (pending && (busy || !failure)) {
    return (
      <PushWaiting className="mt-3 rounded-lg border border-[var(--pc-line)] bg-[var(--pc-hover)] p-3" />
    );
  }
  if (!failure) return null;
  const advice = adviceOn(failure);
  const words = wordsBehind(failure, advice.kind);
  return (
    <div role="alert" data-push-problem={advice.kind} className={BOX}>
      <Advice advice={advice} />
      {advice.retry && (
        <PrimaryButton className="mt-3" onClick={onRetry}>
          Try again
        </PrimaryButton>
      )}
      {words && <TechnicalDetails>{words}</TechnicalDetails>}
    </div>
  );
}
