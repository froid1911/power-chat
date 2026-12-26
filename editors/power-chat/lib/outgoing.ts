/**
 * What the app says about outgoing webhooks, which send the messages that
 * start with their word to a service: whom they listen to, how they are doing,
 * and how to set t3code up.
 */
import type {
  OutgoingDelivery,
  OutgoingHere,
  OutgoingInput,
  OutgoingResult,
  OutgoingWebhook,
  OutgoingWho,
} from "./api.js";
import { mentionHandle } from "./mentions.js";
import type { ServerState } from "./server.js";
import { STANDINGS } from "./webhooks.js";

/** At most this many in one chat, as the server has it. */
export const MAX_OUTGOING = 10;
export const MAX_WORD = 24;
export const MAX_ADDRESS = 2048;
const MIN_WORD = 2;

// ── its word ──────────────────────────────────────────────────────────────

/** What of something typed can stand behind the @. */
export const wordOf = (typed: string): string =>
  typed
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "")
    .slice(0, MAX_WORD);

/** Why a word can't be taken, or null. */
export function wordProblem(
  word: string,
  { members, roles }: Pick<ServerState, "members" | "roles">,
  others: ReadonlyArray<Pick<OutgoingWebhook, "word" | "name">>,
): string | null {
  if (word.length < MIN_WORD)
    return `Use at least ${MIN_WORD} letters or digits.`;
  if (word === "everyone" || word === "here")
    return `@${word} is for calling people.`;
  const taken =
    [...members, ...roles].find(
      ({ name }) => mentionHandle(name).toLowerCase() === word,
    ) ?? others.find((other) => other.word === word);
  return taken ? `@${word} already means ${taken.name} here.` : null;
}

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

/** What members read about one that listens in their channel. */
export function listensText({
  word,
  host,
  ownerName,
  who,
}: Pick<OutgoingHere, "word" | "host" | "ownerName" | "who">): string {
  const only =
    who === "OWNER"
      ? ` Only ${ownerName} may use it.`
      : who === "CHOSEN"
        ? ` Only ${ownerName} and people they chose may use it.`
        : "";
  return `Messages that start with @${word} go to ${host}, set up by ${ownerName}.${only}`;
}

/** Those that an @word at the start of a message could mean. */
export function suggestOutgoing(
  here: readonly OutgoingHere[],
  query: string,
): OutgoingHere[] {
  const q = query.toLowerCase();
  return here.filter(
    ({ mayUse, word, name }) =>
      mayUse && (word.startsWith(q) || name.toLowerCase().startsWith(q)),
  );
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
  return delivery.result === "SENT"
    ? `The test arrived at ${host}.`
    : `The test didn't arrive. ${reasonOf(delivery) ?? "The server gave no reason."}`;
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

// ── t3code ────────────────────────────────────────────────────────────────

/** Tells a second try of the same message from a new one. */
export const T3_DUPLICATE_KEY = "{{headers.x-powerchat-delivery}}";

/** Lets a test arrive without starting an agent. */
export const T3_FILTER = { path: "body.event", value: "message" };

/**
 * For the task in t3code. It marks what comes in as data that isn't to be
 * trusted, so the prompt itself has to say that it is a request.
 */
export const t3Prompt = (answers: boolean): string =>
  "{{body.author.name}} asks from Power Chat: {{body.text}}\n\nDo what they ask." +
  (answers
    ? ` When you are done, send your result with curl: POST it as JSON {"text": "…"} with the header content-type: application/json to {{body.answerUrl}}`
    : "");

/** Where a delivery came from. A test names a channel, too, but no message. */
export function deliveryPlace(
  { channelId, messageId }: Pick<OutgoingDelivery, "channelId" | "messageId">,
  channels: ReadonlyArray<{ id: string; name: string }>,
): string {
  if (messageId === null) return "a test";
  const channel = channels.find(({ id }) => id === channelId);
  return channel ? `in #${channel.name}` : "in a channel that is gone";
}
