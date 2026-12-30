/**
 * OpenRouter's public list of models. It needs no key and has the prices of
 * the other services' models too, so what an answer cost can be worked out
 * where the service doesn't tell.
 */
import {
  asList,
  asNumber,
  asObject,
  asText,
  OPENROUTER,
  SERVICES,
} from "./providers.js";
import type { BotProvider } from "./types.js";

/** Dollars for one token. */
export type Price = {
  in: number;
  out: number;
  cached: number;
  /** Some services take more for what they keep for the next request. */
  kept: number;
};

export type Listed = {
  id: string;
  name: string;
  created: number;
  contextTokens: number | null;
  mostOut: number | null;
  reads: ReadonlySet<string>;
  /** And nothing else. */
  writesText: boolean;
  usesTools: boolean;
  /** Null: it depends on where the request ends up. */
  price: Price | null;
  /** What a longer request costs, from so many tokens. */
  longer: Array<{ from: number; price: Price }>;
  ends: string | null;
};

export type Catalog = ReadonlyMap<string, Listed>;

const HOUR = 3_600_000;
/** After a failure: not again with every question, nor only in an hour. */
export const SOON = 60_000;

type Kept = {
  at: number;
  catalog: Catalog | null;
  coming: Promise<Catalog | null> | null;
};

/** One for each way to fetch, so that tests don't share theirs. */
const kept = new WeakMap<typeof fetch, Kept>();

export async function catalog(
  request: typeof fetch = fetch,
): Promise<Catalog | null> {
  let mine = kept.get(request);
  if (!mine) {
    mine = { at: 0, catalog: null, coming: null };
    kept.set(request, mine);
  }
  const age = Date.now() - mine.at;
  if (mine.at > 0 && age < (mine.catalog ? HOUR : SOON)) return mine.catalog;
  const own = mine;
  own.coming ??= load(request)
    .catch(() => null)
    .then((fresh) => {
      own.at = Date.now();
      own.catalog = fresh ?? own.catalog;
      own.coming = null;
      return own.catalog;
    });
  // Prices an hour old are better than waiting.
  return own.catalog ?? own.coming;
}

async function load(request: typeof fetch): Promise<Catalog | null> {
  const response = await request(`${OPENROUTER}/models`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) return null;
  const list = asList(asObject(await response.json())?.data);
  const found = new Map<string, Listed>();
  for (const entry of list) {
    const listed = listedFrom(entry);
    if (listed) found.set(listed.id, listed);
  }
  return found.size === 0 ? null : found;
}

const priceOf = (value: unknown): number | null => {
  const price = typeof value === "string" ? Number(value) : asNumber(value);
  return price !== null && Number.isFinite(price) && price >= 0 ? price : null;
};

function pricesIn(given: unknown, otherwise?: Price): Price | null {
  const all = asObject(given);
  const into = priceOf(all?.prompt) ?? otherwise?.in ?? null;
  const out = priceOf(all?.completion) ?? otherwise?.out ?? null;
  if (into === null || out === null) return null;
  return {
    in: into,
    out,
    cached: priceOf(all?.input_cache_read) ?? into,
    kept: priceOf(all?.input_cache_write) ?? into,
  };
}

function listedFrom(entry: unknown): Listed | null {
  const model = asObject(entry);
  const id = asText(model?.id);
  if (!model || !id) return null;
  const architecture = asObject(model.architecture);
  const top = asObject(model.top_provider);
  const pricing = asObject(model.pricing);
  const price = pricesIn(pricing);
  return {
    id,
    name: asText(model.name) || id,
    created: asNumber(model.created) ?? 0,
    contextTokens: asNumber(model.context_length),
    mostOut: asNumber(top?.max_completion_tokens),
    reads: new Set(asList(architecture?.input_modalities).map(asText)),
    writesText: asList(architecture?.output_modalities).join() === "text",
    usesTools: asList(model.supported_parameters).includes("tools"),
    price,
    longer: price
      ? asList(pricing?.overrides).flatMap((override) => {
          const from = asNumber(asObject(override)?.min_prompt_tokens);
          const more = pricesIn(override, price);
          return from === null || more === null ? [] : [{ from, price: more }];
        })
      : [],
    ends: asText(model.expiration_date) || null,
  };
}

/**
 * The same model in OpenRouter's list, if that is certain: apart from dots and
 * a date at the end, the names must be the same.
 */
export function findListed(
  list: Catalog | null,
  provider: BotProvider,
  model: string,
): Listed | null {
  if (!list) return null;
  if (provider === "OPENROUTER") return list.get(model) ?? null;
  const { prefix } = SERVICES[provider];
  const direct = list.get(prefix + model);
  if (direct) return direct;
  const wanted = plainName(model);
  for (const listed of list.values()) {
    if (
      listed.id.startsWith(prefix) &&
      plainName(listed.id.slice(prefix.length)) === wanted
    ) {
      return listed;
    }
  }
  return null;
}

/** `claude-haiku-4-5-20251001` is OpenRouter's `claude-haiku-4.5`. */
export const plainName = (model: string) =>
  model
    .replace(/^models\//, "")
    .replace(/-(20\d{6}|20\d\d-\d\d-\d\d)$/, "")
    .replaceAll(".", "-")
    .toLowerCase();

export type Tokens = { in: number; out: number; cached: number; kept: number };

export function costOf(listed: Listed | null, tokens: Tokens): number | null {
  if (!listed?.price) return null;
  let price = listed.price;
  let from = 0;
  for (const longer of listed.longer) {
    if (tokens.in >= longer.from && longer.from >= from) {
      ({ price, from } = longer);
    }
  }
  const cached = Math.min(tokens.cached, tokens.in);
  const keeps = Math.min(tokens.kept, tokens.in - cached);
  return (
    (tokens.in - cached - keeps) * price.in +
    cached * price.cached +
    keeps * price.kept +
    tokens.out * price.out
  );
}
