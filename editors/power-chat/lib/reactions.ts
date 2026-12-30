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
