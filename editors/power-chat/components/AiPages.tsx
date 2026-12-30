/** The pages of one bot that an AI answers for: setting it up, and its own. */
import type { Bot, BotInput } from "../lib/api.js";
import type { Called } from "../lib/bot-names.js";
import { inputOf } from "../lib/bots.js";
import type { Gone } from "./BotList.js";
import { BotPage, type BotTab } from "./BotPage.js";
import { BotSetup, type Step } from "./BotSetup.js";
import type { PageProps } from "./settings-parts.js";

export type AiView =
  /** Null for a new one. */
  | { at: "setup"; id: string | null; step: Step }
  | { at: "one"; id: string; tab: BotTab };

export function AiPages({
  view,
  bot,
  services,
  keepsKeys,
  readsApps,
  hasJobs,
  loadSoon,
  change,
  remove,
  onStep,
  onView,
  onAnswer,
  ...props
}: PageProps & {
  view: AiView;
  /** Null for a new one, and for one that is gone. */
  bot: Bot | null;
  /** The services here, whose words its name could be taken for. */
  services: readonly Called[];
  keepsKeys: boolean;
  readsApps: boolean;
  hasJobs: boolean;
  loadSoon: () => void;
  change: (
    work: () => Promise<Bot>,
    then?: (now: Bot) => void,
  ) => Promise<boolean>;
  remove: (id: string, then: () => void) => Promise<boolean>;
  /** Another step of the same: which bot that is, the first one has said. */
  onStep: (step: Step) => void;
  onView: (view: AiView | { at: "list"; from?: string; gone?: Gone }) => void;
  /** The same once the server has answered, unless they went elsewhere. */
  onAnswer: (view: AiView | { at: "list"; from: string; gone: Gone }) => void;
}) {
  const { api, serverId, me } = props;
  const save = (changes: Partial<BotInput>) =>
    bot
      ? change(() =>
          api.saveBot(serverId, me.id, bot.id, inputOf(bot, changes)),
        )
      : Promise.resolve(false);
  const shared = {
    ...props,
    services,
    keepsKeys,
    linksComputers: api.linksComputers,
    reload: loadSoon,
    change,
    save,
    onBack: () => onView({ at: "list", from: bot?.id }),
  };
  if (view.at === "setup")
    return (
      <BotSetup
        {...shared}
        bot={bot}
        step={bot ? view.step : 1}
        onMake={(input, goesOn) =>
          change(
            () => api.saveBot(serverId, me.id, null, input),
            (now) =>
              onAnswer({ at: "setup", id: now.id, step: goesOn() ? 2 : 1 }),
          )
        }
        onStep={onStep}
        onDone={() => bot && onView({ at: "one", id: bot.id, tab: "about" })}
      />
    );
  if (!bot) return null;
  return (
    <BotPage
      key={bot.id}
      {...shared}
      bot={bot}
      tab={view.tab}
      readsApps={readsApps}
      hasJobs={hasJobs}
      onTab={(tab) => onView({ at: "one", id: bot.id, tab })}
      onDelete={() =>
        void remove(bot.id, () =>
          onAnswer({
            at: "list",
            from: bot.id,
            gone: bot.ai && !bot.ai.computer ? "DELETED_WITH_KEY" : "DELETED",
          }),
        )
      }
    />
  );
}
