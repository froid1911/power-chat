/** Longer work: pauses, words from people on the way, and limits that change. */
import { describe, expect, it, vi } from "vitest";
import { askBot } from "./ask.js";
import { refuses, says, standIn, stream, usage, wants } from "./stand-in.js";
import type { AskOptions, Between, BotProvider, BotTool } from "./types.js";

const tool = (name: string, run?: BotTool["run"]): BotTool => ({
  name,
  description: name,
  parameters: { type: "object", properties: {} },
  run: run ?? (() => Promise.resolve({ text: `${name} done` })),
});
const hello: AskOptions["turns"] = [
  { role: "user", parts: [{ type: "text", text: "Hello?" }] },
];
const ask = (more: Partial<AskOptions>) =>
  askBot({
    provider: "OPENROUTER",
    key: "sk-or-v1-made-up-for-tests-0123456789",
    model: "anthropic/claude-haiku-5.5",
    system: "You are Helper.",
    turns: hello,
    tools: [tool("read"), tool("ask", pauses)],
    strictPrivacy: true,
    maxSteps: 10,
    maxCostUsd: 1,
    signal: new AbortController().signal,
    ...more,
  });
const pauses = () => Promise.resolve({ text: "It is asked.", pauses: true });
const words = (text: string): AskOptions["turns"] => [
  { role: "user", parts: [{ type: "text", text }] },
];

/** The same two answers, as OpenAI has them. */
const called = (name: string) => ({
  type: "function_call",
  call_id: `c-${name}`,
  name,
  arguments: "{}",
});
const whole = (output: unknown[]) =>
  stream([
    {
      type: "response.completed",
      response: { status: "completed", output, usage: usage(0.001) },
    },
  ]);

