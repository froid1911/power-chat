import { describe, expect, it, vi } from "vitest";
import { summarizedBy, summarizer, summaryConfig } from "./summary.js";

const answers = (body: unknown, status = 200) =>
  vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status })),
  );

describe("summing up a meeting", () => {
  it("uses the environment's OpenRouter key, for OpenRouter only", () => {
    expect(summaryConfig({})).toBeNull();
    const own = summaryConfig({ OPENROUTER_API_KEY: "k" })!;
    expect(own).toMatchObject({
      url: "https://openrouter.ai/api/v1",
      key: "k",
    });
    expect(summarizedBy(own)).toContain("don't keep it");
    expect(
      summaryConfig({
        OPENROUTER_API_KEY: "k",
        MEETING_SUMMARY_URL: "https://elsewhere.example/v1",
      }),
    ).toBeNull();
  });

  it("asks only providers that keep nothing", async () => {
    const request = answers({
      choices: [{ message: { content: " Short. " } }],
    });
    const sum = summarizer(
      summaryConfig({ OPENROUTER_API_KEY: "k" })!,
      request,
    );
    expect(await sum({ title: "Lounge", transcript: "Ann: hi" })).toBe(
      "Short.",
    );
    const [url, init] = request.mock.calls[0];
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    const body = JSON.parse(init!.body as string) as {
      provider: unknown;
      messages: Array<{ content: string }>;
    };
    expect(body.provider).toEqual({ zdr: true, data_collection: "deny" });
    expect(body.messages[1].content).toContain("Ann: hi");
  });

  it("fails without repeating what the service said", async () => {
    const config = summaryConfig({ OPENROUTER_API_KEY: "k" })!;
    const meeting = { title: "", transcript: "Ann: hi" };
    await expect(
      summarizer(config, answers({ error: "Ann: hi" }, 402))(meeting),
    ).rejects.toThrow(/^the text model answered 402$/);
    await expect(
      summarizer(config, answers({ choices: [] }))(meeting),
    ).rejects.toThrow("gave no text");
  });
});
