/**
 * What the app says about bots: who they are in messages, how they are doing,
 * what they cost, and what to begin with when making one.
 */
import type {
  Bot,
  BotAskers,
  BotDirectAskers,
  BotFace,
  BotInput,
  BotKeyProvider,
  BotListening,
  BotModel,
  BotResult,
  BotStanding,
} from "./api.js";
import { isBot } from "./bot-ids.js";
import { AVATAR_COLORS } from "./identity.js";
import { meansAll, meansThem, mentionHandle } from "./mentions.js";
import { mentionsIn } from "./message-text.js";

export { botIdOf, isBot } from "./bot-ids.js";

/** A chat's members without its bots. */
export const peopleAmong = <T extends { id: string }>(
  members: readonly T[],
): T[] => members.filter((member) => !isBot(member.id));

/** At most this many in one chat, as the server has it. */
export const MAX_BOTS = 20;
export const MAX_BOT_NAME = 60;
export const MAX_PURPOSE = 80;
export const MAX_INSTRUCTIONS = 4000;
export const MAX_EXAMPLES = 4;
export const MAX_EXAMPLE = 120;

// ── its AI ────────────────────────────────────────────────────────────────

export const PROVIDERS: Record<
  BotKeyProvider,
  {
    name: string;
    /** Where one makes a key there. */
    keys: string;
    /** How its keys begin, the longest first. */
    begins: string;
  }
> = {
  OPENROUTER: {
    name: "OpenRouter",
    keys: "https://openrouter.ai/settings/keys",
    begins: "sk-or-",
  },
  ANTHROPIC: {
    name: "Anthropic",
    keys: "https://console.anthropic.com/settings/keys",
    begins: "sk-ant-",
  },
  OPENAI: {
    name: "OpenAI",
    keys: "https://platform.openai.com/api-keys",
    begins: "sk-",
  },
  GOOGLE: {
    name: "Google Gemini",
    keys: "https://aistudio.google.com/apikey",
    begins: "AIza",
  },
  XAI: { name: "xAI", keys: "https://console.x.ai", begins: "xai-" },
};

/** As they are offered. */
export const PROVIDER_ORDER: BotKeyProvider[] = [
  "OPENROUTER",
  "OPENAI",
  "ANTHROPIC",
  "GOOGLE",
  "XAI",
];

/** Whose key this looks like, or null. */
export function providerOf(key: string): BotKeyProvider | null {
  const found = Object.entries(PROVIDERS).find(([, { begins }]) =>
    key.trim().startsWith(begins),
  );
  return found ? (found[0] as BotKeyProvider) : null;
}

const DAY_MS = 86_400_000;
/** How long before a key ends the page begins to say so. */
const WARN_DAYS = 7;

/** What to know about a key's end; null without one. */
export function keyEnd(
  expiresAt: string | null,
  now = Date.now(),
): { text: string; soon: boolean } | null {
  if (!expiresAt) return null;
  const left = Date.parse(expiresAt) - now;
  if (Number.isNaN(left)) return null;
  const days = Math.round(left / DAY_MS);
  if (left <= 0) return { text: "It has ended. Replace it.", soon: true };
  if (days > WARN_DAYS)
    return { text: `Ends on ${longDay(expiresAt)}`, soon: false };
  const when =
    days === 0 ? "within a day" : days === 1 ? "in 1 day" : `in ${days} days`;
  return { text: `Ends ${when}. Replace it before then.`, soon: true };
}

const dayFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
});
const yearFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
});
/** "26 December", and with its year when that isn't this one. */
export function longDay(iso: string, now = new Date()): string {
  const date = new Date(iso);
  return (
    date.getFullYear() === now.getFullYear() ? dayFormat : yearFormat
  ).format(date);
}

/** Who gets to read what it reads, as well as it can be told. */
export function goesTo(
  bot: Pick<Bot, "ai" | "ownerName">,
  face: Pick<BotFace, "textsGoTo"> | undefined,
): string {
  if (face?.textsGoTo) return face.textsGoTo;
  if (!bot.ai) return "the company whose AI it uses";
  const { provider } = bot.ai;
  if (provider === "CHATGPT")
    return `OpenAI, through the ChatGPT plan of ${bot.ownerName}`;
  if (provider === "LOCAL")
    return `a model on the computer of ${bot.ownerName}`;
  return provider === "OPENROUTER"
    ? "OpenRouter and the company behind its model"
    : PROVIDERS[provider].name;
}

// ── money ─────────────────────────────────────────────────────────────────

const cents = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const whole = new Intl.NumberFormat("en-US");

/** "$3.20", "$20", "$0.004": as exact as such a sum needs. */
export function usd(sum: number): string {
  if (sum <= 0) return "$0";
  if (sum < 0.001) return "less than $0.001";
  if (sum < 0.01) return `$${Number(sum.toPrecision(1))}`;
  return `$${Number.isInteger(sum) ? whole.format(sum) : cents.format(sum)}`;
}

