/** The bots of a chat: the list, adding one, and each one's page. */
import { useState } from "react";
import type { BotInput } from "../lib/api.js";
import type { BotReturn } from "../lib/bot-login.js";
import { inputOf, openStep } from "../lib/bots.js";
import { useAiBots } from "../lib/use-ai-bots.js";
import { BotList } from "./BotList.js";
import { useBotLoginEnd } from "./BotLogin.js";
import { BotPage, type BotTab } from "./BotPage.js";
import { BotSetup, type Step } from "./BotSetup.js";
import { Note, type PageProps } from "./settings-parts.js";
import { GhostButton } from "./ui.js";

type View =
  /** `from` is the bot that was open, or gone since. */
  | { at: "list"; from?: string; /** It had one, now deleted. */ key?: boolean }
  | { at: "setup"; id: string | null; step: Step }
  | { at: "one"; id: string; tab: BotTab };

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
  const {
    bots,
    failed,
    loadFirst,
    loadSoon,
    change,
    remove,
    pauseAll,
    finishLogin,
  } = useAiBots(props);
  const [view, setView] = useState<View>(
    back?.botId ? viewOf(back.botId, back.settingUp) : { at: "list" },
  );
  const said = useBotLoginEnd(back, async ({ state, code }) => {
    try {
      const now = await finishLogin(state, code);
      setView((view) =>
        "id" in view && view.id === now.id
          ? view
          : viewOf(now.id, back?.settingUp ?? false),
      );
    } finally {
      loadSoon();
    }
  });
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
          onDelete={() =>
            void remove(open.id, () =>
              setView({
                at: "list",
                from: open.id,
                key: !!open.ai && !open.ai.computer,
              }),
            )
          }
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
        onPauseAll={(paused) => void run(() => pauseAll(paused))}
      />
    </>
  );
}
