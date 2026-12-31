/**
 * What a bot says under a message that it was meant to hear and didn't, so
 * that nobody waits for it. Each such note has the id of its message and bot,
 * and is there once.
 */
import { digest } from "./tasks.js";

export const UNHEARD = {
  LATE: "I didn't get to this: I was off for a while, and then it was too late. Ask me again.",
  CHANGED: "I didn't get to this before it was changed. Ask me again.",
  REFUSED: "I didn't get to this in time, and now I may not answer it.",
  UNCLEAR:
    "I was off for a moment, and I can't tell whether I heard this. Ask me again if nothing comes of it.",
  UNANSWERED: "I was interrupted before I could answer. Ask me again.",
} as const;

/** `runId` is the question's, whether it ever became one or not. */
export const unheardIdOf = (runId: string) => `bot-${digest("unheard", runId)}`;
