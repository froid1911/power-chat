/**
 * A bot would change something in another app: under its answer, with exactly
 * what would happen. Nothing does before somebody who may do it says yes, and
 * what came of it stands here, too.
 */
import { useRenown } from "@powerhousedao/reactor-browser";
import { memo, type ReactNode, useId, useRef, useState } from "react";
import type { BotChange } from "../lib/api.js";
import { folded, isTooLate, outcomeOf } from "../lib/bot-changes.js";
import { momentWritten } from "../lib/bot-jobs.js";
import { useBotChange, useChat } from "../lib/chat.js";
import { useClock24h } from "../lib/clock.js";
import { useKeepsFocus } from "../lib/keep-focus.js";
import { cardOnClock } from "../lib/own-clock.js";
import { plainError } from "../lib/plain-error.js";
import { useNames } from "../lib/profiles.js";
import { signChange } from "../lib/signing.js";
import { FoldPart } from "./BotMessage.js";
import { CheckIcon, CloseIcon, EditIcon } from "./icons.js";
import { SourceIcon, SourceLink } from "./Sources.js";
import { GhostButton, PrimaryButton } from "./ui.js";

/** Lines at first; an app may send up to 30. */
const MOST_LINES = 6;
/** Not worth a click: the text itself often comes last. */
const FEW_MORE = 3;
/** A second click sooner than this belongs to the first. */
const DOUBLE_CLICK_MS = 700;

/** The way on into the app looks like a button, and is a link. */
const PAGE =
  "flex min-h-8 items-center rounded-lg px-3 text-sm transition pointer-coarse:min-h-11";

const outcomeIn = (card: HTMLElement) =>
  card.querySelector<HTMLElement>("[data-outcome]");

export function ChangeCard({
  id,
  title,
  words,
}: {
  id: string;
  title: string;
  /** The line as it is written, for a server that knows nothing of it. */
  words: ReactNode;
}) {
  const change = useBotChange(id);
  const is24h = useClock24h();
  const titleId = useId();
  const ref = useRef<HTMLElement>(null);
  // The button that was pressed goes away: the keyboard goes on below.
  const keeps = useKeepsFocus(ref, outcomeIn);
  if (change === false) return words;
  const done =
    change?.state === "DONE" ||
    change?.state === "DECLINED" ||
    change?.state === "EXPIRED";
  return (
    <section
      ref={ref}
      aria-labelledby={titleId}
      className="mt-2 max-w-[460px] rounded-xl border border-[var(--pc-line)] bg-[var(--pc-side)] px-3.5 py-3 text-[14px]"
      {...keeps}
    >
      {change !== null && (
        <p className="flex items-start gap-1.5 text-[12.5px] leading-[1.45] text-[var(--pc-text-2)]">
          <EditIcon size={13} className="mt-[3px] shrink-0" />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {change ? `${change.appName} · ${change.label}` : "\u00a0"}
          </span>
        </p>
      )}
      <h4
        id={titleId}
        className="mt-0.5 text-[14.5px] leading-5 font-semibold [overflow-wrap:anywhere]"
      >
        {cardOnClock(change?.title ?? title, is24h)}
      </h4>
      {change ? (
        <>
          <FoldPart enabled={done}>
            <Lines lines={change.lines} />
          </FoldPart>
          <Foot done={done} change={change} titleId={titleId} />
        </>
      ) : change === null ? (
        <p className="mt-1 text-[13px] text-[var(--pc-text-2)]">
          This change can't be shown any more.
        </p>
      ) : (
        <div
          role="status"
          aria-label="Loading"
          className="pc-shimmer mt-2 h-24 rounded bg-[var(--pc-raised)]"
        />
      )}
    </section>
  );
}

/** For a finger it is larger than what one sees. */
const MORE =
  "relative rounded font-medium text-[var(--pc-amber)] after:absolute after:-inset-x-3 after:-inset-y-1 hover:underline pointer-coarse:after:-inset-y-3!";

const Lines = memo(function Lines({ lines }: Pick<BotChange, "lines">) {
  const [all, setAll] = useState(false);
  if (lines.length === 0) return null;
  const isLong = lines.length > MOST_LINES + FEW_MORE;
  return (
    <>
      <dl className="mt-2 space-y-2">
        {lines
          .slice(0, all || !isLong ? undefined : MOST_LINES)
          .map(({ label, before, after }, i) => (
            <div key={i}>
              <dt className="text-[12.5px] leading-[1.45] text-[var(--pc-text-2)] [overflow-wrap:anywhere]">
                {label}
              </dt>
              {before === null ? (
                <dd>
                  <Text of={label} text={after} />
                </dd>
              ) : (
                <dd className="mt-0.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1 rounded bg-[var(--pc-raised)] px-2.5 py-1.5">
                  <Side name="Before" />
                  <div className="text-[var(--pc-text-2)]">
                    <Text of={`${label}, before`} text={before} other={after} />
                  </div>
                  <Side name="After" />
                  <Text of={`${label}, after`} text={after} other={before} />
                </dd>
              )}
            </div>
          ))}
      </dl>
      {isLong && (
        <button
          type="button"
          aria-expanded={all}
          className={`${MORE} mt-2.5 text-[13px]`}
          onClick={() => setAll(!all)}
        >
          {all ? "Show fewer" : `Show ${lines.length - MOST_LINES} more`}
        </button>
      )}
    </>
  );
});

