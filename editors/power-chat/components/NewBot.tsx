/** The first question for a new bot: who answers. */
import type { ReactNode } from "react";
import { useEffect, useRef } from "react";
import { ChevronIcon } from "./icons.js";
import { Note } from "./settings-parts.js";
import { GhostButton } from "./ui.js";

export function NewBot({
  whyNoAi,
  whyNoService,
  onAi,
  onService,
  onBack,
}: {
  /** Why there can't be one of the kind now; null where there can. */
  whyNoAi: string | null;
  whyNoService: string | null;
  onAi: () => void;
  onService: () => void;
  onBack: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="max-w-lg">
      <GhostButton
        className="mb-2 -ml-2 flex items-center gap-1 px-2! py-1! pointer-coarse:min-h-11"
        onClick={onBack}
      >
        <ChevronIcon size={16} className="rotate-90" /> All bots
      </GhostButton>
      <h3
        ref={heading}
        tabIndex={-1}
        className="mb-1 text-[16px] font-semibold outline-none!"
      >
        Who answers for the new bot?
      </h3>
      <Note>
        In the chat, both look the same: people write to it with an @.
      </Note>
      <div className="space-y-2">
        <Way title="An AI" whyNot={whyNoAi} onChoose={onAi}>
          Reads the channels you give it and answers questions. You choose the
          model, and bring a key, a ChatGPT plan or a computer of yours.
        </Way>
        <Way
          title="Your own service"
          whyNot={whyNoService}
          onChoose={onService}
        >
          A program of yours gets the messages that begin with the bot's word,
          and writes back: a script, a workflow in n8n, an agent in t3code. You
          may know this as an outgoing webhook.
        </Way>
      </div>
    </div>
  );
}

function Way({
  title,
  whyNot,
  onChoose,
  children,
}: {
  title: string;
  whyNot: string | null;
  onChoose: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={whyNot !== null}
      onClick={onChoose}
      className="flex w-full items-center gap-3 rounded-xl border border-[var(--pc-line)] px-4 py-3 text-left enabled:hover:bg-[var(--pc-hover)]!"
    >
      <span className="min-w-0 flex-1">
        <span
          className={`block text-[15px] font-semibold ${whyNot === null ? "" : "text-[var(--pc-text-3)]"}`}
        >
          {title}
        </span>
        <span className="block text-[13px] leading-5 text-[var(--pc-text-2)]">
          {children}
        </span>
        {whyNot !== null && (
          <span className="mt-1.5 block text-[13px] leading-5 [overflow-wrap:anywhere]">
            {whyNot}
          </span>
        )}
      </span>
      {whyNot === null && (
        <ChevronIcon
          size={18}
          className="shrink-0 -rotate-90 text-[var(--pc-text-3)]"
        />
      )}
    </button>
  );
}
