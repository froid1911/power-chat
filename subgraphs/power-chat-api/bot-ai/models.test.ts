import { afterEach, describe, expect, it, vi } from "vitest";
import { checkKey, hintOf } from "./check-key.js";
import { listModels } from "./models.js";
import { listed } from "./stand-in.js";

const KEY = "sk-or-v1-made-up-for-tests-0123456789";

type Answers = Record<string, () => Response>;

/** Answers by address, and remembers who asked for what. */
function web(answers: Answers) {
  const asked: Array<{ url: string; headers: Headers }> = [];
  const request = vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input);
    asked.push({ url, headers: new Headers(init.headers) });
    const answer = answers[url.replace(/\?.*/, "")];
    return answer
      ? Promise.resolve(answer())
      : Promise.reject(new TypeError("fetch failed"));
  });
  return { fetch: request as unknown as typeof fetch, asked };
}

const at = (created: number, rest: object = {}) => ({ created, ...rest });
const PUBLIC = [
  listed("anthropic/claude-haiku-4.5", "0.000001", "0.000005", [], at(1)),
  listed("anthropic/claude-haiku-5.5", "0.0000001", "0.0000005", [], at(5)),
  listed("anthropic/claude-sonnet-5.6", "0.000002", "0.00001", ["file"], at(6)),
  listed("anthropic/claude-opus-5.5", "0.000004", "0.00002", ["file"], at(5)),
  listed("anthropic/claude-opus-5.6", "0.000004", "0.00002", ["file"], at(7)),
  listed("anthropic/claude-opus-5.6:batch", "0.000002", "0.00001", [], at(7)),
  listed("~anthropic/claude-opus-latest", "0.000004", "0.00002", [], at(7)),
  listed("openrouter/auto", "-1", "-1", [], at(3)),
  listed("some/free:free", "0", "0", [], at(9, { name: "Some: Free One" })),
  listed(
    "some/no-tools",
    "0.000001",
    "0.000001",
    [],
    at(9, { supported_parameters: [] }),
  ),
  listed(
    "google/gemini-9-image",
    "0.000001",
    "0.000001",
    [],
    at(9, {
      architecture: {
        input_modalities: ["text"],
        output_modalities: ["image", "text"],
      },
    }),
  ),
  listed("openai/gpt-6-luna", "0.0000001", "0.0000005", ["file"], at(5)),
];
const offers = (...ids: string[]) =>
  ids.map((model_id) => ({ model_id, supported_parameters: ["tools"] }));
const MODELS = "https://openrouter.ai/api/v1/models";
const ZDR = "https://openrouter.ai/api/v1/endpoints/zdr";
const answers: Answers = {
  [MODELS]: () => Response.json({ data: PUBLIC }),
  [ZDR]: () =>
    Response.json({
      data: offers(
        "anthropic/claude-haiku-5.5",
        "anthropic/claude-sonnet-5.6",
        "anthropic/claude-opus-5.5",
      ),
    }),
};

afterEach(() => {
  vi.useRealTimers();
});

