/**
 * On a question that a bot has seen and can't start on yet. Once it does, it
 * reacts with 👀 itself, which stays. This one is told live and stored nowhere.
 */
import type { BotWork } from "../lib/api.js";
import type { Work } from "../lib/bot-work.js";
import { useBotFaces, useNames } from "../lib/profiles.js";
import { Avatar } from "./ui.js";

/** Those that wait, by the message that they are about. */
export function waitingAt(works: Work): ReadonlyMap<string, Work> {
  const all = new Map<string, BotWork[]>();
  for (const work of works) {
    if (work.state !== "WAITING") continue;
    const those = all.get(work.questionId);
    if (those) those.push(work);
    else all.set(work.questionId, [work]);
  }
  return all;
}

export function BotsWaiting({ works }: { works: Work }) {
  const faces = useBotFaces();
  const nameOf = useNames();
  return works.map(({ runId, botId }) => {
    const face = faces.get(botId);
    const name = face?.name ?? nameOf(botId, "A bot");
    const says = `${name} has seen it and answers another question first`;
    return (
      <span
        key={runId}
        role="img"
        aria-label={says}
        title={says}
        className="pc-panel-in flex h-[26px] cursor-default items-center gap-1.5 rounded-lg border border-[var(--pc-amber)]/45 bg-[var(--pc-amber)]/10 pr-2 pl-1"
      >
        <Avatar
          userId={botId}
          name={name}
          color={face?.color ?? null}
          size={18}
        />
        <span className="animate-pulse text-[15px] leading-none motion-reduce:animate-none">
          ⏳
        </span>
      </span>
    );
  });
}
