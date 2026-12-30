/** What the bots' engine and the part that talks to the AI agree on. */

/** Fixed addresses only: nobody can type in where a request goes. */
export type KeyProvider =
  | "OPENROUTER"
  | "OPENAI"
  | "ANTHROPIC"
  | "GOOGLE"
  | "XAI";
/** Lent by somebody's own computer: see computers/. */
export type ComputerProvider = "CHATGPT" | "LOCAL";
export type BotProvider = KeyProvider | ComputerProvider;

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
  /** The work stops here for now. It goes on with `resume`. */
  pauses?: boolean;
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
  /** It would cost more than it may. */
  | "TOO_DEAR"
  /** Of somebody's own computer. */
  | "COMPUTER_OFF"
  | "SIGNED_OUT"
  | "PLAN_USED_UP"
  | "OTHER";

/** Why it didn't work. The message is for people: plain, no key, no code. */
export type Failure = {
  ok: false;
  reason: FailReason;
  message: string;
  /** The same for everyone in the chat, where it can be told them. */
  told?: string;
  /** ISO. */
  retryAt?: string;
};

/**
 * A talk with a model as it was when it stopped, to go on from there. What is
 * in it is for `askBot` alone, and only the same model of the same service
 * understands it.
 */
export interface AskState {
  readonly provider: BotProvider;
  readonly model: string;
  /** Roughly what it takes to keep it. */
  readonly bytes: number;
}

/** What the work may take, counted from the beginning of this `askBot`. */
export type AskLimits = {
  maxSteps: number;
  maxCostUsd: number;
  /** The same once others are done, if they need nothing of what they hold. */
  laterCostUsd?: number;
  /**
   * What was paid beside the AI. It brings the last answer nearer, but is
   * never why there is none.
   */
  besideUsd?: number;
};

/**
 * STEP: before another request. END: the answer is there, and is given if
 * nobody said anything. LAST: before the last request that there will be.
 */
export type Between = "STEP" | "END" | "LAST";

export type AskOptions = {
  provider: BotProvider;
  /** Empty with `send`. */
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
  /** Goes on from there: `system` counts no more, and `turns` come after it. */
  resume?: AskState;
  /** Asked before each step, for work whose limits change on the way. */
  limits?(): Promise<AskLimits>;
  /** What was said meanwhile, for the model to read before it goes on. */
  between?(when: Between): Promise<string | null>;
  /**
   * Takes a request to the AI in place of `fetch`, as with somebody's own
   * computer. Nobody is paid for it. It throws `Failed`.
   */
  send?: (body: string, signal: AbortSignal) => Promise<Response>;
  fetch?: typeof fetch;
};

export type AskResult = {
  costUsd: number;
  costIsEstimate: boolean;
  tokensIn: number;
  tokensOut: number;
  steps: number;
  /** Where it paused, or broke off. */
  state?: AskState;
} & (
  | {
      ok: true;
      text: string;
      /** For people, under the text, however much of that is shown. */
      note?: string;
      endedBy: "ANSWER" | "TOOL" | "STEPS" | "COST" | "PAUSE";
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
  /** Without, it can't look anything up. */
  usesTools: boolean;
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
  | {
      ok: false;
      reason: FailReason;
      message: string;
      /** What it cost all the same. */
      costUsd?: number;
    };
