/**
 * What went wrong, in words for people. A service's own words are looked at
 * and never passed on: they can repeat the key, or what was asked.
 */
import {
  asList,
  asNumber,
  asObject,
  asText,
  type Json,
  SERVICES,
} from "./providers.js";
import type { BotProvider, Failure, FailReason } from "./types.js";

/** `again`: it may work in a moment. `waitMs`: as long as the service asks. */
export type Trouble = Failure & { again: boolean; waitMs: number | null };

const TEXTS: Record<FailReason, (service: string) => string> = {
  KEY_REFUSED: (it) =>
    `${it} doesn't accept the key. It may have ended or been deleted. Set a new one.`,
  NO_CREDIT: (it) =>
    `The ${it} account has no credit left. Once credit is added there, it works again.`,
  KEY_LIMIT: (it) => `The spending limit of this ${it} key is used up.`,
  BUSY: (it) => `${it} is too busy right now. Try again in a few minutes.`,
  MODEL_GONE: () =>
    "This model isn't available, or not with this key. Choose another one.",
  NOT_PRIVATE: () =>
    "Nobody offers this model without keeping or using what is sent. Choose another model, or allow providers that keep it.",
  BLOCKED: () => "The AI refused to answer this.",
  TOO_LONG: () =>
    "That is more than the model can read at once. Ask about less, or choose a model that reads more.",
  BROKEN_OFF: () => "The answer broke off halfway. Try again.",
  TIMEOUT: () => "The AI took too long. Try again.",
  STOPPED: () => "Stopped.",
  UNREACHABLE: (it) => `${it} can't be reached right now. Try again later.`,
  TOO_DEAR: () =>
    "This would cost more than one answer may. Ask for something smaller.",
  COMPUTER_OFF: () => "The computer that it thinks on is off.",
  SIGNED_OUT: (it) => `The sign-in to ${it} has ended.`,
  PLAN_USED_UP: (it) => `The ${it} plan is used up for now.`,
  OTHER: (it) => `${it} couldn't answer this. Try again, or another model.`,
};

export function trouble(
  provider: BotProvider,
  reason: FailReason,
  more: {
    message?: string;
    retryAt?: string | null;
    again?: boolean;
    waitMs?: number | null;
  } = {},
): Trouble {
  return {
    ok: false,
    reason,
    message: more.message ?? TEXTS[reason](SERVICES[provider].name),
    ...(more.retryAt ? { retryAt: more.retryAt } : {}),
    again: more.again ?? false,
    waitMs: more.waitMs ?? null,
  };
}

/** Why a request that somebody else takes to the AI came to nothing. */
export class Failed extends Error {
  constructor(
    readonly reason: FailReason,
    readonly retryAt: string | null = null,
  ) {
    super(reason);
  }
}

/** The wait a Retry-After header asks for. */
function askedWait(headers: Headers | null): number | null {
  const header = headers?.get("retry-after");
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const at = Date.parse(header);
  return Number.isNaN(at) ? null : Math.max(0, at - Date.now());
}

/** The same where a service says it in its answer, as Google does. */
function toldWait({ message, details }: ReturnType<typeof said>) {
  const delay = details.map((detail) => asText(detail?.retryDelay)).join("");
  const found =
    /^([\d.]+)(s)$/.exec(delay) ?? /retry in ([\d.]+)(m?s)\b/.exec(message);
  if (!found) return null;
  const wait = Math.ceil(Number(found[1]) * (found[2] === "s" ? 1000 : 1));
  return Number.isFinite(wait) ? wait : null;
}

/** OpenRouter says in milliseconds when its own limits begin afresh. */
function resetAt(headers: Headers | null): number | null {
  const at = Number(headers?.get("x-ratelimit-reset") ?? Number.NaN);
  return at > 1e12 && at < 1e14 ? at : null;
}

const soon = (waitMs: number | null) =>
  waitMs === null ? null : new Date(Date.now() + waitMs).toISOString();

