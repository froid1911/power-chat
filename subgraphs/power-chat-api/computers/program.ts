// Made by `bun scripts/build-computer.ts` from the folder "computer".
// Change it there.
export const STAMP =
  "7338919c2a98cf5d5564c08e3814aa13665a692f2947d50c8df0c29f3e70e416";

/** The program for the owner's computer, as one file. */
export const PROGRAM: string = `#!/usr/bin/env node
// Power Chat on your computer.
// A bot of yours in Power Chat can think with your ChatGPT plan, or with a
// model that runs on this computer. This program passes its questions on.
// It opens no files of yours and runs nothing it is told to.
//
// Licence: AGPL-3.0-only
// Source:  https://github.com/froid1911/power-chat, folder "computer"
// Needs:   Node 22 or newer, and nothing else

if (Number(process.versions.node.split(".")[0]) < 22) {
  console.error("Power Chat needs Node 22 or newer, and this is " + process.version + ". Get it at https://nodejs.org");
  process.exit(1);
}
// computer/main.ts
import { createHash as createHash2, randomBytes as randomBytes3 } from "node:crypto";
import { hostname } from "node:os";

// computer/address.ts
var onThisComputer = (url) => /^(localhost|127(\\.\\d+){3}|\\[::1\\])$/.test(url.hostname);
function urlOf(typed) {
  try {
    const url = new URL(typed);
    const plain = !url.username && !url.password && !url.search && !url.hash && url.host;
    return plain ? url : null;
  } catch {
    return null;
  }
}
var whole = (url) => \`\${url.origin}\${url.pathname.replace(/\\/+$/, "")}\`;
function powerChatAddress(typed) {
  const url = urlOf(typed.trim());
  if (!url)
    return null;
  if (url.protocol === "https:")
    return whole(url);
  return url.protocol === "http:" && onThisComputer(url) ? whole(url) : null;
}
function modelAddress(typed) {
  const text = typed.trim();
  const url = urlOf(/^\\d+$/.test(text) ? \`http://127.0.0.1:\${text}\` : /^[a-z]+:\\/\\//i.test(text) ? text : \`http://\${text}\`);
  if (!url || url.protocol !== "http:" || !onThisComputer(url))
    return null;
  if (url.hostname === "localhost")
    url.hostname = "127.0.0.1";
  return whole(url);
}
var portOf = (address) => Number(new URL(address).port || "80");

// computer/json.ts
var asObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
var asList = (value) => Array.isArray(value) ? value : [];
var asText = (value) => typeof value === "string" ? value : "";
var asCount = (value) => typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
function parsed(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
function pick(from, fields) {
  const some = {};
  for (const field of fields) {
    if (from[field] !== undefined)
      some[field] = from[field];
  }
  return some;
}

class TooLong extends Error {
}
async function readText(response, most) {
  if (!response.body)
    return "";
  const reader = response.body.getReader();
  const pieces = [];
  let size = 0;
  for (;; ) {
    const { done, value } = await reader.read();
    if (done)
      return Buffer.concat(pieces).toString("utf8");
    size += value.length;
    if (size > most) {
      reader.cancel().catch(() => {
        return;
      });
      throw new TooLong("The answer is too long.");
    }
    pieces.push(value);
  }
}

// computer/bodies.ts
var TOOL_GROUP = "power_chat";
var CAN_GO = [
  "tool_choice",
  "parallel_tool_calls",
  "reasoning",
  "include",
  "prompt_cache_key"
];
var partNamed = (param) => CAN_GO.find((part) => param === part || /^[.[]/.test(param.slice(part.length)) && param.startsWith(part)) || null;
var isInside = (url) => typeof url === "string" && /^data:/i.test(url);
var isName = (name) => typeof name === "string" && /^[\\w.-]{1,128}$/.test(name);
var calledAs = (name) => asText(name).replace(/[^\\w.-]/g, "_").slice(0, 128) || "unknown";
var GROUP_FIRST = new RegExp(\`^\${TOOL_GROUP}/\`);
function functionsIn(tools) {
  return asList(tools).flatMap((given) => {
    const tool = asObject(given) || {};
    if (tool.type === "namespace") {
      return functionsIn(asList(tool.tools).filter((one) => {
        const inner = asObject(one);
        return inner !== null && inner.type === "function";
      }));
    }
    if (tool.type !== "function")
      return [];
    const fn = asObject(tool.function) || tool;
    if (!isName(fn.name))
      return [];
    return [
      {
        name: fn.name,
        parameters: asObject(fn.parameters) || {
          type: "object",
          properties: {}
        },
        ...typeof fn.description === "string" ? { description: fn.description } : {},
        ...typeof fn.strict === "boolean" ? { strict: fn.strict } : {}
      }
    ];
  });
}
function choiceIn(choice) {
  if (choice === "auto" || choice === "none" || choice === "required") {
    return { word: choice };
  }
  const chosen = asObject(choice);
  if (!chosen || chosen.type !== "function")
    return null;
  const { name } = asObject(chosen.function) || chosen;
  return isName(name) ? { name } : null;
}
function responsesParts(content) {
  if (typeof content === "string")
    return content;
  return asList(content).flatMap((given) => {
    const part = asObject(given) || {};
    switch (part.type) {
      case "input_text":
      case "output_text":
        return typeof part.text === "string" ? [{ type: part.type, text: part.text }] : [];
      case "refusal":
        return [pick(part, ["type", "refusal"])];
      case "input_image":
        return isInside(part.image_url) ? [pick(part, ["type", "image_url", "detail"])] : [];
      case "input_file":
        return isInside(part.file_data) ? [pick(part, ["type", "file_data", "filename"])] : [];
      default:
        return [];
    }
  });
}
function responsesItem(given) {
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
          ...pick(item, ["phase"])
        }
      ];
    }
    case "reasoning":
      return asText(item.encrypted_content) ? [pick(item, ["type", "id", "summary", "encrypted_content"])] : [];
    case "function_call":
      return asText(item.call_id) ? [
        {
          ...pick(item, ["type", "call_id"]),
          name: calledAs(asText(item.name).replace(GROUP_FIRST, "")),
          arguments: asText(item.arguments),
          namespace: TOOL_GROUP
        }
      ] : [];
    case "function_call_output":
      return asText(item.call_id) ? [
        {
          ...pick(item, ["type", "call_id"]),
          output: responsesParts(item.output)
        }
      ] : [];
    default:
      return [];
  }
}
function chatGptBody(body, without = new Set) {
  const input = typeof body.input === "string" ? [{ role: "user", content: body.input }] : asList(body.input).flatMap(responsesItem);
  const functions = functionsIn(body.tools);
  const choice = choiceIn(body.tool_choice);
  const reasoning = asObject(body.reasoning);
  const whole = {
    model: asText(body.model),
    ...asText(body.instructions) ? { instructions: body.instructions } : {},
    input,
    ...functions.length > 0 ? {
      tools: [
        {
          type: "namespace",
          name: TOOL_GROUP,
          description: "The tools of this chat.",
          tools: functions.map((fn) => ({ type: "function", ...fn }))
        }
      ],
      ...choice ? {
        tool_choice: "word" in choice ? choice.word : { type: "function", name: choice.name }
      } : {},
      ...typeof body.parallel_tool_calls === "boolean" ? { parallel_tool_calls: body.parallel_tool_calls } : {}
    } : {},
    ...reasoning ? { reasoning: pick(reasoning, ["effort", "summary"]) } : {},
    ...asList(body.include).includes("reasoning.encrypted_content") ? { include: ["reasoning.encrypted_content"] } : {},
    ...typeof body.prompt_cache_key === "string" ? { prompt_cache_key: body.prompt_cache_key } : {}
  };
  for (const part of without)
    delete whole[part];
  return { ...whole, store: false, stream: true };
}
function chatParts(content) {
  if (typeof content === "string")
    return content;
  if (!Array.isArray(content))
    return null;
  return asList(content).flatMap((given) => {
    const part = asObject(given) || {};
    if (part.type === "text" && typeof part.text === "string") {
      return [{ type: "text", text: part.text }];
    }
    const picture = asObject(part.image_url);
    if (part.type === "image_url" && picture && isInside(picture.url)) {
      return [
        { type: "image_url", image_url: pick(picture, ["url", "detail"]) }
      ];
    }
    const file = asObject(part.file);
    if (part.type === "file" && file && isInside(file.file_data)) {
      return [{ type: "file", file: pick(file, ["file_data", "filename"]) }];
    }
    return [];
  });
}
var ROLES = ["system", "developer", "user", "assistant", "tool"];
function chatMessage(given) {
  const message = asObject(given) || {};
  if (!ROLES.includes(asText(message.role)))
    return [];
  const calls = asList(message.tool_calls).flatMap((one) => {
    const call = asObject(one) || {};
    const fn = asObject(call.function);
    if (!fn)
      return [];
    return [
      {
        id: asText(call.id),
        type: "function",
        function: { name: calledAs(fn.name), arguments: asText(fn.arguments) }
      }
    ];
  });
  return [
    {
      role: message.role === "developer" ? "system" : message.role,
      content: chatParts(message.content),
      ...calls.length > 0 ? { tool_calls: calls } : {},
      ...typeof message.tool_call_id === "string" ? { tool_call_id: message.tool_call_id } : {}
    }
  ];
}
var NUMBERS = ["temperature", "top_p"];
function localBody(body) {
  const functions = functionsIn(body.tools);
  const choice = choiceIn(body.tool_choice);
  const most = asCount(body.max_tokens) || asCount(body.max_completion_tokens);
  const options = asObject(body.stream_options);
  const numbers = {};
  for (const field of NUMBERS) {
    if (typeof body[field] === "number")
      numbers[field] = body[field];
  }
  return {
    model: asText(body.model),
    messages: asList(body.messages).flatMap(chatMessage),
    ...functions.length > 0 ? {
      tools: functions.map((fn) => ({ type: "function", function: fn })),
      ...choice ? {
        tool_choice: "word" in choice ? choice.word : { type: "function", function: { name: choice.name } }
      } : {}
    } : {},
    ...most ? { max_tokens: most } : {},
    ...numbers,
    ...typeof body.reasoning_effort === "string" ? { reasoning_effort: body.reasoning_effort } : {},
    ...options && options.include_usage === true ? { stream_options: { include_usage: true } } : {},
    stream: true
  };
}

// computer/words.ts
import { basename } from "node:path";
var say = (line = "") => {
  process.stdout.write(line === "" ? \`
\` : \`  \${line}
\`);
};
function clean(text, most = 60) {
  const line = text.replace(/[\\p{Cc}\\p{Zl}\\p{Zp}]+/gu, " ").replace(/[\\p{Cf}\\p{Co}\\p{Cs}]/gu, "").replace(/\\s+/g, " ").trim();
  const letters = Array.from(line);
  return letters.length > most ? \`\${letters.slice(0, most - 1).join("")}…\` : line;
}
var command = (rest = "") => {
  const file = clean(basename(process.argv[1] || "power-chat-computer.mjs"));
  return \`node \${file}\${rest === "" ? "" : \` \${rest}\`}\`;
};
var two = (value) => String(value).padStart(2, "0");
var clock = (at) => \`\${two(at.getHours())}:\${two(at.getMinutes())}\`;
function howLong(ms) {
  const seconds = Math.max(1, Math.round(ms / 1000));
  return seconds < 60 ? \`\${seconds} s\` : \`\${Math.floor(seconds / 60)} min \${seconds % 60} s\`;
}

// computer/types.ts
var VERSION = "1";

class Failure extends Error {
  code;
  retryAt;
  constructor(code, message, retryAt = null) {
    super(message);
    this.code = code;
    this.retryAt = retryAt;
  }
}
var MOST_MODELS = 50;
var MOST_ORDERS = 4;
var MB = 1024 * 1024;
var MOST_QUESTION = 16 * MB;
var MOST_ANSWER = 8 * MB;

// computer/chatgpt-errors.ts
var USAGE_PAGE = "https://chatgpt.com/settings/usage";
var CODES = {
  subscription_sharing_usage_limit_exceeded: { status: 429 },
  subscription_sharing_user_not_eligible: {
    status: 403,
    says: [
      "REFUSED",
      "ChatGPT says that this account, or its workspace, can't be used for this. Choose another AI."
    ]
  },
  subscription_sharing_usage_unavailable: { status: 503 },
  subscription_sharing_user_unavailable: { status: 503 },
  subscription_sharing_unsupported_capability: {
    status: 400,
    says: [
      "REFUSED",
      "ChatGPT doesn't take a part of this question with this model. Try another model."
    ]
  },
  subscription_sharing_route_not_supported: { status: 403 },
  subscription_sharing_invalid_user: { status: 401 },
  chatpass_v2_scope_not_authorized: {
    status: 403,
    says: ["NOT_SIGNED_IN", "ChatGPT doesn't let Power Chat use the plan."]
  },
  chatpass_v2_invalid_authorization_context: {
    status: 403,
    says: ["NOT_SIGNED_IN", "ChatGPT doesn't let Power Chat use the plan."]
  },
  rate_limit_exceeded: { status: 429 },
  model_not_found: { status: 404 },
  context_length_exceeded: {
    status: 400,
    says: ["REFUSED", "That is more than the model can read at once."]
  }
};
function instant(value) {
  if (typeof value === "number" && value > 0 && Number.isFinite(value)) {
    return value < 1000000000000 ? value * 1000 : value;
  }
  const at = Date.parse(asText(value));
  return Number.isNaN(at) ? null : at;
}
function retryAtIn(error, headers) {
  const at = instant(error.resets_at);
  if (at)
    return at;
  const header = headers && headers.get("retry-after") || "";
  const wait = Number(error.resets_in_seconds || header || Number.NaN);
  if (wait > 0)
    return Date.now() + wait * 1000;
  return instant(header);
}
function refusalOf(status, error, headers = null) {
  const found = asObject(error) || {};
  const code = asText(found.code);
  const known = Object.hasOwn(CODES, code) ? CODES[code] : undefined;
  return {
    status: known ? known.status : status,
    code,
    param: asText(found.param),
    retryAt: retryAtIn(found, headers)
  };
}
function refusalIn(status, text, headers) {
  const body = asObject(parsed(text));
  return refusalOf(status, body && body.error, headers);
}
var refusalText = ({ code, param }) => JSON.stringify({ error: { code, param } });
function when(at) {
  const date = new Date(at);
  const today = date.toDateString() === new Date().toDateString();
  return today ? clock(date) : \`\${clock(date)} on \${date.toLocaleDateString("en-GB", { day: "numeric", month: "long" })}\`;
}
function failureOf(refusal) {
  const { status, code, retryAt } = refusal;
  if (code === "subscription_sharing_usage_limit_exceeded") {
    const again = retryAt && retryAt > Date.now() ? \` ChatGPT says it goes on at \${when(retryAt)}.\` : "";
    return new Failure("PLAN_USED_UP", \`The ChatGPT plan, or its limit for Power Chat, is used up.\${again} See \${USAGE_PAGE}\`, again && retryAt ? new Date(retryAt).toISOString() : null);
  }
  const known = Object.hasOwn(CODES, code) ? CODES[code] : undefined;
  if (known && known.says)
    return new Failure(...known.says);
  if (status === 401) {
    return new Failure("NOT_SIGNED_IN", "ChatGPT doesn't accept the sign-in any more. Sign in again on the computer.");
  }
  if (status === 404) {
    return new Failure("REFUSED", "ChatGPT doesn't have this model for this account. Choose another one.");
  }
  if (status === 429) {
    return new Failure("REFUSED", "ChatGPT gets too many questions right now. Try again in a minute.");
  }
  if (status >= 500 || status === 408) {
    return new Failure("UNREACHABLE", "ChatGPT can't answer right now. Try again in a few minutes.");
  }
  return new Failure("REFUSED", \`ChatGPT refused the question (\${status}).\`);
}

// computer/chatgpt-login.ts
import { createHash, randomBytes } from "node:crypto";

// computer/browser.ts
import { spawn } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import {
  createServer
} from "node:http";
var BACK_PATH = "/auth/callback";
function openBrowser(url) {
  const [program, args] = process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  try {
    const child = spawn(program, args, { stdio: "ignore", detached: true });
    child.on("error", () => {
      return;
    });
    child.unref();
  } catch {}
}
var escaped = (text) => text.replace(/[&<>"']/g, (sign) => \`&#\${sign.charCodeAt(0)};\`);
var htmlOf = ({ title, text }) => \`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>\${escaped(title)} - Power Chat</title>
<style>
:root { color-scheme: light dark }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; font: 16px/1.5 system-ui, sans-serif }
main { max-width: 30rem; padding: 2rem; text-align: center }
h1 { font-size: 1.4rem }
</style></head>
<body><main><h1>\${escaped(title)}</h1><p>\${escaped(text)}</p></main></body></html>
\`;
var same = (a, b) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
var TEN_MINUTES = 10 * 60000;
async function wayBack(state) {
  let came = () => {
    return;
  };
  let decide = () => {
    return;
  };
  const answer = new Promise((resolve) => {
    came = resolve;
  });
  const page = new Promise((resolve) => {
    decide = resolve;
  });
  let shown = () => {
    return;
  };
  const isShown = new Promise((resolve) => {
    shown = resolve;
  });
  const respond = async (request, response) => {
    const url = new URL(request.url || "/", "http://127.0.0.1");
    const isOurs = request.method === "GET" && url.pathname === BACK_PATH && same(url.searchParams.get("state") || "", state);
    if (isOurs)
      came(url.searchParams);
    const { ok, title, text } = isOurs ? await page : {
      ok: false,
      title: "This isn't a sign-in",
      text: "Use the address that stands in the terminal."
    };
    response.writeHead(isOurs ? ok ? 200 : 400 : 404, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
      connection: "close"
    });
    response.end(htmlOf({ ok, title, text }), () => {
      if (isOurs)
        shown();
    });
  };
  const server = createServer((request, response) => {
    respond(request, response).catch(() => response.destroy());
  });
  await new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const timer = setTimeout(() => came(null), TEN_MINUTES);
  const { port } = server.address();
  const close = () => {
    clearTimeout(timer);
    came(null);
    server.close();
    server.closeAllConnections();
  };
  return {
    address: \`http://127.0.0.1:\${port}\${BACK_PATH}\`,
    answer,
    async show(result) {
      decide(result);
      await Promise.race([
        isShown,
        new Promise((resolve) => setTimeout(resolve, 2000))
      ]);
    },
    close
  };
}

// computer/id-token.ts
import { createPublicKey, verify } from "node:crypto";
class WrongIdToken extends Error {
}
var CLOCKS_DIFFER_S = 60;
var partOf = (segment) => asObject(parsed(Buffer.from(segment, "base64url").toString("utf8"))) || {};
function checkIdToken(token, expected, published) {
  const [head = "", body = "", signature = "", ...more] = token.split(".");
  if (!signature || more.length > 0)
    throw new WrongIdToken("it isn't signed.");
  const { alg, kid } = partOf(head);
  if (alg !== "RS256")
    throw new WrongIdToken("it is signed in another way.");
  const key = asList((asObject(published) || {}).keys).map(asObject).find((one) => one !== null && one.kty === "RSA" && one.kid === kid);
  if (!key || !isSigned(\`\${head}.\${body}\`, signature, key)) {
    throw new WrongIdToken("OpenAI didn't sign it.");
  }
  const claims = partOf(body);
  if (claims.iss !== expected.issuer) {
    throw new WrongIdToken("it isn't from OpenAI.");
  }
  const audience = Array.isArray(claims.aud) ? asList(claims.aud) : [claims.aud];
  if (!audience.includes(expected.clientId)) {
    throw new WrongIdToken("it is for another program.");
  }
  const now = Date.now() / 1000;
  if (typeof claims.exp !== "number" || claims.exp + CLOCKS_DIFFER_S < now) {
    throw new WrongIdToken("it has ended. Is this computer's clock right?");
  }
  if (claims.nonce !== expected.nonce) {
    throw new WrongIdToken("it belongs to another sign-in.");
  }
  const subject = asText(claims.sub);
  if (!subject)
    throw new WrongIdToken("it names no account.");
  const account = asObject(claims["https://api.openai.com/auth"]) || {};
  return { subject, plan: asText(account.chatgpt_plan_type) };
}
function isSigned(text, signature, key) {
  try {
    return verify("RSA-SHA256", Buffer.from(text), createPublicKey({ key, format: "jwk" }), Buffer.from(signature, "base64url"));
  } catch {
    return false;
  }
}

// computer/chatgpt-login.ts
var ISSUER = "https://auth.openai.com";
var SIGN_IN = \`\${ISSUER}/api/accounts/authorize\`;
var TOKEN = \`\${ISSUER}/api/accounts/oauth/token\`;
var REVOKE = \`\${ISSUER}/api/accounts/oauth/revoke\`;
var KEYS = \`\${ISSUER}/.well-known/jwks.json\`;
var API = "https://api.openai.com/v1";
var PLAN_SCOPE = "chatgpt.tokens.use.direct";
var SCOPES = \`openid profile email offline_access resource.invoke \${PLAN_SCOPE}\`;
var NEW_CLIENT = "dynamic_agent_client";
var APP_NAME = "Power Chat";
var RENEW_BEFORE_MS = 5 * 60000;
var STILL_GOOD_MS = 30000;
var ENDED = /^(invalid_grant|invalid_refresh_token|token_expired|refresh_token_(expired|invalidated|reused))$/;

class SignInFailed extends Error {
}
var random = () => randomBytes(32).toString("base64url");
var pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function post(url, fields) {
  const response = await fetch(url, {
    method: "POST",
    headers: { accept: "application/json" },
    body: new URLSearchParams(fields),
    redirect: "error",
    signal: AbortSignal.timeout(30000)
  });
  const text = await readText(response, 1024 * 1024);
  return { status: response.status, body: asObject(parsed(text)) || {}, text };
}
var nameOfError = (body) => {
  const error = asObject(body.error);
  const name = error ? asText(error.code) : asText(body.error);
  return /^\\w{1,60}$/.test(name) ? name : "";
};
function tokensIn(body, before) {
  const access = asText(body.access_token);
  const refresh = asText(body.refresh_token) || (before ? before.refresh : "");
  if (!access || !refresh)
    return null;
  return {
    access,
    refresh,
    scopes: typeof body.scope === "string" ? body.scope.split(/\\s+/).filter(Boolean) : before ? before.scopes : [],
    endsAt: Date.now() + (asCount(body.expires_in) || 3600) * 1000,
    notBefore: instant(body.earliest_refresh_at) || 0
  };
}
async function revoke(clientId, refresh) {
  for (let tries = 0;tries < 3; tries += 1) {
    if (tries > 0)
      await pause(1000 * tries);
    try {
      const { status } = await post(REVOKE, {
        token: refresh,
        token_type_hint: "refresh_token",
        client_id: clientId
      });
      if (status === 200)
        return true;
      if (status < 500)
        return false;
    } catch {}
  }
  return false;
}
function chatGptLogin(store, say, open = openBrowser) {
  const { chatgpt } = store.kept;
  let renewing = null;
  const account = () => chatgpt.registrations.find((one) => one.clientId === chatgpt.active) || null;
  const state = () => {
    if (!chatgpt.tokens)
      return "NO";
    return chatgpt.tokens.scopes.includes(PLAN_SCOPE) ? "YES" : "NO_PLAN";
  };
  const notSignedIn = () => new Failure("NOT_SIGNED_IN", \`The sign-in to ChatGPT has ended. Sign in again on the computer: \${command("ai")}\`);
  async function signIn({ another }) {
    if (!chatgpt.hostId) {
      chatgpt.hostId = \`urn:uuid:\${globalThis.crypto.randomUUID()}\`;
      store.save();
    }
    const known = another ? null : account();
    const ticket = random();
    const nonce = random();
    const verifier = random();
    const back = await wayBack(ticket);
    try {
      const fields = {
        response_type: "code",
        client_id: known ? known.clientId : NEW_CLIENT,
        ...known ? {} : { agent_name_hint: APP_NAME },
        ext_agent_host_id: chatgpt.hostId,
        redirect_uri: back.address,
        scope: SCOPES,
        resource: API,
        state: ticket,
        nonce,
        code_challenge_method: "S256",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        ...known && state() === "NO_PLAN" ? { prompt: "consent" } : {}
      };
      const url = \`\${SIGN_IN}?\${Object.entries(fields).map(([name, value]) => \`\${name}=\${encodeURIComponent(value)}\`).join("&")}\`;
      say("Continue with ChatGPT in the browser on this computer.");
      say("If it doesn't open by itself, open this address there:");
      say();
      process.stdout.write(\`\${url}
\`);
      say();
      open(url);
      const query = await back.answer;
      if (!query) {
        throw new SignInFailed("The sign-in took more than ten minutes.");
      }
      try {
        await finish(query, { known, verifier, nonce, address: back.address });
        await back.show({
          ok: true,
          title: state() === "YES" ? "You're using your ChatGPT plan" : "Signed in, but without your plan",
          text: "You can close this window and go back to the terminal."
        });
      } catch (error) {
        const text = error instanceof SignInFailed ? error.message : "ChatGPT can't be reached.";
        await back.show({ ok: false, title: "That didn't work", text });
        throw new SignInFailed(text);
      }
    } finally {
      back.close();
    }
  }
  async function finish(query, begun) {
    const { known } = begun;
    const from = query.get("iss");
    if (from && from !== ISSUER) {
      throw new SignInFailed("That answer wasn't from ChatGPT.");
    }
    const error = query.get("error");
    if (error === "access_denied") {
      throw new SignInFailed("You didn't allow it, so nothing was changed.");
    }
    if (error) {
      throw new SignInFailed(\`ChatGPT broke the sign-in off (\${clean(error, 40)}).\`);
    }
    const code = query.get("code");
    const given = query.get("client_id") || "";
    const clientId = known ? known.clientId : given;
    if (!code || !clientId || clientId === NEW_CLIENT) {
      throw new SignInFailed("ChatGPT didn't finish the sign-in. Try again.");
    }
    if (given && given !== clientId) {
      throw new SignInFailed("ChatGPT answered for another sign-in.");
    }
    const reply = await post(TOKEN, {
      grant_type: "authorization_code",
      client_id: clientId,
      code,
      code_verifier: begun.verifier,
      redirect_uri: begun.address,
      resource: API
    });
    const tokens = reply.status === 200 ? tokensIn(reply.body, null) : null;
    if (!tokens) {
      const name = nameOfError(reply.body);
      throw new SignInFailed(\`ChatGPT didn't finish the sign-in\${name ? \` (\${name})\` : ""}. Try again.\`);
    }
    if (tokens.scopes.length === 0) {
      tokens.scopes = (query.get("scope") || "").split(/\\s+/).filter(Boolean);
    }
    let who;
    try {
      const keys = await fetch(KEYS, {
        redirect: "error",
        signal: AbortSignal.timeout(15000)
      });
      who = checkIdToken(asText(reply.body.id_token), { issuer: ISSUER, clientId, nonce: begun.nonce }, parsed(await readText(keys, 1024 * 1024)));
      if (known && known.subject !== who.subject) {
        throw new SignInFailed("That was another ChatGPT account than last time. To change to it, say so before you sign in.");
      }
    } catch (problem) {
      await revoke(clientId, tokens.refresh);
      if (problem instanceof WrongIdToken) {
        throw new SignInFailed(\`ChatGPT's proof of who you are isn't right: \${problem.message}\`);
      }
      throw problem;
    }
    const before = { ...chatgpt };
    chatgpt.registrations = [
      ...chatgpt.registrations.filter((one) => one.clientId !== clientId),
      { clientId, subject: who.subject, plan: who.plan }
    ];
    chatgpt.active = clientId;
    chatgpt.tokens = tokens;
    try {
      store.save();
    } catch {
      Object.assign(chatgpt, before);
      await revoke(clientId, tokens.refresh);
      throw new SignInFailed("The sign-in couldn't be saved on this computer, so nothing was changed.");
    }
    if (before.tokens)
      await revoke(before.active, before.tokens.refresh);
  }
  async function renew() {
    const { tokens, active } = chatgpt;
    if (!tokens)
      throw notSignedIn();
    let reply;
    try {
      reply = await post(TOKEN, {
        grant_type: "refresh_token",
        client_id: active,
        refresh_token: tokens.refresh,
        resource: API
      });
    } catch {
      throw new Failure("UNREACHABLE", "ChatGPT can't be reached right now.");
    }
    const next = reply.status === 200 ? tokensIn(reply.body, tokens) : null;
    if (next) {
      chatgpt.tokens = next;
      store.save();
      return next.access;
    }
    const name = nameOfError(reply.body);
    if (reply.status < 500 && (ENDED.test(name) || name === "invalid_client")) {
      chatgpt.tokens = null;
      if (name === "invalid_client") {
        chatgpt.registrations = chatgpt.registrations.filter((one) => one.clientId !== active);
        chatgpt.active = "";
      }
      store.save();
      say(\`The sign-in to ChatGPT has ended. Sign in again: \${command("ai")}\`);
      throw notSignedIn();
    }
    throw new Failure("UNREACHABLE", "ChatGPT can't renew the sign-in right now. Try again in a minute.");
  }
  function renewOnce() {
    if (!renewing) {
      renewing = renew().finally(() => {
        renewing = null;
      });
    }
    return renewing;
  }
  async function accessToken() {
    const { tokens } = chatgpt;
    if (!tokens)
      throw notSignedIn();
    if (state() === "NO_PLAN") {
      throw new Failure("NOT_SIGNED_IN", \`ChatGPT wasn't allowed to let Power Chat use the plan. Allow it on the computer: \${command("ai")}\`);
    }
    const now = Date.now();
    const left = tokens.endsAt - now;
    const early = now < tokens.notBefore && left > STILL_GOOD_MS;
    if (left > RENEW_BEFORE_MS || early)
      return tokens.access;
    try {
      return await renewOnce();
    } catch (error) {
      if (chatgpt.tokens && left > STILL_GOOD_MS)
        return tokens.access;
      throw error;
    }
  }
  async function renewed(refused) {
    const { tokens } = chatgpt;
    return tokens && tokens.access !== refused ? tokens.access : renewOnce();
  }
  async function models() {
    const list = async (token) => {
      try {
        const response = await fetch(\`\${API}/models\`, {
          headers: { authorization: \`Bearer \${token}\` },
          redirect: "error",
          signal: AbortSignal.timeout(15000)
        });
        const text = await readText(response, 8 * 1024 * 1024);
        return { response, text };
      } catch {
        throw new Failure("UNREACHABLE", "ChatGPT can't be reached right now.");
      }
    };
    const token = await accessToken();
    let { response, text } = await list(token);
    if (response.status === 401) {
      ({ response, text } = await list(await renewed(token)));
    }
    if (!response.ok) {
      throw failureOf(refusalIn(response.status, text, response.headers));
    }
    return modelsIn(asObject(parsed(text)) || {});
  }
  return {
    state,
    plan: () => {
      const known = account();
      return known ? known.plan : "";
    },
    hasAccount: () => account() !== null,
    signIn,
    async signOut() {
      const { tokens, active } = chatgpt;
      if (renewing)
        await renewing.catch(() => "");
      const last = chatgpt.tokens || tokens;
      const confirmed = last ? await revoke(active, last.refresh) : true;
      chatgpt.tokens = null;
      chatgpt.chosen = false;
      store.save();
      if (!confirmed) {
        say("ChatGPT didn't confirm that the sign-in has ended. You can end it");
        say(\`yourself: \${USAGE_PAGE}\`);
      }
      return confirmed;
    },
    accessToken,
    renewed,
    models
  };
}
function modelsIn(body) {
  return asList(body.models).flatMap((given) => {
    const model = asObject(given) || {};
    const id = asText(model.slug);
    if (!id || model.visibility !== "list")
      return [];
    const contextTokens = asCount(model.context_window);
    const reads = model.input_modalities;
    return [
      {
        id,
        name: asText(model.display_name) || id,
        tools: true,
        ...contextTokens ? { contextTokens } : {},
        ...Array.isArray(reads) ? { pictures: reads.includes("image") } : {}
      }
    ];
  }).slice(0, MOST_MODELS);
}

// computer/chatgpt.ts
var LIST_EVERY_MS = 60 * 60000;
var REST_MS = 60000;
var WAITS_MS = [1000, 3000];
var PLANS = {
  free: "Free",
  go: "Go",
  plus: "Plus",
  pro: "Pro",
  team: "Business",
  business: "Business",
  enterprise: "Enterprise",
  edu: "Edu"
};
var titleOf = (plan) => Object.hasOwn(PLANS, plan) ? \`ChatGPT \${PLANS[plan]}\` : "ChatGPT";
var pause2 = (ms, signal) => new Promise((resolve) => {
  const end = () => {
    clearTimeout(timer);
    signal.removeEventListener("abort", end);
    resolve();
  };
  const timer = setTimeout(end, ms);
  signal.addEventListener("abort", end);
});
function chatGpt(login) {
  let models = [];
  let listedAt = 0;
  let problem = "";
  let restUntil = 0;
  let usedUp = null;
  const refused = new Map;
  async function refresh() {
    if (login.state() !== "YES")
      return;
    if (models.length > 0 && Date.now() - listedAt < LIST_EVERY_MS)
      return;
    try {
      models = await login.models();
      listedAt = Date.now();
      problem = models.length === 0 ? "ChatGPT has no model to choose right now." : "";
    } catch (error) {
      problem = error instanceof Failure ? error.message : "ChatGPT can't be reached.";
    }
  }
  function offer() {
    const state = login.state();
    const why = state === "NO" ? "The sign-in to ChatGPT has ended. Sign in again on the computer." : state === "NO_PLAN" ? "ChatGPT wasn't allowed to let Power Chat use the plan." : models.length === 0 ? problem || "ChatGPT hasn't answered yet." : "";
    return {
      id: "chatgpt",
      kind: "CHATGPT",
      title: titleOf(login.plan()),
      ready: why === "",
      ...why ? { problem: why } : {},
      models
    };
  }
  async function answer(body, out, signal) {
    if (usedUp && Date.now() < restUntil) {
      out.status(usedUp.status);
      throw failureOf(usedUp);
    }
    let token = await login.accessToken();
    const model = asText(body.model);
    const without = refused.get(model) || new Set;
    let isRenewed = false;
    let waits = 0;
    for (;; ) {
      const refusal = await ask(chatGptBody(body, without), token, out, signal);
      if (!refusal) {
        usedUp = null;
        return;
      }
      const part = partNamed(refusal.param);
      if (refusal.status === 401 && !isRenewed) {
        isRenewed = true;
        token = await login.renewed(token);
      } else if (refusal.code === "subscription_sharing_unsupported_capability" && part && !without.has(part)) {
        without.add(part);
        refused.set(model, without);
      } else if (refusal.status === 503 && waits < WAITS_MS.length) {
        await pause2(WAITS_MS[waits], signal);
        waits += 1;
      } else {
        if (refusal.code === "subscription_sharing_usage_limit_exceeded") {
          usedUp = refusal;
          restUntil = Date.now() + REST_MS;
        }
        out.status(refusal.status);
        out.text(refusalText(refusal));
        throw failureOf(refusal);
      }
      if (signal.aborted)
        return;
    }
  }
  return { offer, refresh, answer };
}
async function ask(body, token, out, signal) {
  let response;
  try {
    response = await fetch(\`\${API}/responses\`, {
      method: "POST",
      headers: {
        authorization: \`Bearer \${token}\`,
        "content-type": "application/json",
        accept: "text/event-stream"
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal
    });
  } catch {
    throw new Failure("UNREACHABLE", "ChatGPT can't be reached right now.");
  }
  if (!response.ok) {
    const text = await readText(response, 1024 * 1024).catch(() => "");
    return refusalIn(response.status, text, response.headers);
  }
  return pass(response, out);
}
var BROKEN = () => new Failure("BROKEN_OFF", "ChatGPT stopped in the middle of the answer.");
async function pass(response, out) {
  let hasBegun = false;
  let held = "";
  for await (const event of eventsIn(response)) {
    const { type, error, response: whole } = event.data;
    const kind = asText(type);
    if (kind === "error" || kind === "response.failed") {
      const why = kind === "error" ? error || event.data : asObject(whole);
      const refusal = refusalOf(500, kind === "error" ? why : (asObject(why) || {}).error);
      if (!hasBegun)
        return refusal;
      throw refusal.code === "subscription_sharing_usage_limit_exceeded" ? failureOf(refusal) : BROKEN();
    }
    if (!hasBegun && /^response\\.(created|queued|in_progress)$/.test(kind)) {
      held += event.text;
      continue;
    }
    if (!hasBegun)
      out.status(response.status);
    hasBegun = true;
    out.text(held + event.text);
    held = "";
    if (kind === "response.completed" || kind === "response.incomplete") {
      return null;
    }
  }
  throw BROKEN();
}
async function* eventsIn(response) {
  if (!response.body)
    return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder;
  let rest = "";
  let looked = 0;
  let halfBreak = false;
  try {
    for (;; ) {
      const { done, value } = await reader.read().catch(() => {
        throw BROKEN();
      });
      let piece = done ? decoder.decode() : decoder.decode(value, { stream: true });
      if (halfBreak)
        piece = \`\\r\${piece}\`;
      halfBreak = !done && piece.endsWith("\\r");
      if (halfBreak)
        piece = piece.slice(0, -1);
      rest += piece.replace(/\\r\\n?/g, \`
\`);
      if (done && rest.trim() !== "")
        rest += \`

\`;
      let end = rest.indexOf(\`

\`, looked);
      while (end >= 0) {
        const text = rest.slice(0, end + 2);
        rest = rest.slice(end + 2);
        const data = dataIn(text);
        if (data)
          yield { text, data };
        end = rest.indexOf(\`

\`);
      }
      looked = Math.max(0, rest.length - 1);
      if (rest.length > MOST_ANSWER)
        throw BROKEN();
      if (done)
        return;
    }
  } finally {
    reader.cancel().catch(() => {
      return;
    });
  }
}
var dataIn = (text) => asObject(parsed(text.split(\`
\`).filter((line) => line.startsWith("data:")).map((line) => line.slice(5)).join(\`
\`)));

// computer/discovery.ts
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
var USUAL_PORTS = [11434, 1234, 8080, 8000, 13305, 1337, 4891, 5001];
function portsInProc(text) {
  return text.split(\`
\`).slice(1).flatMap((line) => {
    const [, local = "", , state] = line.trim().split(/\\s+/);
    const [ip = "", port = ""] = local.split(":");
    const isHere = /^0+$/.test(ip) || /^(0{16}FFFF0000.{6}|.{6})7F$/i.test(ip) || /^0{24}01000000$/.test(ip);
    return state === "0A" && isHere ? [Number.parseInt(port, 16)] : [];
  });
}
var portsInLsof = (text) => text.split(\`
\`).flatMap((line) => {
  const found = /^n(?:\\*|127\\.[\\d.]+|localhost|\\[::1?\\]):(\\d+)$/.exec(line.trim());
  return found ? [Number(found[1])] : [];
});
var portsInNetstat = (text) => text.split(\`
\`).flatMap((line) => {
  const found = /^TCP\\s+(?:127\\.[\\d.]+|0\\.0\\.0\\.0|\\[::1?\\]):(\\d+)\\s+(?:0\\.0\\.0\\.0|\\[::\\]):0\\s/.exec(line.trim());
  return found ? [Number(found[1])] : [];
});
var outputOf = (program, args) => new Promise((resolve) => {
  const late = setTimeout(() => resolve(""), 8000);
  execFile(program, args, { timeout: 6000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (_error, stdout) => {
    clearTimeout(late);
    resolve(stdout);
  });
});
function fileText(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}
async function listeningPorts() {
  if (process.platform === "win32") {
    const windows = process.env.SystemRoot || "C:\\\\Windows";
    return portsInNetstat(await outputOf(\`\${windows}\\\\System32\\\\netstat.exe\`, ["-ano"]));
  }
  if (process.platform === "darwin") {
    const args = ["-b", "-w", "-nP", "-iTCP", "-sTCP:LISTEN", "-F", "n"];
    return portsInLsof(await outputOf("/usr/sbin/lsof", args));
  }
  return [
    ...portsInProc(fileText("/proc/net/tcp")),
    ...portsInProc(fileText("/proc/net/tcp6"))
  ];
}
var QUICK_MS = 700;
async function look(url, body) {
  try {
    const response = await fetch(url, {
      ...body ? { method: "POST", body: JSON.stringify(body) } : {},
      redirect: "error",
      signal: AbortSignal.timeout(body ? 3000 : QUICK_MS)
    });
    if (!response.ok)
      return null;
    return asObject(parsed(await readText(response, 8 * 1024 * 1024)));
  } catch {
    return null;
  }
}
var listIn = (body, field) => body && Array.isArray(body[field]) ? asList(body[field]).flatMap((one) => {
  const entry = asObject(one);
  return entry ? [entry] : [];
}) : null;
var modelsIn2 = (body) => body && body.object === "list" && body.data === null ? [] : listIn(body, "data");
async function lookAt(typed) {
  const root = typed.replace(/(\\/api)?\\/v1$/, "");
  let address = \`\${root}/v1\`;
  let list = modelsIn2(await look(\`\${address}/models\`));
  if (!list) {
    address = \`\${root}/api/v1\`;
    list = modelsIn2(await look(\`\${address}/models\`));
  }
  if (!list)
    return null;
  const models = list.flatMap((entry) => {
    const id = asText(entry.id);
    const contextTokens = asCount(entry.max_model_len);
    return id ? [{ id, ...contextTokens ? { contextTokens } : {} }] : [];
  });
  const known = await kindOf(root, address, models);
  return { address, ...known, models: known.models.slice(0, MOST_MODELS) };
}
async function kindOf(root, address, models) {
  const [llama, ollama, studio, kobold, version] = await Promise.all([
    look(\`\${root}/props\`),
    look(\`\${root}/api/version\`),
    look(\`\${root}/api/v0/models\`),
    look(\`\${root}/api/extra/version\`),
    look(\`\${root}/version\`)
  ]);
  const settings = asObject(llama && llama.default_generation_settings);
  if (llama && (settings || ("total_slots" in llama))) {
    const contextTokens = asCount(settings && settings.n_ctx) || asCount(llama.n_ctx);
    const reads = asObject(llama.modalities);
    return {
      title: "llama.cpp",
      models: models.map((model) => ({
        ...model,
        ...contextTokens ? { contextTokens } : {},
        ...reads ? { pictures: reads.vision === true } : {}
      }))
    };
  }
  if (ollama && asText(ollama.version)) {
    return { title: "Ollama", models: await inOllama(root, models) };
  }
  const listed = listIn(studio, "data");
  if (listed)
    return { title: "LM Studio", models: inStudio(listed, models) };
  if (kobold && /kobold/i.test(asText(kobold.result))) {
    return { title: "KoboldCpp", models };
  }
  if (version && asText(version.version) && models.some((model) => model.contextTokens)) {
    return { title: "vLLM", models };
  }
  const port = portOf(address);
  if (port === 13305 || address.endsWith("/api/v1")) {
    return { title: "Lemonade", models };
  }
  if (port === 1337)
    return { title: "Jan", models };
  if (port === 4891)
    return { title: "GPT4All", models };
  return { title: "AI on this computer", models };
}
var shown = new Map;
async function inOllama(root, models) {
  const [tags, running] = await Promise.all([
    look(\`\${root}/api/tags\`),
    look(\`\${root}/api/ps\`)
  ]);
  const details = new Map((listIn(tags, "models") || []).map((one) => [asText(one.name), one]));
  const loaded = new Map((listIn(running, "models") || []).map((one) => [asText(one.name), one]));
  const all = await Promise.all(models.slice(0, 2 * MOST_MODELS).map(async (model) => {
    const detail = details.get(model.id) || {};
    if (asText(detail.remote_host) || /[:-]cloud$/.test(model.id))
      return [];
    const key = \`\${root} \${model.id} \${asText(detail.digest)}\`;
    const about = shown.get(key) || await look(\`\${root}/api/show\`, { model: model.id });
    if (about)
      shown.set(key, about);
    const can = about && about.capabilities;
    if (Array.isArray(can) && !can.includes("completion"))
      return [];
    const contextTokens = asCount((loaded.get(model.id) || {}).context_length);
    return [
      {
        ...model,
        ...contextTokens ? { contextTokens } : {},
        ...Array.isArray(can) ? { pictures: can.includes("vision"), tools: can.includes("tools") } : {}
      }
    ];
  }));
  return all.flat();
}
function inStudio(listed, models) {
  const details = new Map(listed.map((one) => [asText(one.id), one]));
  return models.flatMap((model) => {
    const detail = details.get(model.id);
    if (!detail)
      return [model];
    if (detail.type === "embeddings")
      return [];
    const contextTokens = asCount(detail.loaded_context_length) || asCount(detail.max_context_length);
    const can = detail.capabilities;
    return [
      {
        ...model,
        pictures: detail.type === "vlm",
        ...contextTokens ? { contextTokens } : {},
        ...Array.isArray(can) ? { tools: can.includes("tool_use") } : {}
      }
    ];
  });
}
async function lookAtBoth(address) {
  const other = address.replace("//127.0.0.1", "//[::1]");
  const both = await Promise.all([
    lookAt(address),
    other === address ? null : lookAt(other)
  ]);
  const withModels = both.find((one) => one && one.models.length > 0);
  return withModels || both[0] || both[1];
}
async function findModels() {
  const ports = new Set([...await listeningPorts(), ...USUAL_PORTS]);
  const found = await Promise.all([...ports].map((port) => lookAtBoth(\`http://127.0.0.1:\${port}\`)));
  return found.flatMap((one) => one && one.models.length > 0 ? [one] : []).sort((a, b) => portOf(a.address) - portOf(b.address));
}

// computer/local.ts
import { request } from "node:http";
var localId = (address) => \`local:\${portOf(address)}\`;
function localModel({ address, title }) {
  let models = [];
  let isThere = false;
  let foundAt = address;
  async function refresh() {
    const found = await lookAt(address);
    isThere = found !== null;
    if (found)
      ({ models, address: foundAt } = found);
  }
  const notThere = () => new Failure("UNREACHABLE", \`\${title} isn't running on the computer.\`);
  return {
    offer() {
      const problem = !isThere ? notThere().message : models.length === 0 ? \`\${title} has no model yet.\` : "";
      return {
        id: localId(address),
        kind: "LOCAL",
        title,
        ready: problem === "",
        ...problem ? { problem } : {},
        models
      };
    },
    refresh,
    async answer(body, out, signal) {
      const isOurs = () => models.some(({ id }) => id === body.model);
      if (!isThere || !isOurs())
        await refresh();
      if (!isThere)
        throw notThere();
      if (!isOurs()) {
        throw new Failure("REFUSED", \`\${title} on the computer doesn't have this model. Choose another one.\`);
      }
      const response = await send(foundAt, localBody(body), signal).catch(() => {
        throw notThere();
      });
      const status = response.statusCode || 502;
      out.status(status);
      response.setEncoding("utf8");
      if (status !== 200) {
        out.text(await textOf(response, 8 * 1024).catch(() => ""));
        throw new Failure("REFUSED", \`\${title} couldn't answer (\${status}).\`);
      }
      try {
        const type = response.headers["content-type"] || "";
        if (/event-stream/i.test(type)) {
          for await (const piece of response)
            out.text(String(piece));
        } else {
          const whole = asObject(parsed(await textOf(response, MOST_ANSWER)));
          if (!whole)
            throw new Error("not an answer");
          out.text(\`data: \${JSON.stringify(whole)}

data: [DONE]

\`);
        }
      } catch (error) {
        if (error instanceof Failure)
          throw error;
        throw new Failure("BROKEN_OFF", \`\${title} stopped in the middle of the answer.\`);
      }
    }
  };
}
var send = (address, body, signal) => new Promise((resolve, reject) => {
  const text = JSON.stringify(body);
  const asking = request(\`\${address}/chat/completions\`, {
    method: "POST",
    agent: false,
    signal,
    headers: {
      "content-type": "application/json",
      "content-length": Buffer.byteLength(text),
      accept: "text/event-stream"
    }
  }, resolve);
  asking.on("error", reject);
  asking.end(text);
});
async function textOf(response, most) {
  let text = "";
  for await (const piece of response) {
    text += String(piece);
    if (text.length > most)
      return text.slice(0, most);
  }
  return text;
}

// computer/choose.ts
function modelNames(models) {
  const names = models.slice(0, 2).map(({ name, id }) => clean(name || id, 30));
  const more = models.length - names.length;
  return \`\${names.join(", ")}\${more > 0 ? \` and \${more} more\` : ""}\`;
}
async function chooseAi(store, login, terminal, bot) {
  const { kept } = store;
  const isOn = () => kept.chatgpt.chosen || kept.local.length > 0;
  say("I look for AI models on this computer...");
  const found = await findModels();
  const off = new Set;
  for (const { address, title } of kept.local) {
    const place = found.findIndex((one) => localId(one.address) === localId(address));
    if (place >= 0 && found[place].address === address)
      continue;
    const there = await lookAtBoth(address);
    if (place < 0) {
      const one = there || { address, title, models: [] };
      if (!there)
        off.add(one);
      found.push(one);
    } else if (there && there.models.length > 0) {
      found[place] = there;
    }
  }
  const isKept = ({ address }) => kept.local.some((one) => localId(one.address) === localId(address));
  for (;; ) {
    say();
    say(\`What should "\${bot}" think with?\`);
    say();
    const row = (at, title, about, isChosen) => say(\`  \${String(at).padStart(2)}  \${title.padEnd(20)} \${about}\${isChosen ? "  (chosen)" : ""}\`);
    row(1, "Your ChatGPT plan", "it answers only you", kept.chatgpt.chosen);
    found.forEach((one, place) => row(place + 2, one.title, off.has(one) ? "not running" : one.models.length > 0 ? modelNames(one.models) : "no model yet", isKept(one)));
    const other = found.length + 2;
    row(other, "Another model", "at an address on this computer", false);
    say();
    const typed = await terminal.ask(isOn() ? "Type a number, or several (1 2). Enter keeps what is chosen:" : "Type a number, or several (1 2):");
    if (typed === "" && isOn()) {
      kept.local = kept.local.map((one) => {
        const now = found.find(({ address }) => localId(address) === localId(one.address));
        return now ? { address: now.address, title: now.title } : one;
      });
      store.save();
      return true;
    }
    const numbers = [...new Set(typed.split(/[\\s,]+/).filter(Boolean))].map(Number);
    if (numbers.length === 0 || numbers.some((one) => !Number.isInteger(one) || one < 1 || one > other)) {
      say(\`Please type numbers from 1 to \${other}.\`);
      continue;
    }
    const chosen = numbers.flatMap((one) => found[one - 2] || []);
    if (numbers.includes(other)) {
      const typedIn = await modelTypedIn(terminal);
      if (!typedIn)
        continue;
      const known = chosen.findIndex((one) => localId(one.address) === localId(typedIn.address));
      if (known >= 0)
        chosen.splice(known, 1);
      chosen.push(typedIn);
    }
    if (numbers.includes(1)) {
      if (!await signedIn(login, terminal))
        continue;
      kept.chatgpt.chosen = true;
    } else if (kept.chatgpt.chosen || login.state() !== "NO") {
      await login.signOut();
      say("You are signed out of ChatGPT here.");
    }
    kept.local = chosen.map(({ address, title }) => ({ address, title }));
    store.save();
    return true;
  }
}
async function modelTypedIn(terminal) {
  say();
  const typed = await terminal.ask("Its address, such as 127.0.0.1:8084 :");
  const address = modelAddress(typed);
  if (!address) {
    say("Only a model on this computer: 127.0.0.1 or localhost, with http.");
    return null;
  }
  const found = await lookAtBoth(address);
  if (!found) {
    say("No AI answers there. Is it running?");
    return null;
  }
  if (found.models.length === 0) {
    say(\`\${found.title} is there, but it has no model yet.\`);
    return null;
  }
  say(\`Found: \${found.title}, \${modelNames(found.models)}\`);
  return found;
}
async function signedIn(login, terminal) {
  say();
  if (login.state() === "YES") {
    const again = await terminal.yes(\`You are signed in (\${titleOf(login.plan())}). Sign in again?\`, false);
    if (!again)
      return true;
  }
  const another = login.hasAccount() && !await terminal.yes("The same ChatGPT account as last time?", true);
  try {
    await login.signIn({ another });
  } catch (error) {
    if (!(error instanceof SignInFailed))
      throw error;
    say(error.message);
    return false;
  }
  if (login.state() === "NO_PLAN") {
    say("You are signed in, but ChatGPT may not let Power Chat use your plan.");
    say("Choose it again to allow that, or choose another AI.");
    return false;
  }
  say(\`You're using your ChatGPT plan (\${titleOf(login.plan())}).\`);
  say("What the bot answers counts towards it. See it and set a limit:");
  say(USAGE_PAGE);
  return true;
}

// computer/server.ts
class Refused extends Error {
  status;
  code;
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

class NoConnection extends Error {
}
var SMALL = 1024 * 1024;
async function askPowerChat(address, path, body, asked = {}) {
  const { link, signal } = asked;
  const stop = new AbortController;
  const end = () => stop.abort();
  const timer = setTimeout(end, asked.timeoutMs || 15000);
  if (signal) {
    if (signal.aborted)
      end();
    signal.addEventListener("abort", end);
  }
  try {
    const response = await fetch(\`\${address}/\${path}\`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...link ? { "x-power-chat-computer": \`\${link.computerId}.\${link.secret}\` } : {}
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal: stop.signal
    });
    const text = await readText(response, asked.mostBytes || SMALL);
    const answer = asObject(parsed(text));
    if (response.ok && answer)
      return answer;
    const error = asObject(answer && answer.error);
    if (response.status >= 400 && response.status < 500 && error) {
      throw new Refused(response.status, asText(error.code), asText(error.message));
    }
    throw new NoConnection(\`It answered with \${response.status}.\`);
  } catch (error) {
    if (error instanceof Refused || error instanceof NoConnection)
      throw error;
    throw new NoConnection("It can't be reached.");
  } finally {
    clearTimeout(timer);
    if (signal)
      signal.removeEventListener("abort", end);
  }
}
var isOwnerOut = (error) => error instanceof Refused && error.code === "OWNER_OUT";
var isUnlinked = (error) => error instanceof Refused && error.code === "NOT_LINKED";

// computer/work.ts
var GATHER_MS = 500;
var GATHER_BYTES = 64 * 1024;
var KEEP_TRYING_MS = 3 * 60000;
var LONGEST_MS = 30 * 60000;
function createWork(given) {
  const under = new Map;
  const seen = new Set;
  function remember(id) {
    seen.add(id);
    if (seen.size > 1000) {
      const [oldest] = seen;
      seen.delete(oldest);
    }
  }
  async function run(id, order) {
    const began = Date.now();
    const stop = new AbortController;
    const mail = createMail(id, given, stop);
    const one = { stop, mail, hasEnded: false };
    under.set(id, one);
    const asking = new AbortController;
    const stopAsking = () => asking.abort();
    stop.signal.addEventListener("abort", stopAsking);
    const late = setTimeout(stopAsking, LONGEST_MS);
    const ai = given.aiFor(asText(order.offer));
    let title = "An AI that isn't here";
    let failure = null;
    try {
      if (!ai) {
        throw new Failure("NO_SUCH_OFFER", "This AI isn't on the computer any more. Choose another one.");
      }
      ({ title } = ai.offer());
      const busy = [...under.values()].filter(({ stop, hasEnded }) => !stop.signal.aborted && !hasEnded);
      if (busy.length > MOST_ORDERS) {
        throw new Failure("REFUSED", "The computer already works on several questions. Try again in a moment.");
      }
      const body = asObject(order.body);
      if (!body || Buffer.byteLength(JSON.stringify(body)) > MOST_QUESTION) {
        throw new Failure("REFUSED", "The question is too long.");
      }
      await ai.answer(body, mail, asking.signal);
    } catch (error) {
      failure = error instanceof Failure ? error : new Failure("BROKEN_OFF", "The answer broke off. Try again.");
    }
    one.hasEnded = true;
    clearTimeout(late);
    if (asking.signal.aborted) {
      failure = new Failure("BROKEN_OFF", "The AI took too long. Try again.");
    }
    if (!stop.signal.aborted)
      await mail.end(failure);
    under.delete(id);
    const end = stop.signal.aborted ? "stopped" : failure ? \`no answer: \${failure.message}\` : howLong(Date.now() - began);
    given.say(\`\${clock(new Date)}  \${title}  \${end}\`);
  }
  return {
    take(given) {
      const order = asObject(given) || {};
      const id = asText(order.id);
      if (!/^[\\w-]{1,100}$/.test(id))
        return;
      if (order.kind === "STOP") {
        remember(id);
        const one = under.get(id);
        if (one)
          one.stop.abort();
      }
      if (order.kind !== "ASK" || seen.has(id))
        return;
      remember(id);
      run(id, order).catch(() => under.delete(id));
    },
    running: () => [...under.keys()],
    async stop(tell) {
      const all = [...under.values()];
      const told = tell ? all.map(({ mail }) => mail.breakOff()) : [];
      for (const { stop } of all)
        stop.abort();
      await Promise.all(told);
    }
  };
}
var failureIn = ({ code, message, retryAt }) => ({
  code,
  message,
  ...retryAt ? { retryAt } : {}
});
function createMail(id, { post, onUnlinked }, stop) {
  const path = \`computers/answers/\${id}\`;
  const { signal } = stop;
  let status = null;
  let rest = Buffer.alloc(0);
  let size = 0;
  let seq = 0;
  let isSending = false;
  let isEnded = false;
  let why = null;
  let sending = null;
  let hurry = () => {
    return;
  };
  const gather = () => new Promise((resolve) => {
    const go = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", go);
      resolve();
    };
    const timer = setTimeout(go, GATHER_MS);
    hurry = go;
    signal.addEventListener("abort", go);
    if (isEnded || rest.length >= GATHER_BYTES)
      go();
  });
  function nextPiece() {
    let end = Math.min(rest.length, GATHER_BYTES);
    while (end < rest.length && (rest[end] & 192) === 128)
      end -= 1;
    const piece = rest.subarray(0, end).toString("utf8");
    rest = rest.subarray(end);
    return piece;
  }
  async function sendAll() {
    for (;; ) {
      await gather();
      if (signal.aborted)
        return;
      const text = nextPiece();
      const isLast = isEnded && rest.length === 0;
      if (text !== "" || isLast || seq === 0) {
        await send({
          seq,
          ...seq === 0 && status !== null ? { status } : {},
          ...text !== "" ? { text } : {},
          ...isLast ? { done: true } : {},
          ...isLast && why ? { failure: failureIn(why) } : {}
        });
        seq += 1;
      }
      if (isLast)
        return;
      if (rest.length === 0 && !isEnded) {
        sending = null;
        return;
      }
    }
  }
  async function send(body) {
    const began = Date.now();
    isSending = true;
    for (let wait = 1000;!signal.aborted; wait = Math.min(wait * 2, 30000)) {
      try {
        const answer = await post(path, body, { signal, timeoutMs: 15000 });
        if (answer.stop === true)
          stop.abort();
        break;
      } catch (error) {
        if (isUnlinked(error))
          onUnlinked();
        const isOver = error instanceof Refused && error.status !== 429;
        if (isOver || Date.now() - began > KEEP_TRYING_MS) {
          stop.abort();
          break;
        }
        await new Promise((resolve) => {
          const go = () => {
            clearTimeout(timer);
            signal.removeEventListener("abort", go);
            resolve();
          };
          const timer = setTimeout(go, wait);
          signal.addEventListener("abort", go);
          if (signal.aborted)
            go();
        });
      }
    }
    isSending = false;
  }
  const start = () => {
    if (!sending)
      sending = sendAll();
    return sending;
  };
  return {
    status(given) {
      status = given;
    },
    text(text) {
      if (text === "" || signal.aborted)
        return;
      const more = Buffer.from(text);
      size += more.length;
      if (size > MOST_ANSWER) {
        throw new Failure("BROKEN_OFF", "The answer is too long.");
      }
      rest = Buffer.concat([rest, more]);
      if (rest.length >= GATHER_BYTES)
        hurry();
      start().catch(() => stop.abort());
    },
    async end(failure) {
      why = failure;
      isEnded = true;
      hurry();
      await start();
    },
    async breakOff() {
      if (isEnded)
        return;
      await post(path, {
        seq: isSending ? seq + 1 : seq,
        done: true,
        failure: {
          code: "BROKEN_OFF",
          message: "The program on the computer was ended."
        }
      }, { timeoutMs: 700 }).catch(() => {
        return;
      });
    }
  };
}

// computer/connection.ts
var WAIT_MS = 35000;
var LONGEST_PAUSE_MS = 30000;
var TICK_MS = 5000;
var LOOK_AGAIN_MS = 60000;
function connect(link, say) {
  let ais = [];
  let isStopping = false;
  let failures = 0;
  let trouble = "";
  let wasThere = false;
  let cut = () => {
    return;
  };
  let isBegun = false;
  let isCut = false;
  let begun = () => {
    return;
  };
  let allow = () => {
    return;
  };
  let end = () => {
    return;
  };
  const allowed = new Promise((resolve) => {
    allow = resolve;
  });
  const ended = new Promise((resolve) => {
    end = resolve;
  });
  const begins = new Promise((resolve) => {
    begun = resolve;
    setTimeout(() => resolve(true), 1500);
  });
  function cutShort() {
    isCut = true;
    cut();
  }
  function finish(how) {
    isStopping = true;
    clearInterval(tick);
    allow(false);
    cut();
    end(how);
  }
  const onUnlinked = () => {
    finish("UNLINKED");
    work.stop(false).catch(() => {
      return;
    });
  };
  const work = createWork({
    aiFor: (offer) => ais.find((ai) => ai.offer().id === offer) || null,
    post: (path, body, options) => askPowerChat(link.address, path, body, { ...options, link }),
    say,
    onUnlinked
  });
  const offers = () => ais.map((ai) => ai.offer());
  async function look() {
    const before = offers();
    await Promise.all(ais.map((ai) => ai.refresh().catch(() => {
      return;
    })));
    const now = offers();
    if (isStopping || JSON.stringify(now) === JSON.stringify(before))
      return;
    now.forEach(({ title, ready, problem }, place) => {
      const was = before.at(place);
      if (isBegun && was && was.ready !== ready) {
        say(ready ? \`\${title} is there again.\` : clean(problem || "", 200));
      }
    });
    cutShort();
  }
  let last = Date.now();
  let lookedAt = Date.now();
  const tick = setInterval(() => {
    const now = Date.now();
    if (now - last > 3 * TICK_MS) {
      failures = 0;
      cutShort();
    }
    last = now;
    if (now - lookedAt > LOOK_AGAIN_MS) {
      lookedAt = now;
      look().catch(() => {
        return;
      });
    }
  }, TICK_MS);
  const pause = (ms) => new Promise((resolve) => {
    const go = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(go, ms);
    cut = go;
  });
  function wait() {
    const stop = new AbortController;
    cut = () => stop.abort();
    return askPowerChat(link.address, "computers/wait", { version: VERSION, offers: offers(), working: work.running() }, {
      link,
      signal: stop.signal,
      timeoutMs: WAIT_MS,
      mostBytes: (MOST_ORDERS + 1) * MOST_QUESTION
    });
  }
  const hasStopped = () => isStopping;
  const wasCut = () => isCut;
  async function loop() {
    let tooQuick = 0;
    while (!hasStopped()) {
      const began = Date.now();
      isCut = false;
      try {
        const answer = await wait();
        begun(true);
        failures = 0;
        wasThere = true;
        if (trouble) {
          say("Connected again.");
          look().catch(() => {
            return;
          });
        }
        trouble = "";
        const orders = asList(answer.do);
        if (answer.allowed === true) {
          allow(true);
          for (const order of orders)
            work.take(order);
        }
        const isQuick = orders.length === 0 && Date.now() - began < 300;
        tooQuick = isQuick ? tooQuick + 1 : 0;
        if (tooQuick > 2)
          await pause(Math.min(500 * tooQuick, 5000));
      } catch (error) {
        if (isUnlinked(error)) {
          onUnlinked();
          return;
        }
        if (hasStopped())
          return;
        if (wasCut())
          continue;
        begun(false);
        failures += 1;
        const why = isOwnerOut(error) ? clean(error.message, 200) : "No connection to Power Chat.";
        if (why !== trouble && (failures > 1 || !wasThere)) {
          trouble = why;
          say(\`\${why} I keep trying.\`);
        }
        await pause(Math.min(1000 * 2 ** (failures - 1), LONGEST_PAUSE_MS));
      }
    }
  }
  loop().catch(() => finish("STOPPED"));
  return {
    allowed,
    begins,
    ended,
    async use(chosen) {
      ais = chosen;
      await look();
      isBegun = true;
      cutShort();
    },
    async stop() {
      if (isStopping)
        return;
      finish("STOPPED");
      const off = offers().map((offer) => ({
        ...offer,
        ready: false,
        problem: "The program on the computer isn't running."
      }));
      await Promise.all([
        work.stop(true),
        askPowerChat(link.address, "computers/wait", { version: VERSION, offers: off, working: [], leaving: true }, { link, timeoutMs: 700 }).catch(() => {
          return;
        })
      ]);
    }
  };
}

// computer/store.ts
import {
  chmodSync,
  mkdirSync,
  readFileSync as readFileSync2,
  renameSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync
} from "node:fs";
import { randomBytes as randomBytes2 } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
function usualFolder(system = process.platform, env = process.env, home = homedir()) {
  if (system === "win32") {
    return join(env.APPDATA || join(home, "AppData", "Roaming"), "Power Chat");
  }
  if (system === "darwin") {
    return join(home, "Library", "Application Support", "Power Chat");
  }
  return join(env.XDG_CONFIG_HOME || join(home, ".config"), "power-chat");
}
var FILE = "computer.json";
function openStore(folder) {
  const path = join(folder, FILE);
  const kept = keptIn(contentOf(path));
  return {
    kept,
    save() {
      makeFolder(folder);
      const beside = \`\${path}.new\`;
      remove(beside);
      writeFileSync(beside, \`\${JSON.stringify(kept, null, 2)}
\`, {
        mode: 384,
        flag: "wx"
      });
      move(beside, path);
    }
  };
}
function makeFolder(folder) {
  mkdirSync(folder, { recursive: true, mode: 448 });
  chmodSync(folder, 448);
}
function contentOf(path) {
  try {
    return readFileSync2(path, "utf8");
  } catch {
    return "";
  }
}
function remove(path) {
  try {
    unlinkSync(path);
  } catch {}
}
function move(from, to) {
  for (let tries = 1;; tries += 1) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      const { code } = error;
      if (tries > 7 || !/^(EPERM|EACCES|EBUSY)$/.test(code || ""))
        throw error;
      const nothing = new Int32Array(new SharedArrayBuffer(4));
      Atomics.wait(nothing, 0, 0, 100 * tries);
    }
  }
}
function keptIn(text) {
  const whole = asObject(parsed(text)) || {};
  const chatgpt = asObject(whole.chatgpt) || {};
  const registrations = asList(chatgpt.registrations).flatMap((one) => {
    const entry = asObject(one) || {};
    const clientId = asText(entry.clientId);
    const subject = asText(entry.subject);
    return clientId && subject ? [{ clientId, subject, plan: asText(entry.plan) }] : [];
  });
  return {
    link: linkIn(asObject(whole.link)),
    chatgpt: {
      chosen: chatgpt.chosen === true,
      hostId: asText(chatgpt.hostId),
      registrations,
      active: asText(chatgpt.active),
      tokens: tokensIn2(asObject(chatgpt.tokens))
    },
    local: asList(whole.local).flatMap((one) => {
      const entry = asObject(one) || {};
      const address = modelAddress(asText(entry.address));
      return address ? [{ address, title: asText(entry.title) }] : [];
    })
  };
}
function linkIn(link) {
  if (!link)
    return null;
  const address = powerChatAddress(asText(link.address));
  const computerId = asText(link.computerId);
  const secret = asText(link.secret);
  if (!address || !computerId || !secret)
    return null;
  return {
    address,
    computerId,
    secret,
    chat: asText(link.chat),
    bot: asText(link.bot),
    owner: asText(link.owner),
    allowed: link.allowed === true,
    gone: link.gone === true
  };
}
function tokensIn2(tokens) {
  if (!tokens)
    return null;
  const access = asText(tokens.access);
  const refresh = asText(tokens.refresh);
  if (!access || !refresh)
    return null;
  return {
    access,
    refresh,
    scopes: asList(tokens.scopes).map(asText),
    endsAt: Number(tokens.endsAt) || 0,
    notBefore: Number(tokens.notBefore) || 0
  };
}
var RUNNING = "running";
var BEAT_MS = 5000;
var DEAD_MS = 30000;
var alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};
function isRunning(folder) {
  const path = join(folder, RUNNING);
  try {
    const pid = Number(readFileSync2(path, "utf8").split(" ")[0]);
    return pid > 0 && pid !== process.pid && Date.now() - statSync(path).mtimeMs < DEAD_MS && alive(pid);
  } catch {
    return false;
  }
}
function beTheOnlyOne(folder, lost) {
  if (isRunning(folder))
    return null;
  makeFolder(folder);
  const path = join(folder, RUNNING);
  const mine = \`\${process.pid} \${randomBytes2(8).toString("hex")}\`;
  remove(path);
  try {
    writeFileSync(path, mine, { mode: 384, flag: "wx" });
  } catch {
    return null;
  }
  const beat = setInterval(() => {
    if (contentOf(path) !== mine) {
      clearInterval(beat);
      lost();
      return;
    }
    const now = new Date;
    try {
      utimesSync(path, now, now);
    } catch {}
  }, BEAT_MS);
  beat.unref();
  return () => {
    clearInterval(beat);
    if (contentOf(path) === mine)
      remove(path);
  };
}

// computer/terminal.ts
import { createInterface } from "node:readline";

class NobodyThere extends Error {
}
function openTerminal(onCtrlC) {
  let lines = null;
  const typed = [];
  let hasEnded = false;
  let take = null;
  function open() {
    if (lines)
      return lines;
    const opened = createInterface({
      input: process.stdin,
      output: process.stdout
    });
    opened.on("line", (line) => {
      if (take)
        take(line);
      else if (!process.stdin.isTTY)
        typed.push(line);
    });
    opened.on("SIGINT", onCtrlC);
    opened.on("close", () => {
      if (lines !== opened)
        return;
      hasEnded = true;
      if (take)
        take(null);
    });
    lines = opened;
    return opened;
  }
  async function ask(question) {
    const input = open();
    if (hasEnded) {
      process.stdout.write(\`  \${question} \`);
    } else {
      input.setPrompt(\`  \${question} \`);
      input.prompt();
    }
    const early = typed.shift();
    const line = early !== undefined ? early : hasEnded ? null : await new Promise((resolve) => {
      take = (given) => {
        take = null;
        resolve(given);
      };
    });
    if (line === null || !process.stdin.isTTY)
      process.stdout.write(\`
\`);
    if (line === null)
      throw new NobodyThere;
    return line.trim();
  }
  return {
    ask,
    async yes(question, otherwise) {
      const answer = await ask(\`\${question} \${otherwise ? "[Y/n]" : "[y/N]"}\`);
      return answer === "" ? otherwise : /^y(es)?$/i.test(answer);
    },
    close() {
      const open = lines;
      lines = null;
      if (open)
        open.close();
    }
  };
}

// computer/main.ts
class End extends Error {
}
var SYSTEMS = {
  linux: "Linux",
  darwin: "macOS",
  win32: "Windows"
};
function help() {
  say("Lets a bot in Power Chat think with your ChatGPT plan, or with a model");
  say("that runs on this computer.");
  say();
  const row = (rest, about) => say(\`\${command(rest).padEnd(52)} \${about}\`);
  row("link <address> <code>", "link this computer to a bot");
  row("", "start it again");
  row("status", "show what is linked");
  row("ai", "choose the AI, or sign in again");
  row("unlink", "end the link and the sign-in");
  say();
  say("The address and the code are in Power Chat, in the settings of the bot.");
}
var named = (link) => \`"\${clean(link.bot)}" in \${clean(link.chat)}\`;
function linkOf(store) {
  const { link } = store.kept;
  if (link)
    return link;
  say("This computer isn't linked to Power Chat yet. In Power Chat, open the");
  say("settings of your bot and choose your computer as its AI.");
  throw new End;
}
function alone({ folder }, lost = () => {
  return;
}) {
  const release = beTheOnlyOne(folder, lost);
  if (!release) {
    say("It is already running in another window. Close it there first.");
    throw new End;
  }
  process.on("exit", release);
}
async function link(tools, typed, lost) {
  const { store, terminal, atEnd, hasQuit } = tools;
  const address = powerChatAddress(typed[0] || "");
  const code = (typed[1] || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!address) {
    say("The address has to begin with https://");
    say(\`Like this: \${command("link <address> <code>")}\`);
    throw new End;
  }
  if (code.length !== 8) {
    say("The code has 8 letters and numbers, like K7QF-29XM.");
    throw new End;
  }
  alone(tools, lost);
  const before = store.kept.link;
  if (before && !before.gone) {
    say(\`This computer is linked to \${named(before)}.\`);
    if (!await terminal.yes("End that link and make a new one?", false)) {
      throw new End;
    }
  }
  const secret = randomBytes3(32).toString("base64url");
  let claimed;
  try {
    claimed = await askPowerChat(address, "computers/claim", {
      code: \`\${code.slice(0, 4)}-\${code.slice(4)}\`,
      secretHash: createHash2("sha256").update(secret).digest("hex"),
      name: clean(hostname()) || "Computer",
      system: SYSTEMS[process.platform] || process.platform,
      version: VERSION
    });
  } catch (error) {
    say(error instanceof Refused ? clean(error.message, 200) || "That code doesn't work." : "Power Chat can't be reached at that address.");
    if (error instanceof Refused) {
      say("A code works once, for 10 minutes. Power Chat gives you a new one.");
    }
    throw new End;
  }
  const fresh = {
    address,
    computerId: asText(claimed.computerId),
    secret,
    chat: asText(claimed.chat),
    bot: asText(claimed.bot),
    owner: asText(claimed.owner),
    allowed: false,
    gone: false
  };
  if (!/^[\\w-]{1,100}$/.test(fresh.computerId)) {
    say("Power Chat's answer makes no sense. Nothing was linked.");
    throw new End;
  }
  const leave = () => askPowerChat(address, "computers/leave", {}, { link: fresh }).catch(() => {
    return;
  });
  atEnd(leave);
  say();
  say(\`Bot:   \${clean(fresh.bot)}\`);
  say(\`Chat:  \${clean(fresh.chat)}\`);
  say(\`Yours: it is run by \${clean(fresh.owner)}\`);
  say();
  say("If you say yes, its questions come to this computer, and it answers with");
  say("the AI you choose here. It sees no files and runs no programs.");
  let isMine = false;
  try {
    isMine = await terminal.yes("Is this your bot?", false);
  } finally {
    if (!isMine) {
      await leave();
      atEnd(null);
    }
  }
  if (!isMine) {
    say("Nothing was linked.");
    throw new End;
  }
  try {
    await askPowerChat(address, "computers/join", {}, { link: fresh });
  } catch {
    if (hasQuit())
      throw new End;
    say("Power Chat couldn't finish the link. Try again with a new code.");
    await leave();
    throw new End;
  }
  if (hasQuit())
    throw new End;
  store.kept.link = fresh;
  store.save();
  atEnd(null);
  if (before && !before.gone) {
    await askPowerChat(before.address, "computers/leave", {}, { link: before }).catch(() => {
      return;
    });
  }
  await run(tools, true);
}
function aisIn({ store, login }) {
  const { chatgpt, local } = store.kept;
  return [
    ...chatgpt.chosen ? [chatGpt(login)] : [],
    ...local.map(localModel)
  ];
}
async function run(tools, choose) {
  const { store, login, terminal, atEnd } = tools;
  const link = linkOf(store);
  const connection = connect(link, say);
  atEnd(() => connection.stop());
  const unlinked = connection.ended.then(() => {
    throw new End;
  });
  unlinked.catch(() => {
    return;
  });
  const orEnd = (work) => Promise.race([work, unlinked]);
  try {
    if (!link.allowed) {
      say();
      say(\`Press "Allow" in Power Chat. I wait here.\`);
      if (!await orEnd(connection.allowed))
        throw new End;
      link.allowed = true;
      store.save();
      say("Allowed.");
      say();
    }
    const hasNone = () => aisIn(tools).length === 0;
    if (choose || hasNone()) {
      await orEnd(chooseAi(store, login, terminal, clean(link.bot)));
    }
    terminal.close();
    const ais = aisIn(tools);
    await orEnd(connection.use(ais));
    const isThere = await orEnd(connection.begins);
    link.gone = false;
    store.save();
    say();
    const ready = ais.map((ai) => ai.offer());
    for (const { title, ready: isReady, problem } of ready) {
      if (!isReady)
        say(\`\${title}: \${clean(problem || "", 200)}\`);
    }
    if (isThere && ready.some((offer) => offer.ready)) {
      say(\`\${clean(link.bot)} can think now. Keep this window open.\`);
    } else {
      say(\`\${clean(link.bot)} can't think yet. Keep this window open.\`);
    }
    if (ready.length > 1) {
      say("Which of these it uses, you choose in Power Chat.");
    }
    say("Ctrl+C ends it.");
    say();
    await unlinked;
  } catch (error) {
    terminal.close();
    if (await stateOf(connection) !== "UNLINKED")
      throw error;
    link.gone = true;
    store.save();
    say();
    if (link.allowed) {
      say(\`This computer isn't linked to \${named(link)} any more.\`);
      if (login.state() !== "NO") {
        say(\`To end the sign-in to ChatGPT as well: \${command("unlink")}\`);
      }
    } else {
      say(\`Nobody pressed "Allow", so nothing was linked. Get a new code.\`);
    }
    throw new End;
  }
}
var stateOf = ({ ended }) => Promise.race([ended, Promise.resolve("RUNNING")]);
async function status({ folder, store, login }) {
  const link = linkOf(store);
  say(\`Linked:  \${named(link)}, run by \${clean(link.owner)}\`);
  say(link.gone ? "Now:     Power Chat doesn't know this computer any more" : isRunning(folder) ? "Now:     on, in another window" : \`Now:     off. Start it with: \${command()}\`);
  const { chatgpt, local } = store.kept;
  if (chatgpt.chosen) {
    const state = login.state();
    say(\`AI:      \${titleOf(login.plan())}, \${state === "YES" ? "signed in" : state === "NO" ? \`not signed in. Sign in with: \${command("ai")}\` : \`but it may not use your plan. Allow it with: \${command("ai")}\`}\`);
  }
  for (const { address, title } of local) {
    const found = await lookAt(address);
    say(\`AI:      \${clean(title)} at \${address}, \${found ? \`on, models: \${found.models.length}\` : "not running"}\`);
  }
  if (!chatgpt.chosen && local.length === 0) {
    say(\`AI:      none yet. Choose one with: \${command("ai")}\`);
  }
}
async function unlink(tools) {
  const { store, login } = tools;
  const { kept } = store;
  if (!kept.link && login.state() === "NO")
    linkOf(store);
  alone(tools);
  const { link } = kept;
  if (link) {
    let isTold = true;
    try {
      await askPowerChat(link.address, "computers/leave", {}, { link });
    } catch (error) {
      isTold = isUnlinked(error);
    }
    kept.link = null;
    store.save();
    say(\`\${named(link)} can't use this computer any more.\`);
    if (!isTold) {
      say("Power Chat couldn't be reached. Remove the computer there as well.");
    }
  }
  const wasSignedIn = login.state() !== "NO";
  const isConfirmed = await login.signOut();
  if (wasSignedIn && isConfirmed)
    say("The sign-in to ChatGPT has ended.");
  kept.local = [];
  store.save();
}
async function main() {
  const [name = "", ...rest] = process.argv.slice(2);
  let last = null;
  const doLast = () => last ? last().catch(() => {
    return;
  }) : null;
  let isEnding = false;
  const hasQuit = () => isEnding;
  const quit = () => {
    if (isEnding)
      process.exit(1);
    isEnding = true;
    process.stdout.on("error", () => {
      return;
    });
    process.stdout.write(\`
\`);
    say("Ended.");
    const late = new Promise((resolve) => setTimeout(resolve, 800));
    Promise.race([Promise.resolve(doLast()), late]).then(() => process.exit(0), () => process.exit(0));
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
    process.on(signal, quit);
  const folder = usualFolder();
  const store = openStore(folder);
  const terminal = openTerminal(quit);
  const login = chatGptLogin(store, say);
  const tools = {
    folder,
    store,
    login,
    terminal,
    atEnd: (next) => {
      last = next;
    },
    hasQuit
  };
  const lost = () => {
    say("It was started in another window, so it ends here.");
    process.exit(1);
  };
  say();
  try {
    switch (name) {
      case "":
        linkOf(store);
        alone(tools, lost);
        await run(tools, false);
        break;
      case "link":
        await link(tools, rest, lost);
        break;
      case "ai":
        linkOf(store);
        alone(tools, lost);
        await run(tools, true);
        break;
      case "status":
        await status(tools);
        break;
      case "unlink":
        await unlink(tools);
        break;
      case "help":
      case "--help":
      case "-h":
        help();
        break;
      default:
        say(\`I don't know "\${clean(name)}".\`);
        say();
        help();
        return 1;
    }
    return 0;
  } catch (error) {
    if (hasQuit())
      return new Promise(() => {
        return;
      });
    if (error instanceof End)
      return 1;
    await doLast();
    if (error instanceof NobodyThere) {
      say("There was no answer, so nothing more happens.");
      return 1;
    }
    const code = asText(error.code);
    say(\`That didn't work\${code ? \` (\${clean(code)})\` : ""}. Try again.\`);
    return 1;
  } finally {
    terminal.close();
  }
}
main().then((code) => process.exit(code), () => process.exit(1));
`;
