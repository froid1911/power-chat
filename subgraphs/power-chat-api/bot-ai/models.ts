/**
 * The models to choose from: those that write text and use tools. Read live,
 * since they and their prices change every week.
 */
import { createHash } from "node:crypto";
import {
  catalog,
  type Catalog,
  findListed,
  type Listed,
  plainName,
  SOON,
} from "./catalog.js";
import { type OwnModel, ownList } from "./own-list.js";
import { asList, asObject, asText, OPENROUTER, SERVICES } from "./providers.js";
import type { BotModel, KeyProvider } from "./types.js";

type Level = NonNullable<BotModel["suggested"]>;
type Dated = BotModel & { created: number };

const LEVELS: Level[] = ["CHEAP", "GOOD", "BEST"];

/**
 * Families rather than models: of the first one there is anything of, the
 * newest is suggested. A new model of a family takes over by itself.
 */
const HAIKU = /^claude-haiku-[\d.-]+$/;
const SONNET = /^claude-sonnet-[\d.-]+$/;
const OPUS = /^claude-opus-[\d.-]+$/;
const FAMILIES: Record<KeyProvider, Record<Level, RegExp[]>> = {
  OPENROUTER: {
    CHEAP: [HAIKU, /^gpt-[\d.]+-luna$/, /^gemini-[\d.]+-flash-lite$/],
    GOOD: [SONNET, /^gpt-[\d.]+-sol$/],
    BEST: [OPUS, /^gpt-[\d.]+-astra$/],
  },
  ANTHROPIC: { CHEAP: [HAIKU], GOOD: [SONNET], BEST: [OPUS] },
  OPENAI: {
    CHEAP: [/^gpt-[\d.]+-luna$/, /^gpt-[\d.]+-(nano|mini)$/],
    GOOD: [/^gpt-[\d.]+-sol$/, /^gpt-[\d.]+-terra$/],
    BEST: [/^gpt-[\d.]+-astra$/, /^gpt-[\d.]+$/],
  },
  GOOGLE: {
    CHEAP: [/^gemini-[\d.]+-flash-lite$/],
    GOOD: [/^gemini-([\d.]+-)?(helium|hydrogen)$/, /^gemini-[\d.]+-flash$/],
    BEST: [/^gemini-([\d.]+-)?(carbon|argon)$/, /^gemini-[\d.]+-pro$/],
  },
  XAI: {
    CHEAP: [/^grok-[\d.]+-(fast|mini)$/],
    GOOD: [/^grok-[\d.]+$/],
    BEST: [],
  },
};

/** For a model OpenRouter's list doesn't have: does its name sound right? */
const SOUNDS_RIGHT: Record<Exclude<KeyProvider, "OPENROUTER">, RegExp> = {
  OPENAI: /^gpt-\d/,
  ANTHROPIC: /^claude-/,
  GOOGLE: /^gemini-/,
  XAI: /^grok-\d/,
};
const FOR_OTHER_THINGS =
  /audio|banana|codex|computer|cyber|embed|image|imagine|instruct|live|multi-agent|omni|realtime|robotics|search|transcribe|tts|video|voice/;

const HOUR = 3_600_000;

/** For what is missing in a list nobody waits longer than this. */
const PATIENCE_MS = 2_000;

/** After `again` it is asked for once more, and after `until` it is gone. */
type Known = { again: number; until: number; models: Promise<BotModel[]> };
type Lists = Map<string, Known>;
/** One for each way to fetch, so that tests don't share theirs. */
const kept = new WeakMap<typeof fetch, Lists>();

