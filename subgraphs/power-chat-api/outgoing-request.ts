/** What a service gets for a message, and what became of sending it. */
import { momentsAsWords } from "../../editors/power-chat/lib/moments.js";
import { withCardDetails } from "../../editors/power-chat/lib/webhook-card.js";
import { createHmac } from "node:crypto";
import { MAX_MESSAGE_LENGTH } from "../../document-models/message-bucket/v1/modules/messages.js";
import { BODY_VERSION, type OrderBody } from "./outgoing-bodies.js";
import type { ServerState } from "./permissions.js";
import { NotAllowed, postPublic, type Sending } from "./public-fetch.js";

export const TRY_MS = 10_000;

/** What an order's body is made of; the rest follows from the chat. */
export type Told = Omit<OrderBody, "version" | "chat" | "channel"> & {
  serverId: string;
  state: ServerState;
  channelId: string;
};

export const short = (text: string) =>
  momentsAsWords(withCardDetails(text)).slice(0, MAX_MESSAGE_LENGTH);

/** The chat and the channel, as each event names them. */
export const placeIn = (
  state: ServerState,
  serverId: string,
  channelId: string,
) => ({
  chat: { id: serverId, name: state.name },
  channel: {
    id: channelId,
    name: state.channels.find(({ id }) => id === channelId)?.name ?? "",
  },
});

export function bodyOf(told: Told): string {
  const { serverId, state, channelId, text, inReplyTo, ...rest } = told;
  const body: OrderBody = {
    version: BODY_VERSION,
    ...rest,
    text: short(text),
    ...placeIn(state, serverId, channelId),
    inReplyTo: inReplyTo && { ...inReplyTo, text: short(inReplyTo.text) },
  };
  return JSON.stringify(body);
}

/** What follows the word, or undefined when the text doesn't start with it. */
export function afterWord(text: string, word: string): string | undefined {
  const [said] = /^@[a-z0-9-]+(?=\s|$)/i.exec(text) ?? [];
  return said?.toLowerCase() === `@${word}`
    ? text.slice(said.length).trim()
    : undefined;
}

/** How a try went. `why` goes on after "This didn't arrive:". */
export type Outcome =
  | { is: "taken"; status: number }
  | { is: "refused" | "again"; status: number | null; why: string };

const AGAIN = (status: number) =>
  status === 408 || status === 429 || (status >= 500 && status <= 599);

const LOST_NAME = new Set(["ENOTFOUND", "EAI_AGAIN", "ENODATA", "ETIMEOUT"]);

/** Only our own words: an error's text can have the address in it. */
function troubleOf(error: unknown, isLate: boolean): Outcome {
  if (error instanceof NotAllowed) {
    return {
      is: "refused",
      status: null,
      why: "the service's address isn't allowed here.",
    };
  }
  const { code } = error as { code?: unknown };
  const why = isLate
    ? `the service didn't answer within ${TRY_MS / 1000} seconds.`
    : typeof code === "string" && LOST_NAME.has(code)
      ? "the service's address couldn't be found."
      : "the service couldn't be reached.";
  return { is: "again", status: null, why };
}

export async function deliver(
  address: string,
  secret: string | null,
  { delivery, body }: { delivery: string; body: string },
  { named, find }: Pick<Sending, "named" | "find">,
): Promise<Outcome> {
  const raw = Buffer.from(body, "utf8");
  const signal = AbortSignal.timeout(TRY_MS);
  let status: number;
  try {
    status = await postPublic(address, {
      body: raw,
      headers: {
        "content-type": "application/json",
        "user-agent": "PowerChat-Webhooks",
        "x-powerchat-delivery": delivery,
        ...(secret !== null && {
          "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`,
        }),
      },
      signal,
      named,
      find,
    });
  } catch (error) {
    return troubleOf(error, signal.aborted);
  }
  if (status >= 200 && status <= 299) return { is: "taken", status };
  if (status >= 300 && status <= 399) {
    return {
      is: "refused",
      status,
      why: "the service sent it on to another address, which isn't followed.",
    };
  }
  return {
    is: AGAIN(status) ? "again" : "refused",
    status,
    why: `the service answered ${status}.`,
  };
}