describe("a pause", () => {
  it.each<[BotProvider, string]>([
    ["OPENROUTER", "anthropic/claude-haiku-5.5"],
    ["ANTHROPIC", "claude-haiku-5.5"],
    ["GOOGLE", "gemini-3.8-flash"],
    ["XAI", "grok-4.7"],
    ["OPENAI", "gpt-6.1-sol"],
  ])("goes on where it was with %s", async (provider, model) => {
    const isOpenAi = provider === "OPENAI";
    const first = standIn(
      isOpenAi
        ? whole([called("ask"), called("read")])
        : wants([
            ["ask", "{}"],
            ["read", "{}"],
          ]),
    );
    const paused = await ask({ fetch: first.fetch, provider, model });
    expect(paused).toMatchObject({ ok: true, endedBy: "PAUSE", text: "" });
    const resume = paused.state;
    expect(resume).toMatchObject({ provider, model });
    expect(resume?.bytes).toBeGreaterThan(50);

    const second = standIn(
      isOpenAi
        ? whole([
            {
              type: "message",
              content: [{ type: "output_text", text: "Blue it is." }],
            },
          ])
        : says("Blue it is."),
    );
    const { fetch } = second;
    const turns = words("Cleo says: blue");
    const result = await ask({ fetch, provider, model, resume, turns });
    expect(result).toMatchObject({ ok: true, text: "Blue it is.", steps: 1 });
    expect(result.state).toBeUndefined();

    const { body } = second.sent[0];
    const said = JSON.stringify(isOpenAi ? body.input : body.messages);
    const order = [
      "You are Helper.",
      "Hello?",
      "It is asked.",
      // What was wanted beside it waits, too, and is answered all the same.
      "Not done: the work pauses here",
      "Cleo says: blue",
    ].map((part) => said.indexOf(part));
    expect(order.every((at) => at > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(said.split("You are Helper.")).toHaveLength(2);
  });

  it("is of no use to another model", async () => {
    const { state } = await ask({
      fetch: standIn(wants([["ask", "{}"]])).fetch,
    });
    const { fetch, sent } = standIn();
    const result = await ask({ fetch, resume: state, model: "open/plain" });
    expect(result).toMatchObject({ ok: false, reason: "OTHER" });
    expect(sent).toEqual([]);
  });

  it("can follow what broke off, without what was half done", async () => {
    const stop = new AbortController();
    const { fetch } = standIn(wants([["read", "{}"]]), wants([["read", "{}"]]));
    let times = 0;
    const slow = tool("read", () => {
      if (++times === 2) stop.abort();
      return Promise.resolve({ text: `time ${times}` });
    });
    const { signal } = stop;
    const broken = await ask({ fetch, signal, tools: [slow] });
    expect(broken).toMatchObject({ ok: false, reason: "STOPPED" });
    const next = standIn(says("Done"));
    await ask({ fetch: next.fetch, resume: broken.state, turns: [] });
    const roles = next.sent[0].body.messages.map(({ role }) => role);
    expect(roles).toEqual(["system", "user", "assistant", "tool"]);
  });

  it("isn't lost when the service refuses", async () => {
    const { fetch } = standIn(refuses(401, { message: "no" }));
    const result = await ask({ fetch });
    expect(result).toMatchObject({ ok: false, reason: "KEY_REFUSED" });
    expect(result.state?.bytes).toBeGreaterThan(0);
  });
});

describe("words in between", () => {
  it("reach the model before its next step, and before its last word", async () => {
    const when: Between[] = [];
    const given = [null, "Dan adds: in euros", "Dan adds: and pounds"];
    const { fetch, sent } = standIn(
      wants([["read", "{}"]]),
      says("In dollars."),
      says("In euros and pounds."),
    );
    const between = (at: Between) => {
      when.push(at);
      return Promise.resolve(given[when.length - 1] ?? null);
    };
    const result = await ask({ fetch, between });
    expect(result).toMatchObject({ ok: true, text: "In euros and pounds." });
    expect(when).toEqual(["STEP", "STEP", "END", "STEP", "END"]);
    const last = (at: number) => sent[at].body.messages.slice(-2);
    expect(last(1)).toMatchObject([
      { role: "tool" },
      { role: "user", content: "Dan adds: in euros" },
    ]);
    expect(last(2)).toMatchObject([
      { role: "assistant", content: "In dollars." },
      { role: "user", content: "Dan adds: and pounds" },
    ]);
  });

  it("come one last time before the last request", async () => {
    const when: Between[] = [];
    const { fetch, sent } = standIn(wants([["read", "{}"]]), says("Fine."));
    const between = (at: Between) => {
      when.push(at);
      return Promise.resolve(at === "LAST" ? "Dan adds: hurry" : null);
    };
    const result = await ask({ fetch, between, maxSteps: 1 });
    expect(result).toMatchObject({ endedBy: "STEPS" });
    expect(when).toEqual(["STEP", "LAST"]);
    const [added, nudge] = sent[1].body.messages.slice(-2);
    expect(added.content).toBe("Dan adds: hurry");
    expect(nudge.content).toMatch(/Answer now/);
  });
});

describe("words that come when the answer is there", () => {
  const late = async (cost: number) => {
    const when: Between[] = [];
    const { fetch, sent } = standIn(says("Dollars.", cost), says("Euros.", 0));
    const between = (at: Between) => {
      when.push(at);
      return Promise.resolve(when.length === 2 ? "Dan adds: in euros" : null);
    };
    const result = await ask({ fetch, between, maxCostUsd: 0.1 });
    return { result, when, sent };
  };

  it("are paid for no more when the money is gone, and the answer stays", async () => {
    const { result, when, sent } = await late(0.1);
    expect(sent).toHaveLength(1);
    // Nobody can add anything that would go unheard, too.
    expect(when).toEqual(["STEP", "END", "LAST"]);
    expect(result).toMatchObject({
      ok: true,
      text: "Dollars.",
      note: "What was added last isn't in this: there was no money left for it.",
      endedBy: "COST",
    });
  });

  it("get one last answer when there is money for just that", async () => {
    const { result, when, sent } = await late(0.06);
    expect(when).toEqual(["STEP", "END", "LAST"]);
    expect(sent[1].body.tool_choice).toBe("none");
    expect(result).toMatchObject({ text: "Euros.", endedBy: "COST" });
  });

  it("change nothing about an answer that nobody added to", async () => {
    const { fetch } = standIn(says("Dollars.", 0.4));
    const between = () => Promise.resolve(null);
    const result = await ask({ fetch, between, maxCostUsd: 0.1 });
    expect(result).toMatchObject({ text: "Dollars.", endedBy: "ANSWER" });
  });
});

describe("money that others have in hand", () => {
  /** It is free again when the limits are looked at for the so-manieth time. */
  const held = (freeAt: number) => {
    let looks = 0;
    return () => {
      const maxCostUsd = ++looks === 1 || looks >= freeAt ? 1 : 0.02;
      return Promise.resolve({ maxSteps: 60, maxCostUsd, laterCostUsd: 1 });
    };
  };
  const soon = async <T>(work: Promise<T>) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      let isOver = false;
      void work.finally(() => (isOver = true));
      while (!isOver) await vi.advanceTimersByTimeAsync(500);
      return await work;
    } finally {
      vi.useRealTimers();
    }
  };
  const late = () => {
    let times = 0;
    return () => Promise.resolve(++times === 2 ? "Dan adds: in euros" : null);
  };

  it("is waited for when somebody adds something at the end", async () => {
    const { fetch } = standIn(says("Dollars.", 0.1), says("Euros."));
    const work = ask({ fetch, between: late(), limits: held(4) });
    expect(await soon(work)).toMatchObject({ text: "Euros." });
  });

  it("isn't waited for without end: the answer comes with a note", async () => {
    const { fetch } = standIn(says("Dollars.", 0.1));
    const work = ask({ fetch, between: late(), limits: held(Infinity) });
    expect(await soon(work)).toMatchObject({
      text: "Dollars.",
      note: expect.stringContaining("added last") as string,
    });
  });

  it("isn't waited for any more once there is no time for it", async () => {
    const { fetch } = standIn(says("Dollars.", 0.1));
    let looks = 0;
    const limits = () => {
      looks += 1;
      const maxCostUsd = looks === 1 ? 1 : 0.02;
      const laterCostUsd = looks < 4 ? 1 : 0;
      return Promise.resolve({ maxSteps: 60, maxCostUsd, laterCostUsd });
    };
    const work = ask({ fetch, between: late(), limits });
    expect(await soon(work)).toMatchObject({ ok: true, text: "Dollars." });
    expect(looks).toBe(4);
  });

  it("doesn't keep an answer back that nobody added to", async () => {
    const { fetch } = standIn(says("Dollars.", 0.1));
    const result = await ask({
      fetch,
      between: () => Promise.resolve(null),
      limits: held(Infinity),
    });
    expect(result).toMatchObject({ text: "Dollars.", endedBy: "ANSWER" });
  });

  it.each([
    ["an empty answer", () => says("", 0.1)],
    ["a tool", () => wants([["read", "{}"]], 0.1)],
  ])("is waited for after %s", async (_, first) => {
    const { fetch } = standIn(first(), says("There it is."));
    const work = ask({ fetch, limits: held(4) });
    expect(await soon(work)).toMatchObject({ text: "There it is." });
  });
});

