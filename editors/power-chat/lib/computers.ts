/**
 * Somebody's own computer behind a bot: linking it, and what the app says
 * about it.
 */
import type { Computer, ComputerAiKind, ComputerOffer } from "./api.js";

/** The one file that is fetched, and stays where it was fetched to. */
const PROGRAM = "power-chat-computer.mjs";
/** Starts it again, in the folder it is in. */
export const START = `node ${PROGRAM}`;
/** Chooses an AI on the computer, or signs in anew. */
export const CHOOSE_AI = `${START} ai`;

export const NODE_PAGE = "https://nodejs.org/en/download";
export const PLAN_PAGE = "https://chatgpt.com/settings/usage";

// ── the command ───────────────────────────────────────────────────────────

export type Shell = "UNIX" | "WINDOWS";
export const SHELLS: Record<Shell, string> = {
  UNIX: "Linux and Mac",
  WINDOWS: "Windows",
};

/** Which one this browser's computer has, as well as it can be told. */
export const shellOf = (userAgent: string): Shell =>
  /windows/i.test(userAgent) ? "WINDOWS" : "UNIX";
/** Nothing can be linked on a phone. */
export const isPhone = (userAgent: string): boolean =>
  /android|iphone|ipad|mobile/i.test(userAgent);

/** Fetches the program and links the computer. `base` is the Switchboard's. */
export function linkLine(shell: Shell, base: string, code: string): string {
  // It is pasted into a terminal: nothing but a code and an address may be.
  if (!/^[A-Z\d-]{4,20}$/i.test(code) || /['\s]/.test(base))
    throw new Error("The server gave a code that can't be used. Try again.");
  const fetched = `-fsSL '${base}/computer' -o ${PROGRAM}`;
  const linked = `${START} link '${base}' ${code}`;
  return shell === "WINDOWS"
    ? `curl.exe ${fetched}; ${linked}`
    : `curl ${fetched} && ${linked}`;
}

const CODE_MS = 10 * 60_000;
/** When a code is over by this device's clock, which may be off by hours. */
export function endOf(until: string, now = Date.now()): number {
  const left = Date.parse(until) - now;
  return now + (left > 0 && left <= CODE_MS ? left : CODE_MS);
}
/** "9 more minutes"; empty once it is over. */
export function leftOf(endsAt: number, now = Date.now()): string {
  const minutes = Math.ceil((endsAt - now) / 60_000);
  if (minutes <= 0) return "";
  return minutes === 1 ? "1 more minute" : `${minutes} more minutes`;
}

// ── a computer ────────────────────────────────────────────────────────────

const SYSTEMS: Record<string, string> = {
  linux: "Linux",
  darwin: "Mac",
  macos: "Mac",
  win32: "Windows",
  windows: "Windows",
};
/** "liberuum-laptop, Linux" */
export const computerName = ({
  name,
  system,
}: Pick<Computer, "name" | "system">): string =>
  [name, SYSTEMS[system.toLowerCase()] ?? system].filter(Boolean).join(", ");

/** What it lends, with what someone came for at the top. */
export const offersFor = (
  { offers }: Pick<Computer, "offers">,
  kind: ComputerAiKind | null,
): ComputerOffer[] =>
  [...offers].sort((a, b) => Number(b.kind === kind) - Number(a.kind === kind));

/** The other bots that think through it. */
export const otherBots = (
  { bots }: Pick<Computer, "bots">,
  name: string,
): string[] => bots.filter((bot) => bot !== name);
