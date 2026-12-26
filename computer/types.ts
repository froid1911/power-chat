/** What goes between this program and Power Chat. */
import type { Json } from "./json.js";

export const VERSION = "1";

export type Model = {
  id: string;
  name?: string;
  contextTokens?: number;
  pictures?: boolean;
  tools?: boolean;
};

export type Offer = {
  id: string;
  kind: "CHATGPT" | "LOCAL";
  title: string;
  ready: boolean;
  problem?: string;
  models: Model[];
};

export type FailureCode =
  | "NOT_SIGNED_IN"
  | "PLAN_USED_UP"
  | "UNREACHABLE"
  | "NO_SUCH_OFFER"
  | "REFUSED"
  | "BROKEN_OFF";

/** Why there is no answer, in words for people. */
export class Failure extends Error {
  readonly code: FailureCode;
  /** When it works again, if the AI service said so. */
  readonly retryAt: string | null;

  constructor(
    code: FailureCode,
    message: string,
    retryAt: string | null = null,
  ) {
    super(message);
    this.code = code;
    this.retryAt = retryAt;
  }
}

/** Takes an answer while it is being written. */
export type Out = {
  /** What the AI service answered with. */
  status(status: number): void;
  text(text: string): void;
};

/** An AI that this computer can ask. */
export type Ai = {
  offer(): Offer;
  /** Looks again whether it is there, and which models it has. */
  refresh(): Promise<void>;
  answer(body: Json, out: Out, signal: AbortSignal): Promise<void>;
};

export const MOST_MODELS = 50;
export const MOST_ORDERS = 4;
const MB = 1024 * 1024;
export const MOST_QUESTION = 16 * MB;
export const MOST_ANSWER = 8 * MB;