describe("OpenRouter's models", () => {
  it("that write text and use tools: suggested first, then the newest", async () => {
    const models = await listModels("OPENROUTER", null, web(answers).fetch);
    expect(models.map(({ id, suggested }) => [id, suggested])).toEqual([
      ["anthropic/claude-haiku-5.5", "CHEAP"],
      ["anthropic/claude-sonnet-5.6", "GOOD"],
      // The newest has nobody who keeps nothing.
      ["anthropic/claude-opus-5.5", "BEST"],
      ["some/free:free", null],
      ["anthropic/claude-opus-5.6", null],
      ["openai/gpt-6-luna", null],
      ["anthropic/claude-haiku-4.5", null],
    ]);
    expect(models[1]).toEqual({
      id: "anthropic/claude-sonnet-5.6",
      name: "anthropic/claude-sonnet-5.6",
      keepsNothing: true,
      company: "anthropic",
      readsPictures: true,
      readsPdfs: true,
      usesTools: true,
      contextTokens: 200_000,
      inUsd: 2,
      outUsd: 10,
      perAnswerUsd: 0.063,
      suggested: "GOOD",
      free: false,
    });
    expect(models[3]).toMatchObject({
      name: "Free One",
      company: "Some",
      free: true,
      perAnswerUsd: 0,
    });
  });

  it("suggests by the name alone when nobody says who keeps nothing", async () => {
    const { fetch } = web({ [MODELS]: answers[MODELS] });
    const models = await listModels("OPENROUTER", null, fetch);
    expect(models[2].id).toBe("anthropic/claude-opus-5.6");
  });

  it("by price, when the companies have new names for them", async () => {
    const data = [1, 2, 3].map((price) =>
      listed(`new/one-${price}`, `0.00000${price}`, `0.00000${price}`),
    );
    const { fetch } = web({ [MODELS]: () => Response.json({ data }) });
    const models = await listModels("OPENROUTER", null, fetch);
    expect(models.map(({ id, suggested }) => [id, suggested])).toEqual([
      ["new/one-1", "CHEAP"],
      ["new/one-2", "GOOD"],
      ["new/one-3", "BEST"],
    ]);
  });

  it("are asked for once an hour", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { fetch, asked } = web(answers);
    await listModels("OPENROUTER", null, fetch);
    await listModels("OPENROUTER", "whoever", fetch);
    expect(asked).toHaveLength(2);
    vi.advanceTimersByTime(3_600_001);
    await listModels("OPENROUTER", null, fetch);
    expect(asked).toHaveLength(4);
  });

  it("a failure is said in words, and isn't kept", async () => {
    const all: Answers = {};
    const { fetch } = web(all);
    await expect(listModels("OPENROUTER", null, fetch)).rejects.toThrow(
      "OpenRouter can't be reached right now.",
    );
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 61_000 });
    Object.assign(all, answers);
    expect(await listModels("OPENROUTER", null, fetch)).toHaveLength(7);
  });

  it("a list that lacks who keeps nothing is kept for a minute only", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const all: Answers = { [MODELS]: answers[MODELS] };
    const { fetch, asked } = web(all);
    const first = async () =>
      (await listModels("OPENROUTER", null, fetch))[0].keepsNothing;
    expect(await first()).toBeNull();
    Object.assign(all, answers);
    expect(await first()).toBeNull();
    expect(asked).toHaveLength(2);
    vi.advanceTimersByTime(60_000);
    expect(await first()).toBe(true);
    vi.advanceTimersByTime(60_000);
    await first();
    expect(asked).toHaveLength(3);
  });

  it("nobody waits long for the part that is missing", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    let answer: (response: Response) => void = () => undefined;
    const all: Answers = { [MODELS]: answers[MODELS] };
    const { fetch } = web(all);
    await listModels("OPENROUTER", null, fetch);
    vi.advanceTimersByTime(60_000);
    all[ZDR] = () =>
      new Promise<Response>((resolve) => (answer = resolve)) as never;
    let models: Awaited<ReturnType<typeof listModels>> = [];
    void listModels("OPENROUTER", null, fetch).then((list) => (models = list));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(models).toHaveLength(7);
    expect(models[0].keepsNothing).toBeNull();
    // What comes later is there for the next one who looks.
    answer(answers[ZDR]());
    await vi.advanceTimersByTimeAsync(0);
    models = await listModels("OPENROUTER", null, fetch);
    expect(models[0].keepsNothing).toBe(true);
  });
});

