/** A bot's AI on somebody's own computer: linking it, choosing, and its card. */
import { type ReactNode, useState } from "react";
import type { Bot, Computer, ComputerAiKind } from "../lib/api.js";
import { ASKERS, computerTrouble, longDay } from "../lib/bots.js";
import { useClock24h } from "../lib/clock.js";
import {
  CHOOSE_AI,
  computerName,
  endOf,
  leftOf,
  linkLine,
  NODE_PAGE,
  offersFor,
  otherBots,
  PLAN_PAGE,
  type Shell,
  shellOf,
  SHELLS,
  START,
} from "../lib/computers.js";
import { stamp } from "../lib/format.js";
import { useTicking } from "../lib/ticking.js";
import { useComputers } from "../lib/use-computers.js";
import { isPhone } from "../lib/voice-options.js";
import { type BotPageProps, Card, Line, Notice } from "./bot-parts.js";
import { ContinueWithChatGpt } from "./ChatGptButton.js";
import { CopyButton } from "./CopyButton.js";
import { Confirm, countOf, Heading, listed, Note } from "./settings-parts.js";
import { GhostButton, PrimaryButton } from "./ui.js";
import { Doing, focusIt } from "./webhook-parts.js";

/** How far somebody is on the way to an AI on a computer. */
type Way = {
  /** What they came for; null where a computer came by itself. */
  kind: ComputerAiKind | null;
  /** For a new computer. */
  code?: { code: string; endsAt: number };
  /** The one whose AI is chosen. Without either, one is picked first. */
  computerId?: string;
};

const LINK =
  "text-[var(--pc-amber)] hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center";
const DARK = "bg-[var(--pc-raised)] text-[var(--pc-text)]";
const TALL = "pointer-coarse:min-h-11";

const agent = () =>
  typeof navigator === "undefined" ? "" : navigator.userAgent;

/** The computers of whoever looks, and what they do about them for a bot. */
export function useComputerAi(
  page: BotPageProps & { linksComputers: boolean; reload: () => void },
) {
  const { api, serverId, me, bot, run, change, reload } = page;
  const [way, setWay] = useState<Way | null>(null);
  const code = way?.code;
  // Read only while there is a code, which has to end by itself.
  const left = useTicking(!!code, () => (code ? leftOf(code.endsAt) : ""));
  const [waits, setWaits] = useState(false);
  const { computers, look, ...mine } = useComputers(api, serverId, me.id, {
    on: page.linksComputers,
    soon: waits || (way !== null && (!code || left !== "")),
  });
  const waiting = computers?.find((one) => one.isWaiting) ?? null;
  if (waits !== !!waiting) setWaits(!!waiting);
  const linked = (computers ?? []).filter((one) => !one.isWaiting);

  const newCode = async (kind: Way["kind"]) => {
    const askedAt = Date.now();
    const { code } = await api.linkComputer(serverId, me.id, bot.id);
    // Refuses one that doesn't belong into a terminal.
    linkLine("UNIX", api.computersBase, code);
    setWay({ kind, code: { code, endsAt: endOf(askedAt) } });
  };
  return {
    /** Where the program finds the server. */
    base: api.computersBase,
    isOwner: bot.owner === me.id,
    way,
    left,
    waiting,
    linked,
    close: () => setWay(null),
    pick: () => setWay({ kind: way?.kind ?? null }),
    choose: (computerId: string) =>
      setWay({ kind: way?.kind ?? null, computerId }),
    link: () => void run(() => newCode(way?.kind ?? null)),
    begin: (kind: ComputerAiKind) =>
      void run(async () => {
        const all = (await look()).filter((one) => !one.isWaiting);
        if (all.length === 0) await newCode(kind);
        else
          setWay({
            kind,
            computerId: all.length === 1 ? all[0].id : undefined,
          });
      }),
    answer: (computer: Computer, allowed: boolean) =>
      void run(async () => {
        const now = await mine.change(() =>
          api.allowComputer(serverId, me.id, computer.id, allowed),
        );
        setWay(now && { kind: way?.kind ?? null, computerId: now.id });
      }),
    use: (computerId: string, offerId: string) =>
      change(() =>
        api.setBotComputer(serverId, me.id, bot.id, computerId, offerId),
      ).then((ok) => {
        if (ok) setWay(null);
        return ok;
      }),
    unlink: (computerId: string) =>
      void change(async () => {
        await mine.change(() =>
          api.removeComputer(serverId, me.id, computerId),
        );
        const all = await api.bots(serverId, me.id);
        return all.find((one) => one.id === bot.id) ?? bot;
      }).then((ok) => {
        if (!ok) return;
        setWay(null);
        // Other bots may have lost it, too.
        reload();
      }),
  };
}
export type ComputerAi = ReturnType<typeof useComputerAi>;

