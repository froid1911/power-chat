/** Chat completions: OpenRouter, Anthropic, Google, xAI and local models. */
import {
  type Call,
  dataUrl,
  type Format,
  type Reader,
  type Said,
  type Usage,
  wordsOf,
} from "./format.js";
import {
  asList,
  asNumber,
  asObject,
  asText,
  type Json,
  KEEPS_NOTHING,
} from "./providers.js";
import type { Part } from "./types.js";

const contentOf = (parts: Part[]): unknown =>
  parts.every((part) => part.type === "text")
    ? wordsOf(parts)
    : parts.map((part) => {
        if (part.type === "text") return { type: "text", text: part.text };
        const url = dataUrl(part.mimeType, part.bytes);
        return part.type === "picture"
          ? { type: "image_url", image_url: { url } }
          : { type: "file", file: { filename: part.name, file_data: url } };
      });

export const chatFormat: Format = {
  begin: (system, turns) => [
    { role: "system", content: system },
    ...turns.map((turn) => ({
      role: turn.role,
      content:
        turn.role === "assistant" ? wordsOf(turn.parts) : contentOf(turn.parts),
    })),
  ],

  person: (parts) => ({ role: "user", content: contentOf(parts) }),

  // Only text: that is all most services take from a tool.
  results: (given) =>
    given.map(({ call, text }) => ({
      role: "tool",
      tool_call_id: call.id,
      content: text,
    })),

  body(messages, request) {
    const { model, tools, mostOut } = request;
    // No temperature and the like: newer models refuse them.
    const body: Json = { model, messages, stream: true };
    if (tools.length > 0) {
      // Also when they may not be used: what came before speaks of them.
      body.tools = tools.map((tool) => ({
        type: "function",
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        },
      }));
      body.tool_choice = request.mayUseTools ? "auto" : "none";
    }
    if (request.provider !== "OPENROUTER") {
      // How much a local model can write, its own program knows best.
      if (request.provider !== "LOCAL") body.max_completion_tokens = mostOut;
      body.stream_options = { include_usage: true };
      if (request.provider === "XAI") body.prompt_cache_key = request.session;
      return body;
    }
    body.max_tokens = mostOut;
    body.session_id = request.session;
    const provider: Json = request.strictPrivacy ? { ...KEEPS_NOTHING } : {};
    if (messages.some(hasFile)) {
      // Else a paid service of others may read it, whom the promise to keep
      // nothing doesn't cover.
      const engine = request.pdfs === "AS_TEXT" ? "cloudflare-ai" : "native";
      body.plugins = [{ id: "file-parser", pdf: { engine } }];
    }
    // With tools there is mostly a second request, which then costs a tenth
    // for what the first one had. The other models do that by themselves.
    if (tools.length > 0 && request.caches && /^~?anthropic\//.test(model)) {
      body.cache_control = { type: "ephemeral" };
      // Google, who offers Claude too, took the money for keeping it and then
      // hardly ever found it again (December 2026). It is only asked last.
      provider.order = ["amazon-bedrock", "anthropic"];
    }
    if (Object.keys(provider).length > 0) body.provider = provider;
    return body;
  },

  reader: () => new ChatReader(),
};

const hasFile = (message: Json) =>
  asList(message.content).some((part) => asObject(part)?.type === "file");

class ChatReader implements Reader {
  private text = "";
  private refused = false;
  private reason: string | null = null;
  private usage: Usage | null = null;
  written = 0;
  private readonly calls = new Map<number, Json & { function: Json }>();
  private readonly thoughts: Json[] = [];

  take(event: Json): void {
    const usage = asObject(event.usage);
    if (usage) this.usage = usageIn(usage);
    const choice = asObject(asList(event.choices)[0]);
    if (!choice) return;
    this.reason = asText(choice.finish_reason) || this.reason;
    // `message`: the whole answer at once.
    const piece = asObject(choice.delta) ?? asObject(choice.message);
    if (!piece) return;
    const text = asText(piece.content);
    this.text += text;
    this.written += text.length;
    this.written += (
      asText(piece.reasoning) || asText(piece.reasoning_content)
    ).length;
    if (asText(piece.refusal)) this.refused = true;
    for (const thought of asList(piece.reasoning_details)) this.think(thought);
    asList(piece.tool_calls).forEach((call, place) => this.call(call, place));
  }

