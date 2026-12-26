/** Why a bot on somebody's computer couldn't answer, in plain words. */
import type { BotProvider, FailReason } from "../bot-ai/types.js";

export type Where = {
  provider: BotProvider;
  /** Whose computer it is. */
  owner: string;
  computer: string;
};

const count = (number: number, what: string) =>
  `in about ${number === 1 ? `one ${what}` : `${number} ${what}s`}`;

/** "in about 3 hours": nobody here knows what time it is where they live. */
export function untilThen(at: string, now: number): string {
  const minutes = Math.max(1, Math.ceil((Date.parse(at) - now) / 60_000));
  if (minutes < 60) return count(minutes, "minute");
  const hours = Math.round(minutes / 60);
  return hours < 36
    ? count(hours, "hour")
    : count(Math.round(hours / 24), "day");
}

export const isOff = ({ owner, computer }: Omit<Where, "provider">) =>
  `${owner}'s computer “${computer}” is off.`;

/**
 * For the bot's administrators, and as the bot says it to everyone. Null for
 * what is no matter of the computer.
 */
export function wordsFor(
  reason: FailReason,
  where: Where,
  retryAt: string | null,
  now: number,
): { message: string; told: string } | null {
  const { owner, computer, provider } = where;
  const isPlan = provider === "CHATGPT";
  const itsPlace = `${owner}'s computer “${computer}”`;
  switch (reason) {
    case "COMPUTER_OFF":
      return {
        message: isOff(where),
        told: `I think on ${owner}'s computer, and it is off right now. Ask me again when it is on.`,
      };
    case "PLAN_USED_UP": {
      const again = retryAt
        ? ` It goes on ${untilThen(retryAt, now)}.`
        : " Ask me again later.";
      const plan = `${owner}'s ChatGPT plan has reached its limit.`;
      return {
        message: retryAt ? plan + again : plan,
        told: plan + again,
      };
    }
    case "SIGNED_OUT":
      return {
        message: `The sign-in to ChatGPT on ${itsPlace} has ended. ${owner} has to sign in there again.`,
        told: `The sign-in to ChatGPT that I use has ended. ${owner} has to sign in again on their computer.`,
      };
    case "MODEL_GONE":
      return {
        message: isPlan
          ? "ChatGPT doesn't offer this model any more. Choose another one."
          : `This model isn't on ${itsPlace} any more. Choose another one.`,
        told: `The model that I use isn't there any more. ${owner} has to choose another one in my settings.`,
      };
    case "UNREACHABLE":
      return isPlan
        ? {
            message: `${itsPlace} can't reach ChatGPT.`,
            told: `${owner}'s computer can't reach ChatGPT right now. Ask me again in a few minutes.`,
          }
        : {
            message: `The program with the model on ${itsPlace} doesn't answer. It has to be started there.`,
            told: `The program with my model on ${owner}'s computer doesn't answer. ${owner} has to start it.`,
          };
    default:
      return null;
  }
}