type Props = {
  bot: Bot;
  busy: boolean;
  ai: ComputerAi;
};

/** One of the ways to an AI, as a box among others. */
export const box = "min-w-0 rounded-xl border border-[var(--pc-line)] p-3.5";
export function Group({
  title,
  hint,
  children,
}: {
  title: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="mb-5 last:mb-0!">
      <h4 className="text-[14px] font-semibold">{title}</h4>
      <Note>{hint}</Note>
      {children}
    </section>
  );
}

/** What a computer can lend, before one is linked or picked. */
export function ThroughComputer({ bot, busy, ai }: Props) {
  return (
    <Group
      title="Through your computer"
      hint="There while your computer is on. It needs no key."
    >
      {ai.isOwner ? (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,250px),1fr))] gap-3">
          <div className={box}>
            <h5 className="text-[14.5px] font-semibold">ChatGPT plan</h5>
            <p className="mt-1 mb-3 text-[13px] leading-[1.45] text-[var(--pc-text-2)]">
              Use the ChatGPT plan you already have. The bot then answers only
              you.
            </p>
            <ContinueWithChatGpt
              disabled={busy}
              onClick={() => ai.begin("CHATGPT")}
            />
          </div>
          <div className={box}>
            <h5 className="text-[14.5px] font-semibold">
              A model on my computer
            </h5>
            <p className="mt-1 mb-3 text-[13px] leading-[1.45] text-[var(--pc-text-2)]">
              Ollama, LM Studio or llama.cpp. Free, and no AI company sees what
              you ask. The bot answers only you, until you allow more people.
            </p>
            <PrimaryButton
              className={TALL}
              disabled={busy}
              onClick={() => ai.begin("LOCAL")}
            >
              {ai.linked.length > 0
                ? "Use my computer"
                : isPhone()
                  ? "Link a computer"
                  : "Link this computer"}
            </PrimaryButton>
          </div>
        </div>
      ) : (
        <Note>
          Only {bot.ownerName}, who runs this bot, can lend it a computer.
          {bot.ai &&
            " To run it yourself, pause it and let it work again. Then it needs another AI."}
        </Note>
      )}
    </Group>
  );
}

/** A step of the way, in the place of the boxes. */
export function ComputerWay({ bot, busy, ai }: Props) {
  const { way, linked } = ai;
  if (!way) return null;
  const computer = linked.find((one) => one.id === way.computerId);
  return (
    <section className="rounded-xl border border-[var(--pc-line)] p-3.5">
      {way.code ? (
        <Linking
          key={way.code.code}
          bot={bot}
          busy={busy}
          ai={ai}
          code={way.code.code}
          kind={way.kind}
        />
      ) : computer ? (
        <ChooseOffer
          key={computer.id}
          bot={bot}
          busy={busy}
          ai={ai}
          computer={computer}
        />
      ) : (
        <PickComputer bot={bot} busy={busy} ai={ai} />
      )}
    </section>
  );
}

function Title({ children }: { children: ReactNode }) {
  return (
    <h4
      ref={focusIt}
      tabIndex={-1}
      className="mb-2 text-[14.5px] font-semibold break-words outline-none!"
    >
      {children}
    </h4>
  );
}

/** A line for the terminal, which goes on in the next row where it is narrow. */
function Command({ line, describe }: { line: string; describe: string }) {
  return (
    <div className="my-2 flex flex-wrap items-center gap-2 rounded-lg bg-[var(--pc-rail)] p-2.5">
      <code className="min-w-0 flex-1 basis-56 font-[family-name:var(--pc-mono)] text-[12.5px] leading-[1.5] [overflow-wrap:anywhere] select-all">
        {line}
      </code>
      <CopyButton text={line} describe={describe} isRaised />
    </div>
  );
}