/** Throws an error whose message is for people. */
export function listModels(
  provider: KeyProvider,
  key: string | null,
  request: typeof fetch = fetch,
): Promise<BotModel[]> {
  const mine: Lists = kept.get(request) ?? new Map();
  kept.set(request, mine);
  // OpenRouter's list is the same for everybody.
  const whose =
    provider === "OPENROUTER"
      ? provider
      : `${provider} ${createHash("sha256")
          .update(key ?? "")
          .digest("hex")}`;
  for (const [other, { until }] of mine) {
    if (Date.now() >= until) mine.delete(other);
  }
  const known = mine.get(whose);
  if (known && Date.now() < known.again) return known.models;
  const coming = load(provider, key, request).then(
    (list) => {
      if (!list.isWhole) fresh.again = Date.now() + SOON;
      fresh.models = Promise.resolve(list.models);
      return list.models;
    },
    (error: unknown) => {
      // A failure isn't kept, and takes nothing away that was there.
      mine.delete(whose);
      if (!known) throw error;
      mine.set(whose, { ...known, again: Date.now() + SOON });
      return known.models;
    },
  );
  const until = Date.now() + HOUR;
  const models = known ? soonOr(coming, known.models) : coming;
  const fresh: Known = { again: until, until, models };
  mine.set(whose, fresh);
  return models;
}

