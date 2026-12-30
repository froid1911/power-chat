/** One bot: what it is, where it works, its AI, its limits, and a try. */
import type { Called } from "../lib/bot-names.js";
import { useEffect, useRef, useState } from "react";
import { useBotAppsBook } from "../lib/bot-apps.js";
import { computerTrouble, openStep } from "../lib/bots.js";
import { useRoomy } from "../lib/narrow.js";
import {
  BotAvatar,
  type BotPageProps,
  BotStandingLine,
  Notice,
  spentOf,
} from "./bot-parts.js";
import { BotAbout } from "./BotAbout.js";
import { BotActivity } from "./BotActivity.js";
import { BotAi } from "./BotAi.js";
import { BotApps } from "./BotApps.js";
import { BotChannels } from "./BotChannels.js";
import { BotJobs } from "./BotJobs.js";
import { BotLimits } from "./BotLimits.js";
import { BotTrial } from "./BotTrial.js";
import { ChevronIcon } from "./icons.js";
import { Stopped, Tabs, useLeave } from "./settings-parts.js";
import { GhostButton } from "./ui.js";

export const BOT_TABS = {
  about: "About",
  channels: "Reads and speaks",
  apps: "Connected apps",
  ai: "AI",
  jobs: "Jobs",
  limits: "Limits",
  activity: "Activity",
};
export type BotTab = keyof typeof BOT_TABS;
/** Without what the bots of an older Switchboard can't do. */
const tabsFor = (readsApps: boolean, hasJobs: boolean) =>
  Object.fromEntries(
    Object.entries(BOT_TABS).filter(
      ([tab]) => (tab !== "apps" || readsApps) && (tab !== "jobs" || hasJobs),
    ),
  ) as Partial<Record<BotTab, string>>;

