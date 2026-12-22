import { describe, expect, it } from "vitest";
import {
  transcribedBy,
  transcriber,
  transcriptionConfig,
} from "./transcribe.js";

const config = transcriptionConfig({ OPENROUTER_API_KEY: "or" })!;
const answering =
  (response: () => Response, seen: Array<[string, RequestInit]> = []) =>
  (url: unknown, init?: RequestInit) => {
    seen.push([String(url), init!]);
    return Promise.resolve(response());
  };

describe("the transcription settings", () => {
  it("use the environment's OpenRouter key, or one of their own", () => {
    expect(config).toMatchObject({ key: "or", model: "cohere/transcribe-2" });
    expect(
      transcriptionConfig({
        OPENROUTER_API_KEY: "or",
        TRANSCRIPTION_API_KEY: "own",
      })?.key,
    ).toBe("own");
    expect(transcriptionConfig({})).toBeNull();
  });

  it("know OpenRouter however it is spelled", () => {
    for (const TRANSCRIPTION_URL of [
      "https://OpenRouter.ai/api/v1/",
      "https://openrouter.ai:443/api/v1",
      "http://openrouter.ai/api/v1",
    ]) {
      expect(
        transcriptionConfig({ OPENROUTER_API_KEY: "or", TRANSCRIPTION_URL }),
      ).toEqual(config);
    }
    expect(
      transcriptionConfig({
        TRANSCRIPTION_API_KEY: "k",
        TRANSCRIPTION_URL: "x",
      }),
    ).toBeNull();
  });

  it("never give OpenRouter's key to another address", () => {
    const TRANSCRIPTION_URL = "https://asr.example.com/v1";
    expect(
      transcriptionConfig({ OPENROUTER_API_KEY: "or", TRANSCRIPTION_URL }),
    ).toBeNull();
  });
});

it("says who hears the audio, and promises nothing for others", () => {
  expect(transcribedBy(config)).toBe(
    "OpenRouter and Cohere, who don't keep it",
  );
  expect(transcribedBy({ ...config, url: "https://asr.example.com/v1" })).toBe(
    "asr.example.com",
  );
});

describe("transcribing", () => {
  it("only lets providers have the audio that keep nothing", async () => {
    const seen: Array<[string, RequestInit]> = [];
    const text = await transcriber(
      config,
      answering(
        () => Response.json({ text: " Hello. " }),
        seen,
      ) as typeof fetch,
    )(Buffer.from("ogg"));
    expect(text).toBe("Hello.");
    const [url, init] = seen[0];
    const form = init.body as FormData;
    expect(url).toBe("https://openrouter.ai/api/v1/audio/transcriptions");
    expect(JSON.parse(form.get("provider") as string)).toEqual({
      zdr: true,
      data_collection: "deny",
    });
    expect((form.get("file") as File).name).toBe("speech.ogg");
  });

  it("says when the budget is used up, and that trying more is no use", async () => {
    const fail = (status: number) =>
      transcriber(
        config,
        answering(() => new Response("{}", { status })) as typeof fetch,
      )(Buffer.from("ogg"));
    await expect(fail(402)).rejects.toMatchObject({
      message: "The transcription budget is used up.",
      all: true,
    });
    await expect(fail(400)).rejects.toMatchObject({ all: false });
    await expect(fail(200)).rejects.toThrow("no text");
    const slow = (() =>
      Promise.reject(new DOMException("late", "TimeoutError"))) as typeof fetch;
    await expect(
      transcriber(config, slow)(Buffer.from("ogg")),
    ).rejects.toMatchObject({ all: false });
  });
});
