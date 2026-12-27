/**
 * What keeps a bot from doing by itself what somebody set up, at a set time or
 * when something comes in: it acts for them, and reaches no further than they,
 * the bot and its place do.
 */
import type { ConversationState } from "../conversations.js";
import {
  isMember,
  type ServerState,
  visibleChannelIds,
} from "../permissions.js";
import { botMember } from "./author.js";
import type { BotDeps } from "./deps.js";
import { answersIn } from "./reach.js";
import {
  hasAi,
  hasOwner,
  mayAsk,
  mayWriteTo,
  whyNotInGroup,
} from "./standing.js";
import { botById, type BotRow, channelsOf } from "./store.js";

/** Why it stands still. What it is about says who can help. */
export type Obstacle = {
  about: "GONE" | "BOT" | "PLACE" | "PERSON" | "SOURCE";
  why: string;
};

/** What a bot does by itself, for whom and where. */
export type SetUp = {
  bot_id: string;
  /** The bot's chat. */
  server_id: string;
  /** That chat, or the conversation it belongs to. */
  place_id: string;
  channel_id: string;
  made_by: string;
  made_by_name: string;
};

/** What keeps it from being done, or null. */
export async function obstacleFor(
  deps: Pick<
    BotDeps,
    "db" | "chat" | "conversation" | "isShutOut" | "isBlocked"
  >,
  row: SetUp,
  /** Whether whoever set it up still could. */
  maySetUp: (bot: BotRow, chat: ServerState) => boolean,
): Promise<Obstacle | null> {
  const gone = (why: string): Obstacle => ({ about: "GONE", why });
  const { made_by: maker, server_id: serverId, place_id: placeId } = row;
  const db = await deps.db();
  const bot = await botById(db, row.bot_id);
  if (!bot) return gone("The bot was deleted.");
  const state = await deps.chat(serverId);
  if (!state) return gone("The chat was deleted.");
  const memberId = botMember(bot.id);
  const ofBot = (why: string): Obstacle => ({ about: "BOT", why });
  const ofPlace = (why: string): Obstacle => ({ about: "PLACE", why });
  const ofPerson = (why: string): Obstacle => ({ about: "PERSON", why });
  let conversation: ConversationState | null = null;
  if (placeId !== serverId) {
    conversation = await deps.conversation(placeId);
    if (!conversation) return gone("The conversation is gone.");
  } else if (!state.channels.some((c) => c.id === row.channel_id)) {
    return gone("The channel was deleted.");
  }
  if (bot.paused || !isMember(state, memberId)) {
    return ofBot("The bot is paused.");
  }
  if (!hasOwner(state, bot, await deps.isShutOut(serverId, bot.owner))) {
    return ofBot(
      "Whoever was responsible for the bot is no longer an administrator. Another administrator has to take it over.",
    );
  }
  if (!hasAi(bot)) return ofBot("The bot has no AI yet.");
  const name =
    state.members.find(({ id }) => id === maker)?.name ?? row.made_by_name;
  if (!isMember(state, maker) || (await deps.isShutOut(serverId, maker))) {
    return ofPerson(`${name} set it up and isn't in the chat any more.`);
  }
  if (!maySetUp(bot, state)) {
    return ofPerson(`${name} set it up and is no administrator any more.`);
  }
  if (conversation) {
    if (!conversation.participants.some(({ id }) => id === maker)) {
      return ofPerson(`${name} isn't in the conversation any more.`);
    }
    const channels = await channelsOf(db, [bot.id]);
    if (conversation.kind === "GROUP") {
      const listed = channels.find((c) => c.channel_id === placeId);
      const why = whyNotInGroup(bot, maker, conversation, listed);
      return why ? ofPlace(why) : null;
    }
    if (!mayWriteTo(bot, maker, state, channels)) {
      return ofPerson(`${name} may not write to the bot directly.`);
    }
    return (await deps.isBlocked(conversation, maker))
      ? ofPlace("Nothing gets through between them.")
      : null;
  }
  if (!mayAsk(bot, maker)) return ofPerson(`${name} may not ask this bot.`);
  if (!visibleChannelIds(state, maker).has(row.channel_id)) {
    return ofPerson(`${name} set it up and can't open the channel any more.`);
  }
  const listed = (await channelsOf(db, [bot.id])).find(
    (c) => c.channel_id === row.channel_id,
  );
  if (!listed || !visibleChannelIds(state, memberId).has(row.channel_id)) {
    return ofPlace("The bot isn't in this channel.");
  }
  if (!visibleChannelIds(state, bot.owner).has(row.channel_id)) {
    return ofBot("Whoever is responsible for the bot can't open the channel.");
  }
  if (listed.quiet) {
    return ofPlace("The bot was told to be quiet in this channel.");
  }
  return answersIn(state, memberId, listed)
    ? null
    : ofPlace("The bot only reads this channel and writes nothing there.");
}
