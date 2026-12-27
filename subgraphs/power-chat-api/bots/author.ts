/** What a bot is called among a chat's members, and as an author: `bot:<its id>`. */
const BOT = "bot:";

export const botMember = (id: string) => `${BOT}${id}`;

/** Whether an id is one that only bots have, however it is spelled. */
export const isBotMember = (id: string) =>
  id.trimStart().toLowerCase().startsWith(BOT);

/** The bot's own id in a member's; undefined for a person's. */
export const botIdOf = (memberId: string): string | undefined =>
  memberId.startsWith(BOT) ? memberId.slice(BOT.length) : undefined;

/** Every card of a task has such an id, and no other message has. */
export const BOT_CARD = "bot-card-";
export const isCardId = (id: string) => id.startsWith(BOT_CARD);

/**
 * Every answer of a run that strangers started, or that replies to one, has
 * such an id, and no other message has. So what comes of it can be told long
 * after the run is forgotten.
 */
export const BOT_HELD = "bot-held-";
export const isHeldId = (id: string) => id.startsWith(BOT_HELD);
