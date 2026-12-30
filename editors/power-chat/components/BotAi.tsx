/** The AI behind a bot: its key, and which model it uses. */
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import type { Bot, BotAi as Ai, BotKeyProvider, Computer } from "../lib/api.js";
import {
  checkedAddress,
  leavings,
  pastedAnswer,
  returnAddress,
  stateIn,
} from "../lib/bot-login.js";
import {
  keyEnd,
  longDay,
  PROVIDER_ORDER,
  providerOf,
  PROVIDERS,
  usd,
} from "../lib/bots.js";
import { type BotPageProps, Line, Notice, Setting } from "./bot-parts.js";
import {
  box,
  ComputerCard,
  ComputerWay,
  Group,
  ThroughComputer,
  useComputerAi,
  WantsToJoin,
} from "./BotComputer.js";
import { BotModels } from "./BotModels.js";
import { Confirm, Heading, Note } from "./settings-parts.js";
import { Field, GhostButton, inputClass, PrimaryButton, Switch } from "./ui.js";

export type AiProps = BotPageProps & {
  /** Whether this Switchboard can keep a key at all. */
  keepsKeys: boolean;
  /** Whether it can work with somebody's own computer. */
  linksComputers: boolean;
  /** Asks for all bots again. */
  reload: () => void;
  /** It is being set up: a sign-in comes back to that. */
  settingUp: boolean;
};

export function BotAi(props: AiProps) {
  const { me, api, serverId, busy, save, change, keepsKeys } = props;
  const { linksComputers, reload } = props;
  const mine = useComputerAi(props);
  const bot = upToDate(props.bot, mine.linked);
  const { ai } = bot;
  const computer = ai?.computer ?? null;
  const behind = JSON.stringify(props.bot.ai) !== JSON.stringify(ai);
  // The rest of the page says it, too.
  useEffect(() => {
    if (behind) reload();
  }, [behind, reload]);
  /** Which one it is: another one was chosen when this changes. */
  const which = ai && (ai.keySetAt ?? `${computer?.id} ${computer?.offerId}`);
  /** The one that is to be replaced. */
  const [old, setOld] = useState<string | null>(null);
  const replacing = !!ai && old === which;
  const [first] = useState(which);
  const { way, waiting } = mine;
  const replace = (keep: string, other: string) => (
    <GhostButton
      className="bg-[var(--pc-raised)] text-[var(--pc-text)] pointer-coarse:min-h-11"
      aria-expanded={replacing}
      disabled={busy}
      onClick={() => {
        mine.close();
        setOld(replacing ? null : which);
      }}
    >
      {replacing ? keep : other}
    </GhostButton>
  );
  return (
    <div className="space-y-6">
      {!keepsKeys && (
        <Notice warns>
          {linksComputers
            ? "This server can't keep keys yet, so only an AI on your own computer works here. "
            : "This server can't keep keys yet, so its bots have no AI. "}
          {linksComputers
            ? "For the others, whoever runs it has to set"
            : "Whoever runs it has to set"}{" "}
          <code className="font-[family-name:var(--pc-mono)] text-[12.5px] [overflow-wrap:anywhere]">
            PH_WORKFLOWS_SECRETS_MASTER_KEY
          </code>{" "}
          and start it again.
        </Notice>
      )}
      <WantsToJoin busy={busy} ai={mine} />
      {computer ? (
        <ComputerCard
          key={which}
          bot={bot}
          busy={busy}
          ai={mine}
          fresh={which !== first}
        >
          {replace("Keep this one", "Use another AI")}
        </ComputerCard>
      ) : (
        ai && (
          <section>
            <Heading>Key</Heading>
            <KeyCard ai={ai} />
            <div className="flex flex-wrap items-center gap-2">
              {(keepsKeys || linksComputers) &&
                replace("Keep this one", "Replace")}
              <Confirm
                label="Remove"
                describe="Remove the key"
                confirm="Remove the key"
                busy={busy}
                question="The bot stops answering until it has another key. The key itself stays valid at its provider: end it there, too, if you don't need it any more."
                onConfirm={() =>
                  void change(() => api.removeBotKey(serverId, me.id, bot.id))
                }
              />
            </div>
          </section>
        )
      )}
      {way
        ? !waiting && <ComputerWay bot={bot} busy={busy} ai={mine} />
        : (keepsKeys || linksComputers) &&
          (!ai || replacing) && (
            <section>
              <Heading>
                {!ai
                  ? "Connect an AI"
                  : linksComputers
                    ? "Another AI"
                    : "Another key"}
              </Heading>
              {!linksComputers ? (
                <Keys {...props} />
              ) : (
                <>
                  {keepsKeys && (
                    <Group
                      title="Always there"
                      hint="It runs on this server, and everyone you allow may ask."
                    >
                      <Keys {...props} />
                    </Group>
                  )}
                  <ThroughComputer bot={bot} busy={busy} ai={mine} />
                </>
              )}
            </section>
          )}
      {ai && (
        <>
          <BotModels {...props} bot={bot} />
          {ai.provider === "OPENROUTER" && (
            <section>
              <Heading>How it uses it</Heading>
              <Setting
                title="Only companies that keep nothing"
                hint="OpenRouter then picks only companies that don't store texts or learn from them. Some models are not to be had that way."
              >
                <Switch
                  label="Only companies that keep nothing"
                  checked={bot.strictPrivacy}
                  disabled={busy}
                  onChange={(strictPrivacy) => void save({ strictPrivacy })}
                />
              </Setting>
              <Setting
                title="May make pictures"
                hint="When someone asks for one. A picture costs more than an answer."
              >
                <Switch
                  label="May make pictures"
                  checked={bot.makesPictures}
                  disabled={busy}
                  onChange={(makesPictures) => void save({ makesPictures })}
                />
              </Setting>
            </section>
          )}
        </>
      )}
    </div>
  );
}

