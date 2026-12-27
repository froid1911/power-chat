/**
 * What a service gets, for each of the events that there are or will be. The
 * shapes are fixed: services were written for them, so a body only ever gains
 * fields. `message` is an order and nothing else, because people start an
 * agent for each one.
 */
import { createHash } from "node:crypto";

export const BODY_VERSION = 1;

/**
 * All that a service can get. The first two are in the table of deliveries,
 * and are what outgoing.ts sends; the others are no orders, and one more of
 * those is one more entry among the kinds of service-bots/events.ts.
 */
export type EventKind = "message" | "test" | "trigger" | "channel_message";

/** Why an order went to this service: by its word, or by a reply in a talk. */
export type Reason = "mention" | "reply";

type Every<Event extends string> = {
  version: typeof BODY_VERSION;
  event: Event;
  /** The same each time it is tried, and in `x-powerchat-delivery`. */
  delivery: string;
  /** The service itself, as the chat knows it. */
  bot: { id: string; name: string };
  chat: { id: string; name: string };
  channel: { id: string; name: string };
  sentAt: string;
  /** Later than this it isn't tried any more. */
  expiresAt: string;
};

/** Somebody gives an order. The owner's `test` looks the same. */
export type OrderBody = Every<"message" | "test"> & {
  reason: Reason;
  text: string;
  author: { id: string; name: string };
  message: { id: string; url: string | null; sentAt: string };
  /** The message that the talk began with. */
  conversation: string;
  isFollowUp: boolean;
  inReplyTo: Quoted | null;
  answerUrl: string | null;
};

/** `saidBy` only where it came in at a bot's own address: anybody may have. */
export type Quoted = { text: string; author: string; saidBy?: "stranger" };

type Entry = {
  id: string;
  url: string | null;
  sentAt: string;
  text: string;
  inReplyTo: Quoted | null;
};

/** Something came in at the service's own address. Anybody may have said it. */
export type TriggerBody = Every<"trigger"> & {
  messages: Array<Entry & { saidBy: "stranger"; author: null }>;
  /** How many more came, and waited for longer than an hour. */
  leftOut: number;
};

/** A person wrote where the service may listen, and it is no order to it. */
export type ChannelMessageBody = Every<"channel_message"> & {
  messages: [
    /** `id` isn't the one of an order's author: see aliasOf. */
    Entry & { saidBy: "member"; author: { id: string; name: string } },
  ];
};

/**
 * The id of a delivery: the same for the same bot, event and subject, such as
 * the message that is the order. So one order is never two deliveries.
 */
export const deliveryIdOf = (
  botId: string,
  event: EventKind,
  subject: string,
) =>
  createHash("sha256")
    .update(JSON.stringify([botId, event, subject]))
    .digest("hex")
    .slice(0, 32);
