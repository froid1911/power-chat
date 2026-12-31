/**
 * The bots of a chat: the list, adding one, and each one's page. An AI or
 * somebody's own service answers for them, and each kind has its own pages.
 */
import { useState } from "react";
import type { BotReturn } from "../lib/bot-login.js";
import { MAX_BOTS, openStep } from "../lib/bots.js";
import { MAX_OUTGOING } from "../lib/outgoing.js";
import { useAiBots } from "../lib/use-ai-bots.js";
import { useServices } from "../lib/use-services.js";
import { AiPages, type AiView } from "./AiPages.js";
import { BotList, type Gone } from "./BotList.js";
import { useBotLoginEnd } from "./BotLogin.js";
import { NewBot } from "./NewBot.js";
import { ServicePages, type ServiceView } from "./ServicePages.js";
import { Note, type PageProps } from "./settings-parts.js";
import { GhostButton } from "./ui.js";

type View =
  /** `from` is the bot that was open, or gone since. */
  | { at: "list"; from?: string; gone?: Gone }
  | { at: "choose" }
  | AiView
  | ServiceView;

const LIST: View = { at: "list" };
const viewOf = (id: string, settingUp: boolean): View =>
  settingUp ? { at: "setup", id, step: 2 } : { at: "one", id, tab: "ai" };
const UNREAD =
  "Bots that an AI answers for couldn't be loaded, and aren't in the list.";
const NO_SERVICES = "Sending messages to a service isn't available here yet.";
const fits = (count: number, most: number): string | null =>
  count < most ? null : `There are ${most}, and no more fit in one chat.`;

export function BotSettings({
  back,
  hasAi,
  keepsKeys,
  readsApps,
  hasJobs,
  ...props
}: PageProps & {
  back: BotReturn | null;
  /** Whether an AI can answer for a bot on this Switchboard. */
  hasAi: boolean;
  keepsKeys: boolean;
  readsApps: boolean;
  hasJobs: boolean;
}) {
  const { state, run, busy } = props;
  const ai = useAiBots({ ...props, isOn: hasAi });
  const services = useServices(props);
  const bots = ai.bots ?? [];
  const [view, setView] = useState<View>(
    back?.botId ? viewOf(back.botId, back.settingUp) : LIST,
  );
  const said = useBotLoginEnd(back, async ({ state, code }) => {
    try {
      const now = await ai.finishLogin(state, code);
      setView((view) =>
        "id" in view && view.id === now.id
          ? view
          : viewOf(now.id, back?.settingUp ?? false),
      );
    } finally {
      ai.loadSoon();
    }
  });
  const again = (load: () => void) => (
    <GhostButton className="pointer-coarse:min-h-11" onClick={load}>
      Try again
    </GhostButton>
  );
  // Where the AI's bots can't be read, the services still show.
  if (
    (!ai.bots && !(ai.failed && services.settings)) ||
    (services.settings === undefined && services.failed === null)
  )
    return (
      <>
        {said}
        {ai.failed && !busy ? again(ai.loadFirst) : <Note>Loading…</Note>}
      </>
    );

  /** Goes on from this view, for those who are still there. */
  const onAnswer = (next: View) =>
    setView((now) => {
      if (now === view) return next;
      // What was deleted is gone from its other pages and the list, too.
      const id = now.at === "list" ? now.from : "id" in now && now.id;
      return next.at === "list" && id === next.from ? next : now;
    });
  const listed = services.settings?.webhooks ?? [];
  const page =
    view.at === "setup" || view.at === "one" ? (
      <AiPages
        {...props}
        view={view}
        bot={bots.find((bot) => bot.id === view.id) ?? null}
        services={listed}
        keepsKeys={keepsKeys}
        readsApps={readsApps}
        hasJobs={hasJobs}
        loadSoon={ai.loadSoon}
        change={ai.change}
        remove={ai.remove}
        onStep={(step) =>
          setView((now) =>
            now.at === "setup" && now.id === view.id ? { ...now, step } : now,
          )
        }
        onView={setView}
        onAnswer={onAnswer}
      />
    ) : services.settings && isOfService(view) ? (
      <ServicePages
        {...props}
        view={view}
        settings={services.settings}
        change={services.change}
        remove={services.remove}
        onView={setView}
        onAnswer={onAnswer}
        onList={(from) => setView({ at: "list", from })}
      />
    ) : null;
  const hasPage =
    (view.at === "setup" && view.id === null) ||
    view.at === "service-new" ||
    ("id" in view && [...bots, ...listed].some(({ id }) => id === view.id));
  if (page && hasPage)
    return (
      <>
        {said}
        {page}
      </>
    );

  const newAi = () => setView({ at: "setup", id: null, step: 1 });
  const newService = () => setView({ at: "service-new" });
  if (view.at === "choose" && services.settings)
    return (
      <NewBot
        whyNoAi={ai.bots ? fits(bots.length, MAX_BOTS) : UNREAD}
        whyNoService={
          services.settings.available
            ? fits(listed.length, MAX_OUTGOING)
            : (services.settings.whyNot ?? NO_SERVICES)
        }
        onAi={newAi}
        onService={newService}
        onBack={() => setView(LIST)}
      />
    );
  const pauseAll = (paused: boolean) =>
    void run(async () => {
      // One that can't be paused keeps none of the others working.
      const [theAi, notPaused] = await Promise.all([
        ai.pauseAll(paused).then(
          () => null,
          (e: Error) => e,
        ),
        paused ? services.pauseAll() : [],
      ]);
      if (theAi) throw theAi;
      if (notPaused.length > 0)
        throw new Error(`Not paused: ${notPaused.join(" ")}`);
    });
  return (
    <>
      {said}
      {!ai.bots && (
        <div role="alert" className="mb-3 text-[13.5px]">
          <p className="mb-1">{UNREAD}</p>
          {again(ai.loadFirst)}
        </div>
      )}
      {services.failed !== null && (
        <div role="alert" className="mb-3 text-[13.5px]">
          <p className="mb-1">
            Bots that a service answers for aren't in the list.{" "}
            {services.failed}
          </p>
          {again(services.loadFirst)}
        </div>
      )}
      <BotList
        state={state}
        meId={props.me.id}
        bots={bots}
        services={listed}
        mayAdd={{
          ai: hasAi && !!ai.bots,
          service: !!services.settings?.available,
        }}
        whyNone={
          hasAi || !services.settings || services.settings.available
            ? null
            : (services.settings.whyNot ?? NO_SERVICES)
        }
        knowsAll={!!ai.bots && services.settings !== undefined}
        busy={busy}
        from={
          "from" in view
            ? view.from
            : "id" in view
              ? (view.id ?? undefined)
              : undefined
        }
        // Open here, and deleted by someone else meanwhile.
        gone={view.at === "list" ? (view.gone ?? "BY_SOMEONE") : "BY_SOMEONE"}
        onOpen={(bot) =>
          setView(
            openStep(bot) === 2 && bot.standing === "NO_AI"
              ? { at: "setup", id: bot.id, step: 2 }
              : { at: "one", id: bot.id, tab: "about" },
          )
        }
        onOpenService={({ id }) => setView({ at: "service", id })}
        onNew={
          // An older server has one kind, and there is nothing to choose.
          !services.settings
            ? newAi
            : hasAi
              ? () => setView({ at: "choose" })
              : newService
        }
        onPauseAll={pauseAll}
      />
    </>
  );
}

const isOfService = (view: View): view is ServiceView =>
  view.at === "service" ||
  view.at === "service-new" ||
  view.at === "service-change";