/** 333 as 330: more would be more than anyone knows. */
const about = (n: number) => {
  const step = 10 ** Math.max(0, Math.floor(Math.log10(n)) - 1);
  return whole.format(Math.max(1, Math.round(n / step) * step));
};

/** What an answer costs, turned around: "about 330 answers for a dollar". */
export function priceInWords({
  free,
  perAnswerUsd,
}: Pick<BotModel, "free" | "perAnswerUsd">): string {
  if (free || perAnswerUsd === 0) return "Free";
  if (perAnswerUsd === null) return "Price not known";
  // From here on it would be "about 1 answers".
  if (perAnswerUsd > 2 / 3) return `about ${usd(perAnswerUsd)} for an answer`;
  return `about ${about(1 / perAnswerUsd)} answers for a dollar`;
}

/** Whether a bot that wants nothing kept can't have this model. */
export const isRuledOut = (
  { keepsNothing }: Pick<BotModel, "keepsNothing">,
  isStrict: boolean,
): boolean => isStrict && keepsNothing === false;

export function readsInWords({
  readsPictures,
  readsPdfs,
}: Pick<BotModel, "readsPictures" | "readsPdfs">): string {
  if (readsPictures && readsPdfs) return "Reads text, pictures and PDFs";
  if (readsPictures) return "Reads text and pictures";
  if (readsPdfs) return "Reads text and PDFs";
  return "Reads text only";
}

/** What to know of a model that knows only what stands around a question. */
export const looksNothingUp = ({ usesTools }: Pick<BotModel, "usesTools">) =>
  usesTools === false ? "Can't look anything up, so it knows little" : null;

/** What the three suggestions are for. */
export const SUGGESTED = { CHEAP: "Cheap", GOOD: "Good", BEST: "Best" };
const RANK = { CHEAP: 0, GOOD: 1, BEST: 2 };

/** At most one of each kind: cheap, good, best. */
export function suggestionsAmong(models: readonly BotModel[]): BotModel[] {
  return (Object.keys(RANK) as Array<keyof typeof RANK>).flatMap(
    (kind) => models.find((model) => model.suggested === kind) ?? [],
  );
}

export type ModelFilter = {
  query: string;
  pictures: boolean;
  free: boolean;
  company: string;
};

