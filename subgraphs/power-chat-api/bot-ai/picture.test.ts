import { expect, it } from "vitest";
import { makePicture } from "./picture.js";
import { refuses, standIn } from "./stand-in.js";

const models = (...ids: string[]) =>
  Response.json({ data: ids.map((id) => ({ id, created: 1 })) });
const ONE = "google/gemini-nano-banana-3";
const OTHER = "openai/gpt-image-2";

const paint = (...replies: Parameters<typeof standIn>) =>
  makePicture({
    key: "sk-or-v1-made-up-for-tests-0123456789",
    prompt: "a cat",
    strictPrivacy: true,
    signal: new AbortController().signal,
    fetch: standIn(...replies).fetch,
  });

it("a picture that breaks off on its way is a lost connection", async () => {
  const broken = new ReadableStream<Uint8Array>({
    start(body) {
      body.enqueue(new TextEncoder().encode('{"data":[{"b64_json":"iVBO'));
      body.error(new TypeError("terminated"));
    },
  });
  expect(await paint(models(ONE), new Response(broken))).toMatchObject({
    ok: false,
    reason: "UNREACHABLE",
  });
});

it("a refusal that isn't JSON is told by its number", async () => {
  const busy = new Response("<html>", { status: 503 });
  expect(await paint(models(ONE), busy)).toMatchObject({ reason: "BUSY" });
});

it("one that is only busy may work later, whatever the next one says", async () => {
  const busy = () => refuses(429, { message: "slow" });
  const keeps = () => refuses(404, { message: "No data policy fits" });
  const both = models(ONE, OTHER);
  expect(await paint(both.clone(), busy(), keeps())).toMatchObject({
    reason: "BUSY",
  });
  expect(await paint(both, keeps(), keeps())).toMatchObject({
    reason: "MODEL_GONE",
    message: "Nobody makes pictures right now without keeping what is sent.",
  });
});

it("tells the cost also when no picture came of it", async () => {
  const none = Response.json({ data: [], usage: { cost: 0.04 } });
  expect(await paint(models(ONE), none)).toMatchObject({
    ok: false,
    reason: "OTHER",
    costUsd: 0.04,
  });
});
