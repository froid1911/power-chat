/** How to connect a service to a bot, for the kind of service one chooses. */
import { type KeyboardEvent, useId } from "react";
import {
  type GuideId,
  GUIDES,
  guidesFor,
  partsOf,
  type Situation,
  type Step,
} from "../lib/connect-guide.js";
import { CopyButton } from "./CopyButton.js";

const CODE =
  "font-[family-name:var(--pc-mono)] text-[12.5px] text-[var(--pc-text)] [font-variant-ligatures:none]";

const STEPS: Partial<Record<string, number>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

function Said({ text }: { text: string }) {
  return partsOf(text).map((part, i) =>
    part.is === "name" ? (
      <b key={i} className="font-semibold text-[var(--pc-text)]">
        {part.text}
      </b>
    ) : part.is === "code" ? (
      <code key={i} className={`${CODE} [overflow-wrap:anywhere]`}>
        {part.text}
      </code>
    ) : (
      part.text
    ),
  );
}

/** Long lines and long programs scroll in here, and not the page. */
function Copied({ text, what }: NonNullable<Step["code"]>) {
  const label = `Copy ${what}`;
  return (
    <div className="my-1.5 overflow-hidden rounded-lg border border-[var(--pc-line)] bg-[var(--pc-rail)]">
      <pre
        // Only what can take the focus scrolls with the keyboard.
        tabIndex={0}
        role="group"
        aria-label={what}
        className={`pc-scroll max-h-72 overflow-auto px-3 py-2 leading-[1.5] ${CODE} ${text.trimEnd().split("\n").length > 3 ? "whitespace-pre" : "whitespace-pre-wrap [overflow-wrap:anywhere]"}`}
      >
        {text}
      </pre>
      <div className="border-t border-[var(--pc-line)] px-1 py-0.5">
        <CopyButton text={text} describe={label}>
          {label}
        </CopyButton>
      </div>
    </div>
  );
}

export function OutgoingGuide({
  now,
  first = false,
  guide: wanted,
  onGuide,
}: {
  now: Situation;
  /** Open to begin with: the bot was just made. */
  first?: boolean;
  guide: GuideId;
  onGuide: (guide: GuideId) => void;
}) {
  const id = useId();
  const tabOf = (one: GuideId) => `${id}-${one}`;
  const ids = guidesFor(now);
  const guide = ids.includes(wanted) ? wanted : ids[0];
  const { before, steps, after } = GUIDES[guide].guide(now);
  const onKeyDown = (e: KeyboardEvent) => {
    const { length } = ids;
    const by = STEPS[e.key];
    const to =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? length - 1
          : by && (ids.indexOf(guide) + by + length) % length;
    if (to === undefined) return;
    e.preventDefault();
    onGuide(ids[to]);
    document.getElementById(tabOf(ids[to]))?.focus();
  };
  return (
    <details open={first || undefined}>
      <summary className="cursor-pointer text-[15px] font-semibold pointer-coarse:py-3">
        {now.fetches
          ? "How to connect your program"
          : "How to connect your service"}
      </summary>
      {ids.length > 1 && (
        <>
          <p id={`${id}-asks`} className="mt-2 text-[13.5px]">
            What do you want to connect?
          </p>
          <div
            role="tablist"
            aria-labelledby={`${id}-asks`}
            className="mt-2 flex flex-wrap gap-2"
            onKeyDown={onKeyDown}
          >
            {ids.map((one) => (
              <button
                key={one}
                id={tabOf(one)}
                type="button"
                role="tab"
                aria-selected={one === guide}
                aria-controls={`${id}-guide`}
                tabIndex={one === guide ? 0 : -1}
                onClick={() => onGuide(one)}
                className={`rounded-lg border px-3 py-1.5 text-[14px] pointer-coarse:min-h-11 ${
                  one === guide
                    ? "border-[var(--pc-amber)] text-[var(--pc-text)]"
                    : "border-[var(--pc-line)] text-[var(--pc-text-2)] hover:text-[var(--pc-text)]"
                }`}
              >
                {GUIDES[one].label}
              </button>
            ))}
          </div>
        </>
      )}
      <div
        id={`${id}-guide`}
        role={ids.length > 1 ? "tabpanel" : undefined}
        aria-labelledby={ids.length > 1 ? tabOf(guide) : undefined}
        className="mt-3 text-[13.5px] leading-5 text-[var(--pc-text-2)]"
      >
        {before && (
          <p className="mb-2">
            <Said text={before} />
          </p>
        )}
        <ol className="list-decimal space-y-2 pl-5">
          {steps.map(({ say, code, more }, i) => (
            // Another guide's step has nothing in common with this one.
            <li key={`${guide}-${i}`}>
              <Said text={say} />
              {code && <Copied {...code} />}
              {more && <Said text={more} />}
            </li>
          ))}
        </ol>
        {after && (
          <p className="mt-3 text-[12.5px] leading-[1.45]">
            <Said text={after} />
          </p>
        )}
      </div>
    </details>
  );
}
