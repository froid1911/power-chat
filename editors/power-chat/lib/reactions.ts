import type { ChatMessage } from "./api.js";

/**
 * A message as it looks once a user adds or takes back a reaction, so the
 * app can show it before the server confirms. Adding twice or taking back a
 * reaction you never made changes nothing, as on the server.
 */
export function withReaction(
  message: ChatMessage,
  emoji: string,
  userId: string,
  add: boolean,
): ChatMessage {
  const existing = message.reactions.find((r) => r.emoji === emoji);
  const mine = existing?.userIds.includes(userId) ?? false;
  if (add === mine) return message;
  if (!existing) {
    return {
      ...message,
      reactions: [...message.reactions, { emoji, count: 1, userIds: [userId] }],
    };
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