const Side = ({ name }: { name: string }) => (
  <span className="text-[12.5px] leading-[21px] text-[var(--pc-text-2)]">
    {name}
  </span>
);

function Text({
  of,
  text,
  other = null,
}: {
  /** What it is, for a button that a screen reader names alone. */
  of: string;
  text: string;
  /** The other version. */
  other?: string | null;
}) {
  const [all, setAll] = useState(false);
  const is24h = useClock24h();
  const part = folded(text, other);
  if (!text.trim())
    return (
      <span className="text-[13.5px] leading-[21px] text-[var(--pc-text-2)] italic">
        Empty
      </span>
    );
  return (
    <div className="text-[13.5px] leading-[21px] [overflow-wrap:anywhere] whitespace-pre-wrap">
      {cardOnClock(all || part === null ? text : part, is24h)}
      {part !== null && (
        <>
          {" "}
          <button
            type="button"
            aria-expanded={all}
            aria-label={`${all ? "Show less" : "Show all"}: ${of}`}
            className={`${MORE} whitespace-nowrap`}
            onClick={() => setAll(!all)}
          >
            {all ? "Show less" : "Show all"}
          </button>
        </>
      )}
    </div>
  );
}

/** Who asked, and the two buttons, who could press them, or what came of it. */
function Foot({
  change,
  titleId,
  done,
}: {
  done: boolean;
  change: BotChange;
  titleId: string;
}) {
  const { me } = useChat();
  const nameOf = useNames();
  const is24h = useClock24h();
  const { state, askerId, askerName, careful, decidedBy, decidedAt } = change;
  const isOpen = state === "PROPOSED" && !isTooLate(change);
  const mine = isOpen && change.mayDecide;
  // Pages of the app, such as a call, come without a type.
  const pages = change.documents.filter(({ kind }) => !kind);
  const documents = change.documents.filter(({ kind }) => kind);
  const by = (id: string, name: string, you: string) =>
    id === me.id ? you : nameOf(id, name);
  const decided =
    decidedBy &&
    `${state === "DECLINED" ? "Declined" : "Allowed"} by ${by(decidedBy, change.decidedByName ?? "somebody", "you")}${decidedAt ? ` ${momentWritten(decidedAt, is24h)}` : ""}.`;
  const small = "text-[12.5px] leading-[1.45] text-[var(--pc-text-2)]";
  return (
    <div className="mt-2.5 border-t border-[var(--pc-line)] pt-2.5">
      {careful && isOpen && (
        <p className="text-[13.5px] leading-5 font-medium text-[var(--pc-danger)]">
          Look closely: this can't simply be undone.
        </p>
      )}
      <FoldPart enabled={done}>
        <p className={small}>{by(askerId, askerName, "You")} asked for this.</p>
      </FoldPart>
      {mine && change.needsSignature && (
        <p className={small}>Your browser signs this in your name.</p>
      )}
      {/* As tall with the buttons as without them, so that nothing moves. */}
      <div className="my-1.5 flex min-h-8 flex-col justify-center pointer-coarse:min-h-11">
        {/* There before it says something: else that isn't read out. */}
        <div
          role="status"
          data-outcome
          tabIndex={-1}
          className="text-[13.5px] leading-5 [overflow-wrap:anywhere] outline-none!"
        >
          {!isOpen ? (
            <div className="flex items-start gap-1.5">
              <Sign change={change} />
              <div className="min-w-0">
                <FoldPart enabled={done} lines={2}>
                  {cardOnClock(outcomeOf(change), is24h)}
                </FoldPart>
              </div>
            </div>
          ) : (
            !mine && (
              <p>
                {change.whyNot ??
                  `Somebody who may change ${change.appName} can decide.`}
              </p>
            )
          )}
        </div>
        {mine && <Decide change={change} titleId={titleId} />}
        {!isOpen && pages.length > 0 && (
          <div className="mt-2 mb-1 ml-5.5 flex flex-wrap gap-2">
            {pages.map(({ id, title, driveId }, at) => (
              <SourceLink
                key={id}
                source={{ driveId, documentId: "", kind: null, at: id }}
                app={change.appName}
                className={`${PAGE} ${at === 0 ? "bg-[var(--pc-amber)] font-semibold text-[var(--pc-amber-ink)] hover:brightness-110" : "border border-[var(--pc-line)] font-medium text-[var(--pc-text)] hover:bg-[var(--pc-hover)]"}`}
              >
                {title}
              </SourceLink>
            ))}
          </div>
        )}
        {!isOpen && documents.length > 0 && (
          <div className="-mr-2 ml-3.5">
            {documents.map(({ id, title, driveId, kind }) => (
              <SourceLink
                key={`${driveId}|${id}`}
                source={{ driveId, documentId: id, kind }}
                app={change.appName}
                className="pc-source-row"
              >
                <SourceIcon kind={kind} />
                <span className="line-clamp-2 min-w-0">{title}</span>
              </SourceLink>
            ))}
          </div>
        )}
      </div>
      <FoldPart enabled={done}>
        <p className={small}>
          {isOpen
            ? change.endsAt &&
              `Open until ${momentWritten(change.endsAt, is24h)}.`
            : decided}
        </p>
      </FoldPart>
    </div>
  );
}

