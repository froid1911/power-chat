/** Turns speech into text, at OpenRouter or a server with the same interface. */

export type TranscriptionConfig = {
  url: string;
  model: string;
  key: string;
  language: string;
};

const OPENROUTER = "https://openrouter.ai/api/v1";

export function transcriptionConfig(
  env: Record<string, string | undefined> = process.env,
): TranscriptionConfig | null {
  const given = env.TRANSCRIPTION_URL?.trim() || OPENROUTER;
  if (!URL.canParse(given) || !/^https?:/i.test(given)) return null;
  // However it is spelled, OpenRouter is OpenRouter, and its rules apply.
  const url = /(^|\.)openrouter\.ai\.?$/i.test(new URL(given).hostname)
    ? OPENROUTER
    : given.replace(/\/+$/, "");
  const own = env.TRANSCRIPTION_API_KEY?.trim();
  // OpenRouter's key is for OpenRouter, not for whatever address is set.
  const key =
    own || (url === OPENROUTER ? env.OPENROUTER_API_KEY?.trim() : undefined);
  if (!key) return null;
  return {
    url,
    key,
    model: env.TRANSCRIPTION_MODEL?.trim() || "cohere/transcribe-2",
    language: env.TRANSCRIPTION_LANGUAGE?.trim() || "en",
  };
}

/** Who gets to hear the audio, for people who are asked to agree. */
export function transcribedBy(config: TranscriptionConfig): string {
  if (config.url !== OPENROUTER) return new URL(config.url).hostname;
  return config.model.startsWith("cohere/")
    ? "OpenRouter and Cohere, who don't keep it"
    : `OpenRouter and a provider of ${config.model}, who don't keep it`;
}

/** `all`: it isn't about this piece; no other would do better now. */
export class TranscriptionError extends Error {
  constructor(
    message: string,
    readonly all: boolean,
  ) {
    super(message);
  }
}

const REASONS: Record<number, string> = {
  401: "The transcription service doesn't accept our key. Ask whoever looks after your workspace.",
  402: "The transcription budget is used up.",
  // OpenRouter also says this when the key's own limit is used up.
  403: "The transcription service refuses our key, or its limit is used up. Ask whoever looks after your workspace.",
  404: "The transcription model isn't available without storing the audio.",
  429: "The transcription service is busy.",
};

export type Transcribe = (file: Buffer) => Promise<string>;

export function transcriber(
  config: TranscriptionConfig,
  request: typeof fetch = fetch,
): Transcribe {
  return async (file) => {
    const form = new FormData();
    form.set("model", config.model);
    form.set("language", config.language);
    form.set("response_format", "json");
    if (config.url === OPENROUTER) {
      // Only providers that keep nothing. If there is none, the call fails.
      form.set(
        "provider",
        JSON.stringify({ zdr: true, data_collection: "deny" }),
      );
    }
    form.set(
      "file",
      new Blob([new Uint8Array(file)], { type: "audio/ogg" }),
      "speech.ogg",
    );
    let response: Response;
    try {
      response = await request(`${config.url}/audio/transcriptions`, {
        method: "POST",
        headers: { authorization: `Bearer ${config.key}` },
        body: form,
        signal: AbortSignal.timeout(90_000),
      });
    } catch (error) {
      // One piece may take too long; that says nothing about the others.
      const slow = (error as Error).name === "TimeoutError";
      throw new TranscriptionError(
        slow
          ? "The transcription service took too long."
          : "The transcription service can't be reached.",
        !slow,
      );
    }
    if (!response.ok) {
      const reason = REASONS[response.status];
      console.warn(
        `[power-chat] the transcription service answered ${response.status}`,
      );
      throw new TranscriptionError(
        reason ?? "The transcription service couldn't do it.",
        reason !== undefined,
      );
    }
    const said = (await response.json().catch(() => null)) as {
      text?: unknown;
    } | null;
    if (typeof said?.text !== "string") {
      throw new TranscriptionError(
        "The transcription service gave no text.",
        false,
      );
    }
    return said.text.trim();
  };
}
