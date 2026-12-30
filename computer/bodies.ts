/**
 * What of a question goes on to the AI. Power Chat writes the question, and
 * this program copies only what is named here: no address to fetch
 * something from, no tool that the AI service would run by itself.
 */
import { asCount, asList, asObject, asText, type Json, pick } from "./json.js";

/** ChatGPT takes a bot's tools only as a group with a name. */
export const TOOL_GROUP = "power_chat";

/** Can be left out if ChatGPT doesn't take it for a model. */
const CAN_GO = [
  "tool_choice",
  "parallel_tool_calls",
  "reasoning",
  "include",
  "prompt_cache_key",
] as const;

export type CanGo = (typeof CAN_GO)[number];

/** Which of them ChatGPT means: `reasoning.effort` is `reasoning`. */
export const partNamed = (param: string): CanGo | null =>
  CAN_GO.find(
    (part) =>
      param === part ||
      (/^[.[]/.test(param.slice(part.length)) && param.startsWith(part)),
  ) || null;

/** Only what is in the question itself, never an address to load it from. */
const isInside = (url: unknown): url is string =>
  typeof url === "string" && /^data:/i.test(url);

const isName = (name: unknown): name is string =>
  typeof name === "string" && /^[\w.-]{1,128}$/.test(name);

/** A name that a model made up. Its result stays, so the call has to as well. */
const calledAs = (name: unknown): string =>
  asText(name)
    .replace(/[^\w.-]/g, "_")
    .slice(0, 128) || "unknown";

const GROUP_FIRST = new RegExp(`^${TOOL_GROUP}/`);

type Fn = {
  name: string;
  description?: string;
  parameters: Json;
  strict?: boolean;
};

/** Both ways of writing a function, and functions in a group. */
function functionsIn(tools: unknown): Fn[] {
  return asList(tools).flatMap((given): Fn[] => {
    const tool = asObject(given) || {};
    if (tool.type === "namespace") {
      return functionsIn(
        asList(tool.tools).filter((one) => {
          const inner = asObject(one);
          return inner !== null && inner.type === "function";
        }),
      );
    }
    if (tool.type !== "function") return [];
    const fn = asObject(tool.function) || tool;
    if (!isName(fn.name)) return [];
    return [
      {
        name: fn.name,
        parameters: asObject(fn.parameters) || {
          type: "object",
          properties: {},
        },
        ...(typeof fn.description === "string"
          ? { description: fn.description }
          : {}),
        ...(typeof fn.strict === "boolean" ? { strict: fn.strict } : {}),
      },
    ];
  });
}

function choiceIn(choice: unknown): { word: string } | { name: string } | null {
  if (choice === "auto" || choice === "none" || choice === "required") {
    return { word: choice };
  }
  const chosen = asObject(choice);
  if (!chosen || chosen.type !== "function") return null;
  const { name } = asObject(chosen.function) || chosen;
  return isName(name) ? { name } : null;
}

// ChatGPT: OpenAI's Responses

function responsesParts(content: unknown): string | Json[] {
  if (typeof content === "string") return content;
  return asList(content).flatMap((given): Json[] => {
    const part = asObject(given) || {};
    switch (part.type) {
      case "input_text":
      case "output_text":
        return typeof part.text === "string"
          ? [{ type: part.type, text: part.text }]
          : [];
      case "refusal":
        return [pick(part, ["type", "refusal"])];
      case "input_image":
        return isInside(part.image_url)
          ? [pick(part, ["type", "image_url", "detail"])]
          : [];
      case "input_file":
        return isInside(part.file_data)
          ? [pick(part, ["type", "file_data", "filename"])]
          : [];
      default:
        return [];
    }
  });
}

function responsesItem(given: unknown): Json[] {
  const item = asObject(given) || {};
  switch (item.type) {
    case undefined:
    case "message": {
      const role = item.role === "system" ? "developer" : item.role;
      if (role !== "user" && role !== "assistant" && role !== "developer") {
        return [];
      }
      return [
        {
          role,
          content: responsesParts(item.content),
          ...pick(item, ["phase"]),
        },
      ];
    }
    case "reasoning":
      // Without its sealed text ChatGPT would look for it in what it stored,
      // and it stores nothing.
      return asText(item.encrypted_content)
        ? [pick(item, ["type", "id", "summary", "encrypted_content"])]
        : [];
    case "function_call":
      return asText(item.call_id)
        ? [
            {
              ...pick(item, ["type", "call_id"]),
              // The group's name goes beside it, not in front of it as well.
              name: calledAs(asText(item.name).replace(GROUP_FIRST, "")),
              arguments: asText(item.arguments),
              namespace: TOOL_GROUP,
            },
          ]
        : [];
    case "function_call_output":
      return asText(item.call_id)
        ? [
            {
              ...pick(item, ["type", "call_id"]),
              output: responsesParts(item.output),
            },
          ]
        : [];
    default:
      return [];
  }
}

export function chatGptBody(
  body: Json,
  without: ReadonlySet<CanGo> = new Set(),
): Json {
  const input =
    typeof body.input === "string"
      ? [{ role: "user", content: body.input }]
      : asList(body.input).flatMap(responsesItem);
  const functions = functionsIn(body.tools);
  const choice = choiceIn(body.tool_choice);
  const reasoning = asObject(body.reasoning);
  const whole: Json = {
    model: asText(body.model),
    ...(asText(body.instructions) ? { instructions: body.instructions } : {}),
    input,
    ...(functions.length > 0
      ? {
          tools: [
            {
              type: "namespace",
              name: TOOL_GROUP,
              description: "The tools of this chat.",
              tools: functions.map((fn) => ({ type: "function", ...fn })),
            },
          ],
          ...(choice
            ? {
                tool_choice:
                  "word" in choice
                    ? choice.word
                    : { type: "function", name: choice.name },
              }
            : {}),
          ...(typeof body.parallel_tool_calls === "boolean"
            ? { parallel_tool_calls: body.parallel_tool_calls }
            : {}),
        }
      : {}),
    ...(reasoning ? { reasoning: pick(reasoning, ["effort", "summary"]) } : {}),
    // The model's thoughts, sealed, so they can be sent along next time.
    ...(asList(body.include).includes("reasoning.encrypted_content")
      ? { include: ["reasoning.encrypted_content"] }
      : {}),
    ...(typeof body.prompt_cache_key === "string"
      ? { prompt_cache_key: body.prompt_cache_key }
      : {}),
  };
  for (const part of without) delete whole[part];
  // Always so, whatever the question says.
  return { ...whole, store: false, stream: true };
}

// A model on this computer: chat completions

function chatParts(content: unknown): string | Json[] | null {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  return asList(content).flatMap((given): Json[] => {
    const part = asObject(given) || {};
    if (part.type === "text" && typeof part.text === "string") {
      return [{ type: "text", text: part.text }];
    }
    const picture = asObject(part.image_url);
    if (part.type === "image_url" && picture && isInside(picture.url)) {
      return [
        { type: "image_url", image_url: pick(picture, ["url", "detail"]) },
      ];
    }
    const file = asObject(part.file);
    if (part.type === "file" && file && isInside(file.file_data)) {
      return [{ type: "file", file: pick(file, ["file_data", "filename"]) }];
    }
    return [];
  });
}

const ROLES = ["system", "developer", "user", "assistant", "tool"];

function chatMessage(given: unknown): Json[] {
  const message = asObject(given) || {};
  if (!ROLES.includes(asText(message.role))) return [];
  const calls = asList(message.tool_calls).flatMap((one): Json[] => {
    const call = asObject(one) || {};
    const fn = asObject(call.function);
    if (!fn) return [];
    return [
      {
        id: asText(call.id),
        type: "function",
        function: { name: calledAs(fn.name), arguments: asText(fn.arguments) },
      },
    ];
  });
  return [
    {
      // Models on one's own computer mostly don't know "developer".
      role: message.role === "developer" ? "system" : message.role,
      content: chatParts(message.content),
      ...(calls.length > 0 ? { tool_calls: calls } : {}),
      ...(typeof message.tool_call_id === "string"
        ? { tool_call_id: message.tool_call_id }
        : {}),
    },
  ];
}

const NUMBERS = ["temperature", "top_p"] as const;

export function localBody(body: Json): Json {
  const functions = functionsIn(body.tools);
  const choice = choiceIn(body.tool_choice);
  // Many know only the older of the two names.
  const most = asCount(body.max_tokens) || asCount(body.max_completion_tokens);
  const options = asObject(body.stream_options);
  const numbers: Json = {};
  for (const field of NUMBERS) {
    if (typeof body[field] === "number") numbers[field] = body[field];
  }
  return {
    model: asText(body.model),
    messages: asList(body.messages).flatMap(chatMessage),
    ...(functions.length > 0
      ? {
          tools: functions.map((fn) => ({ type: "function", function: fn })),
          ...(choice
            ? {
                tool_choice:
                  "word" in choice
                    ? choice.word
                    : { type: "function", function: { name: choice.name } },
              }
            : {}),
        }
      : {}),
    ...(most ? { max_tokens: most } : {}),
    ...numbers,
    ...(typeof body.reasoning_effort === "string"
      ? { reasoning_effort: body.reasoning_effort }
      : {}),
    ...(options && options.include_usage === true
      ? { stream_options: { include_usage: true } }
      : {}),
    stream: true,
  };
}
