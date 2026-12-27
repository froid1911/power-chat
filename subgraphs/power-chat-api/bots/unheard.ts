/**
 * What a bot says under a message that it was meant to hear and didn't, so
 * that nobody waits for it. Each such note has the id of its message and bot,
 * and is there once.
 */
import { digest } from "./tasks.js";

export const UNHEARD = {
  LATE: "I didn't get to this: the server was stopped, and then it was too late. Ask me again.",
  CHANGED: "I didn't get to this before it was changed. Ask me again.",
  REFUSED: "I didn't get to this in time, and now I may not answer it.",
  UNCLEAR:
    "The server was stopped, and I can't tell whether I heard this. Ask me again if nothing comes of it.",
  UNANSWERED: "The server was stopped before I could answer. Ask me again.",
} as const;

/** `runId` is the question's, whether it ever became one or not. */
export const unheardIdOf = (runId: string) => `bot-${digest("unheard", runId)}`;