/** Every word has to be found, in whichever order. */
export function filterModels(
  models: readonly BotModel[],
  { query, pictures, free, company }: ModelFilter,
): BotModel[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return models.filter((model) => {
    if (pictures && !model.readsPictures) return false;
    if (free && !model.free) return false;
    if (company && model.company !== company) return false;
    if (words.length === 0) return true;
    const text = `${model.name} ${model.company} ${model.id}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

export const companiesOf = (models: readonly BotModel[]): string[] =>
  [...new Set(models.map((model) => model.company))].sort((a, b) =>
    a.localeCompare(b),
  );

// ── how it is doing ───────────────────────────────────────────────────────

type Doing = { text: string; look: "good" | "still" | "bad" };
export const STANDINGS: Record<BotStanding, Doing> = {
  ON: { text: "Working", look: "good" },
  NO_AI: { text: "Not ready: it has no AI yet", look: "still" },
  PAUSED: { text: "Paused", look: "still" },
  OWNER_GONE: {
    text: "Stopped: whoever runs it is no longer an administrator",
    look: "bad",
  },
  KEY_REFUSED: { text: "Stopped: its key is refused", look: "bad" },
  NO_CREDIT: { text: "Stopped: no credit left at its AI", look: "bad" },
  LIMIT_REACHED: { text: "Waits: its money limit is reached", look: "bad" },
  COMPUTER_OFF: { text: "Waits: its computer is off", look: "bad" },
};

/** What keeps the computer behind a bot from answering, if anything. */
export type ComputerTrouble = "OFF" | "USED_UP" | "NOT_READY";
export function computerTrouble({
  standing,
  ai,
}: Pick<Bot, "standing" | "ai">): ComputerTrouble | null {
  const computer = ai?.computer;
  // These hold whatever the computer does.
  if (
    !computer ||
    ["PAUSED", "OWNER_GONE", "NO_AI", "LIMIT_REACHED"].includes(standing)
  )
    return null;
  if (!computer.isOn || standing === "COMPUTER_OFF") return "OFF";
  if (standing === "NO_CREDIT") return "USED_UP";
  return computer.ready === false || standing === "KEY_REFUSED"
    ? "NOT_READY"
    : null;
}

/** How it is doing, in a line. */
export function doingOf(bot: Pick<Bot, "standing" | "ai">): Doing {
  const name = bot.ai?.computer?.name;
  switch (computerTrouble(bot)) {
    case "OFF":
      return { text: `Waits: ${name} is off`, look: "bad" };
    case "USED_UP":
      return { text: "Waits: the ChatGPT plan is used up", look: "bad" };
    case "NOT_READY":
      return { text: `Stopped: its AI on ${name} isn't ready`, look: "bad" };
    default:
      // A newer server may have a reason that isn't known here.
      return (
        (STANDINGS as Partial<typeof STANDINGS>)[bot.standing] ?? {
          text: "It can't answer now",
          look: "bad",
        }
      );
  }
}

/** The step of the setting up that it still needs, or null. */
export function openStep(bot: Bot): 2 | 3 | null {
  if (!bot.ai || !bot.model) return 2;
  return bot.channels.length === 0 ? 3 : null;
}

const RESULTS: Record<BotResult, string> = {
  WAITING: "Waits",
  RUNNING: "Is at work",
  ANSWERED: "Answered",
  REACTED: "Reacted",
  SILENT: "Said nothing",
  STOPPED: "Stopped",
  FAILED: "Failed",
  REFUSED: "Refused",
};
export const resultText = (result: BotResult): string => RESULTS[result];
/** As the filter offers them. */
export const RESULT_ORDER: BotResult[] = [
  "ANSWERED",
  "REACTED",
  "SILENT",
  "STOPPED",
  "FAILED",
  "REFUSED",
];
/** Whether someone should look into it. */
export const wentWrong = (result: BotResult): boolean =>
  result === "FAILED" || result === "REFUSED";

export const LISTENING: Record<BotListening, string> = {
  MENTIONED: "Answers when mentioned",
  READS: "Only reads",
};
export const ASKERS: Record<BotAskers, string> = {
  EVERYONE: "Everyone in its channels",
  PEOPLE: "Only people I choose",
  OWNER: "Only whoever runs it",
};
/** Who may write to it directly: asked apart, because nobody else sees that. */
export const DIRECT_ASKERS: Record<BotDirectAskers, string> = {
  NOBODY: "Nobody",
  OWNER: ASKERS.OWNER,
  PEOPLE: ASKERS.PEOPLE,
  EVERYONE: ASKERS.EVERYONE,
};

// ── making one ────────────────────────────────────────────────────────────

/** A bot as it begins, which is what the server has for one, too. */
export const NEW_BOT: BotInput = {
  name: "",
  color: AVATAR_COLORS[1],
  picture: null,
  purpose: "",
  instructions: "",
  examples: [],
  model: null,
  strictPrivacy: true,
  makesPictures: true,
  askers: "EVERYONE",
  askerIds: [],
  directAskers: "OWNER",
  directAskerIds: [],
  monthlyLimitUsd: 20,
  dailyLimitUsd: 5,
  questionsPerPerson: 20,
  taskLimitUsd: 1,
  taskMinutes: 30,
};

/** What is set for a bot now, with some of it changed. */
export function inputOf(bot: BotInput, changes: Partial<BotInput>): BotInput {
  const input = Object.fromEntries(
    (Object.keys(NEW_BOT) as Array<keyof BotInput>).map((key) => [
      key,
      bot[key],
    ]),
  ) as BotInput;
  return { ...input, ...changes };
}

export type About = Pick<
  BotInput,
  "name" | "color" | "picture" | "purpose" | "instructions" | "examples"
>;

/** Three ways to begin. Everything they fill in can be changed. */
export const STARTS: Array<{
  id: "answers" | "notes" | "empty";
  label: string;
  hint: string;
  fills: Pick<About, "purpose" | "instructions" | "examples">;
}> = [
  {
    id: "answers",
    label: "Answers questions",
    hint: "From what was written in its channels",
    fills: {
      purpose: "Answers questions about what we wrote",
      instructions:
        "Answer from the messages and files of your channels. Say who wrote it and when, and link the message. Keep it short: two or three sentences, or a list. If you find nothing, say so and don't guess. If people decided differently later, the later one counts.",
      examples: [
        "What did we decide last week?",
        "Who knows something about this topic?",
        "Where is the newest version of the file?",
      ],
    },
  },
  {
    id: "notes",
    label: "Takes notes when asked",
    hint: "Sums up a conversation in a few lines",
    fills: {
      purpose: "Sums up conversations when asked",
      instructions:
        "When someone asks for notes, read the conversation they mean, and today's if they don't say. Write three short parts: what was decided, what is still open, and who does what until when. Use names. Leave out small talk, and don't add anything that nobody said. For more than a screen, make a Markdown file.",
      examples: [
        "Sum up today",
        "What is still open in this channel?",
        "Who has promised to do what?",
      ],
    },
  },
  {
    id: "empty",
    label: "Empty",
    hint: "You write everything yourself",
    fills: { purpose: "", instructions: "", examples: [] },
  },
];

/** The same text, but for blanks at its ends and empty examples. */
export const tidy = (about: About): About => ({
  ...about,
  name: about.name.trim(),
  purpose: about.purpose.trim(),
  instructions: about.instructions.trim(),
  examples: about.examples.map((e) => e.trim()).filter(Boolean),
});

/** Whether anything in it would be lost. */
export const sameAbout = (a: About, b: About): boolean => {
  const [one, two] = [tidy(a), tidy(b)];
  return (
    one.name === two.name &&
    one.color === two.color &&
    one.picture === two.picture &&
    one.purpose === two.purpose &&
    one.instructions === two.instructions &&
    one.examples.join("\n") === two.examples.join("\n")
  );
};

/** What was typed since `sent` went to the server, which a save must leave. */
export const typedSince = <T extends object>(now: T, sent: T): T =>
  Object.fromEntries(
    Object.entries(now).filter(([what, v]) => v !== sent[what as keyof T]),
  ) as T;

/** Reads a sum as people type it, "$5" or "4,50"; null for anything else. */
export function sumIn(typed: string): number | null {
  const text = typed
    .trim()
    .replace(/^\$\s*/, "")
    .replace(",", ".");
  return /^\d+(?:\.\d{1,2})?$/.test(text) ? Number(text) : null;
}
export function moneyProblem(typed: string): string | null {
  const sum = sumIn(typed);
  return sum !== null && sum >= 0.1 && sum <= 1000
    ? null
    : "A sum from $0.10 to $1000.";
}
export function questionsProblem(typed: string): string | null {
  const count = /^\s*\d+\s*$/.test(typed) ? Number(typed) : 0;
  return count >= 1 && count <= 500 ? null : "A number from 1 to 500.";
}

/** What one longer task may cost and take, as the server has it. */
export function taskMoneyProblem(typed: string): string | null {
  const sum = sumIn(typed);
  return sum !== null && sum >= 0.1 && sum <= 50
    ? null
    : "A sum from $0.10 to $50.";
}
export function taskMinutesProblem(typed: string): string | null {
  const minutes = /^\s*\d+\s*$/.test(typed) ? Number(typed) : 0;
  return minutes >= 5 && minutes <= 120 ? null : "A number from 5 to 120.";
}

// ── asking it ─────────────────────────────────────────────────────────────

/** Someone else a mention could mean. */
type Other = { id: string; name: string };

/**
 * The bots that a text speaks to by name, among a chat's members. As on the
 * server, the beginning of a name counts only while it is nobody else's.
 */
export function botsMentioned(text: string, members: readonly Other[]) {
  const handles = mentionsIn(text).filter((handle) => !meansAll(handle));
  if (handles.length === 0) return [];
  const keyOf = (name: string) => mentionHandle(name).toLowerCase();
  return members.filter(({ id, name }) => {
    if (!isBot(id)) return false;
    const others = members.filter((m) => m.id !== id).map((m) => m.name);
    return handles.some((handle) => {
      const said = handle.toLowerCase();
      return (
        meansThem(handle, { name, others }) &&
        (said === keyOf(name) ||
          !others.some((other) => keyOf(other).startsWith(said)))
      );
    });
  });
}

export type Obstacle = {
  why: "ELSEWHERE" | "QUIET" | "NOT_YOU" | "AWAY";
  text: string;
};

/** Why a bot won't answer in a place, for whoever is writing to it there. */
export function obstacleOf(
  face: BotFace,
  /** The channel's or the group's; null in a direct conversation. */
  channelId: string | null,
  isGroup = false,
): Obstacle | null {
  const { name } = face;
  if (!channelId && !face.directMessages)
    return {
      why: "NOT_YOU",
      text: `${name} takes no direct messages from you.`,
    };
  if (channelId && !face.mayAsk)
    return { why: "NOT_YOU", text: worksOnlyFor(face) };
  if (channelId && !face.channelIds.includes(channelId))
    return {
      why: "ELSEWHERE",
      text: `${name} isn't in this ${isGroup ? "group" : "channel"}.`,
    };
  if (!face.awake)
    return {
      why: "AWAY",
      text: [`${name} can't answer now.`, face.awayWhy]
        .filter(Boolean)
        .join(" "),
    };
  if (channelId && face.quietChannelIds.includes(channelId))
    return {
      why: "QUIET",
      text: isGroup
        ? `${name} can't answer here: whoever runs it isn't in this group.`
        : `${name} is quiet in this channel.`,
    };
  return null;
}

/** The server tells members only that they aren't among them, not who is. */
export const worksOnlyFor = ({
  name,
  ownerName,
}: Pick<BotFace, "name" | "ownerName">): string =>
  `${name} works only for ${ownerName} and people they chose.`;
