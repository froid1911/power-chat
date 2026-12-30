import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askBot } from "./ask.js";
import {
  piece,
  refuses,
  says,
  standIn,
  stream,
  usage,
  wants,
} from "./stand-in.js";
import type { AskOptions, BotTool } from "./types.js";

const KEY = "sk-or-v1-made-up-for-tests-0123456789";

const tool = (
  name: string,
  run: BotTool["run"] = () => Promise.resolve({ text: `${name} done` }),
): BotTool => ({
  name,
  description: name,
  parameters: { type: "object", properties: {} },
  run,
});

const ask = (more: Partial<AskOptions>) =>
  askBot({
    provider: "OPENROUTER",
    key: KEY,
    model: "anthropic/claude-haiku-5.5",
    system: "You are Helper.",
    turns: [{ role: "user", parts: [{ type: "text", text: "Hello?" }] }],
    tools: [],
    strictPrivacy: true,
    maxSteps: 10,
    maxCostUsd: 1,
    signal: new AbortController().signal,
    ...more,
  });

/** Runs the waits between tries at once. */
const quick = async <T>(work: Promise<T>): Promise<T> => {
  const state = { done: false };
  void work.finally(() => (state.done = true));
  while (!state.done) await vi.advanceTimersByTimeAsync(1000);
  return work;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("an answer", () => {
  it("comes with what it cost", async () => {
    const { fetch, sent } = standIn(says("Hello, Ann.", 0.002));
    const costs: number[] = [];
    const result = await ask({ fetch, onCost: (usd) => costs.push(usd) });
    expect(result).toEqual({
      ok: true,
      text: "Hello, Ann.",
      endedBy: "ANSWER",
      costUsd: 0.002,
      costIsEstimate: false,
      tokensIn: 100,
      tokensOut: 20,
      steps: 1,
    });
    expect(costs).toEqual([0.002]);
    expect(sent[0].url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(sent[0].headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(sent[0].body.provider).toEqual({
      zdr: true,
      data_collection: "deny",
    });
    expect(sent[0].body).not.toHaveProperty("temperature");
  });

  it("asks for no privacy it wasn't told to", async () => {
    const { fetch, sent } = standIn(says("Hi"));
    await ask({ fetch, strictPrivacy: false });
    expect(sent[0].body).not.toHaveProperty("provider");
  });

  it("can come in one piece", async () => {
    const { fetch } = standIn(
      Response.json({
        choices: [{ message: { content: "Whole" }, finish_reason: "stop" }],
        usage: usage(0.001),
      }),
    );
    expect(await ask({ fetch })).toMatchObject({ ok: true, text: "Whole" });
  });

  it("counts what the owner's own provider key pays", async () => {
    const byok = {
      ...usage(0.001),
      is_byok: true,
      cost_details: { upstream_inference_cost: 0.02 },
    };
    const { fetch } = standIn(
      stream([{ ...piece({ content: "Hi" }, "stop"), usage: byok }]),
    );
    expect((await ask({ fetch })).costUsd).toBeCloseTo(0.021);
  });
});

describe("tools", () => {
  it("are used in turn, and what they gave goes back", async () => {
    const thoughts = [
      { type: "reasoning.text", text: "Hm, ", index: 0 },
      { type: "reasoning.text", signature: "sealed", index: 0 },
    ];
    const { fetch, sent } = standIn(
      wants(
        [
          ["read", '{"limit":5}'],
          ["search", ""],
        ],
        0.001,
        { reasoning_details: thoughts },
      ),
      wants([["read", "{}"]]),
      says("Two things."),
    );
    const seen: unknown[] = [];
    const steps: unknown[] = [];
    const result = await ask({
      fetch,
      tools: [
        tool("read", (args) => {
          seen.push(args);
          return Promise.resolve({ text: "what Tom said" });
        }),
        tool("search", () => {
          throw new Error(`no such channel, ${KEY}`);
        }),
      ],
      onStep: (step) => steps.push(step),
    });
    expect(result).toMatchObject({ ok: true, text: "Two things.", steps: 3 });
    expect(result.costUsd).toBeCloseTo(0.003);
    expect(seen).toEqual([{ limit: 5 }, {}]);
    expect(steps).toEqual([
      { number: 1, tool: null },
      { number: 1, tool: "read" },
      { number: 1, tool: "search" },
      { number: 2, tool: null },
      { number: 2, tool: "read" },
      { number: 3, tool: null },
    ]);
    const [, , asked, first, second] = sent[1].body.messages;
    expect(asked.reasoning_details).toEqual([
      { type: "reasoning.text", text: "Hm, ", signature: "sealed", index: 0 },
    ]);
    expect(asked.tool_calls[1].function.arguments).toBe("{}");
    expect(first).toEqual({
      role: "tool",
      tool_call_id: "id0",
      content: "what Tom said",
    });
    expect(second.content).toBe("That didn't work: no such channel, …");
    expect(JSON.stringify(sent.map(({ body }) => body))).not.toContain(KEY);
    // The same place each time, and Anthropic keeps what it read before.
    expect(sent[1].body.session_id).toBe(sent[0].body.session_id);
    expect(sent[0].body.cache_control).toEqual({ type: "ephemeral" });
  });

  it("stop paying for a memory that finds nothing again", async () => {
    const forgets = () =>
      stream([
        piece({
          tool_calls: [{ index: 0, id: "a", function: { name: "read" } }],
        }),
        {
          ...piece({}, "tool_calls"),
          usage: {
            ...usage(0.001),
            prompt_tokens_details: { cached_tokens: 0, cache_write_tokens: 90 },
          },
        },
      ]);
    const { fetch, sent } = standIn(forgets(), forgets(), says("Done."));
    await ask({ fetch, tools: [tool("read")] });
    expect(sent.map(({ body }) => body.cache_control !== undefined)).toEqual([
      true,
      true,
      false,
    ]);
  });

  it("can end the turn without a text", async () => {
    const after = vi.fn();
    const { fetch } = standIn(
      wants([
        ["react", "{}"],
        ["later", "{}"],
      ]),
    );
    const result = await ask({
      fetch,
      tools: [
        tool("react", () => Promise.resolve({ text: "", ends: true })),
        tool("later", after),
      ],
    });
    expect(result).toMatchObject({ ok: true, text: "", endedBy: "TOOL" });
    expect(after).not.toHaveBeenCalled();
  });

  it("give pictures and PDFs in a message of their own", async () => {
    const { fetch, sent } = standIn(wants([["open", "{}"]]), says("A cat."));
    const bytes = new Uint8Array([1, 2, 3]);
    await ask({
      fetch,
      tools: [
        tool("open", () =>
          Promise.resolve({
            text: "Two files follow.",
            parts: [
              { type: "picture", mimeType: "image/png", bytes },
              { type: "picture", mimeType: "image/heic", bytes },
              {
                type: "file",
                name: "a.pdf",
                mimeType: "application/pdf",
                bytes,
              },
            ],
          }),
        ),
      ],
    });
    const last = sent[1].body.messages.at(-1);
    expect(last).toMatchObject({
      role: "user",
      content: [
        { type: "text" },
        {
          type: "image_url",
          image_url: { url: "data:image/png;base64,AQID" },
        },
        { type: "text", text: "(A picture of a kind you can't read.)" },
        { type: "file", file: { filename: "a.pdf" } },
      ],
    });
    expect(sent[1].body.plugins).toEqual([
      { id: "file-parser", pdf: { engine: "native" } },
    ]);
  });

  it("that don't exist, or are asked wrongly, are explained", async () => {
    const { fetch, sent } = standIn(
      wants([
        ["fly", "{}"],
        ["read", '{"limit":'],
      ]),
      says("Sorry."),
    );
    await ask({ fetch, tools: [tool("read")] });
    const [, , asked, first, second] = sent[1].body.messages;
    expect(first.content).toBe('There is no tool "fly".');
    expect(second.content).toMatch(/aren't a JSON object/);
    expect(asked.tool_calls[1].function.arguments).toBe("{}");
  });
});

describe("limits", () => {
  it("one last answer without tools after the steps", async () => {
    const { fetch, sent } = standIn(
      wants([["read", "{}"]]),
      wants([["read", "{}"]]),
      says("What I have."),
    );
    const result = await ask({ fetch, tools: [tool("read")], maxSteps: 2 });
    expect(result).toMatchObject({
      ok: true,
      text: "What I have.",
      endedBy: "STEPS",
      steps: 3,
    });
    expect(sent[1].body.tool_choice).toBe("auto");
    expect(sent[2].body.tool_choice).toBe("none");
    expect(sent[2].body.messages.at(-1)?.content).toMatch(/Answer now/);
  });

  it("a model that won't stop using tools is asked once more, not forever", async () => {
    const { fetch, sent } = standIn(
      ...Array.from({ length: 5 }, () =>
        stream([
          piece({
            tool_calls: [
              {
                index: 0,
                id: "a",
                function: { name: "read", arguments: "{}" },
              },
            ],
          }),
          { ...piece({}, "tool_calls"), usage: usage(0.001) },
        ]),
      ),
    );
    const result = await ask({ fetch, tools: [tool("read")], maxSteps: 1 });
    expect(result).toMatchObject({ ok: false, reason: "OTHER" });
    expect(sent).toHaveLength(3);
  });

  it("one last answer when there is money for just that", async () => {
    const { fetch, sent } = standIn(
      wants([["read", "{}"]], 0.04),
      says("In short.", 0.04),
    );
    const result = await ask({
      fetch,
      tools: [tool("read")],
      maxCostUsd: 0.1,
    });
    expect(result).toMatchObject({ ok: true, endedBy: "COST" });
    expect(sent[1].body.tool_choice).toBe("none");
  });

  it("one last answer too when something else took the rest", async () => {
    const { fetch, sent } = standIn(
      wants([["read", "{}"]], 0.08),
      says("In short.", 0.08),
    );
    const result = await ask({
      fetch,
      tools: [tool("read")],
      maxCostUsd: 0.25,
      limits: () =>
        Promise.resolve({ maxSteps: 9, maxCostUsd: 0.25, besideUsd: 0.15 }),
    });
    expect(result).toMatchObject({ ok: true, endedBy: "COST" });
    expect(sent[1].body.tool_choice).toBe("none");
  });

  it("none when the money is gone", async () => {
    const { fetch, sent } = standIn(wants([["read", "{}"]], 0.4));
    const result = await ask({ fetch, tools: [tool("read")], maxCostUsd: 0.1 });
    expect(result).toMatchObject({
      ok: false,
      reason: "TOO_DEAR",
      costUsd: 0.4,
    });
    expect(sent).toHaveLength(1);
    expect(await ask({ fetch, maxCostUsd: 0 }).then((none) => none.steps)).toBe(
      0,
    );
  });

  it("no second try at an empty answer when the money is gone", async () => {
    const { fetch, sent } = standIn(says("", 0.4), says("Here."));
    const result = await ask({ fetch, maxCostUsd: 0.1 });
    expect(result).toMatchObject({ ok: false, reason: "TOO_DEAR" });
    expect(sent).toHaveLength(1);
  });

  it("says that it is the money, also to calls that it refuses", async () => {
    const { fetch, sent } = standIn(
      wants([["read", "{}"]], 0.04),
      wants([["read", "{}"]], 0.02, { content: "" }),
      says("In short.", 0.02),
    );
    const result = await ask({ fetch, tools: [tool("read")], maxCostUsd: 0.1 });
    expect(result).toMatchObject({ ok: true, text: "In short." });
    const said = JSON.stringify(sent[2].body.messages);
    expect(said).toContain("There is no room for more tools");
    expect(said).not.toContain("as often as you may");
  });

  it("no longer an answer than there is money for", async () => {
    const { fetch, sent } = standIn(says("Hi"));
    await ask({
      fetch,
      model: "anthropic/claude-sonnet-5.6",
      maxCostUsd: 0.05,
    });
    expect(sent[0].body.max_tokens).toBe(5000);
  });
});

describe("what goes wrong", () => {
  it("is tried again if it may pass", async () => {
    const { fetch, sent } = standIn(
      refuses(429, { code: 429, message: "slow" }, { "retry-after": "5" }),
      () => Promise.reject(new TypeError("fetch failed")),
      says("There."),
    );
    const before = Date.now();
    const result = await quick(ask({ fetch }));
    expect(result).toMatchObject({ ok: true, text: "There.", steps: 1 });
    expect(sent).toHaveLength(3);
    expect(Date.now() - before).toBeGreaterThanOrEqual(15_000);
  });

  it("isn't waited for longer than half a minute", async () => {
    const { fetch, sent } = standIn(
      refuses(429, { message: "slow" }, { "retry-after": "3600" }),
    );
    const result = await quick(ask({ fetch }));
    expect(result).toMatchObject({ ok: false, reason: "BUSY" });
    expect(result).toHaveProperty("retryAt");
    expect(sent).toHaveLength(1);
  });

  it("an answer that breaks off isn't an answer", async () => {
    const broken = () =>
      stream([
        piece({ content: "Half an ans" }),
        {
          error: { code: 502, message: "Provider disconnected" },
          choices: [{ delta: { content: "" }, finish_reason: "error" }],
        },
      ]);
    const silent = () => stream([piece({ content: "Half" })], "");
    const { fetch } = standIn(broken(), silent(), broken());
    const result = await quick(ask({ fetch }));
    expect(result).toMatchObject({
      ok: false,
      reason: "BROKEN_OFF",
      costIsEstimate: true,
    });
    expect(result.costUsd).toBeGreaterThan(0);
  });

  it("nor is one that got too long", async () => {
    const { fetch } = standIn(
      stream([{ ...piece({ content: "And so" }, "length"), usage: usage(1) }]),
    );
    expect(await ask({ fetch })).toMatchObject({
      ok: false,
      reason: "TOO_LONG",
      costUsd: 1,
    });
  });

  it("a refusal", async () => {
    const { fetch } = standIn(
      stream([piece({ content: "I" }, "content_filter")]),
    );
    expect(await ask({ fetch })).toMatchObject({ reason: "BLOCKED" });
  });

  it("with little credit left, a shorter answer is tried", async () => {
    const { fetch, sent } = standIn(
      refuses(402, { code: 402, message: "can only afford 3000" }),
      says("Short."),
    );
    expect(await ask({ fetch })).toMatchObject({ ok: true });
    expect(sent.map(({ body }) => body.max_tokens)).toEqual([16_000, 2_500]);
  });

  it("an empty answer is asked for once more", async () => {
    const { fetch, sent } = standIn(says(""), says("Here."));
    expect(await ask({ fetch })).toMatchObject({ ok: true, text: "Here." });
    expect(sent[1].body.messages).toHaveLength(3);
  });

  it("a key that can't be one goes nowhere", async () => {
    const { fetch, sent } = standIn();
    const result = await ask({ fetch, key: "sk-or-v1-abc\ndef-geheim" });
    expect(result).toMatchObject({ ok: false, reason: "KEY_REFUSED" });
    expect(JSON.stringify(result)).not.toContain("geheim");
    expect(sent).toHaveLength(0);
  });
});

describe("stopping", () => {
  it("doesn't wait for a service that doesn't listen", async () => {
    vi.useRealTimers();
    const stop = new AbortController();
    const { fetch } = standIn(
      new Response(
        new ReadableStream({
          start(controller) {
            const text = `data: ${JSON.stringify(piece({ content: "word ".repeat(80) }))}\n\n`;
            controller.enqueue(new TextEncoder().encode(text));
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      ),
    );
    setTimeout(() => stop.abort(), 50);
    const before = Date.now();
    const result = await ask({ fetch, signal: stop.signal });
    expect(Date.now() - before).toBeLessThan(500);
    expect(result).toMatchObject({
      ok: false,
      reason: "STOPPED",
      tokensOut: 100,
      costIsEstimate: true,
    });
    expect(result.costUsd).toBeGreaterThan(0);
  });

  it("nor for a tool", async () => {
    vi.useRealTimers();
    const stop = new AbortController();
    const { fetch } = standIn(wants([["slow", "{}"]]));
    let told: AbortSignal | undefined;
    const slow = tool("slow", (_, signal) => {
      told = signal;
      setTimeout(() => stop.abort(), 20);
      return new Promise(() => undefined);
    });
    const result = await ask({ fetch, tools: [slow], signal: stop.signal });
    expect(result).toMatchObject({ reason: "STOPPED", costUsd: 0.001 });
    expect(told?.aborted).toBe(true);
  });

  it("before it began asks nothing", async () => {
    const { fetch, sent } = standIn(says("Hi"));
    await ask({ fetch, signal: AbortSignal.abort() });
    expect(sent).toHaveLength(0);
  });

  it("because the time is over isn't somebody's doing", async () => {
    const late = new DOMException("late", "TimeoutError");
    const { fetch } = standIn();
    expect(await ask({ fetch, signal: AbortSignal.abort(late) })).toMatchObject(
      { reason: "TIMEOUT" },
    );
  });

  it("a service that falls silent", async () => {
    const { fetch } = standIn(() => new Promise(() => undefined));
    expect(await quick(ask({ fetch }))).toMatchObject({ reason: "TIMEOUT" });
  });
});

describe("the other services", () => {
  const plain = { prompt_tokens: 1000, completion_tokens: 100 };
  const answer = (used: object) =>
    stream([piece({ content: "Hi" }, "stop"), { choices: [], usage: used }]);

  it("Anthropic: priced by OpenRouter's list", async () => {
    const { fetch, sent } = standIn(answer(plain));
    const result = await ask({
      fetch,
      provider: "ANTHROPIC",
      model: "claude-haiku-5-5-20261007",
    });
    expect(result.costUsd).toBeCloseTo(1000 * 1e-7 + 100 * 5e-7);
    expect(result.costIsEstimate).toBe(false);
    expect(sent[0].url).toBe("https://api.anthropic.com/v1/chat/completions");
    const { body } = sent[0];
    expect(body.max_completion_tokens).toBe(16_000);
    for (const field of ["provider", "session_id", "max_tokens", "plugins"]) {
      expect(body).not.toHaveProperty(field);
    }
  });

  it("a model nobody knows the price of counts nothing, and says so", async () => {
    const { fetch } = standIn(answer(plain));
    expect(
      await ask({ fetch, provider: "GOOGLE", model: "gemini-99" }),
    ).toMatchObject({ ok: true, costUsd: 0, costIsEstimate: true });
  });

  it("xAI tells the cost, and leaves thoughts out of the count", async () => {
    const { fetch } = standIn(
      answer({
        ...plain,
        total_tokens: 1500,
        cost_in_usd_ticks: 25_000_000,
      }),
    );
    expect(
      await ask({ fetch, provider: "XAI", model: "grok-4.7" }),
    ).toMatchObject({ costUsd: 0.0025, tokensOut: 500 });
  });

  it("Google: whole calls with the same number, and thoughts to give back", async () => {
    const call = (id: string, name: string) =>
      piece({
        tool_calls: [
          {
            index: 0,
            id,
            function: { name, arguments: "{}" },
            extra_content: { google: { thought_signature: `s-${name}` } },
          },
        ],
      });
    const { fetch, sent } = standIn(
      stream([call("", "a"), call("", "b"), piece({}, "stop")]),
      says("Done."),
    );
    const result = await ask({
      fetch,
      provider: "GOOGLE",
      model: "gemini-3.8-flash",
      tools: [tool("a"), tool("b")],
    });
    expect(result).toMatchObject({ ok: true, text: "Done." });
    const [, , asked, , second] = sent[1].body.messages;
    expect(asked.tool_calls).toHaveLength(2);
    expect(asked.tool_calls[1].extra_content).toEqual({
      google: { thought_signature: "s-b" },
    });
    expect(second).toMatchObject({ content: "b done" });
  });

  it("a PDF that can't go along is mentioned", async () => {
    const bytes = new Uint8Array([1]);
    const { fetch, sent } = standIn(says("Hm."), says("Hm."));
    const turns: AskOptions["turns"] = [
      {
        role: "user",
        parts: [
          { type: "file", name: "a.pdf", mimeType: "application/pdf", bytes },
        ],
      },
    ];
    await ask({ fetch, turns, provider: "ANTHROPIC", model: "claude-x" });
    expect(sent[0].body.messages[1].content).toMatch(/a\.pdf: you can't/);
    // The one who would turn it into text promised nothing.
    await ask({ fetch, turns, model: "open/plain" });
    expect(sent[1].body.messages[1].content).toMatch(/a\.pdf: you can't/);
  });

  it("OpenAI: its own interface, and nothing is kept there", async () => {
    const sealed = { type: "reasoning", id: "rs", encrypted_content: "xyz" };
    const called = {
      type: "function_call",
      call_id: "c1",
      name: "read",
      arguments: "{}",
    };
    const done = (output: object[]) =>
      stream([
        { type: "response.created", response: { error: null } },
        {
          type: "response.completed",
          response: {
            status: "completed",
            output,
            usage: { input_tokens: 1000, output_tokens: 100 },
          },
        },
      ]);
    const { fetch, sent } = standIn(
      done([sealed, called]),
      done([
        {
          type: "message",
          content: [{ type: "output_text", text: "Three messages." }],
        },
      ]),
    );
    const result = await ask({
      fetch,
      provider: "OPENAI",
      model: "gpt-6.1-sol-2026-10-01",
      tools: [tool("read")],
    });
    expect(result).toMatchObject({ ok: true, text: "Three messages." });
    expect(result.costUsd).toBeCloseTo(2 * (1000 * 2e-6 + 100 * 1e-5));
    expect(sent[0].url).toBe("https://api.openai.com/v1/responses");
    expect(sent[0].body).toMatchObject({ store: false, tool_choice: "auto" });
    expect(sent[1].body.input.slice(2)).toEqual([
      sealed,
      called,
      { type: "function_call_output", call_id: "c1", output: "read done" },
    ]);
  });

  it("OpenAI: broken off, and cut short", async () => {
    const failed = () =>
      stream([
        { type: "response.output_text.delta", delta: "Half" },
        {
          type: "response.failed",
          response: { status: "failed", error: { code: "server_error" } },
        },
      ]);
    const { fetch } = standIn(failed(), failed(), failed());
    expect(
      await quick(ask({ fetch, provider: "OPENAI", model: "gpt-6.1-sol" })),
    ).toMatchObject({ ok: false, reason: "BROKEN_OFF" });
    const cut = standIn(
      stream([
        {
          type: "response.incomplete",
          response: {
            status: "incomplete",
            incomplete_details: { reason: "max_output_tokens" },
          },
        },
      ]),
    );
    expect(
      await ask({ fetch: cut.fetch, provider: "OPENAI", model: "gpt-6.1-sol" }),
    ).toMatchObject({ ok: false, reason: "TOO_LONG" });
  });
});
