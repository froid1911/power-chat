/** The bots of a chat: the list, adding one, and each one's page. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Bot, BotInput, ChatApiError } from "../lib/api.js";
import { type Answer, type BotReturn, firstTime } from "../lib/bot-login.js";
import { inputOf, MAX_BOTS, openStep } from "../lib/bots.js";
import { useChat, useChatEvents } from "../lib/chat.js";
import { pollWhileSeen } from "../lib/poll.js";
import type { ServerState } from "../lib/server.js";
import { COMPUTERS_MS } from "../lib/use-computers.js";
import { BotAvatar, BotStandingLine, Notice, spentOf } from "./bot-parts.js";
import { BotPage, type BotTab } from "./BotPage.js";
import { BotSetup, type Step } from "./BotSetup.js";
import { countOf, listed, Note, type PageProps } from "./settings-parts.js";
import { GhostButton, PrimaryButton } from "./ui.js";
import { focusIt } from "./webhook-parts.js";

type View =
  /** `from` is the bot that was open, or gone since. */
  | { at: "list"; from?: string; /** It had one, now deleted. */ key?: boolean }
  | { at: "setup"; id: string | null; step: Step }
  | { at: "one"; id: string; tab: BotTab };

/** What an administrator changes elsewhere, and what is spent meanwhile. */
const GATHER_MS = 400;

const viewOf = (id: string, settingUp: boolean): View =>
  settingUp ? { at: "setup", id, step: 2 } : { at: "one", id, tab: "ai" };