describe("a service's own models", () => {
  it("Anthropic: with prices where the model is surely the same", async () => {
    const { fetch, asked } = web({
      ...answers,
      "https://api.anthropic.com/v1/models": () =>
        Response.json({
          data: [
            {
              id: "claude-opus-5-6",
              display_name: "Claude Opus 5.6",
              created_at: "2026-12-20T00:00:00Z",
            },
            { id: "claude-haiku-4-5-20251001", display_name: "Haiku 4.5" },
            { id: "claude-newer-9", display_name: "Claude Newer 9" },
          ],
        }),
    });
    const models = await listModels("ANTHROPIC", "sk-ant-api03-made-up", fetch);
    expect(asked[0].headers.get("x-api-key")).toBe("sk-ant-api03-made-up");
    // OpenRouter gets no key that isn't its own.
    expect(asked[1].headers.has("x-api-key")).toBe(false);
    expect(
      models.map(({ id, inUsd, suggested }) => [id, inUsd, suggested]),
    ).toEqual([
      ["claude-haiku-4-5-20251001", 1, "CHEAP"],
      ["claude-opus-5-6", 4, "BEST"],
      ["claude-newer-9", null, null],
    ]);
    expect(models[1]).toMatchObject({
      company: "Anthropic",
      readsPictures: true,
      readsPdfs: false,
    });
  });

  it("suggest by price beside one whose price nobody knows yet", async () => {
    const data = [1, 2, 3].map((price) =>
      listed(
        `anthropic/claude-one-${price}`,
        `0.00000${price}`,
        `0.00000${price}`,
      ),
    );
    const suggestedBeside = async (unpriced: string) => {
      const ids = [unpriced, ...data.map(({ id }) => id.split("/")[1])];
      const { fetch } = web({
        [MODELS]: () => Response.json({ data }),
        "https://api.anthropic.com/v1/models": () =>
          Response.json({ data: ids.map((id) => ({ id })) }),
      });
      const models = await listModels("ANTHROPIC", `key-${unpriced}`, fetch);
      return models.slice(0, 3).map(({ id, suggested }) => [id, suggested]);
    };
    expect(await suggestedBeside("claude-opus-9")).toEqual([
      ["claude-one-1", "CHEAP"],
      ["claude-one-3", "GOOD"],
      ["claude-opus-9", "BEST"],
    ]);
    expect(await suggestedBeside("claude-sonnet-9")).toEqual([
      ["claude-one-1", "CHEAP"],
      ["claude-sonnet-9", "GOOD"],
      ["claude-one-3", "BEST"],
    ]);
    expect(await suggestedBeside("claude-haiku-9")).toEqual([
      ["claude-haiku-9", "CHEAP"],
      ["claude-one-2", "GOOD"],
      ["claude-one-3", "BEST"],
    ]);
  });

  it("OpenAI: not what is for other things, nor one twice", async () => {
    const { fetch } = web({
      ...answers,
      "https://api.openai.com/v1/models": () =>
        Response.json({
          data: [
            "gpt-6-luna-2026-09-22",
            "gpt-6-luna",
            "gpt-7-sol",
            "gpt-realtime-3",
            "gpt-6-audio",
            "text-embedding-4",
          ].map((id) => ({ id, created: 5 })),
        }),
    });
    const models = await listModels("OPENAI", KEY, fetch);
    expect(models.map(({ id }) => id)).toEqual(["gpt-6-luna", "gpt-7-sol"]);
    expect(models[0].readsPdfs).toBe(true);
    expect(models[1]).toMatchObject({ perAnswerUsd: null, readsPdfs: false });
  });

  it("know their prices a minute after the public list was away", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const all: Answers = {
      "https://api.openai.com/v1/models": () =>
        Response.json({ data: [{ id: "gpt-6-luna", created: 5 }] }),
    };
    const { fetch } = web(all);
    const [before] = await listModels("OPENAI", KEY, fetch);
    expect(before.inUsd).toBeNull();
    // It stays with the bot that picks it now, so it is no "no".
    expect(before.readsPdfs).toBe(true);
    Object.assign(all, answers);
    vi.advanceTimersByTime(60_000);
    const [after] = await listModels("OPENAI", KEY, fetch);
    expect(after.inUsd).toBe(0.1);
  });

  it("stay when a second look for what is missing fails", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const OWN = "https://api.openai.com/v1/models";
    const own = () =>
      Response.json({ data: [{ id: "gpt-6-luna", created: 5 }] });
    const all: Answers = { [OWN]: own };
    const { fetch, asked } = web(all);
    const looks = () => asked.filter(({ url }) => url === OWN).length;
    const look = async () => (await listModels("OPENAI", KEY, fetch))[0];
    expect((await look()).inUsd).toBeNull();
    all[OWN] = () => new Response("{}", { status: 503 });
    vi.advanceTimersByTime(60_000);
    expect((await look()).id).toBe("gpt-6-luna");
    // Not again with every look.
    expect((await look()).id).toBe("gpt-6-luna");
    expect(looks()).toBe(2);
    Object.assign(all, answers, { [OWN]: own });
    vi.advanceTimersByTime(60_000);
    expect((await look()).inUsd).toBe(0.1);
  });

  it("don't stay for longer than an hour when no new list comes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const OWN = "https://api.openai.com/v1/models";
    const all: Answers = {
      [OWN]: () => Response.json({ data: [{ id: "gpt-6-luna", created: 5 }] }),
    };
    const { fetch } = web(all);
    await listModels("OPENAI", KEY, fetch);
    all[OWN] = () => new Response("{}", { status: 503 });
    vi.advanceTimersByTime(3_500_000);
    expect(await listModels("OPENAI", KEY, fetch)).toHaveLength(1);
    vi.advanceTimersByTime(100_000);
    await expect(listModels("OPENAI", KEY, fetch)).rejects.toThrow(/^OpenAI/);
  });

  it("Google and xAI, in their own shapes", async () => {
    const { fetch } = web({
      "https://generativelanguage.googleapis.com/v1beta/models": () =>
        Response.json({
          models: [
            {
              name: "models/gemini-4-carbon",
              displayName: "Gemini 4 Carbon",
              inputTokenLimit: 1000,
              supportedGenerationMethods: ["generateContent"],
            },
            {
              name: "models/gemini-embedding-2",
              supportedGenerationMethods: ["embedContent"],
            },
          ],
        }),
      "https://api.grok.com/v1/models": () =>
        Response.json({
          data: [
            {
              id: "grok-4.7",
              created: 9,
              prompt_text_token_price: 20_000,
              completion_text_token_price: 60_000,
            },
            { id: "grok-imagine-image", created: 9 },
          ],
        }),
    });
    expect(await listModels("GOOGLE", KEY, fetch)).toMatchObject([
      { id: "gemini-4-carbon", contextTokens: 1000, suggested: "BEST" },
    ]);
    expect(await listModels("XAI", KEY, fetch)).toMatchObject([
      { id: "grok-4.7", inUsd: 2, outUsd: 6, suggested: "GOOD" },
    ]);
  });

  it("need a key, and a good one", async () => {
    const { fetch } = web({
      "https://api.openai.com/v1/models": () =>
        Response.json(
          { error: { message: `Incorrect API key provided: ${KEY}` } },
          { status: 401 },
        ),
    });
    await expect(listModels("OPENAI", null, fetch)).rejects.toThrow(
      /^Set a key first/,
    );
    await expect(listModels("OPENAI", KEY, fetch)).rejects.toThrow(
      /^OpenAI doesn't accept the key\.[^0-9]*$/,
    );
  });
});

