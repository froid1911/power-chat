/** OpenAI's Responses: its newer models use tools only here. */
import {
  dataUrl,
  type Format,
  type Reader,
  type Said,
  wordsOf,
} from "./format.js";
import { asList, asNumber, asObject, asText, type Json } from "./providers.js";
import type { Part } from "./types.js";

const contentOf = (parts: Part[]) =>
  parts.map((part) => {
    if (part.type === "text") return { type: "input_text", text: part.text };
    const url = dataUrl(part.mimeType, part.bytes);
    return part.type === "picture"
      ? { type: "input_image", image_url: url }
      : { type: "input_file", filename: part.name, file_data: url };
  });

export const responsesFormat: Format = {
  begin: (system, turns) => [
    { role: "developer", content: system },
    ...turns.map((turn) => ({
      role: turn.role,
      content:
        turn.role === "assistant" ? wordsOf(turn.parts) : contentOf(turn.parts),
    })),
  ],

  person: (parts) => ({ role: "user", content: contentOf(parts) }),

  results: (given) =>
    given.map(({ call, text }) => ({
      type: "function_call_output",
      call_id: call.id,
      output: text,
    })),

  body: (messages, request) => ({
    model: request.model,
    input: messages,
    stream: true,
    // Nothing of it stays there for a later request.
    store: false,
    // A ChatGPT plan refuses requests with the others, and may give the
    // model's thoughts back only when asked for them.
    ...(request.provider === "CHATGPT"
      ? { include: ["reasoning.encrypted_content"] }
      : {
          max_output_tokens: request.mostOut,
          prompt_cache_key: request.session,
        }),
    ...(request.tools.length > 0
      ? {
          tools: request.tools.map((tool) => ({
            type: "function",
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters,
            // Else every argument would have to be given each time.
            strict: false,
          })),
          tool_choice: request.mayUseTools ? "auto" : "none",
        }
      : {}),
  }),

  reader: () => new ResponsesReader(),
};

class ResponsesReader implements Reader {
  private whole: Json | null = null;
  private readonly items: Json[] = [];
  written = 0;

  take(event: Json): void {
    const type = asText(event.type);
    if (type.endsWith(".delta")) this.written += asText(event.delta).length;
    if (type === "response.output_item.done") {
      const item = asObject(event.item);
      if (item) this.items.push(item);
    }
    if (/^response\.(completed|incomplete|failed)$/.test(type)) {
      this.whole = asObject(event.response);
    }
  }

  end(): Said {
    const output = asList(this.whole?.output).map(asObject);
    const items = output.length > 0 ? output.filter(isItem) : this.items;
    const content = items
      .filter((item) => item.type === "message")
      .flatMap((item) => asList(item.content).map(asObject));
    const why = asText(asObject(this.whole?.incomplete_details)?.reason);
    const status = asText(this.whole?.status);
    const usage = asObject(this.whole?.usage);
    const details = asObject(usage?.input_tokens_details);
    let end: Said["end"] = "NOTHING";
    if (status === "completed") end = "DONE";
    if (status === "incomplete") end = "CUT";
    if (
      why === "content_filter" ||
      content.some((part) => part?.type === "refusal")
    ) {
      end = "REFUSED";
    }
    return {
      text: content
        .flatMap((part) =>
          part?.type === "output_text" ? [asText(part.text)] : [],
        )
        .join(""),
      calls: items
        .filter((item) => item.type === "function_call")
        .map((item) => ({
          id: asText(item.call_id),
          name: bareName(item),
          args: asText(item.arguments),
        })),
      end,
      usage: usage
        ? {
            in: asNumber(usage.input_tokens) ?? 0,
            out: asNumber(usage.output_tokens) ?? 0,
            cached: asNumber(details?.cached_tokens) ?? 0,
            kept: asNumber(details?.cache_write_tokens) ?? 0,
            costUsd: asNumber(usage.cost),
          }
        : null,
      // Its thoughts are among them, sealed. They have to come back.
      back: items,
    };
  }
}

/** On a ChatGPT plan, tools come in a group whose name can stand before theirs. */
function bareName({ name, namespace }: Json): string {
  const [whole, group] = [asText(name), asText(namespace)];
  return group && whole.startsWith(group)
    ? whole.slice(group.length).replace(/^(\.|__|\/)/, "")
    : whole;
}

const isItem = (item: Json | null): item is Json => item !== null;
