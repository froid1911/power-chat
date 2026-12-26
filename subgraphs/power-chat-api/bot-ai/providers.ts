/** The services a bot can think with. Their addresses are fixed. */
import type { BotProvider } from "./types.js";

export const OPENROUTER = "https://openrouter.ai/api/v1";

type Service = {
  /** As people know it. */
  name: string;
  /** Where a question goes. Null: its computer knows. */
  ask: string | null;
  /**
   * OpenAI's newer models use tools only through its Responses interface; the
   * others have the older chat completions, some of them nothing else.
   */
  format: "CHAT" | "RESPONSES";
  /** Its models in OpenRouter's list, which has the prices of all of them. */
  prefix: string;
};

export const SERVICES: Record<BotProvider, Service> = {
  OPENROUTER: {
    name: "OpenRouter",
    ask: `${OPENROUTER}/chat/completions`,
    format: "CHAT",
    prefix: "",
  },
  OPENAI: {
    name: "OpenAI",
    ask: "https://api.openai.com/v1/responses",
    format: "RESPONSES",
    prefix: "openai/",
  },
  ANTHROPIC: {
    name: "Anthropic",
    ask: "https://api.anthropic.com/v1/chat/completions",
    format: "CHAT",
    prefix: "anthropic/",
  },
  GOOGLE: {
    name: "Google",
    ask: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    format: "CHAT",
    prefix: "google/",
  },
  XAI: {
    name: "xAI",
    ask: "https://api.grok.com/v1/chat/completions",
    format: "CHAT",
    prefix: "x-ai/",
  },
  CHATGPT: { name: "ChatGPT", ask: null, format: "RESPONSES", prefix: "" },
  LOCAL: { name: "The model", ask: null, format: "CHAT", prefix: "" },
};

/** Only providers that keep nothing. If a model has none, the call fails. */
export const KEEPS_NOTHING = { zdr: true, data_collection: "deny" } as const;

/** Whatever a service sends back: read with care, never shown. */
export type Json = Record<string, unknown>;

export const asObject = (value: unknown): Json | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : null;

export const asList = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];

export const asText = (value: unknown): string =>
  typeof value === "string" ? value : "";

export const asNumber = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
