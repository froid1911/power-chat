/** Checks what an administrator sets for a bot, and says what is wrong. */
import { GraphQLError } from "graphql";
import { checkedColor, checkedName, checkedPicture } from "../webhook-input.js";
import type { ServerState } from "../permissions.js";
import { isBotMember } from "./author.js";
import type { Askers, DirectAskers } from "./kinds.js";
import { type BotRow, inMicro } from "./store.js";

export type BotInput = {
  name: string;
  color?: string | null;
  picture?: string | null;
  purpose: string;
  instructions: string;
  examples: readonly string[];
  model?: string | null;
  strictPrivacy: boolean;
  makesPictures: boolean;
  askers: Askers;
  askerIds: readonly string[];
  directAskers: DirectAskers;
  directAskerIds: readonly string[];
  monthlyLimitUsd: number;
  dailyLimitUsd: number;
  questionsPerPerson: number;
  /** An older app doesn't know of these: they stay as they are. */
  taskLimitUsd?: number | null;
  taskMinutes?: number | null;
};

const MAX_PURPOSE = 80;
const MAX_INSTRUCTIONS = 4000;
const MAX_EXAMPLES = 4;
const MAX_EXAMPLE = 120;
const MAX_ASKERS = 500;

export const refused = (message: string, code: string) =>
  new GraphQLError(message, { extensions: { code } });

/** One line without anything that nobody sees. */
export const line = (text: string) => text.replace(/[\p{C}\s]+/gu, " ").trim();

function money(dollars: number, what: string): number {
  if (!Number.isFinite(dollars) || dollars < 0.1 || dollars > 1000) {
    throw refused(
      `The limit for a ${what} has to be between $0.10 and $1,000.`,
      "INVALID_LIMIT",
    );
  }
  return inMicro(dollars);
}

/** The settings as they are stored, all but the model. `before` is the bot's id as it was. */
export function checkedBot(
  input: BotInput,
  { members }: Pick<ServerState, "members">,
  /** The names members had before, by whose they were. */
  former: ReadonlyMap<string, readonly string[]>,
  memberId: string | null,
) {
  const others = members.filter(({ id }) => id !== memberId);
  const formerNames = [...former]
    .filter(([id]) => id !== memberId)
    .flatMap(([, names]) => names);
  const own = members.find(({ id }) => id === memberId)?.name;
  const name = checkedName(input.name, others, formerNames, "bot", own);
  const purpose = line(input.purpose);
  if (purpose.length > MAX_PURPOSE) {
    throw refused(
      `Say in at most ${MAX_PURPOSE} characters what the bot is for.`,
      "INVALID_PURPOSE",
    );
  }
  const instructions = input.instructions.trim();
  if (instructions.length > MAX_INSTRUCTIONS) {
    throw refused(
      `The instructions may have ${MAX_INSTRUCTIONS.toLocaleString("en")} characters.`,
      "INVALID_INSTRUCTIONS",
    );
  }
  const examples = input.examples.map(line).filter(Boolean);
  if (
    examples.length > MAX_EXAMPLES ||
    examples.some((example) => example.length > MAX_EXAMPLE)
  ) {
    throw refused(
      `A bot has at most ${MAX_EXAMPLES} examples of ${MAX_EXAMPLE} characters.`,
      "INVALID_EXAMPLES",
    );
  }
  const { questionsPerPerson, taskLimitUsd, taskMinutes } = input;
  if (
    typeof taskLimitUsd === "number" &&
    !(taskLimitUsd >= 0.1 && taskLimitUsd <= 50)
  ) {
    throw refused(
      "The limit for a task has to be between $0.10 and $50.",
      "INVALID_LIMIT",
    );
  }
  if (
    typeof taskMinutes === "number" &&
    !(Number.isInteger(taskMinutes) && taskMinutes >= 5 && taskMinutes <= 120)
  ) {
    throw refused(
      "A task may work between 5 and 120 minutes.",
      "INVALID_LIMIT",
    );
  }
  if (
    !Number.isInteger(questionsPerPerson) ||
    questionsPerPerson < 1 ||
    questionsPerPerson > 500
  ) {
    throw refused(
      "One person can ask between 1 and 500 questions a day.",
      "INVALID_LIMIT",
    );
  }
  // Who left meanwhile doesn't keep the rest from being saved.
  const people = (ids: readonly string[]) => {
    const there = [...new Set(ids)].filter(
      (id) => !isBotMember(id) && members.some((member) => member.id === id),
    );
    if (there.length > MAX_ASKERS) {
      throw refused(`Choose at most ${MAX_ASKERS} people.`, "TOO_MANY_PEOPLE");
    }
    return JSON.stringify(there);
  };
  return {
    name,
    color: checkedColor(input.color),
    picture: checkedPicture(input.picture),
    purpose,
    instructions,
    examples: JSON.stringify(examples),
    strict_privacy: input.strictPrivacy,
    makes_pictures: input.makesPictures,
    askers: input.askers,
    asker_ids: people(input.askers === "PEOPLE" ? input.askerIds : []),
    direct_askers: input.directAskers,
    direct_asker_ids: people(
      input.directAskers === "PEOPLE" ? input.directAskerIds : [],
    ),
    monthly_limit: money(input.monthlyLimitUsd, "month"),
    daily_limit: money(input.dailyLimitUsd, "day"),
    questions_per_person: questionsPerPerson,
    ...(typeof taskLimitUsd === "number"
      ? { task_limit: inMicro(taskLimitUsd) }
      : {}),
    ...(typeof taskMinutes === "number" ? { task_minutes: taskMinutes } : {}),
  } satisfies Partial<BotRow>;
}

/** A list of texts that was stored as JSON. */
export function listIn(json: string): string[] {
  try {
    const list: unknown = JSON.parse(json);
    return Array.isArray(list)
      ? list.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

export type Said = { mine: boolean; text: string };

/** What was said in a trial so far: the last of it, if it is long. */
export function trialSoFar(json: string | null): Said[] {
  if (!json) return [];
  let list: unknown;
  try {
    list = JSON.parse(json);
  } catch {
    list = null;
  }
  if (!Array.isArray(list)) {
    throw refused("`before` must be a list of { mine, text }.", "INVALID");
  }
  return list.slice(-20).flatMap((item: unknown): Said[] => {
    const { mine, text } = (item ?? {}) as { mine?: unknown; text?: unknown };
    return typeof text === "string" && text.trim()
      ? [{ mine: mine === true, text: text.slice(0, 4000) }]
      : [];
  });
}