function Sign({ change }: { change: BotChange }) {
  const { state } = change;
  if (state === "RUNNING")
    return (
      <span aria-hidden="true" className="mt-[7px] flex shrink-0 gap-0.5">
        <span className="pc-typing-dot" />
        <span className="pc-typing-dot" />
        <span className="pc-typing-dot" />
      </span>
    );
  // It was done, as its documents show, and the app couldn't go on after it.
  const isHalf = state === "FAILED" && change.documents.length > 0;
  if (state === "UNKNOWN" || isHalf)
    return (
      <span
        aria-hidden="true"
        className="w-4 shrink-0 text-center font-bold text-[var(--pc-amber)]"
      >
        {isHalf ? "!" : "?"}
      </span>
    );
  const [Icon, color] =
    state === "DONE"
      ? [CheckIcon, "text-[var(--pc-teal)]"]
      : state === "FAILED"
        ? [CloseIcon, "text-[var(--pc-danger)]"]
        : [CloseIcon, "text-[var(--pc-text-3)]"];
  return (
    <Icon size={16} strokeWidth={2.4} className={`mt-0.5 shrink-0 ${color}`} />
  );
}

/** Yes or no. What can't be undone takes a second click in the same place. */
function Decide({ change, titleId }: { change: BotChange; titleId: string }) {
  const { api, changes, me } = useChat();
  const renown = useRenown();
  const { id, careful } = change;
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState<"yes" | "no" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const clicked = useRef(0);
  const cancelled = useRef(-Infinity);
  const decide = async (yes: boolean) => {
    setBusy(yes ? "yes" : "no");
    setProblem(null);
    try {
      const signed =
        yes && change.needsSignature
          ? await signChange(
              renown && typeof renown === "object" ? renown : undefined,
              me.id,
              change.lines,
              () => api.botChangeToSign(id),
            )
          : undefined;
      changes.take([await api.decideBotChange(id, yes, signed)]);
    } catch (error) {
      // Someone else may have been faster: then the card says so instead.
      await changes.look(id);
      setProblem(plainError(error, "send your answer"));
    }
    setSure(false);
    setBusy(null);
  };
  const yes = () => {
    const since = performance.now() - clicked.current;
    clicked.current = performance.now();
    if (!careful) return void decide(true);
    if (!sure) return setSure(true);
    // Neither a double click nor a key that is held down is a second yes.
    if (since > DOUBLE_CLICK_MS) void decide(true);
  };
  const no = () => {
    const at = performance.now();
    // "Cancel" turns into "Not now": the same goes for a second click on it.
    if (!sure && at - cancelled.current > DOUBLE_CLICK_MS)
      return void decide(false);
    cancelled.current = at;
    setSure(false);
  };
  const waits = busy !== null;
  const look =
    "w-22 px-2! py-1.5! whitespace-nowrap aria-disabled:cursor-default aria-disabled:opacity-60 pointer-coarse:min-h-11";
  return (
    <>
      <p role="status" className="sr-only">
        {sure ? "Press once more to do it. It can't be undone." : ""}
      </p>
      <div className="flex flex-wrap gap-2">
        {/* The same one all along, and never disabled: the keyboard stays on it. */}
        <PrimaryButton
          className={`${look} ${sure ? "bg-[var(--pc-danger)]! text-[#2a0a10]!" : ""}`}
          aria-disabled={waits}
          aria-describedby={titleId}
          onClick={waits ? undefined : yes}
        >
          {busy === "yes" ? "Doing it…" : sure ? "Yes, do it" : "Do it"}
        </PrimaryButton>
        <GhostButton
          className={look}
          aria-disabled={waits}
          aria-describedby={titleId}
          onClick={waits ? undefined : no}
        >
          {sure ? "Cancel" : "Not now"}
        </GhostButton>
      </div>
      {problem && (
        <p
          role="alert"
          className="mt-1.5 text-[13px] text-[var(--pc-danger)] [overflow-wrap:anywhere]"
        >
          {problem}
        </p>
      )}
    </>
  );
}
