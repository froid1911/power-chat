import type { ChatMessage } from "./api.js";

/**
 * A message as it looks once a user adds or takes back a reaction, so the
 * app can show it before the server confirms. Adding twice or taking back a
 * reaction you never made changes nothing, as on the server. A new emoji goes
 * to the end, or to `place` where it is put back.
 */
export function withReaction(
  message: ChatMessage,
  emoji: string,
  userId: string,
  add: boolean,
  place = message.reactions.length,
): ChatMessage {
  const existing = message.reactions.find((r) => r.emoji === emoji);
  const mine = existing?.userIds.includes(userId) ?? false;
  if (add === mine) return message;
  if (!existing) {
    const reactions = [...message.reactions];
    reactions.splice(place, 0, { emoji, count: 1, userIds: [userId] });
    return { ...message, reactions };
  }
  return {
    ...message,
    reactions: message.reactions
      .map((r) =>
        r.emoji !== emoji
          ? r
          : add
            ? { ...r, count: r.count + 1, userIds: [...r.userIds, userId] }
            : {
                ...r,
                count: r.count - 1,
                userIds: r.userIds.filter((u) => u !== userId),
              },
      )
      .filter((r) => r.count > 0),
  };
}

/**
 * Taps on reactions that show at once, before the server has answered. Two
 * taps on one may be under way, and each be refused: what shows then isn't the
 * opposite of the last tap, but what the server has. Call it for each tap, and
 * what it gives with the answer: that says whether the reaction is there, or
 * null while another answer is still to come.
 */
export function createTaps() {
  const open = new Map<string, { isThere: boolean; count: number }>();
  return (messageId: string, emoji: string, add: boolean) => {
    const key = `${messageId} ${emoji}`;
    const tap = open.get(key) ?? { isThere: !add, count: 0 };
    tap.count++;
    open.set(key, tap);
    return (worked: boolean): boolean | null => {
      if (worked) tap.isThere = add;
      if (--tap.count > 0) return null;
      open.delete(key);
      return tap.isThere;
    };
  };
}
