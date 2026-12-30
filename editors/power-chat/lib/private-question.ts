/**
 * "Ask me privately": a bot that can't use an app in a channel, because not
 * everybody there can open it, may answer the same question directly. The
 * question goes into the box of that conversation, and waits to be sent.
 */
import { createContext } from "react";
import { meansAll, meansThem, mentionHandle } from "./mentions.js";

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

/** The beginning of the bot's name that a text starts with, if it means the bot. */
function shortHandle(text: string, name: string, others: readonly string[]) {
  const said = /^@([\p{L}\p{N}_.-]*[\p{L}\p{N}_-])/u.exec(text)?.[1];
  if (!said || meansAll(said) || !meansThem(said, { name, others })) return;
  const start = said.toLowerCase();
  // The server has the bot answer only while it is the beginning of no other name.
  const isShared = others.some((other) =>
    mentionHandle(other).toLowerCase().startsWith(start),
  );
  return isShared ? undefined : `@${said}`;
}

/** The words without the bot's name in front, which is who hears them now. */
export function withoutMention(
  words: string,
  botName: string,
  /** What the others here are called. */
  others: readonly string[] = [],
): string {
  const text = words.trim();
  const handle =
    shortHandle(text, botName, others) ??
    `@${mentionHandle(botName).replace(/\.+$/, "")}`;
  if (!text.toLowerCase().startsWith(handle.toLowerCase())) return text;
  const rest = text.slice(handle.length);
  // Not @Adam for a bot named Ada.
  if (/^[\p{L}\p{N}_.-]*[\p{L}\p{N}_-]/u.test(rest)) return text;
  return rest.replace(/^[\s,:;.!-]+/, "") || text;
}
