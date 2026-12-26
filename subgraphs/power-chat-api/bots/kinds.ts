/** The words that settings, tables and the API share about bots. */
import type { BotProvider } from "../bot-ai/types.js";

export const PROVIDERS = [
  "OPENROUTER",
  "OPENAI",
  "ANTHROPIC",
  "GOOGLE",
  "XAI",
] as const satisfies readonly BotProvider[];

/** What it does in a channel: answers who speaks to it, or only reads. */
export const LISTENING = ["MENTIONED", "READS"] as const;
export type Listening = (typeof LISTENING)[number];

export const ASKERS = ["EVERYONE", "PEOPLE", "OWNER"] as const;
export type Askers = (typeof ASKERS)[number];

/** Who may write to it directly, which is set apart from who may ask it in a channel. */
export const DIRECT_ASKERS = ["NOBODY", "OWNER", "PEOPLE", "EVERYONE"] as const;
export type DirectAskers = (typeof DIRECT_ASKERS)[number];

/** How another app is read: by the vault's search, or record by record. */
export const APP_KINDS = ["VAULT", "RECORDS"] as const;
export type AppKind = (typeof APP_KINDS)[number];

export const STANDINGS = [
  "ON",
  "NO_AI",
  "PAUSED",
  "OWNER_GONE",
  "KEY_REFUSED",
  "NO_CREDIT",
  "LIMIT_REACHED",
] as const;
export type Standing = (typeof STANDINGS)[number];

export const RUN_RESULTS = [
  "WAITING",
  "RUNNING",
  "ANSWERED",
  "REACTED",
  "SILENT",
  "STOPPED",
  "FAILED",
  "REFUSED",
] as const;
export type RunResult = (typeof RUN_RESULTS)[number];

export const WORK_STATES = ["WAITING", "THINKING", "WORKING", "DONE"] as const;
export type WorkState = (typeof WORK_STATES)[number];

/** A question that a bot is busy with, as open apps are told of it. */
export type Work = {
  runId: string;
  botId: string;
  serverId: string;
  channelId: string;
  questionId: string;
  askerId: string;
  state: WorkState;
  text: string | null;
  startedAt: string;
};