function Linking({
  bot,
  busy,
  ai,
  code,
  kind,
}: Props & { code: string; kind: Way["kind"] }) {
  const [shell, setShell] = useState<Shell>(() => shellOf(agent()));
  if (!ai.left)
    return (
      <>
        <Title>This code is over</Title>
        <Note>Each one works once, and for ten minutes.</Note>
        <div className="flex flex-wrap gap-2">
          <PrimaryButton className={TALL} disabled={busy} onClick={ai.link}>
            New code
          </PrimaryButton>
          <GhostButton className={TALL} onClick={ai.close}>
            Cancel
          </GhostButton>
        </div>
      </>
    );
  return (
    <>
      <Title>Link your computer</Title>
      {isPhone() && (
        <Notice>
          This works on a computer, not on a phone or tablet. Open this page
          there, and you can copy the line.
        </Notice>
      )}
      <div
        role="group"
        aria-label="The computer's system"
        className="mb-3 flex flex-wrap gap-1.5"
      >
        {(Object.keys(SHELLS) as Shell[]).map((one) => (
          <button
            key={one}
            type="button"
            aria-pressed={one === shell}
            onClick={() => setShell(one)}
            className={`rounded-full border px-3 py-1 text-[13px] pointer-coarse:min-h-11! ${
              one === shell
                ? "border-[var(--pc-amber)] bg-[var(--pc-amber-glow)]"
                : "border-[var(--pc-line)] text-[var(--pc-text-2)] hover:bg-[var(--pc-hover)]"
            }`}
          >
            {SHELLS[one]}
          </button>
        ))}
      </div>
      <ol className="list-decimal space-y-1.5 pl-5 text-[13.5px] leading-5">
        <li>
          {shell === "WINDOWS" ? "Open PowerShell" : "Open a terminal"} on the
          computer.
        </li>
        <li>
          Copy this line, paste it there and press Enter.
          <Command
            line={linkLine(shell, ai.base, code)}
            describe="Copy the line for the terminal"
          />
        </li>
        <li>
          It names this chat and {bot.name}, and asks whether that is your bot.
          Say yes.
        </li>
        <li>Come back here and press Allow.</li>
        <li>
          Back in the terminal, choose{" "}
          {kind === "CHATGPT"
            ? "your ChatGPT plan and sign in. The sign-in stays on that computer."
            : "your model. Ollama, LM Studio and llama.cpp are found by themselves, if they run."}
        </li>
      </ol>
      <p className="mt-3 text-[13px] leading-5 text-[var(--pc-text-2)]">
        Leave the terminal open: the bot answers while the program runs.
      </p>
      <p className={small}>
        The computer needs Node 22 or newer.{" "}
        <a
          href={NODE_PAGE}
          target="_blank"
          rel="noreferrer noopener"
          className={LINK}
        >
          Get Node
        </a>
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--pc-line)] pt-3">
        <p className="min-w-0 flex-1 basis-48 text-[13.5px]">
          <span role="status">Waiting for your computer…</span>{" "}
          <span className="text-[var(--pc-text-2)]">
            The code works for {ai.left}.
          </span>
        </p>
        <GhostButton className={`max-md:-ml-4! ${TALL}`} onClick={ai.close}>
          Cancel
        </GhostButton>
      </div>
    </>
  );
}

/** Said yes to in the terminal, and here not yet. */
export function WantsToJoin({ busy, ai }: Pick<Props, "busy" | "ai">) {
  const { waiting, way } = ai;
  return (
    <div role="status" className="empty:hidden">
      {waiting && (
        <section className="rounded-xl border border-[var(--pc-amber)] p-3.5">
          <h4
            // It takes the place of the command, which had the keyboard.
            ref={way ? focusIt : undefined}
            tabIndex={-1}
            className="mb-1 text-[14.5px] font-semibold break-words outline-none!"
          >
            {computerName(waiting)} wants to join
          </h4>
          <Note>
            Allow it only if you have just started this yourself, on that
            computer.
          </Note>
          <div className="flex flex-wrap gap-2">
            <PrimaryButton
              className={TALL}
              aria-label={`Allow ${waiting.name}`}
              disabled={busy}
              onClick={() => ai.answer(waiting, true)}
            >
              Allow
            </PrimaryButton>
            <GhostButton
              className={`${DARK} ${TALL}`}
              aria-label={`No, send ${waiting.name} away`}
              disabled={busy}
              onClick={() => ai.answer(waiting, false)}
            >
              No
            </GhostButton>
          </div>
        </section>
      )}
    </div>
  );
}

const OnOff = ({ isOn, since }: { isOn: boolean; since?: string }) => (
  <Doing
    text={isOn ? "On" : since ? `Off since ${since}` : "Off"}
    look={isOn ? "good" : "still"}
  />
);

/** "today at 14:05", in a sentence. */
function useLastSeen(computer: Computer | undefined): string | undefined {
  const is24h = useClock24h();
  return computer?.lastSeenAt
    ? stamp(computer.lastSeenAt, is24h).replace(/^[TY]/, (first) =>
        first.toLowerCase(),
      )
    : undefined;
}

