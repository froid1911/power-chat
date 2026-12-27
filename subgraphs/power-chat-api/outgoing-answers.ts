/**
 * The addresses at which a service answers a message: each is good for one
 * message, for a week, and can't be made or changed by anyone but the server.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const ANSWER_FOR_MS = 7 * 24 * 60 * 60 * 1000;

export type AnswerTo = { webhookId: string; messageId: string; until: number };

/** A webhook's own key for its addresses. */
export const newAnswerKey = () => randomBytes(32).toString("hex");

/** What the sealed key is bound to. */
export const forAnswers = (webhookId: string) =>
  `outgoing:${webhookId}:answers`;

/**
 * What a service that reads along calls a person: always the same, so that it
 * can tell two of one name apart, and nothing that says who that is elsewhere,
 * as the address of a wallet would. Another service gets another one.
 */
export const aliasOf = (key: string, userId: string) =>
  `person-${createHmac("sha256", key).update(`person\n${userId}`).digest("hex").slice(0, 32)}`;

const macOf = (key: string, { webhookId, messageId, until }: AnswerTo) =>
  createHmac("sha256", key)
    .update(`answer\n${webhookId}\n${messageId}\n${until}`)
    .digest("hex");

export const answerToken = (key: string, to: AnswerTo) =>
  [to.webhookId, to.messageId, String(to.until), macOf(key, to)].join(".");

/** What a token says, which is worth nothing before {@link isGenuine}. */
export function readToken(
  token: string,
): (AnswerTo & { mac: string }) | undefined {
  const [, webhookId, messageId, until, mac] =
    /^([\w-]{1,64})\.([\w-]{1,64})\.(\d{1,15})\.([0-9a-f]{64})$/.exec(token) ??
    [];
  return mac ? { webhookId, messageId, until: Number(until), mac } : undefined;
}

export function isGenuine(
  key: string,
  { mac, ...to }: AnswerTo & { mac: string },
): boolean {
  return timingSafeEqual(Buffer.from(macOf(key, to)), Buffer.from(mac));
}
