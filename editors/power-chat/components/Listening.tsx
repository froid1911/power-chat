/** The bots of a channel, for whoever looks at who can see it. */
import {
  type KnownBot,
  listensIn,
  onlyFor,
  placeOf,
  readsAlongIn,
} from "../lib/bot-directory.js";
import { PersonButton } from "./ProfileCard.js";
import { AuthorBadge, Avatar } from "./ui.js";

export function Listening({
  bots,
  channelId,
  meId,
}: {
  bots: readonly KnownBot[];
  channelId: string;
  meId: string;
}) {
  if (bots.length === 0) return null;
  return (
    <section className="mt-4">
      <h3 className="mb-1.5 text-[13px] font-medium text-[var(--pc-text-2)]">
        Bots here, {bots.length}
      </h3>
      <ul>
        {bots.map((bot) => (
          <li key={bot.id} className="flex items-start gap-3 py-1.5">
            <Avatar
              userId={bot.id}
              name={bot.name}
              color={bot.color}
              picture={bot.picture}
              size={32}
            />
            <div className="min-w-0">
              <p className="flex items-center gap-1.5">
                <PersonButton
                  person={bot}
                  className="min-w-0 truncate text-[14.5px] font-medium hover:underline"
                >
                  {bot.name}
                </PersonButton>
                <AuthorBadge authorId={bot.id} />
              </p>
              <p className="text-[12.5px] leading-[1.45] [overflow-wrap:anywhere] text-[var(--pc-text-2)]">
                {hears(bot, channelId, meId)}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What of the channel it gets, and where that goes. */
function hears(bot: KnownBot, channelId: string, meId: string): string {
  if (bot.kind === "SERVICE") {
    const words = listensIn(bot, channelId)
      ? [
          readsAlongIn(bot, channelId)
            ? `It reads along: what people write here goes to ${placeOf(bot, meId)}.`
            : `Messages that begin with @${bot.handle} go to ${placeOf(bot, meId)}.`,
          !bot.mayAsk && onlyFor(bot),
        ]
      : ["It gets nothing that people write here now.", bot.awayWhy];
    return words.filter(Boolean).join(" ");
  }
  return bot.textsGoTo
    ? `It reads this channel. Texts go to ${bot.textsGoTo}.`
    : "It reads this channel.";
}