export function BotSettings({
  back,
  keepsKeys,
  readsApps,
  hasJobs,
  ...props
}: PageProps & {
  back: BotReturn | null;
  keepsKeys: boolean;
  readsApps: boolean;
  hasJobs: boolean;
}) {
  const { state, me, api, serverId, run, busy } = props;
  const { connected } = useChat();
  const [bots, setBots] = useState<Bot[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<View>(
    back?.botId ? viewOf(back.botId, back.settingUp) : { at: "list" },
  );
  /** How a sign-in went: under way, or why it came to nothing. */
  const [login, setLogin] = useState<
    { text: string; again?: Answer } | "BUSY" | null
  >(
    back?.answer
      ? "BUSY"
      : back
        ? {
            text: "The sign-in with OpenRouter wasn't finished, and nothing has changed. Begin again, or choose “Paste the code instead”.",
          }
        : null,
  );
  /** Counts what is changed here: a slower answer can't undo it. */
  const changes = useRef(0);
  const load = useCallback(async () => {
    const before = changes.current;
    const all = await api.bots(serverId, me.id);
    // Without any yet, those from a moment ago are better than none.
    setBots((now) => (before === changes.current || !now ? all : now));
  }, [api, serverId, me.id]);
  // Through `run`, so that the reason shows.
  const loadFirst = useCallback(() => {
    void run(load).then((ok) => setFailed(!ok));
  }, [run, load]);
  useEffect(loadFirst, [loadFirst]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const loadSoon = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(
      () => void load().catch(() => undefined),
      GATHER_MS,
    );
  }, [load]);
  useEffect(() => () => clearTimeout(timer.current), []);
  useChatEvents((event) => {
    if (
      event.kind === "SERVER_UPDATED" ||
      (event.kind === "BOT_WORK" && event.botWork?.state === "DONE")
    )
      loadSoon();
  });
  // A computer goes on and off without a word.
  const hasComputer = !!bots?.some((bot) => bot.ai?.computer);
  useEffect(() => {
    if (!hasComputer) return;
    const timer = pollWhileSeen(
      () => void load().catch(() => undefined),
      COMPUTERS_MS,
    );
    return () => clearInterval(timer);
  }, [hasComputer, load]);
  const broke = useRef(false);
  useEffect(() => {
    // Something may have changed while nothing was heard.
    if (!connected) broke.current = true;
    else if (broke.current) {
      broke.current = false;
      loadSoon();
    }
  }, [connected, loadSoon]);

  const put = (now: Bot) =>
    setBots((all) =>
      all?.some((b) => b.id === now.id)
        ? all.map((b) => (b.id === now.id ? now : b))
        : [...(all ?? []), now],
    );
  /** Changes one of them; what the server answers is what shows. */
  const change = (work: () => Promise<Bot>, then?: (now: Bot) => void) =>
    run(async () => {
      changes.current++;
      const now = await work().finally(() => changes.current++);
      put(now);
      then?.(now);
    });
  const remove = ({ id, ai }: Bot) =>
    run(async () => {
      changes.current++;
      await api.deleteBot(serverId, me.id, id).finally(() => changes.current++);
      setBots((all) => all?.filter((b) => b.id !== id) ?? null);
      setView({ at: "list", from: id, key: !!ai && !ai.computer });
    });
  const pauseAll = (paused: boolean) =>
    void run(async () => {
      changes.current++;
      setBots(
        await api
          .pauseAllBots(serverId, me.id, paused)
          .finally(() => changes.current++),
      );
    });

  const finish = async (answer: Answer) => {
    setLogin("BUSY");
    try {
      changes.current++;
      const now = await api
        .finishBotLogin(serverId, me.id, answer.state, answer.code)
        .finally(() => changes.current++);
      // The list may be on its way still, and has it then.
      setBots((all) => all?.map((b) => (b.id === now.id ? now : b)) ?? null);
      setView((view) =>
        "id" in view && view.id === now.id
          ? view
          : viewOf(now.id, back?.settingUp ?? false),
      );
      setLogin(null);
    } catch (e) {
      const { code, message } = e as ChatApiError;
      // Not asked at all, the code is still good.
      setLogin({
        text: message,
        again: code === "UNREACHABLE" ? answer : undefined,
      });
    }
    loadSoon();
  };
  const answer = back?.answer;
  useEffect(() => {
    if (answer && firstTime(answer)) void finish(answer);
    // Once for each answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answer]);

  const said = login && (
    <Notice warns={login !== "BUSY"}>
      <p role={login === "BUSY" ? "status" : "alert"}>
        {login === "BUSY"
          ? "Finishing the sign-in with OpenRouter…"
          : login.text}
      </p>
      {login !== "BUSY" && (
        <div className="mt-1 -ml-2">
          {login.again && (
            <GhostButton
              className="px-2! py-1! pointer-coarse:min-h-11"
              onClick={() => void finish(login.again!)}
            >
              Try again
            </GhostButton>
          )}
          <GhostButton
            className="px-2! py-1! pointer-coarse:min-h-11"
            onClick={() => setLogin(null)}
          >
            Close
          </GhostButton>
        </div>
      )}
    </Notice>
  );
  if (!bots)
    return (
      <>
        {said}
        {failed && !busy ? (
          <GhostButton className="pointer-coarse:min-h-11" onClick={loadFirst}>
            Try again
          </GhostButton>
        ) : (
          <Note>Loading…</Note>
        )}
      </>
    );
  const open =
    "id" in view ? (bots.find((bot) => bot.id === view.id) ?? null) : null;
  const save = (changes: Partial<BotInput>) =>
    open
      ? change(() =>
          api.saveBot(serverId, me.id, open.id, inputOf(open, changes)),
        )
      : Promise.resolve(false);
  if (view.at === "setup" && (open || !view.id))
    return (
      <>
        {said}
        <BotSetup
          {...props}
          bot={open}
          step={open ? view.step : 1}
          keepsKeys={keepsKeys}
          linksComputers={api.linksComputers}
          reload={loadSoon}
          change={change}
          save={save}
          onMake={(input) =>
            change(
              () => api.saveBot(serverId, me.id, null, input),
              (now) => setView({ at: "setup", id: now.id, step: 2 }),
            )
          }
          onStep={(step) =>
            // The first step has said already which bot it is.
            setView((view) => (view.at === "setup" ? { ...view, step } : view))
          }
          onDone={() =>
            open && setView({ at: "one", id: open.id, tab: "about" })
          }
          onBack={() => setView({ at: "list", from: open?.id })}
        />
      </>
    );
  if (view.at === "one" && open)
    return (
      <>
        {said}
        <BotPage
          key={open.id}
          {...props}
          bot={open}
          tab={view.tab}
          keepsKeys={keepsKeys}
          linksComputers={api.linksComputers}
          reload={loadSoon}
          readsApps={readsApps}
          hasJobs={hasJobs}
          change={change}
          save={save}
          onTab={(tab) => setView({ at: "one", id: open.id, tab })}
          onDelete={() => void remove(open)}
          onBack={() => setView({ at: "list", from: open.id })}
        />
      </>
    );
  return (
    <>
      {said}
      <BotList
        state={state}
        bots={bots}
        busy={busy}
        from={view.at === "list" ? view.from : (view.id ?? undefined)}
        // Open here, and deleted by someone else meanwhile.
        vanished={view.at !== "list"}
        hadKey={view.at === "list" && !!view.key}
        onOpen={(bot) =>
          setView(
            openStep(bot) === 2 && bot.standing === "NO_AI"
              ? { at: "setup", id: bot.id, step: 2 }
              : { at: "one", id: bot.id, tab: "about" },
          )
        }
        onNew={() => setView({ at: "setup", id: null, step: 1 })}
        onPauseAll={pauseAll}
      />
    </>
  );
}

function BotList({
  state,
  bots,
  busy,
  from,
  vanished,
  hadKey,
  onOpen,
  onNew,
  onPauseAll,
}: {
  state: ServerState;
  bots: Bot[];
  busy: boolean;
  from?: string;
  vanished: boolean;
  hadKey: boolean;
  onOpen: (bot: Bot) => void;
  onNew: () => void;
  onPauseAll: (paused: boolean) => void;
}) {
  const full = bots.length >= MAX_BOTS;
  const gone = from !== undefined && !bots.some((bot) => bot.id === from);
  const works = bots.some(
    ({ standing }) => standing !== "PAUSED" && standing !== "NO_AI",
  );
  const paused = bots.some(({ standing }) => standing === "PAUSED");
  const [stopped, setStopped] = useState(false);
  return (
    <>
      {gone && (
        <p
          ref={focusIt}
          tabIndex={-1}
          role="status"
          className="mb-3 text-[13.5px] outline-none!"
        >
          {vanished
            ? "Someone else deleted this bot."
            : hadKey
              ? "Deleted, along with its key."
              : "Deleted."}
        </p>
      )}
      {bots.length === 0 ? (
        <div className="rounded-xl border border-[var(--pc-line)] px-4 py-8 text-center">
          <p className="mx-auto mb-4 max-w-md text-[14.5px] text-balance text-[var(--pc-text-2)]">
            A bot is a member of this chat with an AI behind it. When someone
            mentions it, it reads the channels you gave it and answers.
          </p>
          <PrimaryButton
            className="pointer-coarse:min-h-11"
            disabled={busy}
            onClick={onNew}
          >
            Add a bot
          </PrimaryButton>
        </div>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <PrimaryButton
              className="pointer-coarse:min-h-11"
              disabled={busy || full}
              onClick={onNew}
            >
              Add a bot
            </PrimaryButton>
            {(works || paused) && (
              <GhostButton
                className="pointer-coarse:min-h-11"
                disabled={busy}
                onClick={() => {
                  setStopped(works);
                  onPauseAll(works);
                }}
              >
                {works ? "Pause all" : "Let all work again"}
              </GhostButton>
            )}
            {full && (
              <span className="text-[13px] text-[var(--pc-text-2)]">
                There are {MAX_BOTS}, and no more fit in one chat.
              </span>
            )}
          </div>
          {!works && paused && (
            <Note>
              {stopped ? "All bots are paused. " : "No bot works now. "}
              “Let all work again” leaves out those that someone paused one by
              one.
            </Note>
          )}
          <ul className="space-y-1">
            {bots.map((bot) => (
              <li key={bot.id}>
                <button
                  type="button"
                  ref={bot.id === from ? focusIt : undefined}
                  onClick={() => onOpen(bot)}
                  className="flex w-full items-start gap-3 rounded-xl border border-[var(--pc-line)] px-3 py-2.5 text-left hover:bg-[var(--pc-hover)]"
                >
                  <BotAvatar bot={bot} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14.5px] font-semibold">
                      {bot.name}
                    </span>
                    <span className="block text-[13px] break-words text-[var(--pc-text-2)]">
                      {bot.purpose || channelsOf(bot, state)}
                    </span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[13px] text-[var(--pc-text-2)]">
                      <BotStandingLine bot={bot} />
                      {bot.modelName && <span>{bot.modelName}</span>}
                    </span>
                    {!!bot.apps?.length && (
                      <span className="block text-[12.5px] break-words text-[var(--pc-text-3)]">
                        Also reads {listed(bot.apps)}
                      </span>
                    )}
                    <span className="block text-[12.5px] text-[var(--pc-text-3)]">
                      {[spentOf(bot), "run by"]
                        .filter(Boolean)
                        .join(", ")
                        .replace(/^r/, "R")}{" "}
                      {bot.ownerName}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function channelsOf(bot: Bot, state: ServerState): string {
  const names = bot.channels.flatMap(
    ({ channelId }) =>
      state.channels.find((c) => c.id === channelId)?.name ?? [],
  );
  if (names.length === 0) return "In no channel yet";
  return names.length > 3
    ? `In ${countOf(names.length, "channel")}`
    : `In ${names.join(", ")}`;
}