/** With what its computer has told since the bots were asked for. */
function upToDate(bot: Bot, computers: readonly Computer[]): Bot {
  const known = bot.ai?.computer;
  // Its computer is gone, and there is no key: it has no AI any more.
  if (bot.ai && !known && !(bot.ai.provider in PROVIDERS))
    return { ...bot, ai: null };
  const now = known && computers.find((one) => one.id === known.id);
  if (!bot.ai || !now) return bot;
  const offer = now.isOn
    ? now.offers.find((one) => one.id === known.offerId)
    : // As the server lists a bot whose computer is off.
      { ready: false, problem: null };
  return {
    ...bot,
    ai: {
      ...bot.ai,
      computer: {
        ...known,
        isOn: now.isOn,
        ...(offer && { ready: offer.ready, problem: offer.problem }),
      },
    },
  };
}

function KeyCard({ ai }: { ai: Ai }) {
  const { name, keys } = PROVIDERS[ai.provider as BotKeyProvider];
  const end = keyEnd(ai.keyExpiresAt);
  const page = ai.keyPage ?? keys;
  return (
    <>
      <dl className="mb-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-xl border border-[var(--pc-line)] px-3 py-2.5 text-[13.5px]">
        <Line label="From">{name}</Line>
        <Line label="Key">
          <code className="font-[family-name:var(--pc-mono)] text-[13px] break-all">
            {ai.keyHint}
          </code>
        </Line>
        <Line label="Set by">
          {ai.keySetByName}, {ai.keySetAt && longDay(ai.keySetAt)}
        </Line>
        <Line label="Limit there">
          {ai.keyLimitUsd === null ? "None known" : usd(ai.keyLimitUsd)}
        </Line>
        {end && !end.soon && <Line label="End">{end.text}</Line>}
        <dt className="sr-only">Its page</dt>
        <dd className="col-span-2">
          <a
            href={/^https:\/\//.test(page) ? page : keys}
            target="_blank"
            rel="noreferrer noopener"
            className="text-[var(--pc-amber)] hover:underline"
          >
            See this key at {name}
          </a>
        </dd>
      </dl>
      {end?.soon && <Notice warns>{end.text}</Notice>}
      {ai.keyLimitUsd === null && (
        <Notice warns>
          As far as {name} says, this key has no limit there. Set one on its
          page: it holds even if someone else gets the key.
        </Notice>
      )}
    </>
  );
}

/** The two ways to a key, next to each other. */
function Keys(props: AiProps) {
  return (
    <>
      <Note>
        The people who run this server could technically read this key. Use one
        made for this bot, with a limit.
      </Note>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,250px),1fr))] gap-3">
        <SignIn {...props} />
        <PasteKey {...props} />
      </div>
    </>
  );
}

