/** What the card of a bot says that somebody's own service answers for. */
import { onlyFor, placeOf, type ServiceBot } from "../lib/bot-directory.js";
import type { ServerState } from "../lib/server.js";
import { ShareIcon } from "./icons.js";
import { GhostButton, PrimaryButton } from "./ui.js";

export function ServiceProfile({
  bot,
  state,
  meId,
  onAsk,
  quiet,
}: {
  bot: ServiceBot;
  state: ServerState;
  meId: string;
  /** Puts its word into the box; null where it wouldn't get it. */
  onAsk: (() => void) | null;
  /** In the channel that is open; null where that can't be changed. */
  quiet: { on: boolean; change: (quiet: boolean) => void } | null;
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
  const quietIn = channels
    .filter((c) => bot.quietChannelIds?.includes(c.id))
    .map((c) => `#${c.name}`);
  const placesIn = (ids: readonly string[] = []) =>
    channels.filter((c) => ids.includes(c.id)).map((c) => `#${c.name}`);
  const reading = placesIn(bot.readsAlongIn);
  const arriving = placesIn(bot.arrivesIn);
  const passing = placesIn(bot.passesOnIn);
  // Asleep, it says why already.
  const shut = channels.filter(
    (c) => bot.awake && bot.turnedPrivateIds?.includes(c.id),
  );
  const rows: Array<[string, string | null]> = [
    ["Run by", mine ? "You" : bot.ownerName],
    [
      "Listens in",
      channels
        .filter((c) => !shut.includes(c))
        .map((c) => `#${c.name}`)
        .join(", ") || "No channel that you see",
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
          What you write to it goes to{" "}
          {bot.isPulled || !bot.textsGoTo ? (
            <strong>{placeOf(bot, meId)}</strong>
          ) : (
            <>
              <strong>{bot.textsGoTo}</strong>, which{" "}
              {mine ? "you run" : `${bot.ownerName} runs`}
            </>
          )}
          .
          {reading.length > 0 && (
            <>
              {" "}
              It <strong>reads along in {reading.join(", ")}</strong>: every
              message that people write there goes to the same place.
            </>
          )}
        </p>
      </div>
      <div className="mt-3 space-y-3 rounded-xl bg-[var(--pc-chat)] p-3 text-[13.5px]">
        {!bot.awake && (
          <p>{`It can't answer now. ${bot.awayWhy ?? ""}`.trim()}</p>
        )}
        {bot.awake && !bot.mayAsk && <p>{onlyFor(bot)}</p>}
        {bot.awake && !!quietIn.length && (
          <p>It was told to be quiet in {quietIn.join(", ")}.</p>
        )}
        {shut.length > 0 && (
          <p>
            {shut.map((c) => `#${c.name}`).join(", ")} became private, and it
            gets nothing there until{" "}
            {mine
              ? "you allow it on its page in the settings"
              : `${bot.ownerName ?? "whoever runs it"} allows it`}
            .
          </p>
        )}
        <p>
          It gets messages that begin with <b>@{bot.handle}</b> and what people
          reply in such a talk, with the message they reply to.{" "}
          {reading.length > 0
            ? "Where it reads along, it also gets all else that people write."
            : "It doesn't read along in any channel that you see."}
        </p>
        {arriving.length > 0 && (
          <p>
            It has an address of its own: what others send there appears in{" "}
            {arriving.join(", ")} as its message
            {passing.length > 0
              ? ", and goes to its service, too"
              : ", and doesn't go to its service"}
            . Anybody who has that address may have written it.
          </p>
        )}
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
      {quiet && (
        <GhostButton
          className="mt-2 w-full bg-[var(--pc-raised)] text-[var(--pc-text)] pointer-coarse:min-h-11"
          onClick={() => quiet.change(!quiet.on)}
        >
          {quiet.on ? "Let it answer here again" : "Quiet in this channel"}
        </GhostButton>
      )}
    </>
  );
}
