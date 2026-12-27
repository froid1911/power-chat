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
  if (bot.isUnread)
    return (
      <p className="mt-3 rounded-xl bg-[var(--pc-chat)] p-3 text-[13.5px]">
        A service outside this chat answers for this bot. Where it listens can't
        be told just now, so what you write to it may leave this chat.
      </p>
    );
  if (bot.isUnlisted)
    return (
      <p className="mt-3 rounded-xl bg-[var(--pc-chat)] p-3 text-[13.5px]">
        A service outside this chat answers for this bot. It listens in no
        channel that you see now, so nothing you write goes there.
      </p>
    );
  const mine = bot.owner === meId;
  const channels = state.channels.filter((c) => bot.channelIds.includes(c.id));
  const rows: Array<[string, string | null]> = [
    ["Run by", mine ? "You" : bot.ownerName],
    [
      "Listens in",
      channels.map((c) => `#${c.name}`).join(", ") || "No channel that you see",
    ],
  ];
  return (
    <>
      {bot.purpose && (
        <p className="mt-0.5 text-[14px] break-words text-[var(--pc-text-2)]">
          {bot.purpose}
        </p>
      )}
      <div className="mt-3 flex gap-2.5 rounded-xl border border-[var(--pc-line)] bg-[var(--pc-amber-glow)] p-3 text-[13.5px]">
        <ShareIcon
          size={17}
          className="mt-0.5 shrink-0 text-[var(--pc-amber)]"
        />
        <p className="min-w-0 [overflow-wrap:anywhere]">
          What you write to it goes to <strong>{bot.textsGoTo}</strong>, which{" "}
          {mine ? "you run" : `${bot.ownerName} runs`}.
        </p>
      </div>
      <div className="mt-3 space-y-3 rounded-xl bg-[var(--pc-chat)] p-3 text-[13.5px]">
        {!bot.awake && (
          <p>{`It can't answer now. ${bot.awayWhy ?? ""}`.trim()}</p>
        )}
        {bot.awake && !bot.mayAsk && <p>{onlyFor(bot)}</p>}
        <p>
          It gets messages that begin with <b>@{bot.handle}</b> and what people
          reply in such a talk, with the message they reply to. It doesn't read
          along.
        </p>
        <dl className="space-y-1.5">
          {rows.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-4">
              <dt className="shrink-0 text-[var(--pc-text-3)]">{label}</dt>
              <dd className="min-w-0 text-right break-words">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      {onAsk ? (
        <PrimaryButton
          className="mt-3 w-full pointer-coarse:min-h-11"
          onClick={onAsk}
        >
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