function PickComputer({ busy, ai }: Props) {
  return (
    <>
      <Title>Which computer?</Title>
      <ul className="mb-3 space-y-2">
        {ai.linked.map((one) => (
          <li key={one.id} className="flex flex-col">
            <Card chosen={false} onChoose={() => ai.choose(one.id)}>
              <span className="block text-[14px] font-semibold break-words">
                {computerName(one)}
              </span>
              <span className="text-[12.5px] text-[var(--pc-text-2)]">
                <OnOff isOn={one.isOn} />
              </span>
            </Card>
          </li>
        ))}
      </ul>
      <Ways ai={ai} busy={busy} />
    </>
  );
}

/** What else one can do on the way. */
function Ways({
  ai,
  busy,
  computer,
  except,
}: Pick<Props, "ai" | "busy"> & {
  computer?: Computer;
  /** The bot that is looked at. */
  except?: string;
}) {
  return (
    <div className="-ml-2 flex flex-wrap items-center gap-1">
      {computer && ai.linked.length > 1 && (
        <GhostButton className={`px-2! ${TALL}`} onClick={ai.pick}>
          Another computer
        </GhostButton>
      )}
      <GhostButton
        className={`px-2! ${TALL}`}
        disabled={busy}
        onClick={ai.link}
      >
        Link a new computer
      </GhostButton>
      {computer && (
        <Unlink
          computer={computer}
          except={except ?? ""}
          className="px-2!"
          busy={busy}
          ai={ai}
        />
      )}
      <GhostButton className={`px-2! ${TALL}`} onClick={ai.close}>
        Cancel
      </GhostButton>
    </div>
  );
}

function ChooseOffer({
  bot,
  busy,
  ai,
  computer,
}: Props & { computer: Computer }) {
  const kind = ai.way?.kind ?? null;
  const offers = offersFor(computer, kind);
  const now = bot.ai?.computer;
  const seen = useLastSeen(computer);
  return (
    <>
      <Title>
        {computer.isOn
          ? `Choose an AI on ${computer.name}`
          : `${computer.name} is off`}
      </Title>
      {!computer.isOn ? (
        <StartAgain since={seen} />
      ) : (
        <ul className="mb-3 space-y-2">
          {offers.map((offer) =>
            offer.ready ? (
              <li key={offer.id} className="flex flex-col">
                <Card
                  chosen={now?.id === computer.id && now.offerId === offer.id}
                  disabled={busy}
                  onChoose={() => void ai.use(computer.id, offer.id)}
                >
                  <span className="block text-[14px] font-semibold break-words">
                    {offer.title}
                  </span>
                  <span className="block text-[12.5px] text-[var(--pc-text-2)]">
                    {countOf(offer.models, "model")}.{" "}
                    {offer.kind === "CHATGPT"
                      ? "Answers only you."
                      : "No AI company sees what you ask."}
                  </span>
                </Card>
              </li>
            ) : (
              <li
                key={offer.id}
                className="rounded-xl border border-[var(--pc-line)] px-3 py-2.5"
              >
                <p className="text-[14px] font-semibold break-words">
                  {offer.title}
                </p>
                <NotReady kind={offer.kind} problem={offer.problem} />
              </li>
            ),
          )}
          {offers.length === 0 ? (
            <li className="text-[13.5px] leading-5" role="status">
              Now choose in the terminal what {bot.name} should think with. It
              then shows here by itself.
            </li>
          ) : (
            kind &&
            !offers.some((offer) => offer.kind === kind) && (
              <li className="rounded-xl border border-[var(--pc-line)] px-3 py-2.5 text-[13.5px] leading-5">
                <p className="text-[14px] font-semibold">
                  {kind === "CHATGPT"
                    ? "ChatGPT plan"
                    : "A model on this computer"}
                </p>
                <p>It isn&apos;t chosen in the terminal yet.</p>
                <p className={small}>
                  Press Ctrl+C there, start it with this line, and add it:
                </p>
                <Command
                  line={CHOOSE_AI}
                  describe="Copy the line for choosing"
                />
              </li>
            )
          )}
        </ul>
      )}
      <Ways ai={ai} busy={busy} computer={computer} except={bot.name} />
    </>
  );
}

const small = "text-[13px] leading-5 text-[var(--pc-text-2)]";

function StartAgain({ since }: { since?: string }) {
  return (
    <div className="mb-3 text-[13.5px] leading-5">
      <p>
        {since ? `It has been off since ${since}. ` : ""}Start the program
        again: open a terminal on that computer, in the folder where you linked
        it.
      </p>
      <Command line={START} describe="Copy the line that starts it again" />
      <p className={small}>The rest happens by itself.</p>
    </div>
  );
}

