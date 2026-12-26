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
  /** Empty for a standing job. */
  questionId: string;
  askerId: string;
  state: WorkState;
  text: string | null;
  startedAt: string;
};

export type LastTime = { at: string; text: string };

/** Work that no message asked for: a standing job whose time has come. */
export type StandingJob = {
  id: string;
  botId: string;
  /** The bot's chat. */
  serverId: string;
  channelId: string;
  /** Null in a channel. */
  conversationId: string | null;
  title: string;
  /** What to do, as whoever set it up wrote it. */
  task: string;
  askerId: string;
  askerName: string;
  /** ISO: with the job's id, what tells one time from the next. */
  plannedAt: string;
  /** What it wrote for it last time. */
  last?: LastTime | null;
};

export type JobEnd = {
  jobId: string;
  runId: string;
  result: RunResult;
  /** A plain sentence, where there is something to say. */
  reason: string | null;
  /** What it wrote. */
  messageId: string | null;
  at: string;
};
