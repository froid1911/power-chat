/** The models a service itself says a key may use. Asking costs nothing. */
import { looksLikeKey, trouble, type Trouble, troubleOf } from "./failures.js";
import { asList, asNumber, asObject, asText, type Json } from "./providers.js";
import type { BotProvider, KeyProvider } from "./types.js";

type Direct = Exclude<KeyProvider, "OPENROUTER">;

export type OwnModel = {
  id: string;
  name: string | null;
  /** Seconds, as in OpenRouter's list. */
  created: number | null;
  contextTokens: number | null;
  /** Dollars for a million tokens. */
  inUsd: number | null;
  outUsd: number | null;
};

const LISTS: Record<
  Direct,
  { url: string; headers: (key: string) => Record<string, string> }
> = {
  OPENAI: {
    url: "https://api.openai.com/v1/models",
    headers: (key) => ({ authorization: `Bearer ${key}` }),
  },
  ANTHROPIC: {
    url: "https://api.anthropic.com/v1/models?limit=1000",
    headers: (key) => ({ "x-api-key": key, "anthropic-version": "2023-06-01" }),
  },
  GOOGLE: {
    url: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
    headers: (key) => ({ "x-goog-api-key": key }),
  },
  XAI: {
    url: "https://api.grok.com/v1/models",
    headers: (key) => ({ authorization: `Bearer ${key}` }),
  },
};

export async function ownList(
  provider: Direct,
  key: string,
  request: typeof fetch,
): Promise<{ ok: true; models: OwnModel[] } | Trouble> {
  const { url, headers } = LISTS[provider];
  const got = await getJson(provider, url, headers(key), key, request);
  if (!got.ok) return got;
  const list = asList(got.body.data ?? got.body.models);
  return { ok: true, models: list.flatMap(ownFrom) };
}

/** Asks for something with a key, and says in words why there is nothing. */
export async function getJson(
  provider: BotProvider,
  url: string,
  headers: Record<string, string>,
  key: string,
  request: typeof fetch,
): Promise<{ ok: true; body: Json } | Trouble> {
  if (!looksLikeKey(key)) return trouble(provider, "KEY_REFUSED");
  try {
    const response = await request(url, {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
    const body: unknown = await response.json().catch((error: unknown) => {
      // What broke off on its way says nothing about the key.
      if (response.ok && !(error instanceof SyntaxError)) throw error;
      return null;
    });
    if (!response.ok) {
      return troubleOf(provider, response.status, body, response.headers);
    }
    const whole = asObject(body);
    return whole ? { ok: true, body: whole } : trouble(provider, "OTHER");
  } catch (error) {
    const late = (error as Error).name === "TimeoutError";
    return trouble(provider, late ? "TIMEOUT" : "UNREACHABLE");
  }
}

/** xAI has its prices in cents for a hundred million tokens. */
const fromCents = (value: unknown): number | null => {
  const cents = asNumber(value);
  return cents === null ? null : cents / 10_000;
};

function ownFrom(entry: unknown): OwnModel[] {
  const model = asObject(entry);
  const id = (asText(model?.id) || asText(model?.name)).replace(
    /^models\//,
    "",
  );
  if (!model || !id) return [];
  // Google says what a model is for.
  const uses = model.supportedGenerationMethods;
  if (uses !== undefined && !asList(uses).includes("generateContent")) {
    return [];
  }
  const since = Date.parse(asText(model.created_at));
  return [
    {
      id,
      name: asText(model.display_name) || asText(model.displayName) || null,
      created:
        asNumber(model.created) ?? (Number.isNaN(since) ? null : since / 1000),
      contextTokens:
        asNumber(model.max_input_tokens) ??
        asNumber(model.inputTokenLimit) ??
        asNumber(model.context_length),
      inUsd: fromCents(model.prompt_text_token_price),
      outUsd: fromCents(model.completion_text_token_price),
    },
  ];
}
