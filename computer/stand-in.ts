/** For tests: Power Chat, OpenAI and a model server, as far as needed. */
import {
  createHash,
  generateKeyPairSync,
  type KeyObject,
  sign,
} from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { asObject, asText, type Json, parsed } from "./json.js";

export type Sent = {
  method: string;
  path: string;
  headers: IncomingMessage["headers"];
  text: string;
  body: Json;
};

type Answer = (sent: Sent, response: ServerResponse) => unknown;

export async function listen(answer: Answer, port = 0) {
  const seen: Sent[] = [];
  const server: Server = createServer((request, response) => {
    const pieces: Buffer[] = [];
    request.on("data", (piece: Buffer) => pieces.push(piece));
    request.on("end", () => {
      const text = Buffer.concat(pieces).toString("utf8");
      const sent: Sent = {
        method: request.method || "",
        path: request.url || "",
        headers: request.headers,
        text,
        body: asObject(parsed(text)) || {},
      };
      seen.push(sent);
      answer(sent, response);
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(port, "127.0.0.1", resolve);
  });
  const at = (server.address() as AddressInfo).port;
  return {
    port: at,
    address: `http://127.0.0.1:${at}`,
    seen,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

export const json = (response: ServerResponse, status: number, body: unknown) =>
  response
    .writeHead(status, { "content-type": "application/json" })
    .end(JSON.stringify(body));

export const events = (list: Json[]): string =>
  list
    .map(
      (event) =>
        `event: ${asText(event.type)}\ndata: ${JSON.stringify(event)}\n\n`,
    )
    .join("");

const BASE = "/api/@froid1911/power-chat";
export const CODE = "K7QF-29XM";

type Posted = Json & { seq: number };

/** Power Chat, with one code that is good once. */
export async function powerChat(port = 0) {
  let secretHash = "";
  let isAllowed = false;
  /** Allowed while nobody waited: the next one who does is told. */
  let isNews = false;
  let isUsed = false;
  let isGone = false;
  let hasJoined = false;
  let orders: unknown[] = [];
  let held: ServerResponse | null = null;
  const answers = new Map<string, Posted[]>();
  const waits: Json[] = [];
  /** Takes a request over. True if it did. */
  let trick: Answer = () => false;

  const give = () => {
    if (!held || (orders.length === 0 && !isAllowed)) return;
    json(held, 200, { allowed: isAllowed, do: orders });
    orders = [];
    held = null;
  };

  const place = await listen((sent, response) => {
    if (trick(sent, response) === true) return;
    const path = sent.path.slice(BASE.length + 1);
    if (path === "computers/claim") {
      if (sent.body.code !== CODE || isUsed) {
        const message = "This code isn't good any more.";
        json(response, 404, { error: { code: "NO_SUCH_CODE", message } });
        return;
      }
      isUsed = true;
      secretHash = asText(sent.body.secretHash);
      json(response, 200, {
        computerId: "computer-1",
        chat: "Work\u001b[2J\u202e OS",
        bot: "Ada",
        owner: "liberuum",
      });
      return;
    }
    const [id = "", secret = ""] = String(
      sent.headers["x-power-chat-computer"],
    ).split(".");
    const hash = createHash("sha256").update(secret).digest("hex");
    if (isGone || id !== "computer-1" || hash !== secretHash) {
      json(response, 401, { error: { code: "NOT_LINKED", message: "Gone" } });
      return;
    }
    if (path === "computers/wait") {
      waits.push(sent.body);
      if (sent.body.leaving === true) {
        json(response, 200, { allowed: isAllowed, do: [] });
        return;
      }
      if (held) json(held, 200, { allowed: isAllowed, do: [] });
      held = response;
      response.on("close", () => {
        if (held === response) held = null;
      });
      if (orders.length > 0 || isNews) give();
      isNews = false;
      return;
    }
    if (path.startsWith("computers/answers/")) {
      const order = path.slice("computers/answers/".length);
      const list = answers.get(order) || [];
      answers.set(order, list);
      const posted = sent.body as Posted;
      if (posted.seq === list.length) list.push(posted);
      json(response, 200, { stop: false });
      return;
    }
    if (path === "computers/join") hasJoined = true;
    if (path === "computers/leave") isGone = true;
    json(response, 200, {});
  }, port);

  return {
    ...place,
    base: `${place.address}${BASE}`,
    waits,
    answers,
    isGone: () => isGone,
    hasJoined: () => hasJoined,
    isHeld: () => held !== null,
    trick(next: Answer) {
      trick = next;
    },
    allow() {
      isAllowed = true;
      isNews = held === null;
      give();
    },
    remove() {
      isGone = true;
      if (held) {
        json(held, 401, { error: { code: "NOT_LINKED", message: "Gone" } });
      }
      held = null;
    },
    order(...more: unknown[]) {
      orders.push(...more);
      give();
    },
    /** What came back for an order, put together. */
    answer(id: string) {
      const list = answers.get(id) || [];
      return {
        status: list.length > 0 ? list[0].status : undefined,
        text: list.map(({ text }) => asText(text)).join(""),
        isDone: list.some(({ done }) => done === true),
        failure: asObject(list.length > 0 ? list[list.length - 1].failure : 0),
      };
    },
    /** Goes on where another one was, as after a restart. */
    knows(hash: string) {
      secretHash = hash;
      isAllowed = true;
    },
    secretHash: () => secretHash,
  };
}

const ISSUER = "https://auth.openai.com";
const SCOPES =
  "chatgpt.tokens.use.direct email offline_access openid profile resource.invoke";
const KEYS = generateKeyPairSync("rsa", { modulusLength: 2048 });

export const publishedKeys = {
  keys: [{ ...KEYS.publicKey.export({ format: "jwk" }), kid: "k1" }],
};

export function idToken(
  claims: Json,
  key: KeyObject = KEYS.privateKey,
  head: Json = { alg: "RS256", kid: "k1" },
): string {
  const now = Math.floor(Date.now() / 1000);
  const part = (value: Json) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const text = `${part(head)}.${part({
    iss: ISSUER,
    iat: now,
    exp: now + 3600,
    sub: "user-1",
    email: "ada@example.com",
    "https://api.openai.com/auth": { chatgpt_plan_type: "plus" },
    ...claims,
  })}`;
  const signature = sign("RSA-SHA256", Buffer.from(text), key);
  return `${text}.${signature.toString("base64url")}`;
}

/** OpenAI: its sign-in and its models. Tokens are at-1, at-2, ... */
export async function openAi() {
  let count = 0;
  let wrong: Json = {};
  let scope = SCOPES;
  let challenge = "";
  let nonce = "";
  const revoked: string[] = [];
  let respond: Answer = (_sent, response) =>
    response
      .writeHead(200, { "content-type": "text/event-stream" })
      .end(events(helloEvents));

  const place = await listen((sent, response) => {
    const url = new URL(sent.path, "http://openai");
    const form = new URLSearchParams(sent.text);
    switch (url.pathname) {
      case "/.well-known/jwks.json":
        json(response, 200, publishedKeys);
        return;
      case "/api/accounts/oauth/revoke":
        revoked.push(form.get("token") || "");
        response.writeHead(200).end();
        return;
      case "/api/accounts/oauth/token": {
        const verifier = form.get("code_verifier") || "";
        const hash = createHash("sha256").update(verifier).digest("base64url");
        const isFirst = form.get("grant_type") === "authorization_code";
        if (
          isFirst
            ? hash !== challenge || form.get("code") !== "code-1"
            : form.get("refresh_token") !== `rt-${count}`
        ) {
          json(response, 400, { error: "invalid_grant" });
          return;
        }
        count += 1;
        json(response, 200, {
          access_token: `at-${count}`,
          refresh_token: `rt-${count}`,
          id_token: idToken({
            aud: form.get("client_id"),
            nonce,
            ...wrong,
          }),
          token_type: "Bearer",
          expires_in: 3600,
          scope,
        });
        return;
      }
      case "/v1/models":
        json(response, 200, {
          models: [
            {
              slug: "gpt-6.1-sol",
              display_name: "GPT-6.1 Sol",
              visibility: "list",
            },
            { slug: "hidden", display_name: "Hidden", visibility: "hide" },
          ],
        });
        return;
      case "/v1/responses":
        respond(sent, response);
        return;
      default:
        json(response, 404, {});
    }
  });
  return {
    ...place,
    revoked,
    /** What stands in the next ID tokens instead. */
    lie(claims: Json) {
      wrong = claims;
    },
    grant(next: string) {
      scope = next;
    },
    respond(next: Answer) {
      respond = next;
    },
    /** What a browser does with the address: signs in, says yes, goes back. */
    async browse(address: string, change: Record<string, string> = {}) {
      const url = new URL(address);
      const asked = url.searchParams;
      challenge = asked.get("code_challenge") || "";
      nonce = asked.get("nonce") || "";
      const back = new URL(asked.get("redirect_uri") || "");
      const query = {
        code: "code-1",
        state: asked.get("state") || "",
        client_id: "oaiapp_1",
        scope,
        ...change,
      };
      for (const [name, value] of Object.entries(query)) {
        if (value) back.searchParams.set(name, value);
      }
      const response = await fetch(back);
      return { status: response.status, html: await response.text() };
    },
  };
}

export const helloEvents: Json[] = [
  { type: "response.created", response: { id: "r1", status: "in_progress" } },
  { type: "response.output_text.delta", item_id: "m1", delta: "Grüß" },
  { type: "response.output_text.delta", item_id: "m1", delta: " dich" },
  { type: "response.completed", response: { id: "r1", status: "completed" } },
];

export const chatEvents =
  'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n' +
  'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';

/** Something like Ollama, with three models, one of them not really here. */
export async function modelServer() {
  let isEmpty = false;
  let respond: Answer = (_sent, response) =>
    response
      .writeHead(200, { "content-type": "text/event-stream" })
      .end(chatEvents);
  const place = await listen((sent, response) => {
    switch (sent.path) {
      case "/v1/models":
        json(response, 200, {
          object: "list",
          // An older Ollama without a model says null.
          data: isEmpty
            ? null
            : [{ id: "llama3.3" }, { id: "big:cloud" }, { id: "embed" }],
        });
        return;
      case "/api/version":
        json(response, 200, { version: "0.30.0" });
        return;
      case "/api/tags":
        json(response, 200, {
          models: [
            { name: "llama3.3" },
            { name: "big:cloud", remote_host: "https://ollama.com:443" },
            { name: "embed" },
          ],
        });
        return;
      case "/api/ps":
        json(response, 200, {
          models: [{ name: "llama3.3", context_length: 8192 }],
        });
        return;
      case "/api/show":
        json(response, 200, {
          capabilities:
            sent.body.model === "embed"
              ? ["embedding"]
              : ["completion", "tools"],
        });
        return;
      case "/v1/chat/completions":
        respond(sent, response);
        return;
      default:
        json(response, 404, {});
    }
  });
  return {
    ...place,
    empty() {
      isEmpty = true;
    },
    respond(next: Answer) {
      respond = next;
    },
  };
}

/** Until something is so. */
export async function until<T>(
  look: () => T | null | undefined | false,
  what: string | (() => string),
  ms = 15_000,
): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const found = look();
    if (found) return found;
    if (Date.now() > end) {
      const missing = typeof what === "string" ? what : what();
      throw new Error(`Never came: ${missing}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
