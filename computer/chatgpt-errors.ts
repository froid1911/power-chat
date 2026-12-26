/**
 * What ChatGPT's refusals mean. Taken over from knowledge-vault-app
 * (sidecar/src/gateway/errors.ts), same owner, same licence. The codes:
 * developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery
 */
import { asObject, asText, type Json, parsed } from "./json.js";
import { clock } from "./words.js";
import { Failure, type FailureCode } from "./types.js";

export const USAGE_PAGE = "https://chatgpt.com/settings/usage";

export type Refusal = {
  status: number;
  /** OpenAI's own name for it. */
  code: string;
  /** The part of the question it is about. */
  param: string;
  retryAt: number | null;
};

const CODES: Record<string, { status: number; says?: [FailureCode, string] }> =
  {
    subscription_sharing_usage_limit_exceeded: { status: 429 },
    subscription_sharing_user_not_eligible: {
      status: 403,
      says: [
        "REFUSED",
        "ChatGPT says that this account, or its workspace, can't be used for this. Choose another AI.",
      ],
    },
    subscription_sharing_usage_unavailable: { status: 503 },
    subscription_sharing_user_unavailable: { status: 503 },
    subscription_sharing_unsupported_capability: {
      status: 400,
      says: [
        "REFUSED",
        "ChatGPT doesn't take a part of this question with this model. Try another model.",
      ],
    },
    subscription_sharing_route_not_supported: { status: 403 },
    subscription_sharing_invalid_user: { status: 401 },
    chatpass_v2_scope_not_authorized: {
      status: 403,
      says: ["NOT_SIGNED_IN", "ChatGPT doesn't let Power Chat use the plan."],
    },
    chatpass_v2_invalid_authorization_context: {
      status: 403,
      says: ["NOT_SIGNED_IN", "ChatGPT doesn't let Power Chat use the plan."],
    },
    rate_limit_exceeded: { status: 429 },
    model_not_found: { status: 404 },
    context_length_exceeded: {
      status: 400,
      says: ["REFUSED", "That is more than the model can read at once."],
    },
  };

/** A time as seconds, milliseconds, or in words. */
export function instant(value: unknown): number | null {
  if (typeof value === "number" && value > 0 && Number.isFinite(value)) {
    return value < 1e12 ? value * 1000 : value;
  }
  const at = Date.parse(asText(value));
  return Number.isNaN(at) ? null : at;
}

function retryAtIn(error: Json, headers: Headers | null): number | null {
  const at = instant(error.resets_at);
  if (at) return at;
  const header = (headers && headers.get("retry-after")) || "";
  const wait = Number(error.resets_in_seconds || header || Number.NaN);
  if (wait > 0) return Date.now() + wait * 1000;
  return instant(header);
}

/** `error` is what stands in a body, or in an event of an answer. */
export function refusalOf(
  status: number,
  error: unknown,
  headers: Headers | null = null,
): Refusal {
  const found = asObject(error) || {};
  const code = asText(found.code);
  const known = Object.hasOwn(CODES, code) ? CODES[code] : undefined;
  return {
    status: known ? known.status : status,
    code,
    param: asText(found.param),
    retryAt: retryAtIn(found, headers),
  };
}

export function refusalIn(
  status: number,
  text: string,
  headers: Headers,
): Refusal {
  const body = asObject(parsed(text));
  return refusalOf(status, body && body.error, headers);
}

/** What Power Chat gets to see: names, never sentences. They could quote. */
export const refusalText = ({ code, param }: Refusal): string =>
  JSON.stringify({ error: { code, param } });

/** "18:05", with the day if it isn't today. */
function when(at: number): string {
  const date = new Date(at);
  const today = date.toDateString() === new Date().toDateString();
  return today
    ? clock(date)
    : `${clock(date)} on ${date.toLocaleDateString("en-GB", { day: "numeric", month: "long" })}`;
}

export function failureOf(refusal: Refusal): Failure {
  const { status, code, retryAt } = refusal;
  if (code === "subscription_sharing_usage_limit_exceeded") {
    const again =
      retryAt && retryAt > Date.now()
        ? ` ChatGPT says it goes on at ${when(retryAt)}.`
        : "";
    return new Failure(
      "PLAN_USED_UP",
      `The ChatGPT plan, or its limit for Power Chat, is used up.${again} See ${USAGE_PAGE}`,
      again && retryAt ? new Date(retryAt).toISOString() : null,
    );
  }
  const known = Object.hasOwn(CODES, code) ? CODES[code] : undefined;
  if (known && known.says) return new Failure(...known.says);
  if (status === 401) {
    return new Failure(
      "NOT_SIGNED_IN",
      "ChatGPT doesn't accept the sign-in any more. Sign in again on the computer.",
    );
  }
  if (status === 404) {
    return new Failure(
      "REFUSED",
      "ChatGPT doesn't have this model for this account. Choose another one.",
    );
  }
  if (status === 429) {
    return new Failure(
      "REFUSED",
      "ChatGPT gets too many questions right now. Try again in a minute.",
    );
  }
  if (status >= 500 || status === 408) {
    return new Failure(
      "UNREACHABLE",
      "ChatGPT can't answer right now. Try again in a few minutes.",
    );
  }
  return new Failure("REFUSED", `ChatGPT refused the question (${status}).`);
}