  /** Thoughts go back as they came, or the model loses its thread. */
  private think(given: unknown): void {
    const thought = asObject(given);
    if (!thought) return;
    const known = this.thoughts.find(
      (one) =>
        one.type === thought.type &&
        thought.index !== undefined &&
        one.index === thought.index,
    );
    if (!known) {
      this.thoughts.push({ ...thought });
      return;
    }
    for (const [field, value] of Object.entries(thought)) {
      if (value === null || value === undefined) continue;
      const grows = /^(text|summary|data)$/.test(field);
      known[field] = grows ? asText(known[field]) + asText(value) : value;
    }
  }

  private call(given: unknown, place: number): void {
    const piece = asObject(given);
    if (!piece) return;
    const asked = asObject(piece.function);
    const args = asText(asked?.arguments);
    this.written += args.length;
    const index = asNumber(piece.index) ?? place;
    const known = this.calls.get(index);
    const another =
      known &&
      (asText(piece.id)
        ? piece.id !== known.id
        : asText(asked?.name) && isObject(asText(known.function.arguments)));
    if (known && !another) {
      known.function.name = asText(known.function.name) || asText(asked?.name);
      known.function.arguments = asText(known.function.arguments) + args;
      if (piece.extra_content) known.extra_content = piece.extra_content;
      return;
    }
    // Some give several calls the same number, each of them whole.
    const free = known ? Math.max(...this.calls.keys()) + 1 : index;
    this.calls.set(free, {
      id: asText(piece.id) || `call_${free}`,
      type: "function",
      function: { name: asText(asked?.name), arguments: args },
      // Google's thoughts. It refuses the next request without them.
      ...(piece.extra_content ? { extra_content: piece.extra_content } : {}),
    });
  }

  end(): Said {
    const calls = [...this.calls.values()];
    const asked: Call[] = calls.map((call) => ({
      id: asText(call.id),
      name: asText(call.function.name),
      args: asText(call.function.arguments),
    }));
    // An empty list of arguments has to be one, or it can't be sent back.
    for (const call of calls) {
      if (!isObject(asText(call.function.arguments))) {
        call.function.arguments = "{}";
      }
    }
    const message: Json = { role: "assistant", content: this.text };
    if (calls.length > 0) message.tool_calls = calls;
    if (this.thoughts.length > 0) message.reasoning_details = this.thoughts;
    return {
      text: this.text,
      calls: asked,
      end: this.ending(),
      usage: this.usage,
      back: [message],
    };
  }

  private ending(): Said["end"] {
    if (this.refused || this.reason === "content_filter") return "REFUSED";
    if (this.reason === "length") return "CUT";
    return this.reason === null || this.reason === "error" ? "NOTHING" : "DONE";
  }
}

const isObject = (text: string) => {
  try {
    return asObject(JSON.parse(text)) !== null;
  } catch {
    return false;
  }
};

/** Dollars are cut into so many ticks at xAI. */
const TICKS = 10_000_000_000;

function usageIn(usage: Json): Usage {
  const into = asNumber(usage.prompt_tokens) ?? 0;
  const out = asNumber(usage.completion_tokens) ?? 0;
  const total = asNumber(usage.total_tokens) ?? 0;
  const details = asObject(usage.prompt_tokens_details);
  const ticks = asNumber(usage.cost_in_usd_ticks);
  let costUsd = ticks === null ? asNumber(usage.cost) : ticks / TICKS;
  if (costUsd !== null && usage.is_byok === true) {
    // The owner's own key at the provider: its bill comes on top.
    const theirs = asObject(usage.cost_details)?.upstream_inference_cost;
    costUsd += asNumber(theirs) ?? 0;
  }
  return {
    in: into,
    // Some leave the thoughts out of what was written, but not of the sum.
    out: Math.max(out, total - into),
    cached: asNumber(details?.cached_tokens) ?? 0,
    kept: asNumber(details?.cache_write_tokens) ?? 0,
    costUsd,
  };
}
