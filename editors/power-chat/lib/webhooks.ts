/**
 * What the app says about webhooks, over which services write into a channel:
 * who they are in messages, how they are doing, and how to set a service up.
 */
import type {
  Webhook,
  WebhookDelivery,
  WebhookResult,
  WebhookSignature,
  WebhookStanding,
} from "./api.js";
import type { ServerState } from "./server.js";

const PREFIX = "webhook:";

/** Whether a message's author is a webhook, and no person. */
export const isWebhook = (authorId: string): boolean =>
  authorId.startsWith(PREFIX);

export const authorIdOf = (webhookId: string): string => PREFIX + webhookId;
/** The bare id, as the calls take it. */
export const webhookIdOf = (authorId: string): string =>
  authorId.slice(PREFIX.length);

/**
 * Whether others sent it to the address of its own that a bot has. It has the
 * bot's name and picture, but its service didn't write it.
 */
export const hasArrived = (messageId: string): boolean =>
  messageId.startsWith("wh-bot-");

type SentBy = { id: string; authorId: string; authorName: string };
/** Whether one name above two messages is right for both. */
export const isSameSender = (one: SentBy, next: SentBy): boolean =>
  one.authorId === next.authorId &&
  // A webhook has the name it had then: a new one shows.
  (one.authorName === next.authorName || !isWebhook(next.authorId)) &&
  hasArrived(one.id) === hasArrived(next.id);

/** At most this many in one chat, as the server has it. */
export const MAX_WEBHOOKS = 25;
export const MAX_NAME = 60;
export const MIN_SECRET = 8;
export const MAX_SECRET = 256;
export const MAX_HEADER = 64;

/** What may be shown as a webhook's picture: nothing that is loaded elsewhere. */
export const isPicture = (picture: string | null | undefined): boolean =>
  !!picture && /^data:image\/(png|jpeg|webp);base64,/.test(picture);

// ── who sends ─────────────────────────────────────────────────────────────

type Sender = {
  label: string;
  /** What to know about it when choosing. */
  hint: string;
  /** What the secret is called there; null where there is none. */
  secret: string | null;
  /** The service may show its secret only once it has the address. */
  later?: boolean;
  /** Whether one can be made here, and given to the service. */
  makes?: boolean;
  /** The header to begin with, where the service's documentation names it. */
  header?: string;
};

export const SENDERS: Record<WebhookSignature, Sender> = {
  NONE: {
    label: "The address is enough",
    hint: "For Grafana, scripts and most others. Whoever has the address can write.",
    secret: null,
  },
  GITHUB: {
    label: "GitHub",
    hint: "GitHub signs what it sends with the secret, so nobody else can write.",
    secret: "Secret",
    makes: true,
  },
  STRIPE: {
    label: "Stripe",
    hint: "For what sends a text and signs as Stripe does. Stripe's own events can't be shown yet.",
    secret: "Signing secret",
    later: true,
  },
  TOKEN: {
    label: "Another service with a token",
    hint: "The service sends the token along in a header of every request.",
    secret: "Token",
    makes: true,
    header: "X-Webhook-Token",
  },
  HMAC: {
    label: "Another service with a signature",
    hint: "The service signs what it sends (HMAC, SHA-256) and puts the signature in a header.",
    secret: "Signing secret",
    later: true,
    makes: true,
    header: "X-Signature-256",
  },
};

/** 32 random bytes, in letters that can be pasted anywhere. */
export function randomSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Why a secret can't be taken, or null. */
export function secretProblem(secret: string): string | null {
  if (secret.length < MIN_SECRET)
    return `Use at least ${MIN_SECRET} characters.`;
  if (secret.length > MAX_SECRET)
    return `Use at most ${MAX_SECRET} characters.`;
  return null;
}

/** Why a header's name can't be taken, or null. */
export function headerProblem(header: string): string | null {
  return /^[\w!#$%&'*+.^`|~-]*$/.test(header)
    ? null
    : "A header's name has letters, digits and dashes, and no spaces.";
}

// ── how it is doing ───────────────────────────────────────────────────────

export const STANDINGS: Record<
  WebhookStanding,
  { text: string; look: "good" | "still" | "bad" }
> = {
  ON: { text: "Working", look: "good" },
  PAUSED: { text: "Paused", look: "still" },
  MAKER_GONE: {
    text: "Stopped: its maker is no longer an administrator",
    look: "bad",
  },
  CHANNEL_GONE: { text: "Stopped: its channel is gone", look: "bad" },
};

const RESULTS: Record<WebhookResult, string> = {
  TAKEN: "Written",
  IGNORED: "Nothing written",
  REFUSED: "Refused",
  FAILED: "Failed",
};

export const resultText = (result: WebhookResult): string => RESULTS[result];

/** Whether someone should look into it. */
export const wentWrong = (result: WebhookResult): boolean =>
  result === "REFUSED" || result === "FAILED";

/** What came of a test, in a sentence. */
export function testText(
  delivery: WebhookDelivery,
  channelName: string,
): string {
  return delivery.result === "TAKEN"
    ? `It works: the test is in ${channelName}.`
    : `${resultText(delivery.result)}. ${delivery.reason ?? "The server gave no reason."}`;
}

// ── channels ──────────────────────────────────────────────────────────────

/** The channels it can write into, under their headings, as the list has them. */
export function channelChoices(state: ServerState) {
  const open = state.channels.filter((c) => c.kind !== "VOICE");
  return [{ id: null, name: "" }, ...state.categories]
    .map(({ id, name }) => ({
      id,
      name,
      channels: open.filter((c) => (c.categoryId ?? null) === id),
    }))
    .filter((group) => group.channels.length > 0);
}

// ── setting a service up ──────────────────────────────────────────────────

const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

/**
 * A line for a terminal that writes a message; null where the message has to
 * be signed, which curl can't do.
 */
export function curlLine(
  webhook: Pick<Webhook, "signature" | "signatureHeader">,
  address: string,
): string | null {
  const { signature, signatureHeader } = webhook;
  if (signature !== "NONE" && signature !== "TOKEN") return null;
  // The server reads the token from this one, too, where none is set.
  const header = signatureHeader || SENDERS.TOKEN.header;
  const token =
    signature === "TOKEN" ? ` -H ${quoted(`${header}: TOKEN`)}` : "";
  return `curl -H 'Content-Type: application/json'${token} -d '{"content":"Hello from curl"}' ${quoted(address)}`;
}