function SignIn({
  me,
  api,
  serverId,
  bot,
  busy,
  run,
  change,
  settingUp,
}: AiProps) {
  const [leaving, setLeaving] = useState(false);
  /** Where to sign in by hand, once the server said so. */
  const [byHand, setByHand] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const code = useRef<HTMLInputElement>(null);
  const ids = useId();
  useEffect(() => {
    // Gone back to from OpenRouter, the page may be just as it was left.
    const back = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      leavings.take(serverId);
      setLeaving(false);
    };
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, [serverId]);
  const begin = (then: (address: string) => void) =>
    run(async () => {
      const address = await api.beginBotLogin(
        serverId,
        me.id,
        bot.id,
        returnAddress(window.location.href),
      );
      then(checkedAddress(address));
    });
  const go = () => {
    setLeaving(true);
    void begin((address) => {
      leavings.keep({ serverId, botId: bot.id, settingUp, at: Date.now() });
      window.location.assign(address);
    }).then((ok) => !ok && setLeaving(false));
  };
  const finish = (e: FormEvent) => {
    e.preventDefault();
    if (!code.current || !byHand) return;
    const answer = pastedAnswer(code.current.value, stateIn(byHand));
    if (!answer) {
      setProblem("That is neither a code nor an address with one in it.");
      return;
    }
    code.current.value = "";
    setProblem(null);
    void change(() =>
      api.finishBotLogin(serverId, me.id, answer.state, answer.code),
    ).then((ok) => {
      // Each is good for one time: another one begins anew.
      if (!ok) setByHand(null);
    });
  };
  return (
    <div className={box}>
      <h4 className="text-[14.5px] font-semibold">Sign in with OpenRouter</h4>
      <p className="mt-1 mb-3 text-[13px] leading-[1.45] text-[var(--pc-text-2)]">
        One account for the models of nearly all companies. You leave for
        openrouter.ai, set a limit there, and come back here.
      </p>
      <PrimaryButton
        className="pointer-coarse:min-h-11"
        disabled={busy || leaving}
        onClick={go}
      >
        {leaving ? "Opening OpenRouter…" : "Sign in with OpenRouter"}
      </PrimaryButton>
      {byHand ? (
        <form onSubmit={finish} className="mt-3">
          <ol className="mb-3 list-decimal space-y-1 pl-5 text-[13px] leading-[1.45] text-[var(--pc-text-2)]">
            <li>
              <a
                href={byHand}
                target="_blank"
                rel="noreferrer noopener"
                className="text-[var(--pc-amber)] hover:underline"
              >
                Open OpenRouter in a new tab
              </a>{" "}
              and sign in there.
            </li>
            <li>
              Copy the code, or the whole address of the page you end up on.
            </li>
            <li>Paste it here within ten minutes.</li>
          </ol>
          <Field label="Code or address">
            <input
              ref={code}
              className={`${inputClass} [-webkit-text-security:disc]`}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? `${ids}-code` : undefined}
            />
          </Field>
          {problem && (
            <p
              id={`${ids}-code`}
              role="alert"
              className="-mt-2 mb-3 text-[13px] text-[var(--pc-danger)]"
            >
              {problem}
            </p>
          )}
          <PrimaryButton
            className="pointer-coarse:min-h-11"
            type="submit"
            disabled={busy}
          >
            Finish
          </PrimaryButton>
        </form>
      ) : (
        <GhostButton
          className="mt-1 -ml-2 block px-2! pointer-coarse:min-h-11"
          disabled={busy || leaving}
          onClick={() => void begin(setByHand)}
        >
          Paste the code instead
        </GhostButton>
      )}
    </div>
  );
}

function PasteKey({ me, api, serverId, bot, busy, change }: AiProps) {
  const [provider, setProvider] = useState<BotKeyProvider>(
    PROVIDER_ORDER.find((one) => one === bot.ai?.provider) ?? "OPENROUTER",
  );
  const [problem, setProblem] = useState<string | null>(null);
  // The key stays in the field alone, and is out of it before it is sent.
  const field = useRef<HTMLInputElement>(null);
  const ids = useId();
  const { name, keys } = PROVIDERS[provider];
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy || !field.current) return;
    const key = field.current.value.trim();
    if (!key || /\s/.test(key)) {
      setProblem(key ? "A key has no spaces in it." : "Paste the key first.");
      field.current.focus();
      return;
    }
    field.current.value = "";
    setProblem(null);
    void change(() => api.setBotKey(serverId, me.id, bot.id, provider, key));
  };
  return (
    <form className={box} onSubmit={submit}>
      <h4 className="mb-2 text-[14.5px] font-semibold">Paste a key</h4>
      <Field label="From">
        <select
          className={inputClass}
          value={provider}
          onChange={(e) => setProvider(e.target.value as BotKeyProvider)}
        >
          {PROVIDER_ORDER.map((id) => (
            <option key={id} value={id}>
              {PROVIDERS[id].name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Key">
        {/* No password field: the browser would offer to keep it. */}
        <input
          ref={field}
          className={`${inputClass} font-[family-name:var(--pc-mono)] [-webkit-text-security:disc]`}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          data-1p-ignore
          data-lpignore="true"
          maxLength={400}
          aria-invalid={problem ? true : undefined}
          aria-describedby={`${ids}-key`}
          onChange={(e) => {
            setProblem(null);
            const from = providerOf(e.target.value);
            if (from) setProvider(from);
          }}
        />
      </Field>
      <p
        id={`${ids}-key`}
        role={problem ? "alert" : undefined}
        className={`-mt-2.5 mb-3 text-[12.5px] ${problem ? "text-[var(--pc-danger)]" : "text-[var(--pc-text-2)]"}`}
      >
        {problem ?? (
          <>
            <a
              href={keys}
              target="_blank"
              rel="noreferrer noopener"
              className="text-[var(--pc-amber)] hover:underline"
            >
              Make one at {name}
            </a>
            . Once saved, it can't be shown again.
          </>
        )}
      </p>
      <PrimaryButton
        className="pointer-coarse:min-h-11"
        type="submit"
        disabled={busy}
      >
        {busy ? "Checking…" : "Save the key"}
      </PrimaryButton>
    </form>
  );
}
