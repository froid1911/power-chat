/**
 * What a call leaves in its conversation: one message by whoever called,
 * which the server writes when it starts to ring and corrects once it is over.
 * It is told from what people write by its id, which no message can take.
 */
const PREFIX = "call-";

/** The voice channel of a conversation, which its calls run in. */
export const callChannelOf = (conversationId: string) =>
  `${conversationId}:call`;

/** What the notifications of its calls go by, one after the other. */
export const callTag = (conversationId: string) => `call:${conversationId}`;

export const callNoteId = (uuid: string) => `${PREFIX}${uuid}`;
export const isCallNote = (messageId: string) => messageId.startsWith(PREFIX);

export type CallOutcome = "ANSWERED" | "DECLINED" | "MISSED";

/** While it rings or runs, and for good if the server forgot how it ended. */
export const CALL_STARTED = "Call";

export function callEnded(outcome: CallOutcome, lastedMs: number): string {
  if (outcome === "MISSED") return "Missed call";
  if (outcome === "DECLINED") return "Declined call";
  const seconds = Math.max(1, Math.round(lastedMs / 1000));
  if (seconds < 60) return `Call, ${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `Call, ${minutes} min`;
  const rest = minutes % 60;
  return `Call, ${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ""}`;
}

/** Whether nobody took the call, so that it is worth calling back. */
export const wentUnanswered = (content: string) =>
  /^(Missed|Declined) call$/.test(content);
