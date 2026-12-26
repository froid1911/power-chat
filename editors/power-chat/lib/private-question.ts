/**
 * "Ask me privately": a bot that can't use an app in a channel, because not
 * everybody there can open it, may answer the same question directly. The
 * question goes into the box of that conversation, and waits to be sent.
 */
import { createContext } from "react";
import { mentionHandle } from "./mentions.js";

/** Takes a question to a bot; null where one can't write to it directly. */
export const AskAlone = createContext<
  | ((
      botId: string,
      questionId: string,
      /** What is known of it here, perhaps cut short. */
      words: string,
    ) => Promise<void>)
  | null
>(null);

/** The question that a message answers, for whoever wrote it. */
export const MyQuestion = createContext<{
  id: string;
  botId: string;
  words: string;
} | null>(null);

/** The words without the bot's name in front, which is who hears them now. */
export function withoutMention(words: string, botName: string): string {
  const handle = `@${mentionHandle(botName)}`;
  const text = words.trim();
  if (!text.toLowerCase().startsWith(handle.toLowerCase())) return text;
  const rest = text.slice(handle.length);
  // Not @Adam for a bot named Ada.
  if (/^[\p{L}\p{N}_.-]*[\p{L}\p{N}_-]/u.test(rest)) return text;
  return rest.replace(/^[\s,:;.!-]+/, "") || text;
}
