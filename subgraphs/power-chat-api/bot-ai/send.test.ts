/** An AI that somebody's own computer takes the questions to. */
import { describe, expect, it, vi } from "vitest";
import { askBot } from "./ask.js";
import { Failed } from "./failures.js";
import { refuses, says, stream, wants } from "./stand-in.js";
import type { AskOptions, ComputerProvider } from "./types.js";

const answer = stream.bind(null, [
  {
    type: "response.completed",
    response: {
      status: "completed",
      output: [
        { type: "message", content: [{ type: "output_text", text: "Hi." }] },
      ],
      usage: { input_tokens: 9, output_tokens: 2 },
    },
  },
]);

function through(
  provider: ComputerProvider,
  ...replies: Array<() => Response>
) {
  const bodies: Array<Record<string, unknown>> = [];
  const fetch = vi.fn(() => Promise.reject(new Error("not over the web")));
  const send: AskOptions["send"] = async (body) => {
    bodies.push(JSON.parse(body) as Record<string, unknown>);
    const reply = replies.shift();
    if (!reply) throw new Error("nobody expected this");
    return Promise.resolve(reply());
  };
  const ask = () =>
    askBot({
      provider,
      key: "",
      model: "some-model",
      system: "You are Helper.",
      turns: [{ role: "user", parts: [{ type: "text", text: "Hello?" }] }],
      tools: [
        {
          name: "read",
          description: "Reads",
          parameters: { type: "object", properties: {} },
          run: () => Promise.resolve({ text: "read" }),
        },
      ],
      strictPrivacy: true,
      maxSteps: 5,
      maxCostUsd: 0.01,
      signal: new AbortController().signal,
      send,
      fetch,
    });
  return { ask, bodies, fetch };
}

describe("a question that goes through a computer", () => {
  it("is in ChatGPT's form, without what its plan doesn't take", async () => {
    const { ask, bodies, fetch } = through("CHATGPT", answer);
    expect(await ask()).toMatchObject({
      ok: true,
      text: "Hi.",
      costUsd: 0,
      costIsEstimate: false,
      tokensIn: 9,
      tokensOut: 2,
    });
    // As nothing is stored, the model's thoughts have to come back sealed.
    expect(bodies[0]).toMatchObject({
      model: "some-model",
      store: false,
      include: ["reasoning.encrypted_content"],
    });
    expect(bodies[0]).not.toHaveProperty("max_output_tokens");
    expect(bodies[0]).not.toHaveProperty("prompt_cache_key");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("is a chat completion for a local model, step by step", async () => {
    const { ask, bodies } = through(
      "LOCAL",
      () => wants([["read", "{}"]], 0.5),
      () => says("Done.", 0.5),
    );
    // What the model says about a price counts for nothing.
    expect(await ask()).toMatchObject({
      ok: true,
      text: "Done.",
      steps: 2,
      costUsd: 0,
      costIsEstimate: false,
    });
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).not.toHaveProperty("max_completion_tokens");
    expect(bodies[0]).not.toHaveProperty("provider");
  });

  it("isn't asked a second time when the answer broke off", async () => {
    const broken = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(": begun\n\n"));
            controller.error(new Failed("BROKEN_OFF"));
          },
        }),
      );
    const { ask, bodies } = through("CHATGPT", broken, answer);
    expect(await ask()).toMatchObject({ ok: false, reason: "BROKEN_OFF" });
    expect(bodies).toHaveLength(1);
  });

  it("isn't asked a second time when the answer just ends", async () => {
    const half = () =>
      stream([{ type: "response.output_text.delta", delta: "Ha" }], "");
    const { ask, bodies } = through("CHATGPT", half, answer);
    expect(await ask()).toMatchObject({ ok: false, reason: "BROKEN_OFF" });
    expect(bodies).toHaveLength(1);
  });

  it.each([
    [401, { message: "Token expired", code: "token_expired" }, "SIGNED_OUT"],
    [402, { message: "No credits" }, "PLAN_USED_UP"],
    [429, { type: "usage_limit_reached" }, "PLAN_USED_UP"],
    [404, { message: "No such model" }, "MODEL_GONE"],
  ])("knows what a %i of ChatGPT means", async (status, error, reason) => {
    const { ask } = through("CHATGPT", () => refuses(status, error));
    expect(await ask()).toMatchObject({ ok: false, reason });
  });
});