describe("limits that change", () => {
  it("let it go on when they grow", async () => {
    let maxSteps = 1;
    const more = tool("more", () => {
      maxSteps = 3;
      return Promise.resolve({ text: "ok" });
    });
    const read: [string, string] = ["read", "{}"];
    const { fetch, sent } = standIn(
      wants([["more", "{}"]], 0.02),
      wants([read], 0.02),
      wants([read], 0.02),
      says("Done", 0.02),
    );
    const result = await ask({
      fetch,
      tools: [more, tool("read")],
      maxSteps: 1,
      maxCostUsd: 0.02,
      limits: () =>
        Promise.resolve({ maxSteps, maxCostUsd: maxSteps === 1 ? 0.02 : 1 }),
    });
    expect(result).toMatchObject({ ok: true, text: "Done", endedBy: "STEPS" });
    expect(sent.map(({ body }) => body.tool_choice)).toEqual([
      "auto",
      "auto",
      "auto",
      "none",
    ]);
  });

  it("have it answer with what it has when the money runs out", async () => {
    let maxCostUsd = 1;
    const read = tool("read", () => {
      maxCostUsd = 0.021;
      return Promise.resolve({ text: "ok" });
    });
    const { fetch } = standIn(
      wants([["read", "{}"]], 0.01),
      says("So far", 0.01),
    );
    const limits = () => Promise.resolve({ maxSteps: 60, maxCostUsd });
    const result = await ask({ fetch, tools: [read], limits });
    expect(result).toMatchObject({ endedBy: "COST", text: "So far" });
  });
});
