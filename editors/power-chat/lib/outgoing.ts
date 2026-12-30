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
/** The field takes some more than the server: one that is cut must not pass. */
export const MAX_ADDRESS = 2048;
const MAX_TAKEN = 2000;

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
  if (address.trim().length > MAX_TAKEN) {
    return `This address is too long. It can have at most ${MAX_TAKEN} characters.`;
  }
  return hostIn(address)
    ? null
    : "This is no web address. One begins with https://.";
}

/** Whether its program fetches the messages, and it has no address. */
export const isFetched = ({ via }: Pick<OutgoingWebhook, "via">): boolean =>
  via === "PULL";

// ── its channels ──────────────────────────────────────────────────────────

type Closing = Pick<
  OutgoingWebhook,
  "via" | "keys" | "turnedPrivateIds" | "ownAddress"
>;
const isWatched = ({ via, keys }: Closing) => via === "PULL" || !!keys?.length;

/**
 * Those of its channels that became private, and so are closed to it until its
 * owner allows them. One that has neither a key nor a program that fetches
 * goes on as before, except for what arrives at its own address.
 */
export const closedSince = (webhook: Closing): string[] =>
  (webhook.turnedPrivateIds ?? []).filter(
    (id) => isWatched(webhook) || onlyArrivalsClosed(webhook, id),
  );

/** Whether orders go on there, and only what others send to it is refused. */
export const onlyArrivalsClosed = (webhook: Closing, id: string): boolean =>
  !isWatched(webhook) && webhook.ownAddress?.channelId === id;

type Place = { id: string; private?: boolean | null };

/**
 * The channels as they are saved. Whoever sends them allows the private ones
 * among them: so it says which ones the owner knows, and those that became
 * private stay closed, except the one that is `allowed` by this.
 */
export function chosenChannels(
  chosen: readonly Place[],
  webhook: OutgoingWebhook | null,
  hasKeys: boolean,
  allowed?: string,
): Pick<OutgoingInput, "channelIds" | "privateIds"> {
  const closed = webhook ? closedSince(webhook) : [];
  return {
    channelIds: chosen.map(({ id }) => id),
    ...(hasKeys && {
      privateIds: chosen
        .filter(
          (one) =>
            one.private && (one.id === allowed || !closed.includes(one.id)),
        )
        .map(({ id }) => id),
    }),
  };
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
  if (delivery.result === "WAITING" && !host)
    return "The test waits for your program. Once it was fetched, the list below says so.";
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

/**
 * Only what is new: the rest stays as it is, whatever happened meanwhile. To
 * send the channels allows the private ones among them, so they are left out
 * when they are the same ones.
 */
export function changedIn(
  before: OutgoingWebhook,
  input: OutgoingInput,
): OutgoingInput {
  // The form has an empty purpose where there is none.
  const kept: Partial<Record<string, unknown>> = {
    ...before,
    purpose: before.purpose ?? "",
  };
  const { channelIds, privateIds, ...rest } = input;
  const isNew =
    channelIds && !same([...channelIds].sort(), [...before.channelIds].sort());
  return {
    ...Object.fromEntries(
      Object.entries(rest).filter(([key, value]) => !same(kept[key], value)),
    ),
    ...(isNew && { channelIds, ...(privateIds && { privateIds }) }),
  };
}

/** Where a delivery came from. A test names a channel, too, but no message. */
export function deliveryPlace(
  {
    channelId,
    messageId,
    event,
  }: Pick<OutgoingDelivery, "channelId" | "messageId"> & {
    /** Of what it got beside its orders, which can be several messages. */
    event?: string;
  },
  channels: ReadonlyArray<{ id: string; name: string }>,
): string {
  if (messageId === null && !event) return "a test";
  const channel = channels.find(({ id }) => id === channelId);
  return channel ? `in #${channel.name}` : "in a channel that is gone";
}
