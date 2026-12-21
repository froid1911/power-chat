import { describe, expect, it } from "vitest";
import type { ChatMessage } from "./api.js";
import { withReaction } from "./reactions.js";

const message = {
  id: "m1",
  reactions: [{ emoji: "🔥", count: 2, userIds: ["ana", "ben"] }],
} as unknown as ChatMessage;

describe("withReaction", () => {
  it("adds a new emoji after the others", () => {
    expect(withReaction(message, "🚀", "me", true).reactions).toEqual([
      { emoji: "🔥", count: 2, userIds: ["ana", "ben"] },
      { emoji: "🚀", count: 1, userIds: ["me"] },
    ]);
  });

  it("joins an existing reaction and leaves it again", () => {
    const added = withReaction(message, "🔥", "me", true);
    expect(added.reactions[0]).toEqual({
      emoji: "🔥",
      count: 3,
      userIds: ["ana", "ben", "me"],
    });
    expect(withReaction(added, "🔥", "me", false)).toEqual(message);
  });

  it("drops a reaction nobody holds any more", () => {
    const solo = withReaction(message, "🚀", "me", true);
    expect(withReaction(solo, "🚀", "me", false).reactions).toHaveLength(1);
  });

  it("ignores adding twice and taking back what you never added", () => {
    expect(withReaction(message, "🔥", "ana", true)).toBe(message);
    expect(withReaction(message, "🔥", "me", false)).toBe(message);
    expect(withReaction(message, "👀", "me", false)).toBe(message);
  });
});
