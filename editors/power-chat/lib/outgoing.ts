/**
 * What the app says about outgoing webhooks, which send the messages that
 * start with their word to a service: whom they listen to and how they are
 * doing. How to connect a service is in `connect-guide.ts`.
 */
import type {
  OutgoingDelivery,
  OutgoingInput,
  OutgoingResult,
  OutgoingWebhook,
  OutgoingWho,
} from "./services-api.js";
import { STANDINGS } from "./webhooks.js";

/** At most this many in one chat, as the server has it. */
export const MAX_OUTGOING = 10;
export const MAX_ADDRESS = 2048;

// ── where it sends ────────────────────────────────────────────────────────

/** The host of a web address; null for anything else. */
export function hostIn(address: string): string | null {
  try {
    const { protocol, host } = new URL(address.trim());
    return /^https?:$/.test(protocol) && host ? host : null;
  } catch {
    return null;
  }
}

/** Why an address can't be taken, or null. The server knows the rest. */
export function addressProblem(address: string): string | null {
  if (!address.trim()) return "Paste the address of the service.";
  return hostIn(address)
    ? null
    : "This is no web address. One begins with https://.";
}

// ── whom it listens to ────────────────────────────────────────────────────

export const WHO: Record<OutgoingWho, string> = {
  OWNER: "Only me",
  CHOSEN: "People I choose",
  EVERYONE: "Everyone who may write there",
};

/** "Only you", "Tom and 2 people they chose" */
export function whoText({
  who,
  people,
  isMine,
  madeByName,
}: Pick<OutgoingWebhook, "who" | "people" | "isMine" | "madeByName">): string {
  if (who === "EVERYONE") return WHO.EVERYONE;
  const owner = isMine ? "you" : madeByName;
  if (who === "OWNER" || people.length === 0) return `Only ${owner}`;
  const others = `${people.length} ${people.length === 1 ? "person" : "people"}`;
  return isMine
    ? `You and ${others} you chose`
    : `${owner} and ${others} they chose`;
}

// ── how it is doing ───────────────────────────────────────────────────────

export const OUTGOING_STANDINGS: typeof STANDINGS = {
  ...STANDINGS,
  MAKER_GONE: {
    text: "Stopped: whoever made it is no longer an administrator",
    look: "bad",
  },
  CHANNEL_GONE: { text: "Stopped: it has no channel any more", look: "bad" },
};

/** The service took it. What it does with it, nobody here knows. */
export const OUTGOING_RESULTS: Record<OutgoingResult, string> = {
  WAITING: "Waiting",
  SENT: "Arrived",
  FAILED: "Failed",
};

/** Why, for whoever looks into it: the reason, or at least the answer. */
export const reasonOf = ({
  reason,
  status,
}: Pick<OutgoingDelivery, "reason" | "status">): string | null =>
  reason ?? (status === null ? null : `The service answered ${status}.`);

/** What came of a test, in a sentence. */
export function outgoingTestText(
  delivery: OutgoingDelivery,
  host: string,
): string {
  if (delivery.result === "SENT") return `The test arrived at ${host}.`;
  const { status } = delivery;
  // It was there and said no: that is for whoever wrote the service.
  if (status !== null && status >= 400 && status < 500) {
    return `The test reached ${host}, but the service refused it with ${status}. It has to answer with 200 or another 2xx, also to a test.`;
  }
  return `The test didn't arrive. ${reasonOf(delivery) ?? "The server gave no reason."}`;
}

// ── changing one ──────────────────────────────────────────────────────────

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/** Only what is new: the rest stays as it is, whatever happened meanwhile. */
export function changedIn(
  before: OutgoingWebhook,
  input: OutgoingInput,
): OutgoingInput {
  const kept: Partial<Record<string, unknown>> = before;
  return Object.fromEntries(
    Object.entries(input).filter(([key, value]) => !same(kept[key], value)),
  );
}

/** Where a delivery came from. A test names a channel, too, but no message. */
export function deliveryPlace(
  { channelId, messageId }: Pick<OutgoingDelivery, "channelId" | "messageId">,
  channels: ReadonlyArray<{ id: string; name: string }>,
): string {
  if (messageId === null) return "a test";
  const channel = channels.find(({ id }) => id === channelId);
  return channel ? `in #${channel.name}` : "in a channel that is gone";
}