describe("a key", () => {
  const keyAnswer = (data: object) =>
    web({
      "https://openrouter.ai/api/v1/key": () => Response.json({ data }),
    }).fetch;

  it("of OpenRouter: its limits, its end and its page", async () => {
    const fetch = keyAnswer({
      label: "sk-or-v1-mad...789",
      limit: 20,
      limit_remaining: 12.5,
      expires_at: "2027-03-26T00:00:00Z",
    });
    expect(await checkKey("OPENROUTER", ` ${KEY}\n`, fetch)).toEqual({
      ok: true,
      facts: {
        hint: "sk-or-v1-…6789",
        limitUsd: 20,
        remainingUsd: 12.5,
        expiresAt: "2027-03-26T00:00:00.000Z",
        keyPage: expect.stringMatching(
          /^https:\/\/openrouter\.ai\/keys\/[0-9a-f]{64}$/,
        ) as string,
      },
    });
  });

  it("without a limit or an end", async () => {
    const fetch = keyAnswer({ limit: null, expires_at: null });
    expect(await checkKey("OPENROUTER", KEY, fetch)).toMatchObject({
      facts: { limitUsd: null, remainingUsd: null, expiresAt: null },
    });
  });

  it("that only manages others is refused", async () => {
    const fetch = keyAnswer({ is_management_key: true });
    expect(await checkKey("OPENROUTER", KEY, fetch)).toMatchObject({
      ok: false,
      reason: "KEY_REFUSED",
    });
  });

  it("that can't be asked about isn't a bad one", async () => {
    expect(await checkKey("XAI", KEY, web({}).fetch)).toEqual({
      ok: false,
      reason: "UNREACHABLE",
      message: "xAI can't be reached right now. Try again later.",
    });
  });

  it.each([
    [new DOMException("late", "TimeoutError"), "TIMEOUT"],
    [new TypeError("terminated"), "UNREACHABLE"],
  ])("whose answer breaks off: %s", async (error, reason) => {
    const { fetch } = web({
      "https://api.openai.com/v1/models": () =>
        new Response(
          new ReadableStream({ start: (body) => body.error(error) }),
        ),
    });
    expect(await checkKey("OPENAI", KEY, fetch)).toMatchObject({ reason });
  });

  it("isn't judged by an answer that makes no sense", async () => {
    const { fetch } = web({
      "https://api.openai.com/v1/models": () => new Response("<html>"),
    });
    expect(await checkKey("OPENAI", KEY, fetch)).toMatchObject({
      reason: "OTHER",
    });
  });

  it("is hinted at with its last four characters", () => {
    expect(hintOf("sk-ant-api03-abcdefghijklmnop-wxyz")).toBe(
      "sk-ant-api03-…wxyz",
    );
    expect(hintOf("sk-proj-abcdefghijklmnop-wxyz")).toBe("sk-proj-…wxyz");
    expect(hintOf("AIzaSyabcdefghijklmnopwxyz")).toBe("AIza…wxyz");
    expect(hintOf("0123456789012345678901wxyz")).toBe("…wxyz");
    expect(hintOf("short")).toBe("…");
  });
});
