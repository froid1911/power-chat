/**
 * What calls a bot. One that an AI answers for is called by its name, one that
 * a service answers for by its word, and both begin with an @: a word that is
 * somebody's name already would reach the wrong one.
 */
import { nameKey } from "../../../document-models/chat-server/v2/names.js";
import { isBot } from "./bot-ids.js";
import { MAX_BOT_NAME } from "./bots.js";
import { mentionHandle, meansAll, meansThem } from "./mentions.js";
import { nameProblem } from "./names.js";
import type { ServerState } from "./server.js";

export const MAX_WORD = 24;
const MIN_WORD = 2;

/** What calls a service, as its settings have it. */
export type Called = { word: string; name: string };
type Names = Pick<ServerState, "members" | "roles">;

/** What of something typed can stand behind the @. */
export const wordOf = (typed: string): string =>
  typed
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "")
    .slice(0, MAX_WORD);

/** Why a service can't have a word, or null. The server reads it the same way. */
export function wordProblem(
  word: string,
  { members, roles }: Names,
  others: readonly Called[],
): string | null {
  if (word.length < MIN_WORD)
    return `Use at least ${MIN_WORD} letters or digits.`;
  if (meansAll(word)) return `@${word} is for calling people.`;
  const key = nameKey(word);
  const member = members.find(
    ({ name }) => nameKey(name) === key || meansThem(word, { name }),
  );
  if (member)
    return `@${word} already means ${isBot(member.id) ? `the bot ${member.name}` : member.name} here.`;
  const taken =
    roles.find(
      ({ name }) =>
        nameKey(name) === key || mentionHandle(name).toLowerCase() === word,
    ) ?? others.find((other) => other.word === word);
  return taken ? `@${word} already means ${taken.name} here.` : null;
}

/** A word like this one that is free: "@fleet-bot", "@fleet-2". */
export function freeWord(
  word: string,
  state: Names,
  others: readonly Called[],
): string | null {
  if (word.length < MIN_WORD) return null;
  const endings = ["-bot", "-2", "-3", "-4", "-5"];
  return (
    endings
      .map((end) => word.slice(0, MAX_WORD - end.length) + end)
      .find((other) => !wordProblem(other, state, others)) ?? null
  );
}

/** The service that hears what is written to a bot of this name. */
export const takenBy = (
  name: string,
  services: readonly Called[],
): Called | undefined =>
  name.trim()
    ? services.find(({ word }) => meansThem(word, { name: name.trim() }))
    : undefined;

/** A name like this one that no service hears, and nobody here has. */
export function freeName(
  name: string,
  { members }: Pick<ServerState, "members">,
  services: readonly Called[],
): string | null {
  return (
    ["AI", "Bot", "Ask"]
      .map((before) =>
        // By characters, as the server counts: no emoji is cut in half.
        Array.from(`${before} ${name.trim()}`)
          .slice(0, MAX_BOT_NAME)
          .join("")
          .trim(),
      )
      .find(
        (other) =>
          !takenBy(other, services) && !nameProblem(members, null, other),
      ) ?? null
  );
}