/** What a service said, in whichever of its shapes. */
function said(body: unknown) {
  // Google puts it into a list; xAI has the text where others have an object.
  const whole = asObject(Array.isArray(body) ? body[0] : body);
  const error = asObject(whole?.error);
  const more = asObject(error?.metadata) ?? {};
  const details = asList(error?.details).map(asObject);
  return {
    message: asText(error?.message) || asText(whole?.error),
    more,
    details,
    /** Every short name for the fault. The numbers among them are left out. */
    names: [
      whole?.code,
      whole?.error_type,
      error?.type,
      error?.code,
      error?.status,
      more.error_type,
      more.reason,
      ...details.map((detail) => detail?.reason),
    ]
      .map(asText)
      .join(" ")
      .toLowerCase(),
    code: asNumber(error?.code),
  };
}

const TOO_MUCH =
  /context.?(length|window)|maximum context|token limit|too many tokens|prompt is too long|input is too long|reduce the length|string_too_long|payload_too_large/;
const KEY_WRONG =
  /api.?key|x-api-key|invalid_api_key|authentication|unauthenticated/;
// Google says "check your plan and billing details" at any short limit, too.
const NO_MONEY =
  /insufficient.?(quota|credit|fund|balance)|credit balance|billing(?! details)|payment_required|(no|any|out of) credits|used all available credits/;
/** Google's names for limits that a few minutes don't help with. */
const OF_A_DAY = /PerDay|Daily/;
const REFUSED =
  /content_policy|content_filter|refusal|moderation|safety|flagged|usage policy|request blocked/;

/**
 * Why a service said no. `status` is that of the answer, or the one inside an
 * answer that had already begun.
 */
export function troubleOf(
  provider: BotProvider,
  status: number,
  body: unknown,
  headers: Headers | null = null,
): Trouble {
  if (provider === "CHATGPT" && /usage_limit/.test(said(body).names)) {
    return trouble(provider, "PLAN_USED_UP", { retryAt: planResetAt(body) });
  }
  const found = refusalOf(provider, status, body, headers);
  if (SERVICES[provider].ask !== null) return found;
  // On somebody's own computer there is neither a key nor a bill.
  const { reason } = found;
  const isMoney = reason === "NO_CREDIT" || reason === "KEY_LIMIT";
  if (!isMoney && reason !== "KEY_REFUSED") return found;
  // A plan that may not be used for this is no sign-in that ended.
  const isRefused = reason === "KEY_REFUSED" && status === 403;
  if (provider === "LOCAL" || isRefused) return trouble(provider, "OTHER");
  return trouble(provider, isMoney ? "PLAN_USED_UP" : "SIGNED_OUT");
}

/** When a used-up plan goes on, if ChatGPT says so. */
function planResetAt(body: unknown): string | null {
  const error = asObject(asObject(body)?.error);
  const inSeconds = asNumber(error?.resets_in_seconds);
  const at =
    inSeconds === null
      ? (asNumber(error?.resets_at) ?? 0) * 1000
      : Date.now() + inSeconds * 1000;
  return at > Date.now() && at < 1e14 ? new Date(at).toISOString() : null;
}

