/** The browser, and the one address where it comes back after a sign-in. */
import { spawn } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

/** OpenAI compares it with that of the first sign-in: it must never change. */
export const BACK_PATH = "/auth/callback";

/** Only ever called with an address that this program made itself. */
export function openBrowser(url: string): void {
  const [program, args] =
    process.platform === "win32"
      ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(program, args, { stdio: "ignore", detached: true });
    // The address stands in the terminal as well.
    child.on("error", () => undefined);
    child.unref();
  } catch {
    // The same.
  }
}

export type Page = { ok: boolean; title: string; text: string };

const escaped = (text: string) =>
  text.replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`);

const htmlOf = ({ title, text }: Page) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${escaped(title)} - Power Chat</title>
<style>
:root { color-scheme: light dark }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; font: 16px/1.5 system-ui, sans-serif }
main { max-width: 30rem; padding: 2rem; text-align: center }
h1 { font-size: 1.4rem }
</style></head>
<body><main><h1>${escaped(title)}</h1><p>${escaped(text)}</p></main></body></html>
`;

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export type WayBack = {
  /** What the browser comes back to. */
  address: string;
  /** What it brought: null after ten minutes, or if `close` was called. */
  answer: Promise<URLSearchParams | null>;
  /** What its window then shows. */
  show(page: Page): Promise<void>;
  close(): void;
};

const TEN_MINUTES = 10 * 60_000;

/** Listens on this computer only, for one sign-in. */
export async function wayBack(state: string): Promise<WayBack> {
  let came: (query: URLSearchParams | null) => void = () => undefined;
  let decide: (page: Page) => void = () => undefined;
  const answer = new Promise<URLSearchParams | null>((resolve) => {
    came = resolve;
  });
  const page = new Promise<Page>((resolve) => {
    decide = resolve;
  });
  let shown: () => void = () => undefined;
  const isShown = new Promise<void>((resolve) => {
    shown = resolve;
  });

  const respond = async (
    request: IncomingMessage,
    response: ServerResponse,
  ) => {
    const url = new URL(request.url || "/", "http://127.0.0.1");
    const isOurs =
      request.method === "GET" &&
      url.pathname === BACK_PATH &&
      same(url.searchParams.get("state") || "", state);
    if (isOurs) came(url.searchParams);
    const { ok, title, text }: Page = isOurs
      ? await page
      : {
          ok: false,
          title: "This isn't a sign-in",
          text: "Use the address that stands in the terminal.",
        };
    response.writeHead(isOurs ? (ok ? 200 : 400) : 404, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'",
      connection: "close",
    });
    response.end(htmlOf({ ok, title, text }), () => {
      if (isOurs) shown();
    });
  };

  const server = createServer((request, response) => {
    respond(request, response).catch(() => response.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const timer = setTimeout(() => came(null), TEN_MINUTES);
  const { port } = server.address() as AddressInfo;
  const close = () => {
    clearTimeout(timer);
    came(null);
    server.close();
    server.closeAllConnections();
  };
  return {
    address: `http://127.0.0.1:${port}${BACK_PATH}`,
    answer,
    async show(result) {
      decide(result);
      // Its window may be closed already.
      await Promise.race([
        isShown,
        new Promise((resolve) => setTimeout(resolve, 2_000)),
      ]);
    },
    close,
  };
}
