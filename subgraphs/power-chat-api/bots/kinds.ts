/** The words that settings, tables and the API share about bots. */
import type { AttachmentDto } from "../attachments.js";
import type { BotProvider } from "../bot-ai/types.js";

export const PROVIDERS = [
  "OPENROUTER",
  "OPENAI",
  "ANTHROPIC",
  "GOOGLE",
  "XAI",
  "CHATGPT",
  "LOCAL",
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
  "COMPUTER_OFF",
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

/** Work that something from outside started: see triggers.ts. */
export type EventWork = {
  /** Fixed before anything began, so that it is there once. */
  runId: string;
  batchId: string;
  botId: string;
  serverId: string;
  channelId: string;
  /** The administrator that it acts for. */
  askerId: string;
  askerName: string;
};
export type EventEnd = Omit<JobEnd, "jobId"> & { batchId: string };

// ── tasks: questions that became longer ───────────────────────────────────

/** WAITING for a free place, ASKING a person. */
export const TASK_STATES = [
  "WAITING",
  "WORKING",
  "ASKING",
  "DONE",
  "FAILED",
  "STOPPED",
] as const;
export type TaskState = (typeof TASK_STATES)[number];

export const STEP_STATES = ["TODO", "NOW", "DONE", "SKIPPED"] as const;
export type StepState = (typeof STEP_STATES)[number];
export type Step = { text: string; state: StepState };

export const ENTRY_KINDS = [
  "NOTE",
  "ASKED",
  "ANSWERED",
  "ADDED",
  "FILE",
  "ENDED",
] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

export type TaskAsk = {
  id: string;
  question: string;
  options: string[];
  /** Anybody who may ask the bot can answer, not only whom it asks. */
  anyone: boolean;
  at: string;
};

/** A task as its card shows it. */
export type Task = {
  /** The question's: see `bot_runs`. */
  id: string;
  botId: string;
  /** The chat, or the conversation. */
  serverId: string;
  channelId: string;
  /** The card. */
  messageId: string;
  questionId: string | null;
  jobId: string | null;
  askerId: string;
  askerName: string;
  title: string;
  state: TaskState;
  steps: Step[];
  doing: string | null;
  startedAt: string;
  /** Up to `updatedAt`, without the time that it waited. */
  workedSeconds: number;
  updatedAt: string;
  endedAt: string | null;
  endedWhy: string | null;
  files: number;
  costUsd: number;
  resultId: string | null;
  ask: TaskAsk | null;
  /** Grows with whatever is new in the room. */
  revision: number;
};

export type TaskEntry = {
  id: string;
  at: string;
  kind: EntryKind;
  authorId: string;
  authorName: string;
  text: string;
  options: string[] | null;
  askId: string | null;
  file: AttachmentDto | null;
};
