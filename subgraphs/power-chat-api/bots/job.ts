/** One question on its way through a bot's hands, as the server has it in mind. */
import type { AskState } from "../bot-ai/types.js";
import type { ConversationState } from "../conversations.js";
import type { HeldEvent } from "./held-turn.js";
import type { RunResult, WorkState } from "./kinds.js";
import type { ReadMessage } from "./message.js";
import type { BotRow, BotRunRow } from "./store.js";
import type { BotTaskRow } from "./task-store.js";
import type { Turn, TurnDeps } from "./turn.js";

/**
 * Why work ended before it was done. CLOSING: this server stops, and the next
 * one goes on. LEFT: another server has it, or has ended it.
 */
export type End = {
  why: "STOPPED" | "TIMEOUT" | "CLOSING" | "LEFT";
  reason: string;
};

/** A place where people ask: a channel, or a conversation with the bot. */
export type Place = {
  conversation: ConversationState | null;
  channelId: string;
};

/** Whether nobody but whoever asks reads the answer. */
export const isDirect = ({ conversation }: Pick<Place, "conversation">) =>
  conversation?.kind === "DIRECT";

/** See held-turn.ts and held-answer.ts. */
export type Held = {
  /** What came in; null for a reply to an answer about that. */
  event: (HeldEvent & { left: number }) | null;
  /** The addresses that were in it: no others become links. */
  known: ReadonlySet<string>;
};

/** Who answers what, and where. */
export type Scene = {
  row: BotRow;
  place: Place;
  /** Null for what nobody asked for. */
  question: ReadMessage | null;
  /** Set where strangers may have written what it is about. */
  held: Held | null;
  /** Whether whoever asks in a channel may write to the bot directly, too. */
  alsoDirectly: boolean;
};

export type Outcome = {
  result: RunResult;
  /** For the administrators. */
  reason: string | null;
  /** For everyone, where it says less. */
  told?: string;
  messageId?: string;
};

export type Job = {
  row: BotRunRow;
  startedAt: string;
  state: WorkState;
  text: string | null;
  controller: AbortController;
  timer: ReturnType<typeof setTimeout> | undefined;
  end: End | null;
  /** When this stretch of work began. */
  since: number;
  /** What it cost before this talk with the AI began, and in it. */
  before: number;
  ofAi: number;
  /** Of that, its last step: another one costs about as much. */
  ofStep: number;
  ofPictures: number;
  /** What it may cost, of which this much is in its row already. */
  held: number;
  noted: number;
  /** What this talk with the AI may cost. */
  money: number;
  /** What it could still take if others needed nothing of what they hold. */
  later: number;
  /** There is money, but others have it in hand. */
  needsMoney: boolean;
  /** Its computer went off: it waits until that is back. */
  needsComputer: boolean;
  awaySince: number | null;
  /** Its cost on the way into its row, one after another. */
  writing: Promise<void>;
  /** What it did before this talk with the AI began. */
  earlier: { steps: number; read: number; documents: number; apps: string[] };
  scene: Scene | null;
  turn: Turn | null;
  /** Paints with the money that there is right now. */
  picture: TurnDeps["picture"];
  /** Where the talk with the AI stopped. */
  talk: AskState | null;
  /** Something that was read isn't open any more, or the bot isn't. */
  shut: Outcome | "CLOSED" | null;
  /** The AI was told that this takes long. */
  isReminded: boolean;
  // ── once it is a task ──
  /** As this server knows it. */
  task: BotTaskRow | null;
  /** What it did since it last said at which step it is. */
  unsaid: number;
  /** Whether it is in its table yet. */
  isKept: boolean;
  /** How often it began anew, and went on after trouble. */
  anew: number;
  troubles: number;
};

export const jobOf = (row: BotRunRow, now: number): Job => ({
  row,
  startedAt: new Date(now).toISOString(),
  state: "WAITING",
  text: null,
  controller: new AbortController(),
  timer: undefined,
  end: null,
  since: now,
  before: row.cost,
  ofAi: 0,
  ofStep: 0,
  ofPictures: 0,
  held: 0,
  noted: row.cost,
  money: 0,
  later: 0,
  needsMoney: false,
  needsComputer: false,
  awaySince: null,
  writing: Promise.resolve(),
  earlier: { steps: 0, read: 0, documents: 0, apps: [] },
  scene: null,
  turn: null,
  picture: null,
  talk: null,
  shut: null,
  isReminded: false,
  task: null,
  unsaid: 0,
  isKept: false,
  anew: 0,
  troubles: 0,
});
