/** What the bots' engine and the part that talks to the AI agree on. */

/** Fixed addresses only: nobody can type in where a request goes. */
export type BotProvider =
  | "OPENROUTER"
  | "OPENAI"
  | "ANTHROPIC"
  | "GOOGLE"
  | "XAI";

export type Part =
  | { type: "text"; text: string }
  | { type: "picture"; mimeType: string; bytes: Uint8Array }
  /** A PDF. */
  | { type: "file"; name: string; mimeType: string; bytes: Uint8Array };

export type Turn = { role: "user" | "assistant"; parts: Part[] };

export type ToolAnswer = {
  text: string;
  parts?: Part[];
  /** The turn ends here, without a text. */
  ends?: boolean;
};

export type BotTool = {
  name: string;
  description: string;
  /** A JSON schema. */
  parameters: object;
  /** A throw becomes "that didn't work: …" for the model. */
  run(args: unknown, signal: AbortSignal): Promise<ToolAnswer>;
};

export type FailReason =
  | "KEY_REFUSED"
  | "NO_CREDIT"
  | "KEY_LIMIT"
  | "BUSY"
  | "MODEL_GONE"
  | "NOT_PRIVATE"
  | "BLOCKED"
  | "TOO_LONG"
  | "BROKEN_OFF"
  | "TIMEOUT"
  | "STOPPED"
  | "UNREACHABLE"
  | "OTHER";

/** Why it didn't work. The message is for people: plain, no key, no code. */
export type Failure = {
  ok: false;
  reason: FailReason;
  message: string;
  /** ISO. */
  retryAt?: string;
};

export type AskOptions = {
  provider: BotProvider;
  key: string;
  model: string;
  system: string;
  turns: Turn[];
  tools: BotTool[];
  strictPrivacy: boolean;
  maxSteps: number;
  maxCostUsd: number;
  signal: AbortSignal;
  onStep?(step: { number: number; tool: string | null }): void;
  onCost?(totalUsd: number): void;
  fetch?: typeof fetch;
};

export type AskResult = {
  costUsd: number;
  costIsEstimate: boolean;
  tokensIn: number;
  tokensOut: number;
  steps: number;
} & (
  | {
      ok: true;
      text: string;
      endedBy: "ANSWER" | "TOOL" | "STEPS" | "COST";
    }
  | Failure
);

export type KeyFacts = {
  /** `sk-or-v1-…abcd` */
  hint: string;
  limitUsd: number | null;
  remainingUsd: number | null;
  expiresAt: string | null;
  keyPage: string | null;
};

export type KeyCheck =
  | { ok: true; facts: KeyFacts }
  | { ok: false; reason: FailReason; message: string };

export type BotModel = {
  id: string;
  name: string;
  company: string;
  /**
   * Whether somebody offers it who keeps nothing of what is sent. Without,
   * a bot with strict privacy can't use it. Null: not known.
   */
  keepsNothing: boolean | null;
  readsPictures: boolean;
  readsPdfs: boolean;
  contextTokens: number | null;
  /** Per million tokens. */
  inUsd: number | null;
  outUsd: number | null;
  /** 24,000 tokens in, 1,500 out. */
  perAnswerUsd: number | null;
  suggested: "CHEAP" | "GOOD" | "BEST" | null;
  free: boolean;
};

export type LoginOptions = {
  returnTo: string;
  label: string;
  limitUsd?: number;
  days?: number;
};

export type LoginStart = { url: string; state: string; verifier: string };

export type LoginEnd =
  | { ok: true; key: string }
  | { ok: false; message: string };

export type PictureOptions = {
  key: string;
  prompt: string;
  strictPrivacy: boolean;
  signal: AbortSignal;
  fetch?: typeof fetch;
};

export type PictureResult =
  | { ok: true; bytes: Uint8Array; mimeType: string; costUsd: number }
  | { ok: false; reason: FailReason; message: string };
