/** For tests: a service that answers what it is told to, in its own shape. */
import { vi } from "vitest";

/** The fields the tests look at. */
export type Body = {
  messages: Array<{
    role: string;
    content: unknown;
    tool_calls: Array<{
      function: { arguments: string };
      extra_content?: unknown;
    }>;
    reasoning_details?: unknown;
  }>;
  input: unknown[];
  max_tokens: number;
  max_completion_tokens: number;
  tool_choice: string;
  session_id: string;
  provider: unknown;
  plugins: unknown;
  cache_control: unknown;
};

export type Sent = { url: string; headers: Headers; body: Body };
type Reply = Response | ((sent: Sent, init: RequestInit) => unknown);

export const LIST = {
  data: [
    listed("anthropic/claude-haiku-5.5", "0.0000001", "0.0000005", ["file"]),
    listed("anthropic/claude-sonnet-5.6", "0.000002", "0.00001", ["file"]),
    listed("openai/gpt-6.1-sol", "0.000002", "0.00001", ["file"]),
    listed("google/gemini-3.8-flash", "0.00000075", "0.00000375", ["file"]),
    listed("open/plain", "0.0000001", "0.0000002"),
  ],
};

export function listed(
  id: string,
  prompt: string,
  completion: string,
  more: string[] = [],
  rest: object = {},
) {
  return {
    id,
    name: id,
    created: 1_790_000_000,
    context_length: 200_000,
    architecture: {
      input_modalities: ["text", "image", ...more],
      output_modalities: ["text"],
    },
    pricing: { prompt, completion },
    supported_parameters: ["tools", "max_tokens"],
    top_provider: { max_completion_tokens: 64_000 },
    ...rest,
  };
}

/** Answers questions in this order, and the list of models every time. */
export function standIn(...replies: Reply[]) {
  const sent: Sent[] = [];
  const request = vi.fn(async (input: unknown, init: RequestInit = {}) => {
    const url = String(input);
    if (url === "https://openrouter.ai/api/v1/models") {
      return Response.json(LIST);
    }
    const one = {
      url,
      headers: new Headers(init.headers),
      body: JSON.parse((init.body as string | undefined) ?? "{}") as Body,
    };
    sent.push(one);
    const reply = replies.shift();
    if (reply === undefined) throw new Error("nobody expected this request");
    return typeof reply === "function" ? await reply(one, init) : reply;
  });
  return { fetch: request as unknown as typeof fetch, sent };
}

export const stream = (events: unknown[], more = "data: [DONE]\n\n") =>
  new Response(
    `: OPENROUTER PROCESSING\n\n${events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")}${more}`,
    { headers: { "content-type": "text/event-stream" } },
  );

export const piece = (delta: object, finish_reason: string | null = null) => ({
  choices: [{ index: 0, delta, finish_reason }],
});

export const usage = (cost: number, into = 100, out = 20) => ({
  prompt_tokens: into,
  completion_tokens: out,
  total_tokens: into + out,
  cost,
});

export const says = (text: string, cost = 0.001) =>
  stream([
    ...(text.match(/.{1,7}/gs) ?? []).map((content) => piece({ content })),
    { ...piece({ content: "" }, "stop"), usage: usage(cost) },
  ]);

export const wants = (
  calls: Array<[name: string, args: string]>,
  cost = 0.001,
  delta: object = {},
) =>
  stream([
    piece({ content: "Let me see.", ...delta }),
    ...calls.flatMap(([name, args], index) => [
      piece({
        tool_calls: [
          { index, id: `id${index}`, function: { name, arguments: "" } },
        ],
      }),
      ...(args.match(/.{1,4}/gs) ?? []).map((part) =>
        piece({ tool_calls: [{ index, function: { arguments: part } }] }),
      ),
    ]),
    { ...piece({ content: "" }, "tool_calls"), usage: usage(cost) },
  ]);

export const refuses = (
  status: number,
  error: object,
  headers: Record<string, string> = {},
) => Response.json({ error }, { status, headers });
