/**
 * Asking the owner's ChatGPT plan. Taken over from knowledge-vault-app
 * (sidecar/src/gateway/chatgpt.ts), same owner, same licence, but nothing
 * is translated: Power Chat reads OpenAI's Responses itself.
 */
import { chatGptBody, type CanGo, partNamed } from "./bodies.js";
import {
  failureOf,
  type Refusal,
  refusalIn,
  refusalOf,
  refusalText,
} from "./chatgpt-errors.js";
import { API, type ChatGptLogin } from "./chatgpt-login.js";
import { asObject, asText, type Json, parsed, readText } from "./json.js";
import {
  type Ai,
  Failure,
  type Model,
  MOST_ANSWER,
  type Offer,
  type Out,
} from "./types.js";

const LIST_EVERY_MS = 60 * 60_000;
/** After "used up": OpenAI wants to be left alone for a moment. */
const REST_MS = 60_000;
const WAITS_MS = [1_000, 3_000];

const PLANS: Record<string, string> = {
  free: "Free",
  go: "Go",
  plus: "Plus",
  pro: "Pro",
  team: "Business",
  business: "Business",
  enterprise: "Enterprise",
  edu: "Edu",
};

export const titleOf = (plan: string): string =>
  Object.hasOwn(PLANS, plan) ? `ChatGPT ${PLANS[plan]}` : "ChatGPT";

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const end = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", end);
      resolve();
    };
    const timer = setTimeout(end, ms);
    signal.addEventListener("abort", end);
  });

export function chatGpt(login: ChatGptLogin): Ai {
  let models: Model[] = [];
  let listedAt = 0;
  let problem = "";
  let restUntil = 0;
  let usedUp: Refusal | null = null;
  /** For each model, what ChatGPT doesn't take. */
  const refused = new Map<string, Set<CanGo>>();

  async function refresh(): Promise<void> {
    if (login.state() !== "YES") return;
    if (models.length > 0 && Date.now() - listedAt < LIST_EVERY_MS) return;
    try {
      models = await login.models();
      listedAt = Date.now();
      problem =
        models.length === 0 ? "ChatGPT has no model to choose right now." : "";
    } catch (error) {
      problem =
        error instanceof Failure ? error.message : "ChatGPT can't be reached.";
    }
  }

  function offer(): Offer {
    const state = login.state();
    const why =
      state === "NO"
        ? "The sign-in to ChatGPT has ended. Sign in again on the computer."
        : state === "NO_PLAN"
          ? "ChatGPT wasn't allowed to let Power Chat use the plan."
          : models.length === 0
            ? problem || "ChatGPT hasn't answered yet."
            : "";
    return {
      id: "chatgpt",
      kind: "CHATGPT",
      title: titleOf(login.plan()),
      ready: why === "",
      ...(why ? { problem: why } : {}),
      models,
    };
  }

  async function answer(
    body: Json,
    out: Out,
    signal: AbortSignal,
  ): Promise<void> {
    if (usedUp && Date.now() < restUntil) {
      out.status(usedUp.status);
      throw failureOf(usedUp);
    }
    let token = await login.accessToken();
    const model = asText(body.model);
    const without = refused.get(model) || new Set<CanGo>();
    let isRenewed = false;
    let waits = 0;
    for (;;) {
      const refusal = await ask(chatGptBody(body, without), token, out, signal);
      if (!refusal) {
        usedUp = null;
        return;
      }
      // Nothing of an answer has gone out yet, so it can be asked again.
      const part = partNamed(refusal.param);
      if (refusal.status === 401 && !isRenewed) {
        isRenewed = true;
        token = await login.renewed(token);
      } else if (
        refusal.code === "subscription_sharing_unsupported_capability" &&
        part &&
        !without.has(part)
      ) {
        without.add(part);
        refused.set(model, without);
      } else if (refusal.status === 503 && waits < WAITS_MS.length) {
        await pause(WAITS_MS[waits], signal);
        waits += 1;
      } else {
        if (refusal.code === "subscription_sharing_usage_limit_exceeded") {
          usedUp = refusal;
          restUntil = Date.now() + REST_MS;
        }
        out.status(refusal.status);
        out.text(refusalText(refusal));
        throw failureOf(refusal);
      }
      if (signal.aborted) return;
    }
  }

  return { offer, refresh, answer };
}

/** Null if it was answered. */
async function ask(
  body: Json,
  token: string,
  out: Out,
  signal: AbortSignal,
): Promise<Refusal | null> {
  let response: Response;
  try {
    response = await fetch(`${API}/responses`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "text/event-stream",
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal,
    });
  } catch {
    throw new Failure("UNREACHABLE", "ChatGPT can't be reached right now.");
  }
  if (!response.ok) {
    const text = await readText(response, 1024 * 1024).catch(() => "");
    return refusalIn(response.status, text, response.headers);
  }
  return pass(response, out);
}

const BROKEN = () =>
  new Failure("BROKEN_OFF", "ChatGPT stopped in the middle of the answer.");

/**
 * Hands the events on as they come, but only once the answer really begins:
 * a refusal can come as an event, too, and then it is asked again.
 */
async function pass(response: Response, out: Out): Promise<Refusal | null> {
  let hasBegun = false;
  let held = "";
  for await (const event of eventsIn(response)) {
    const { type, error, response: whole } = event.data;
    const kind = asText(type);
    if (kind === "error" || kind === "response.failed") {
      const why = kind === "error" ? error || event.data : asObject(whole);
      const refusal = refusalOf(
        500,
        kind === "error" ? why : (asObject(why) || {}).error,
      );
      if (!hasBegun) return refusal;
      throw refusal.code === "subscription_sharing_usage_limit_exceeded"
        ? failureOf(refusal)
        : BROKEN();
    }
    if (!hasBegun && /^response\.(created|queued|in_progress)$/.test(kind)) {
      held += event.text;
      continue;
    }
    if (!hasBegun) out.status(response.status);
    hasBegun = true;
    out.text(held + event.text);
    held = "";
    if (kind === "response.completed" || kind === "response.incomplete") {
      return null;
    }
  }
  // Only those two say that it is whole.
  throw BROKEN();
}

type Event = { text: string; data: Json };

/** Server-sent events, each with its text as it came. */
export async function* eventsIn(response: Response): AsyncGenerator<Event> {
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  let looked = 0;
  let halfBreak = false;
  try {
    for (;;) {
      const { done, value } = await reader.read().catch(() => {
        throw BROKEN();
      });
      let piece = done
        ? decoder.decode()
        : decoder.decode(value, { stream: true });
      if (halfBreak) piece = `\r${piece}`;
      halfBreak = !done && piece.endsWith("\r");
      if (halfBreak) piece = piece.slice(0, -1);
      rest += piece.replace(/\r\n?/g, "\n");
      if (done && rest.trim() !== "") rest += "\n\n";
      let end = rest.indexOf("\n\n", looked);
      while (end >= 0) {
        const text = rest.slice(0, end + 2);
        rest = rest.slice(end + 2);
        const data = dataIn(text);
        if (data) yield { text, data };
        end = rest.indexOf("\n\n");
      }
      looked = Math.max(0, rest.length - 1);
      if (rest.length > MOST_ANSWER) throw BROKEN();
      if (done) return;
    }
  } finally {
    // Tells ChatGPT to stop writing, if it still is.
    reader.cancel().catch(() => undefined);
  }
}

const dataIn = (text: string): Json | null =>
  asObject(
    parsed(
      text
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5))
        .join("\n"),
    ),
  );
