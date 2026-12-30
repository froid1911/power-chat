/** Makes a picture at OpenRouter, with a model that can do that. */
import { within, Silence } from "./events.js";
import { looksLikeKey, trouble, type Trouble, troubleOf } from "./failures.js";
import {
  asList,
  asNumber,
  asObject,
  asText,
  KEEPS_NOTHING,
  OPENROUTER,
} from "./providers.js";
import type { PictureOptions, PictureResult } from "./types.js";

/**
 * Families, the best for the money first; the newest of each is asked. The
 * next one is, where a family has nobody who keeps nothing.
 */
const FAMILIES = [
  /^google\/gemini-nano-banana-[\d.]+$/,
  /^google\/gemini-[\d.]+-flash(-lite)?-image$/,
  /^microsoft\/mai-image-[\d.]+-flash$/,
  /^openai\/gpt-image-[\d.]+(-[a-z]+)?$/,
];

const TIME_MS = 180_000;
const HOUR = 3_600_000;

const kept = new WeakMap<typeof fetch, { at: number; models: string[] }>();

async function modelsFor(request: typeof fetch): Promise<string[]> {
  const known = kept.get(request);
  if (known && Date.now() - known.at < HOUR) return known.models;
  const response = await request(`${OPENROUTER}/images/models`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`${response.status}`);
  const list = asList(asObject(await response.json())?.data)
    .map(asObject)
    .toSorted(
      (a, b) => (asNumber(b?.created) ?? 0) - (asNumber(a?.created) ?? 0),
    )
    .map((model) => asText(model?.id));
  const models = FAMILIES.flatMap(
    (family) => list.find((id) => family.test(id)) ?? [],
  );
  if (models.length > 0) kept.set(request, { at: Date.now(), models });
  return models;
}

export async function makePicture(
  options: PictureOptions,
): Promise<PictureResult> {
  const { signal } = options;
  let stop: () => void = () => undefined;
  const stopped = new Promise<never>((_, reject) => {
    stop = () => reject(new Error("stopped"));
  });
  stopped.catch(() => undefined);
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  const leaving = new AbortController();
  try {
    const result = await within(
      make(options, leaving.signal),
      TIME_MS,
      stopped,
    );
    return result.ok ? result : plain(result);
  } catch (error) {
    if (signal.aborted) return plain(trouble("OPENROUTER", "STOPPED"));
    return plain(
      trouble(
        "OPENROUTER",
        error instanceof Silence ? "TIMEOUT" : "UNREACHABLE",
      ),
    );
  } finally {
    signal.removeEventListener("abort", stop);
    leaving.abort();
  }
}

type Made = Extract<PictureResult, { ok: true }>;
type Unmade = Trouble & { costUsd?: number };

const plain = ({ reason, message, costUsd }: Unmade) => ({
  ok: false as const,
  reason,
  message,
  ...(costUsd ? { costUsd } : {}),
});

async function make(
  { key, prompt, strictPrivacy, fetch: request = fetch }: PictureOptions,
  signal: AbortSignal,
): Promise<Made | Unmade> {
  if (!looksLikeKey(key)) return trouble("OPENROUTER", "KEY_REFUSED");
  const nobody = trouble("OPENROUTER", "MODEL_GONE", {
    message: strictPrivacy
      ? "Nobody makes pictures right now without keeping what is sent."
      : "There is no model for pictures right now.",
  });
  let busy: Trouble | null = null;
  for (const model of await modelsFor(request)) {
    if (signal.aborted) break;
    const response = await request(`${OPENROUTER}/images`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        prompt,
        ...(strictPrivacy ? { provider: KEEPS_NOTHING } : {}),
      }),
      signal,
      redirect: "error",
    });
    const given: Promise<unknown> = response.json();
    // A refusal says enough with its number. A picture has to come whole.
    const body = asObject(
      await (response.ok ? given : given.catch(() => null)),
    );
    if (response.ok && !body?.error) return madeFrom(body);
    const why = troubleOf(
      "OPENROUTER",
      response.status,
      body,
      response.headers,
    );
    if (why.reason === "BUSY") busy = why;
    else if (!/^(NOT_PRIVATE|MODEL_GONE)$/.test(why.reason)) return why;
  }
  return busy ?? nobody;
}

function madeFrom(body: ReturnType<typeof asObject>): Made | Unmade {
  const image = asObject(asList(body?.data)[0]);
  const bytes = new Uint8Array(Buffer.from(asText(image?.b64_json), "base64"));
  const mimeType = kindOf(bytes);
  const usage = asObject(body?.usage);
  const theirs =
    usage?.is_byok === true
      ? asNumber(asObject(usage.cost_details)?.upstream_inference_cost)
      : null;
  const costUsd = (asNumber(usage?.cost) ?? 0) + (theirs ?? 0);
  if (!mimeType) {
    const why = trouble("OPENROUTER", "OTHER", {
      message: "No picture came of it. Describe it in another way.",
    });
    return { ...why, costUsd };
  }
  return { ok: true, bytes, mimeType, costUsd };
}

/** By how it begins, not by what somebody says it is. */
function kindOf(bytes: Uint8Array): string | null {
  const head = Buffer.from(bytes.subarray(0, 12)).toString("latin1");
  if (head.startsWith("\x89PNG")) return "image/png";
  if (head.startsWith("\xff\xd8\xff")) return "image/jpeg";
  return head.startsWith("RIFF") && head.endsWith("WEBP") ? "image/webp" : null;
}
