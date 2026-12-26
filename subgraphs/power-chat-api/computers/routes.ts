/** What a computer calls, over HTTP. It proves itself with a header. */
import { asObject, type Json } from "../bot-ai/providers.js";
import { type Computers, Refusal } from "./index.js";
import { PROGRAM } from "./program.js";
import { HEADER } from "./secret.js";

type Handler = (
  request: Request,
  ctx: { params: Record<string, string>; signal?: AbortSignal },
) => Promise<Response>;
type Route = {
  method: "get" | "post";
  path: string;
  options: { auth: "public"; body: "none" | "parsed"; maxBodyBytes?: number };
  handler: Handler;
};

const KB = 1024;
const NEVER_KEPT = { "cache-control": "no-store" };

const program: Handler = () =>
  Promise.resolve(
    new Response(PROGRAM, {
      headers: {
        ...NEVER_KEPT,
        "content-type": "text/javascript; charset=utf-8",
        "x-content-type-options": "nosniff",
      },
    }),
  );

async function bodyOf(request: Request): Promise<Json> {
  const body = asObject(await request.json().catch(() => null));
  if (body) return body;
  throw new Refusal(400, "INVALID", "The request has no JSON object.");
}

/** Public, as the host has no way to know a computer: `computers` does. */
export function computerRoutes(computers: () => Computers): Route[] {
  const post = (
    path: string,
    maxBodyBytes: number,
    does: (
      body: Json,
      header: string | null,
      ctx: Parameters<Handler>[1],
    ) => Promise<object | void>,
  ): Route => ({
    method: "post",
    path,
    options: { auth: "public", body: "parsed", maxBodyBytes },
    handler: async (request, ctx) => {
      try {
        const body = await bodyOf(request);
        const done = await does(body, request.headers.get(HEADER), ctx);
        // It hung up: the host would log an error for an answer with a body.
        if (ctx.signal?.aborted) return new Response(null, { status: 204 });
        return Response.json(done ?? {}, { headers: NEVER_KEPT });
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        const { status, code, message } = error;
        return Response.json(
          { error: { code, message } },
          { status, headers: NEVER_KEPT },
        );
      }
    },
  });
  return [
    {
      method: "get",
      path: "computer",
      options: { auth: "public", body: "none" },
      handler: program,
    },
    post("computers/claim", 8 * KB, (body) => computers().claim(body)),
    post("computers/join", 8 * KB, (_, header) => computers().join(header)),
    post("computers/leave", 8 * KB, (_, header) => computers().leave(header)),
    post("computers/wait", 512 * KB, (body, header, { signal }) =>
      computers().wait(header, body, signal),
    ),
    // 64 kB of text can be six times as long in JSON.
    post("computers/answers/:orderId", 1024 * KB, (body, header, { params }) =>
      computers().answer(header, params.orderId, body),
    ),
  ];
}
