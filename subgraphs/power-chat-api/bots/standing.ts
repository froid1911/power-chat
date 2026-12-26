/** Whether a bot works at all, and who may ask it. */
import {
  can,
  isMember,
  type ServerState,
  visibleChannelIds,
} from "../permissions.js";
import type { ConversationState } from "../conversations.js";
import { botMember } from "./author.js";
import { listIn } from "./input.js";
import type { Standing } from "./kinds.js";
import type { BotChannelRow, BotRow, Usage } from "./store.js";

/** After this long, a key that failed is tried once more: it may be in order again. */
const TRY_AGAIN_MS = 10 * 60_000;

/** Whether its owner still answers for it. */
export const hasOwner = (
  state: ServerState,
  row: BotRow,
  ownerIsOut: boolean,
) =>
  !ownerIsOut &&
  isMember(state, row.owner) &&
  can(state, row.owner, "ADMINISTRATOR");

export function standingOf(
  row: BotRow,
  state: ServerState,
  ownerIsOut: boolean,
  usage: Usage,
): Standing {
  if (row.paused || !isMember(state, botMember(row.id))) return "PAUSED";
  if (!hasOwner(state, row, ownerIsOut)) return "OWNER_GONE";
  if (!row.key_sealed || !row.model) return "NO_AI";
  if (row.key_trouble) return row.key_trouble;
  return limitReached(row, usage) ? "LIMIT_REACHED" : "ON";
}

export const limitReached = (row: BotRow, usage: Usage) =>
  usage.month >= row.monthly_limit
    ? "MONTH"
    : usage.day >= row.daily_limit
      ? "DAY"
      : null;

/** Whether the key's trouble is so fresh that asking again is no use. */
export const isInTrouble = (row: BotRow, now: number) =>
  row.key_trouble !== null &&
  now - Date.parse(row.key_trouble_at ?? "") < TRY_AGAIN_MS;

/** Why it doesn't answer, for everyone in the chat. */
export const AWAY: Record<Exclude<Standing, "ON">, string> = {
  PAUSED: "It is paused.",
  OWNER_GONE:
    "Whoever was responsible for it is no longer an administrator. Another administrator has to take it over.",
  NO_AI: "It has no AI yet.",
  KEY_REFUSED: "Its AI can't be reached. An administrator has to look at it.",
  NO_CREDIT: "Its AI can't be reached. An administrator has to look at it.",
  LIMIT_REACHED: "It has reached its limit for now.",
};

export function mayAsk(row: BotRow, userId: string): boolean {
  if (!userId) return false;
  if (row.owner === userId || row.askers === "EVERYONE") return true;
  return row.askers === "PEOPLE" && listIn(row.asker_ids).includes(userId);
}

/**
 * Whether someone may write to a bot directly. "Everyone" are those who may
 * ask it in one of its channels, and nobody who can open none of them.
 */
export function mayWriteTo(
  row: BotRow,
  userId: string,
  state: ServerState,
  channels: readonly BotChannelRow[],
): boolean {
  if (!userId || row.direct_askers === "NOBODY") return false;
  if (row.owner === userId) return true;
  if (row.direct_askers === "PEOPLE") {
    return listIn(row.direct_asker_ids).includes(userId);
  }
  if (row.direct_askers !== "EVERYONE" || !mayAsk(row, userId)) return false;
  const [theirs, its] = [userId, botMember(row.id)].map((id) =>
    visibleChannelIds(state, id),
  );
  return channels.some(
    ({ bot_id, channel_id: id }) =>
      bot_id === row.id && theirs.has(id) && its.has(id),
  );
}

/**
 * Why a bot doesn't answer someone in a group, or null. Whoever runs it has to
 * be in the group too: it reads nothing that they can't.
 */
export function whyNotInGroup(
  row: BotRow,
  askerId: string,
  { participants }: Pick<ConversationState, "participants">,
  listed: BotChannelRow | undefined,
): string | null {
  const isIn = (id: string) => participants.some((one) => one.id === id);
  if (!listed || !isIn(botMember(row.id))) return "It isn't in this group.";
  if (!isIn(row.owner)) {
    return "Whoever is responsible for the bot isn't in this group.";
  }
  if (!isIn(askerId)) return "Whoever asked isn't in this group any more.";
  return mayAsk(row, askerId) ? null : "They may not ask this bot.";
}