export function BotPage({
  tab,
  onTab,
  onDelete,
  onBack,
  keepsKeys,
  readsApps,
  hasJobs = false,
  linksComputers,
  reload,
  services = [],
  ...props
}: BotPageProps & {
  tab: BotTab;
  onTab: (tab: BotTab) => void;
  onDelete: () => void;
  onBack: () => void;
  keepsKeys: boolean;
  linksComputers: boolean;
  /** Asks for all bots again. */
  reload: () => void;
  /** The services here, whose words its name could be taken for. */
  services?: readonly Called[];
  /** Whether the bots of this Switchboard can read other apps. */
  readsApps: boolean;
  /** Whether they can have standing jobs. */
  hasJobs?: boolean;
}) {
  const { me, api, serverId, bot, busy, change } = props;
  const { standing, name } = bot;
  const roomy = useRoomy();
  const [trying, setTrying] = useState(false);
  const leave = useLeave();
  const body = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const pause = (paused: boolean) =>
    void change(() => api.pauseBot(serverId, me.id, bot.id, paused));
  const step = openStep(bot);
  const goTo = (next: BotTab) => leave(() => onTab(next));
  const toChannels = () => goTo("channels");
  const isApps = tab === "apps";
  // Asked for from here on: they are there once their tab is pressed.
  const looks = { on: readsApps, shown: isApps };
  const book = useBotAppsBook(api, serverId, me.id, bot, looks);
  const computer = bot.ai?.computer;
  const trouble = computerTrouble(bot);
  /** What helps, where something keeps it from working. */
  const help: {
    text: string;
    action: string;
    act: () => void;
    /** The page where it helps: there, only the words show. */
    on?: BotTab;
    /** Nothing went wrong, something is only missing. */
    quiet?: boolean;
  } | null =
    standing === "OWNER_GONE"
      ? {
          text: computer
            ? `${bot.ownerName} ran it, and is no longer an administrator. Take it over, and give it another AI: the one it has is on the computer of ${computer.ownerName}.`
            : `${bot.ownerName} ran it, and is no longer an administrator. Take it over, and it works again in your name.`,
          action: "Take over",
          act: () => pause(false),
        }
      : trouble && computer
        ? // The page about its AI says more itself.
          tab === "ai"
          ? null
          : {
              text:
                trouble === "OFF"
                  ? `${computer.name} is off, so it can't answer.`
                  : trouble === "USED_UP"
                    ? "The ChatGPT plan behind it is used up for now."
                    : `Its AI on ${computer.name} isn't ready.`,
              action: computer.isMine ? "What to do" : "Look at its AI",
              act: () => goTo("ai"),
            }
        : standing === "KEY_REFUSED"
          ? {
              text: "Its AI no longer takes the key. It may have ended, or someone deleted it.",
              action: "Look at the key",
              on: "ai",
              act: () => goTo("ai"),
            }
          : standing === "NO_CREDIT"
            ? {
                text: "There is no money left behind its key. Add some at its provider, or use another key.",
                action: "Look at the key",
                on: "ai",
                act: () => goTo("ai"),
              }
            : standing === "LIMIT_REACHED"
              ? {
                  text: "It has spent what it may, and waits for the next day or month.",
                  action: "Look at the limits",
                  on: "limits",
                  act: () => goTo("limits"),
                }
              : step === 2 && tab !== "ai"
                ? {
                    text: bot.ai
                      ? `It has ${computer ? "an AI" : "a key"}, and no model yet.`
                      : "It has no AI yet, so it can't answer.",
                    action: "Choose its AI",
                    quiet: true,
                    act: () => goTo("ai"),
                  }
                : step === 3 && tab !== "channels"
                  ? {
                      text: "It is in no channel yet, so nobody can ask it there.",
                      action: "Add a channel",
                      quiet: true,
                      act: () => goTo("channels"),
                    }
                  : null;
  const beside = roomy || trying;
  return (
    <div>
      <GhostButton
        className="mb-2 -ml-2 flex items-center gap-1 px-2! py-1! pointer-coarse:min-h-11"
        onClick={() => leave(onBack)}
      >
        <ChevronIcon size={16} className="rotate-90" /> All bots
      </GhostButton>
      <div className="mb-3 flex flex-wrap items-start gap-3">
        <BotAvatar bot={bot} size={48} />
        <div className="min-w-0 flex-1 basis-40">
          <h3
            ref={heading}
            tabIndex={-1}
            className="text-[16px] leading-tight font-semibold break-words outline-none!"
          >
            {name}
          </h3>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[13px] text-[var(--pc-text-2)]">
            <BotStandingLine bot={bot} />
            {bot.modelName && <span>{bot.modelName}</span>}
            {spentOf(bot) && <span>{spentOf(bot)}</span>}
          </div>
        </div>
        <div className="flex flex-wrap gap-1">
          {!roomy && (
            <GhostButton
              className="bg-[var(--pc-raised)] px-3! py-1.5! text-[var(--pc-text)] pointer-coarse:min-h-11"
              onClick={() => {
                setTrying(!trying);
                // Its box is at the bottom, which may be out of sight.
                requestAnimationFrame(() =>
                  body.current?.scrollIntoView({ block: "start" }),
                );
              }}
            >
              {trying ? "Back to its settings" : "Try it"}
            </GhostButton>
          )}
          {standing !== "OWNER_GONE" && standing !== "NO_AI" && (
            <GhostButton
              className="px-3! py-1.5! pointer-coarse:min-h-11"
              aria-label={
                standing === "PAUSED"
                  ? `Let ${name} work again`
                  : `Pause ${name}`
              }
              disabled={busy}
              onClick={() => pause(standing !== "PAUSED")}
            >
              {standing === "PAUSED" ? "Let it work again" : "Pause"}
            </GhostButton>
          )}
        </div>
      </div>
      <div ref={body} className="flex items-start gap-6">
        {/* Out of sight it stays as it is: what was typed isn't lost. */}
        <div className="min-w-0 flex-1" hidden={!roomy && trying}>
          <Tabs<BotTab>
            label={`Settings of ${name}`}
            tabs={tabsFor(readsApps, hasJobs)}
            value={tab}
            onChange={goTo}
          />
          {help && (
            <div className="-mt-1 mb-5">
              {help.on === tab ? (
                <Notice warns>{help.text}</Notice>
              ) : (
                <Stopped
                  text={help.text}
                  action={help.action}
                  busy={busy}
                  quiet={help.quiet}
                  onAct={help.act}
                />
              )}
            </div>
          )}
          <div role="tabpanel" aria-label={BOT_TABS[tab]}>
            {tab === "about" && (
              <BotAbout {...props} services={services} onDelete={onDelete} />
            )}
            {tab === "channels" && <BotChannels {...props} />}
            {isApps && (
              <BotApps {...props} book={book} onChannels={toChannels} />
            )}
            {tab === "ai" && (
              <BotAi
                {...props}
                keepsKeys={keepsKeys}
                linksComputers={linksComputers}
                reload={reload}
                settingUp={false}
              />
            )}
            {tab === "jobs" && <BotJobs {...props} />}
            {tab === "limits" && <BotLimits {...props} />}
            {tab === "activity" && <BotActivity {...props} />}
          </div>
        </div>
        <div
          className={
            roomy ? "sticky top-0 w-[320px] shrink-0" : "w-full min-w-0"
          }
          hidden={!beside}
        >
          <BotTrial me={me} api={api} serverId={serverId} bot={bot} />
        </div>
      </div>
    </div>
  );
}
