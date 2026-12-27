/** What the card of a bot says that somebody's own service answers for. */
import { onlyFor, type ServiceBot } from "../lib/bot-directory.js";
import type { ServerState } from "../lib/server.js";
import { ShareIcon } from "./icons.js";
import { PrimaryButton } from "./ui.js";

export function ServiceProfile({
  bot,
  state,
  meId,
  onAsk,
}: {
  bot: ServiceBot;
  state: ServerState;
  meId: string;
  /** Puts its word into the box; null where it wouldn't get it. */
  onAsk: (() => void) | null;
}) {
  const channels = state.channels.filter((c) => bot.channelIds.includes(c.id));
  const by =
    bot.owner === meId
      ? "which you run"
      : bot.ownerName
        ? `which ${bot.ownerName} runs`
        : "outside this chat";
  return (
    <>
      {bot.purpose && (
        <p className="mt-0.5 text-[14px] break-words text-[var(--pc-text-2)]">
          {bot.purpose}
        </p>
      )}
      <div className="mt-3 flex gap-2.5 rounded-xl border border-[var(--pc-line)] bg-[var(--pc-amber-glow)] p-3 text-[13.5px]">
        <span className="mt-0.5 shrink-0 text-[var(--pc-amber)]">
          <ShareIcon size={17} />
        </span>
        <p className="min-w-0 [overflow-wrap:anywhere]">
          What you write to it goes to{" "}
          {bot.textsGoTo ? <strong>{bot.textsGoTo}</strong> : "a service"}, {by}
          .
        </p>
      </div>
      <div className="mt-3 space-y-3 rounded-xl bg-[var(--pc-chat)] p-3 text-[13.5px]">
        {bot.isUnlisted ? (
          <p>
            It doesn't listen in any channel you see now, so nothing you write
            goes there.
          </p>
        ) : (
          !bot.awake && (
            <p>{`It can't answer now. ${bot.awayWhy ?? ""}`.trim()}</p>
          )
        )}
        {bot.awake && !bot.mayAsk && <p>{onlyFor(bot)}</p>}
        {bot.handle && (
          <p>
            It gets messages that begin with <b>@{bot.handle}</b> and replies to
            its answers, with the message that they reply to. It doesn't read
            along.
          </p>
        )}
        {!bot.isUnlisted && (
          <dl className="space-y-1.5">
            {(
              [
                ["Run by", bot.owner === meId ? "You" : bot.ownerName],
                [
                  "Listens in",
                  channels.map((c) => `#${c.name}`).join(", ") ||
                    "No channel that you see",
                ],
              ] as const
            ).map(
              ([label, value]) =>
                value && (
                  <div key={label} className="flex justify-between gap-4">
                    <dt className="shrink-0 text-[var(--pc-text-3)]">
                      {label}
                    </dt>
                    <dd className="min-w-0 text-right break-words">{value}</dd>
                  </div>
                ),
            )}
          </dl>
        )}
      </div>
      {onAsk ? (
        <PrimaryButton className="mt-3 w-full" onClick={onAsk}>
          Write @{bot.handle}
        </PrimaryButton>
      ) : (
        bot.awake &&
        bot.mayAsk && (
          <p className="mt-3 text-[13px] text-[var(--pc-text-2)]">
            Ask it in a channel where it listens. It takes no direct messages.
          </p>
        )
      )}
    </>
  );
}
