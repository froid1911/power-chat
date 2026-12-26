import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { beginLogin, finishLogin } from "./login.js";
import { makePicture } from "./picture.js";

const KEY = "sk-or-v1-made-up-for-tests-0123456789";
const respond = (answer: () => Response | Promise<Response>) =>
  vi.fn<typeof fetch>(async () => answer());

describe("logging in with OpenRouter", () => {
  it("begins at its page, with the fingerprint of the verifier alone", () => {
    const { url, state, verifier } = beginLogin({
      returnTo: "http://localhost:3000/d/power-chat?settings=bots",
      label: "Power Chat: Helper",
      limitUsd: 12.345,
      days: 100,
    });
    const { origin, pathname, searchParams } = new URL(url);
    expect(origin + pathname).toBe("https://openrouter.ai/auth");
    expect(Object.fromEntries(searchParams)).toEqual({
      callback_url: "http://localhost:3000/d/power-chat?settings=bots",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      state,
      key_label: "Power Chat: Helper",
      limit: "12.34",
      expiration: "90-days",
    });
    expect(url).not.toContain(verifier);
    expect(beginLogin({ returnTo: "", label: "x" }).state).not.toBe(state);
  });

  it("proposes nothing it wasn't told, and no address if there is none", () => {
    const { url } = beginLogin({ returnTo: "", label: "x", limitUsd: 0 });
    for (const field of ["callback_url", "limit", "expiration"]) {
      expect(new URL(url).searchParams.has(field)).toBe(false);
    }
    const days = (count: number) =>
      new URL(
        beginLogin({ returnTo: "", label: "x", days: count }).url,
      ).searchParams.get("expiration");
    expect([0, 1, 29, 30, 1000].map(days)).toEqual([
      "1-day",
      "1-day",
      "7-days",
      "30-days",
      "1-year",
    ]);
  });

  it("ends with a key", async () => {
    const request = respond(() => Response.json({ key: KEY }));
    expect(await finishLogin({ code: " c ", verifier: "v" }, request)).toEqual({
      ok: true,
      key: KEY,
    });
    const [url, init] = request.mock.calls[0];
    expect(url).toBe("https://openrouter.ai/api/v1/auth/keys");
    expect(JSON.parse(init?.body as string)).toEqual({
      code: "c",
      code_verifier: "v",
      code_challenge_method: "S256",
    });
  });

  it("or says in words why not", async () => {
    const end = async (answer: () => Response | Promise<Response>) => {
      const result = await finishLogin(
        { code: "c", verifier: "v" },
        respond(answer),
      );
      return result.ok ? "" : result.message;
    };
    const no = { error: { message: "Invalid code" } };
    expect(await end(() => Response.json(no, { status: 400 }))).toMatch(
      /run out or was used/,
    );
    expect(await end(() => new Response("", { status: 502 }))).toMatch(/busy/);
    expect(await end(() => Promise.reject(new TypeError()))).toMatch(
      /can't be reached/,
    );
  });
});

describe("a picture", () => {
  const PNG = Buffer.from("\x89PNG\r\n\x1a\n and so on", "latin1");
  const MODELS = [
    { id: "google/gemini-nano-banana-2.1", created: 1 },
    { id: "google/gemini-nano-banana-3", created: 2 },
    { id: "microsoft/mai-image-2.7-flash", created: 3 },
  ];

  const make = (answers: Array<() => Response | Promise<Response>>) => {
    const asked: Array<{ model: string; provider?: unknown }> = [];
    const request = vi.fn<typeof fetch>(async (url, init) => {
      if (typeof url === "string" && url.endsWith("/images/models")) {
        return Response.json({ data: MODELS });
      }
      asked.push(JSON.parse(init?.body as string) as (typeof asked)[number]);
      const answer = answers.shift();
      if (!answer) throw new TypeError("nobody there");
      return answer();
    });
    return { request, asked };
  };
  const paint = (request: typeof fetch, more: object = {}) =>
    makePicture({
      key: KEY,
      prompt: "A lighthouse",
      strictPrivacy: true,
      signal: new AbortController().signal,
      fetch: request,
      ...more,
    });
  const painted = () =>
    Response.json({
      data: [{ b64_json: PNG.toString("base64"), media_type: "image/webp" }],
      usage: { cost: 0.04 },
    });
  const notPrivate = () =>
    Response.json(
      { error: { message: "No endpoints found matching your data policy" } },
      { status: 404 },
    );

  it("comes with its real kind and its cost", async () => {
    const { request, asked } = make([painted]);
    expect(await paint(request)).toEqual({
      ok: true,
      bytes: new Uint8Array(PNG),
      mimeType: "image/png",
      costUsd: 0.04,
    });
    expect(asked).toEqual([
      {
        model: "google/gemini-nano-banana-3",
        prompt: "A lighthouse",
        provider: { zdr: true, data_collection: "deny" },
      },
    ]);
  });

  it("from the next model, where one would keep what is sent", async () => {
    const { request, asked } = make([notPrivate, painted]);
    expect(await paint(request)).toMatchObject({ ok: true });
    expect(asked[1].model).toBe("microsoft/mai-image-2.7-flash");
    const none = make([notPrivate, notPrivate]);
    expect(await paint(none.request)).toMatchObject({
      ok: false,
      message: "Nobody makes pictures right now without keeping what is sent.",
    });
  });

  it("not at all: refused, empty, stopped, nobody there", async () => {
    const refusal = { code: 403, metadata: { error_type: "refusal" } };
    const cases: Array<[string, () => Response | Promise<Response>]> = [
      ["BLOCKED", () => Response.json({ error: refusal }, { status: 403 })],
      ["OTHER", () => Response.json({ data: [] })],
      ["UNREACHABLE", () => Promise.reject(new TypeError())],
    ];
    for (const [reason, answer] of cases) {
      expect(await paint(make([answer]).request)).toMatchObject({ reason });
    }
    const stop = new AbortController();
    const { request } = make([
      () => {
        stop.abort();
        return new Promise<Response>(() => undefined);
      },
    ]);
    expect(await paint(request, { signal: stop.signal })).toMatchObject({
      reason: "STOPPED",
      message: "Stopped.",
    });
  });
});
