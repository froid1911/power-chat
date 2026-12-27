/** What programs call with a service's key, over HTTP. */
import type { WebhookReply } from "@powerhousedao/shared/processors";
import type { Call, ServiceBots } from "./index.js";

export const SERVICE_BOTS_PATH = "bots/v1";

type Context = { params: Record<string, string>; signal?: AbortSignal };
type Handler = (request: Request, ctx: Context) => Promise<Response>;
type Route = {
  method: "get" | "patch" | "post";
  path: string;
  options: { auth: "public"; body: "none" | "parsed"; maxBodyBytes?: number };
  handler: Handler;
};

const KB = 1024;
/** 4,000 characters can be six times as many bytes in JSON. */
const TEXT_BYTES = 32 * KB;

/** For replies that came without one, such as those of write-requests.ts. */
const CODES: Record<number, string> = {
  400: "INVALID",
  403: "FORBIDDEN",
  409: "CONFLICT",
  429: "TOO_MANY",
  503: "TRY_AGAIN",
};

/** Nearly all are JSON; a word alone comes from write-requests.ts. */
function saidIn(body = "{}"): Record<string, unknown> {
  try {
    return JSON.parse(body) as Record<string, unknown>;
  } catch {
    return { message: body };
  }
}

function responseOf({ status, body, headers }: WebhookReply): Response {
  const said = saidIn(body);
  const code = status >= 400 && !said.code && (CODES[status] ?? "FAILED");
  return Response.json(code ? { code, ...said } : said, {
    status,
    headers: { ...headers, "cache-control": "no-store" },
  });
}

async function bodyOf(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => null);
  return typeof body === "object" && body && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : {};
}

/** Public, as the host knows no such key: `bots` asks for it first. */
export function serviceBotRoutes(bots: () => ServiceBots): Route[] {
  const route = (
    method: Route["method"],
    path: string,
    maxBodyBytes: number,
    does: (call: Call, ctx: Context) => Promise<WebhookReply>,
  ): Route => ({
    method,
    path: `${SERVICE_BOTS_PATH}/${path}`,
    options:
      maxBodyBytes === 0
        ? { auth: "public", body: "none" }
        : { auth: "public", body: "parsed", maxBodyBytes },
    handler: async (request, ctx) => {
      const { signal } = ctx;
      const headers = Object.fromEntries(request.headers);
      const body = maxBodyBytes === 0 ? {} : await bodyOf(request);
      const reply = await does({ headers, body, signal }, ctx);
      // It hung up: the host would log an error for an answer with a body.
      if (signal?.aborted) return new Response(null, { status: 204 });
      return responseOf(reply);
    },
  });
  return [
    route("get", "me", 0, (call) => bots().me(call)),
    route("post", "messages", TEXT_BYTES, (call) => bots().post(call)),
    route("patch", "messages/:messageId", TEXT_BYTES, (call, { params }) =>
      bots().edit(call, params.messageId),
    ),
    route("post", "events/take", KB, (call) => bots().take(call)),
    route("post", "events/ack", 32 * KB, (call) => bots().acknowledge(call)),
  ];
}
