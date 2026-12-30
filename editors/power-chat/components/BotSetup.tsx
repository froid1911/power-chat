/**
 * Adding a bot, in four short steps. After the first it exists, so that one
 * can leave after any of them and go on later.
 */
import { useEffect, useRef, useState } from "react";
import type { BotInput } from "../lib/api.js";
import type { Called } from "../lib/bot-names.js";
import {
  type About,
  inputOf,
  NEW_BOT,
  sameAbout,
  STARTS,
  tidy,
} from "../lib/bots.js";
import { type BotPageProps, Card } from "./bot-parts.js";
import { aboutProblem, AboutFields } from "./BotAbout.js";
import { BotAi } from "./BotAi.js";
import { Places } from "./BotChannels.js";
import { BotTrial } from "./BotTrial.js";
import { ChevronIcon } from "./icons.js";
import {
  Heading,
  Note,
  type PageProps,
  useHeld,
  useLeave,
} from "./settings-parts.js";
import { GhostButton, PrimaryButton } from "./ui.js";

export type Step = 1 | 2 | 3 | 4;
const STEPS: Record<Step, string> = {
  1: "What it is",
  2: "Its AI",
  3: "Channels",
  4: "Try it",
};

// ── what is typed for a new one ───────────────────────────────────────────

const DRAFT = "power-chat:new-bot:";
const EMPTY: About = {
  name: NEW_BOT.name,
  color: NEW_BOT.color,
  picture: NEW_BOT.picture,
  purpose: NEW_BOT.purpose,
  instructions: NEW_BOT.instructions,
  examples: NEW_BOT.examples,
};

function draftOf(serverId: string): About {
  try {
    const kept: unknown = JSON.parse(
      sessionStorage.getItem(DRAFT + serverId) ?? "null",
    );
    if (kept && typeof kept === "object") {
      const about = { ...EMPTY, ...kept };
      if (Array.isArray(about.examples)) return about;
    }
  } catch {
    // Nothing is kept, or it can't be read: it begins empty.
  }
  return EMPTY;
}

function keepDraft(serverId: string, about: About | null): void {
  try {
    if (about && !sameAbout(about, EMPTY))
      sessionStorage.setItem(DRAFT + serverId, JSON.stringify(about));
    else sessionStorage.removeItem(DRAFT + serverId);
  } catch {
    // It lasts as long as the page is open then.
  }
}

export function BotSetup({
  step,
  onStep,
  onDone,
  onBack,
  onMake,
  keepsKeys,
  linksComputers,
  reload,
  services,
  bot,
  change,
  save,
  ...page
}: PageProps &
  Pick<BotPageProps, "change" | "save"> & {
    /** The services here, whose words its name could be taken for. */
    services: readonly Called[];
    /** Null until the first step is done. */
    bot: BotPageProps["bot"] | null;
    step: Step;
    onStep: (step: Step) => void;
    onDone: () => void;
    onBack: () => void;
    /** Made, it stays at the first step unless `goesOn`. */
    onMake: (input: BotInput, goesOn: () => boolean) => Promise<boolean>;
    keepsKeys: boolean;
    linksComputers: boolean;
    /** Asks for all bots again. */
    reload: () => void;
  }) {
  const { busy } = page;
  const leave = useLeave();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [step]);
  const next = (label: string, ready = true) => (
    <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-[var(--pc-line)] pt-4">
      <PrimaryButton
        className="pointer-coarse:min-h-11"
        disabled={busy}
        onClick={() => (step === 4 ? onDone() : onStep((step + 1) as Step))}
      >
        {ready ? label : "Do this later"}
      </PrimaryButton>
      <GhostButton
        className="pointer-coarse:min-h-11"
        onClick={() => onStep((step - 1) as Step)}
      >
        Back
      </GhostButton>
    </div>
  );
  return (
    <div>
      <GhostButton
        className="mb-2 -ml-2 flex items-center gap-1 px-2! py-1! pointer-coarse:min-h-11"
        onClick={() => leave(onBack)}
      >
        <ChevronIcon size={16} className="rotate-90" /> All bots
      </GhostButton>
      <h3
        ref={heading}
        tabIndex={-1}
        className="mb-1 text-[16px] font-semibold break-words outline-none!"
      >
        {bot ? `Setting up ${bot.name}` : "A new bot"}
      </h3>
      <ol className="mb-5 flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
        {([1, 2, 3, 4] as const).map((n) => (
          <li
            key={n}
            aria-current={n === step ? "step" : undefined}
            className={`flex items-center gap-1.5 ${n === step ? "font-semibold text-[var(--pc-text)]" : "text-[var(--pc-text-3)]"}`}
          >
            <span
              className={`grid h-5 w-5 place-items-center rounded-full text-[11.5px] ${n === step ? "bg-[var(--pc-amber)] text-[#241a05]" : "bg-[var(--pc-raised)]"}`}
            >
              {n}
            </span>
            {STEPS[n]}
          </li>
        ))}
      </ol>
      {step === 1 && (
        <First
          {...page}
          services={services}
          bot={bot}
          save={save}
          onMake={onMake}
          onNext={() => onStep(2)}
        />
      )}
      {bot && step === 2 && (
        <>
          <BotAi
            {...page}
            bot={bot}
            change={change}
            save={save}
            keepsKeys={keepsKeys}
            linksComputers={linksComputers}
            reload={reload}
            settingUp
          />
          {next("Continue", bot.ai !== null && bot.model !== null)}
        </>
      )}
      {bot && step === 3 && (
        <>
          <Places {...page} bot={bot} change={change} save={save} />
          {next("Continue", bot.channels.length > 0)}
        </>
      )}
      {bot && step === 4 && (
        <div className="max-w-lg">
          <Heading>Ask it something</Heading>
          <Note>
            {bot.channels.length > 0
              ? `Only you see this. In its channels, people write @${bot.name} and their question.`
              : "Only you see this."}
          </Note>
          <BotTrial
            me={page.me}
            api={page.api}
            serverId={page.serverId}
            bot={bot}
          />
          {next("Done")}
        </div>
      )}
    </div>
  );
}