function refusalOf(
  provider: BotProvider,
  status: number,
  body: unknown,
  headers: Headers | null,
): Trouble {
  const told = said(body);
  const { message, more, details, names, code } = told;
  const words = `${names} ${message.toLowerCase()}`;
  const make = (
    reason: FailReason,
    extra: Parameters<typeof trouble>[2] = {},
  ) => trouble(provider, reason, extra);
  const waitMs = askedWait(headers);
  const kind = status >= 200 && status < 300 ? (code ?? 500) : status;

  // OpenRouter names the limit. A used-up one is no reason to distrust a key.
  const limit = asText(more.limit_source);
  if (limit === "openrouter_in_flight_budget") {
    return make("BUSY", { again: true, waitMs, retryAt: soon(waitMs) });
  }
  if (limit === "openrouter_credits") return make("NO_CREDIT");
  if (
    /^openrouter_(key_limit|guardrail_budget|workspace_budget)$/.test(limit) ||
    ((kind === 402 || kind === 403) &&
      /(key|budget|spend\w*) limit|limit exceeded/.test(words))
  ) {
    return make("KEY_LIMIT", {
      retryAt: asText(more.resets_at) || null,
      ...(limit === "" || limit === "openrouter_key_limit"
        ? {}
        : {
            message: `A spending limit of the ${SERVICES[provider].name} account is used up.`,
          }),
    });
  }
  if (kind === 402 || NO_MONEY.test(words)) return make("NO_CREDIT");
  if (kind === 401) return make("KEY_REFUSED");
  if (kind === 429) {
    const limits = details.flatMap((detail) => asList(detail?.violations));
    if (limits.some((one) => OF_A_DAY.test(asText(asObject(one)?.quotaId)))) {
      return make("KEY_LIMIT", {
        message: `The daily limit of the ${SERVICES[provider].name} account is used up.`,
      });
    }
    const resets = resetAt(headers);
    const wait =
      waitMs ?? (resets === null ? toldWait(told) : resets - Date.now());
    return make("BUSY", {
      again: headers?.get("x-should-retry") !== "false",
      waitMs: wait,
      retryAt: soon(wait),
    });
  }
  if (REFUSED.test(words) || Array.isArray(more.reasons)) {
    return make("BLOCKED");
  }
  if (kind === 403) {
    // At OpenRouter that is a rule of the account; elsewhere it is the key.
    if (provider === "OPENROUTER") return make("BLOCKED");
    return make("KEY_REFUSED", {
      message: `${SERVICES[provider].name} knows this key, but it isn't allowed to do what a bot needs. Use another one.`,
    });
  }
  if (kind === 413 || TOO_MUCH.test(words)) return make("TOO_LONG");
  if (kind === 400 || kind === 404 || kind === 422) {
    const step = asText(more.failed_routing_step).toLowerCase();
    if (/data policy/.test(step) || /data policy|data retention/.test(words)) {
      return make("NOT_PRIVATE");
    }
    if (/image/.test(step) || /support image(s| input)/.test(words)) {
      return make("OTHER", {
        message: "This model can't read pictures. Choose one that does.",
      });
    }
    if (/tool/.test(step) || /support tool(s| use)/.test(words)) {
      return make("OTHER", {
        message: "This model can't use a bot's tools. Choose another one.",
      });
    }
    if (provider !== "OPENROUTER" && KEY_WRONG.test(words)) {
      return make("KEY_REFUSED");
    }
    if (kind === 404 || /model/.test(words)) {
      if (
        kind === 404 ||
        /not (a )?valid|not found|not exist|no endpoints|unknown|unsupported model|not supported/.test(
          words,
        )
      ) {
        return make("MODEL_GONE");
      }
    }
    return make("OTHER");
  }
  if (kind === 408 || kind === 504) {
    return make("TIMEOUT", { again: true, waitMs });
  }
  if (kind === 409 || kind === 425 || kind >= 500) {
    return make("BUSY", { again: true, waitMs, retryAt: soon(waitMs) });
  }
  return make("OTHER");
}

/** The error in an answer that began well, if there is one. */
export function errorIn(event: Json): Json | null {
  if (asObject(event.error) || asText(event.error)) return event;
  // OpenAI's Responses have two ways of their own.
  if (event.type === "error") return { error: event };
  const failed = asObject(event.response);
  if (event.type === "response.failed") {
    return { error: failed?.error ?? {}, error_type: failed?.error_type };
  }
  const choice = asObject(asList(event.choices)[0]);
  return asObject(choice?.error) ? choice : null;
}

/** What can't be in a header isn't a key, and an error would quote it. */
export const looksLikeKey = (key: string) => /^[\x21-\x7e]{8,}$/.test(key);

/** For what a program says: the key isn't in it, whoever put it there. */
export function without(key: string, text: string): string {
  return key.length < 8 ? text : text.replaceAll(key, "…");
}
