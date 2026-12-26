/** Is a key good, and what are its limits? Asked before it is kept. */
import { createHash } from "node:crypto";
import { trouble } from "./failures.js";
import { getJson, ownList } from "./own-list.js";
import { asNumber, asObject, asText, OPENROUTER } from "./providers.js";
import type { BotProvider, KeyCheck, KeyFacts } from "./types.js";

/** Where an owner finds their keys. OpenRouter has a page for each. */
const KEY_PAGES: Record<Exclude<BotProvider, "OPENROUTER">, string> = {
  OPENAI: "https://platform.openai.com/api-keys",
  ANTHROPIC: "https://platform.claude.com/keys/api-keys",
  GOOGLE: "https://aistudio.google.com/apikey",
  XAI: "https://console.x.ai",
};

export async function checkKey(
  provider: BotProvider,
  given: string,
  request: typeof fetch = fetch,
): Promise<KeyCheck> {
  const key = given.trim();
  if (provider !== "OPENROUTER") {
    const list = await ownList(provider, key, request);
    if (!list.ok) return refusal(list);
    const facts: KeyFacts = {
      hint: hintOf(key),
      limitUsd: null,
      remainingUsd: null,
      expiresAt: null,
      keyPage: KEY_PAGES[provider],
    };
    return { ok: true, facts };
  }
  const got = await getJson(
    provider,
    `${OPENROUTER}/key`,
    { authorization: `Bearer ${key}` },
    key,
    request,
  );
  if (!got.ok) return refusal(got);
  const data = asObject(got.body.data);
  if (!data) return refusal(trouble(provider, "OTHER"));
  if (data.is_management_key === true || data.is_provisioning_key === true) {
    return {
      ok: false,
      reason: "KEY_REFUSED",
      message:
        "This key is for managing other keys, and can't ask a model. Use an ordinary API key.",
    };
  }
  const ends = Date.parse(asText(data.expires_at));
  return {
    ok: true,
    facts: {
      hint: hintOf(key),
      limitUsd: asNumber(data.limit),
      remainingUsd: asNumber(data.limit_remaining),
      expiresAt: Number.isNaN(ends) ? null : new Date(ends).toISOString(),
      keyPage: keyPageOf(key),
    },
  };
}

const refusal = ({ reason, message }: Extract<KeyCheck, { ok: false }>) => ({
  ok: false as const,
  reason,
  message,
});

/** Opens for the key's owner alone. The key can't be read from it. */
const keyPageOf = (key: string) =>
  `https://openrouter.ai/keys/${createHash("sha256").update(key).digest("hex")}`;

/** Enough to tell two keys apart, and nothing to use one. */
export function hintOf(key: string): string {
  if (key.length < 24) return "…";
  const [begins] =
    /^(?:sk-or-v1-|sk-ant-[a-z]+\d*-|sk-proj-|sk-svcacct-|sk-|xai-|AIza)/.exec(
      key,
    ) ?? [""];
  return `${begins}…${key.slice(-4)}`;
}
