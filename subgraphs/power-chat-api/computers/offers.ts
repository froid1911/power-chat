/** What a computer says that it lends, checked: it could say anything. */
import type { BotModel, ComputerProvider } from "../bot-ai/types.js";
import { asList, asNumber, asObject, asText } from "../bot-ai/providers.js";
import { line } from "../bots/input.js";

export type OfferedModel = {
  id: string;
  name: string;
  contextTokens: number | null;
  readsPictures: boolean;
  usesTools: boolean;
};
export type Offer = {
  id: string;
  kind: ComputerProvider;
  /** "ChatGPT Plus", "Ollama" */
  title: string;
  ready: boolean;
  problem: string | null;
  models: OfferedModel[];
};

const MOST_OFFERS = 10;
const MOST_MODELS = 50;

/** A line of text, or empty if there is nothing to use. */
export const short = (value: unknown, most: number): string =>
  line(asText(value)).slice(0, most).trim();

export function offersIn(given: unknown): Offer[] {
  const offers = new Map<string, Offer>();
  for (const entry of asList(given).slice(0, MOST_OFFERS)) {
    const offer = asObject(entry);
    const id = asText(offer?.id);
    const kind = offer?.kind;
    if (!offer || !/^[\w:.-]{1,64}$/.test(id) || offers.has(id)) continue;
    if (kind !== "CHATGPT" && kind !== "LOCAL") continue;
    offers.set(id, {
      id,
      kind,
      title:
        short(offer.title, 60) || (kind === "CHATGPT" ? "ChatGPT" : "A model"),
      ready: offer.ready === true,
      problem: short(offer.problem, 300) || null,
      models: asList(offer.models).slice(0, MOST_MODELS).flatMap(modelIn),
    });
  }
  return [...offers.values()];
}

function modelIn(entry: unknown): OfferedModel[] {
  const model = asObject(entry);
  const id = asText(model?.id);
  // As it is: the computer has to know it again.
  if (!model || !id.trim() || id.length > 255) return [];
  const tokens = asNumber(model.contextTokens);
  return [
    {
      id,
      name: short(model.name, 200) || short(id, 200),
      contextTokens:
        tokens !== null && tokens >= 1 && tokens < 2 ** 31
          ? Math.floor(tokens)
          : null,
      readsPictures: model.pictures === true,
      // Only a computer that knows it can't says so.
      usesTools: model.tools !== false,
    },
  ];
}

/** Its models, as the ones of the companies are shown. */
export const modelsOf = ({ kind, title, models }: Offer): BotModel[] =>
  models.map((model) => ({
    ...model,
    company: kind === "CHATGPT" ? "OpenAI" : title,
    // What stays on the computer is kept by nobody else.
    keepsNothing: kind === "LOCAL" ? true : null,
    readsPdfs: kind === "CHATGPT",
    inUsd: 0,
    outUsd: 0,
    perAnswerUsd: 0,
    suggested: null,
    free: true,
  }));