/** What comes, or what there was if that takes too long. */
async function soonOr<T>(coming: Promise<T>, before: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(before), PATIENCE_MS);
  });
  try {
    return await Promise.race([coming, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Not whole: something about the models couldn't be looked up. */
async function load(
  provider: KeyProvider,
  key: string | null,
  request: typeof fetch,
): Promise<{ models: BotModel[]; isWhole: boolean }> {
  if (provider === "OPENROUTER") {
    const [list, nothingKept] = await Promise.all([
      catalog(request),
      keepingNothing(request).catch(() => null),
    ]);
    if (!list) throw new Error("OpenRouter can't be reached right now.");
    const models = [...list.values()].filter(fits).map(fromList);
    return {
      models: sorted(provider, models, nothingKept),
      isWhole: nothingKept !== null,
    };
  }
  const { name } = SERVICES[provider];
  if (key === null) {
    throw new Error(`Set a key first. ${name} shows its models only with one.`);
  }
  const [own, list] = await Promise.all([
    ownList(provider, key, request),
    catalog(request),
  ]);
  if (!own.ok) throw new Error(own.message);
  return {
    models: sorted(provider, ownModels(provider, own.models, list), null),
    isWhole: list !== null,
  };
}

/** Not for later, not for pictures, and not a name for something else. */
const fits = (model: Listed) =>
  model.usesTools &&
  model.writesText &&
  model.price !== null &&
  !/^(~|openrouter\/)|:batch$/.test(model.id);

const perMillion = (price: number) => Number((price * 1e6).toFixed(4));

function fromList(listed: Listed): Dated {
  const [, company, name] = /^([^:]+): (.+)$/.exec(listed.name) ?? [];
  const inUsd = listed.price && perMillion(listed.price.in);
  const outUsd = listed.price && perMillion(listed.price.out);
  return {
    id: listed.id,
    name: name ?? listed.name,
    company: company ?? listed.id.split("/")[0],
    keepsNothing: null,
    readsPictures: listed.reads.has("image"),
    readsPdfs: listed.reads.has("file"),
    usesTools: true,
    contextTokens: listed.contextTokens,
    inUsd,
    outUsd,
    perAnswerUsd: perAnswer(inUsd, outUsd),
    suggested: null,
    free: inUsd === 0 && outUsd === 0,
    created: listed.created,
  };
}

/** Three requests for one answer: 24,000 tokens read and 1,500 written. */
const perAnswer = (inUsd: number | null, outUsd: number | null) =>
  inUsd === null || outUsd === null
    ? null
    : Number(((24_000 * inUsd + 1_500 * outUsd) / 1e6).toFixed(6));

function ownModels(
  provider: Exclude<KeyProvider, "OPENROUTER">,
  own: OwnModel[],
  list: Catalog | null,
): Dated[] {
  const found = new Map<string, Dated>();
  // Of the same model with a date and without, the one without.
  for (const model of own.toSorted((a, b) => a.id.length - b.id.length)) {
    const same = plainName(model.id);
    if (found.has(same)) continue;
    const listed = findListed(list, provider, model.id);
    if (
      listed
        ? !listed.usesTools || !listed.writesText
        : !SOUNDS_RIGHT[provider].test(model.id) ||
          FOR_OTHER_THINGS.test(model.id)
    ) {
      continue;
    }
    const known = listed && fromList(listed);
    const inUsd = model.inUsd ?? known?.inUsd ?? null;
    const outUsd = model.outUsd ?? known?.outUsd ?? null;
    found.set(same, {
      id: model.id,
      name: model.name ?? known?.name ?? model.id,
      company: SERVICES[provider].name,
      keepsNothing: null,
      readsPictures: known?.readsPictures ?? provider !== "XAI",
      // The interfaces the other three have for this don't take any.
      // Without the public list nobody knows, and each request looks again.
      readsPdfs: provider === "OPENAI" && (known?.readsPdfs ?? list === null),
      usesTools: true,
      contextTokens: model.contextTokens ?? known?.contextTokens ?? null,
      inUsd,
      outUsd,
      perAnswerUsd: perAnswer(inUsd, outUsd),
      suggested: null,
      free: inUsd === 0 && outUsd === 0,
      created: model.created ?? known?.created ?? 0,
    });
  }
  return [...found.values()];
}

/** The models somebody offers who keeps nothing, and lets them use tools. */
async function keepingNothing(
  request: typeof fetch,
): Promise<ReadonlySet<string> | null> {
  const response = await request(`${OPENROUTER}/endpoints/zdr`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) return null;
  const offers = asList(asObject(await response.json())?.data).map(asObject);
  return offers.length === 0
    ? null
    : new Set(
        offers
          .filter((offer) =>
            asList(offer?.supported_parameters).includes("tools"),
          )
          .map((offer) => asText(offer?.model_id)),
      );
}

function sorted(
  provider: KeyProvider,
  models: Dated[],
  nothingKept: ReadonlySet<string> | null,
): BotModel[] {
  models.sort((a, b) => b.created - a.created || a.id.localeCompare(b.id));
  if (nothingKept) {
    for (const model of models) model.keepsNothing = nothingKept.has(model.id);
  }
  const may = models.filter(
    ({ free, keepsNothing }) => !free && keepsNothing !== false,
  );
  const chosen = new Map<Level, Dated>();
  for (const level of LEVELS) {
    const model = FAMILIES[provider][level]
      .map((family) =>
        may.find(({ id }) => family.test(id.replace(/^.*\//, ""))),
      )
      .find((one) => one !== undefined);
    if (model) chosen.set(level, model);
  }
  addByPrice(chosen, may);
  for (const [level, model] of chosen) model.suggested = level;
  const place = ({ suggested }: BotModel) =>
    suggested === null ? LEVELS.length : LEVELS.indexOf(suggested);
  return models
    .toSorted((a, b) => place(a) - place(b))
    .map(({ created: _, ...model }) => model);
}

/**
 * When a company gives its models new names: of its newest ones, a cheaper, a
 * dearer and one in between, as far as they are missing.
 */
function addByPrice(chosen: Map<Level, Dated>, models: Dated[]): void {
  const cost = (model: Dated) => model.perAnswerUsd ?? 0;
  const newest = models
    .filter(({ perAnswerUsd }) => perAnswerUsd !== null)
    .slice(0, 8)
    .toSorted((a, b) => cost(a) - cost(b));
  const add = (level: Level, model: Dated | undefined) => {
    if (model && !chosen.has(level)) chosen.set(level, model);
  };
  // One whose price nobody knows yet still is a cheap or a dear one.
  const others = () =>
    [...chosen].flatMap(
      ([level, { perAnswerUsd }]) =>
        perAnswerUsd ??
        (level === "CHEAP" ? 0 : level === "BEST" ? Infinity : []),
    );
  add(
    "CHEAP",
    newest.find((model) => others().every((other) => cost(model) < other)),
  );
  add(
    "BEST",
    newest.findLast((model) => others().every((other) => cost(model) > other)),
  );
  const between = newest.filter(
    (model) =>
      cost(model) > Math.min(...others()) &&
      cost(model) < Math.max(...others()),
  );
  add("GOOD", between[between.length >> 1]);
}