function NotReady({
  kind,
  problem,
}: {
  kind: ComputerAiKind;
  problem: string | null;
}) {
  return (
    <div className="text-[13.5px] leading-5">
      {problem && <p className="break-words">{problem}</p>}
      {kind === "CHATGPT" ? (
        <>
          <p className={small}>
            If it stays like this, press Ctrl+C in the terminal there, start it
            with this line, and sign in again:
          </p>
          <Command line={CHOOSE_AI} describe="Copy the line for signing in" />
        </>
      ) : (
        <p className={small}>
          Start it there, with a model in it. The rest happens by itself.
        </p>
      )}
    </div>
  );
}

function Unlink({
  computer,
  except,
  className,
  busy,
  ai,
}: {
  computer: Computer;
  except: string;
  className?: string;
  busy: boolean;
  ai: ComputerAi;
}) {
  const lose = [
    ...(computer.bots.includes(except) ? [except] : []),
    ...otherBots(computer, except),
  ];
  return (
    <Confirm
      label="Unlink this computer"
      describe={`Unlink ${computer.name}`}
      className={`${className ?? ""} ${TALL}`}
      confirm="Unlink"
      busy={busy}
      question={
        <>
          {computer.name} can&apos;t answer for this chat any more.{" "}
          {lose.length > 0 &&
            `${listed(lose)} ${lose.length === 1 ? "needs" : "need"} another AI then.`}
        </>
      }
      onConfirm={() => ai.unlink(computer.id)}
    />
  );
}

/** The computer behind a bot, and what helps when it can't answer. */
export function ComputerCard({
  bot,
  busy,
  ai,
  fresh,
  children,
}: Props & {
  /** It was chosen just now: the keyboard goes on here. */
  fresh: boolean;
  /** What else one can do. */
  children: ReactNode;
}) {
  const known = bot.ai?.computer;
  const own = ai.linked.find((one) => one.id === known?.id);
  const seen = useLastSeen(own);
  if (!known || !bot.ai) return null;
  const { isMine } = known;
  const kind: ComputerAiKind =
    bot.ai.provider === "CHATGPT" ? "CHATGPT" : "LOCAL";
  const trouble = computerTrouble(bot);
  return (
    <section>
      <Heading ref={fresh ? focusIt : undefined}>
        {isMine ? "Through your computer" : "Through a computer"}
      </Heading>
      <dl className="mb-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-xl border border-[var(--pc-line)] px-3 py-2.5 text-[13.5px]">
        <Line label="Computer">{own ? computerName(own) : known.name}</Line>
        {!isMine && <Line label="Belongs to">{known.ownerName}</Line>}
        <Line label="Now">
          <OnOff isOn={known.isOn} since={seen} />
        </Line>
        {isMine && (
          <>
            {known.title && <Line label="AI">{known.title}</Line>}
            <Line label="Answers">
              {kind === "CHATGPT"
                ? "Only you"
                : bot.askers === "OWNER"
                  ? "Only you, until you allow more people in its settings"
                  : ASKERS[bot.askers]}
            </Line>
            {own?.linkedAt && (
              <Line label="Linked">{longDay(own.linkedAt)}</Line>
            )}
            {kind === "CHATGPT" && (
              <>
                <dt className="sr-only">Your plan</dt>
                <dd className="col-span-2">
                  <a
                    href={PLAN_PAGE}
                    target="_blank"
                    rel="noreferrer noopener"
                    className={LINK}
                  >
                    See what is left of your plan
                  </a>
                </dd>
              </>
            )}
          </>
        )}
      </dl>
      {!isMine ? (
        <Note>
          Only {known.ownerName} can change something on this computer. You can
          give the bot another AI.
        </Note>
      ) : trouble === "OFF" ? (
        <Notice warns>
          <p className="font-semibold">
            {known.name} is off, so {bot.name} can&apos;t answer.
          </p>
          <StartAgain />
        </Notice>
      ) : trouble === "USED_UP" ? (
        <Notice warns>
          {known.problem ??
            "Your ChatGPT plan is used up for now. The bot goes on when ChatGPT lets you go on."}
        </Notice>
      ) : trouble === "NOT_READY" ? (
        <Notice warns>
          <NotReady
            kind={kind}
            problem={
              known.problem ??
              (kind === "CHATGPT"
                ? "The sign-in with ChatGPT has ended."
                : "Its model can't be reached.")
            }
          />
        </Notice>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {children}
        {own && <Unlink computer={own} except={bot.name} busy={busy} ai={ai} />}
      </div>
    </section>
  );
}