function First({
  state,
  services,
  serverId,
  busy,
  bot,
  save,
  onMake,
  onNext,
}: PageProps &
  Pick<BotPageProps, "save"> & {
    services: readonly Called[];
    bot: BotPageProps["bot"] | null;
    onMake: (input: BotInput, goesOn: () => boolean) => Promise<boolean>;
    onNext: () => void;
  }) {
  const [about, setAbout] = useState<About>(() => bot ?? draftOf(serverId));
  const latest = useRef(about);
  useEffect(() => {
    latest.current = about;
  }, [about]);
  const [tried, setTried] = useState(0);
  const dirty = !!bot && !sameAbout(about, bot);
  // A new one is kept as it is typed; one that exists already asks.
  useHeld(dirty);
  // A picture comes when it is read, after what was typed meanwhile.
  const change = (more: Partial<About>) =>
    setAbout((now) => ({ ...now, ...more }));
  useEffect(() => {
    if (!bot) keepDraft(serverId, about);
  }, [bot, serverId, about]);
  const filled = (fills: (typeof STARTS)[number]["fills"]) =>
    about.purpose === fills.purpose &&
    about.instructions === fills.instructions &&
    about.examples.join("\n") === fills.examples.join("\n");
  /** Nothing of one's own would be replaced by choosing a start. */
  const untouched = STARTS.some((start) => filled(start.fills));
  const [asking, setAsking] = useState<(typeof STARTS)[number] | null>(null);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (aboutProblem(state, bot?.memberId ?? null, about)) {
      setTried(tried + 1);
      return;
    }
    if (bot && !dirty) return onNext();
    const { name, color, picture, purpose, instructions, examples } =
      tidy(about);
    const set = { name, color, picture, purpose, instructions, examples };
    // What was typed since Continue isn't saved yet, so it stays open.
    const goesOn = () => sameAbout(latest.current, about);
    void (bot ? save(set) : onMake(inputOf(NEW_BOT, set), goesOn)).then(
      (ok) => {
        if (!ok) return;
        if (!bot) keepDraft(serverId, null);
        else if (goesOn()) onNext();
      },
    );
  };
  return (
    <form onSubmit={submit} className="max-w-lg">
      {!bot && (
        <fieldset className="mb-5">
          <legend className="mb-1.5 text-[13px] font-medium text-[var(--pc-text-2)]">
            Begin with
          </legend>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-2">
            {STARTS.map((start) => (
              <Card
                key={start.id}
                chosen={filled(start.fills)}
                onChoose={() => {
                  if (untouched) change(start.fills);
                  setAsking(untouched ? null : start);
                }}
              >
                <span className="block text-[14px] font-semibold">
                  {start.label}
                </span>
                <span className="block text-[12.5px] text-[var(--pc-text-2)]">
                  {start.hint}
                </span>
              </Card>
            ))}
          </div>
          {asking && (
            <div className="mt-2 rounded-xl border border-[var(--pc-line)] p-3 text-[13.5px]">
              <p className="mb-2">
                This replaces what you wrote for its purpose, instructions and
                questions.
              </p>
              <div className="flex flex-wrap gap-2">
                <PrimaryButton
                  onClick={() => {
                    change(asking.fills);
                    setAsking(null);
                  }}
                >
                  Replace it
                </PrimaryButton>
                <GhostButton autoFocus onClick={() => setAsking(null)}>
                  Keep mine
                </GhostButton>
              </div>
            </div>
          )}
        </fieldset>
      )}
      <AboutFields
        state={state}
        services={services}
        ownId={bot?.memberId ?? null}
        about={about}
        tried={tried}
        onChange={change}
      />
      <PrimaryButton type="submit" disabled={busy}>
        {busy ? "Saving…" : "Continue"}
      </PrimaryButton>
    </form>
  );
}
