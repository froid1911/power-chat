import { expect, it, vi } from "vitest";
import { passFor, viewingOf } from "./files/passes.js";
import { Routes, type RoutesDeps } from "./routes.js";

type Call = {
  params: Record<string, string>;
  user?: { address: string };
};

/** Bob may see the film in "m"; whether he is banned can change. */
function opened() {
  const routes = new Map<string, (r: Request, c: Call) => Promise<Response>>();
  const take =
    (method: string) => (path: string, _options: object, handler: never) => {
      routes.set(`${method} ${path}`, handler);
      return { dispose: () => {} };
    };
  const mayRead = vi.fn((address?: string) => address === "bob");
  const banned = new Set<string>();
  const serveFile = vi.fn(async (_m: string, _f: string, address?: string) =>
    mayRead(address)
      ? new Response("film", { status: 206 })
      : new Response(null, { status: 404 }),
  );
  new Routes({
    http: {
      baseUrl: "https://board.example/api/chat/",
      get: take("GET"),
      post: take("POST"),
    },
    callers: { actorFor: (address?: string) => address ?? "" },
    lockouts: { shutOut: async (who: string) => banned.has(who) },
    files: {
      serveFile,
      mayWatch: async (_m: string, _f: string, address?: string) =>
        mayRead(address),
    },
  } as unknown as RoutesDeps).openForPeople();
  const call = (name: string, url: string, address?: string, range?: string) =>
    routes.get(name)!(
      new Request(new URL(url, "https://board.example"), {
        headers: range ? { range } : {},
      }),
      {
        params: { messageId: "m", fileId: "f" },
        user: address ? { address } : undefined,
      },
    );
  return {
    ask: (address?: string) =>
      call("POST files/:messageId/:fileId/pass", "/", address),
    watch: (path: string, range?: string) =>
      call("GET watch", path, undefined, range),
    banned,
    mayRead,
    serveFile,
  };
}

it("lets a player load a film for whoever may see it, without a sign-in", async () => {
  const { ask, watch, serveFile } = opened();
  const answer = await ask("bob");
  expect(answer.headers.get("cache-control")).toBe("no-store");
  const { path } = (await answer.json()) as { path: string };
  expect(path).toMatch(/^\/api\/chat\/watch\?pass=/);
  expect((await watch(path, "bytes=5-")).status).toBe(206);
  expect(serveFile).toHaveBeenCalledWith("m", "f", "bob", "", "bytes=5-");
});

it("gives no address to anybody else, and takes none that is made up", async () => {
  const { ask, watch, serveFile } = opened();
  expect((await ask("eve")).status).toBe(404);
  expect((await ask()).status).toBe(404);
  expect((await watch("/watch")).status).toBe(404);
  expect((await watch("/watch?pass=a.b")).status).toBe(404);
  expect(serveFile).not.toHaveBeenCalled();
});

it("closes the address once its owner is banned or may not see the message", async () => {
  const { ask, watch, banned, mayRead } = opened();
  const { path } = (await (await ask("bob")).json()) as { path: string };
  banned.add("bob");
  expect((await watch(path)).status).toBe(403);
  banned.clear();
  mayRead.mockReturnValue(false);
  expect((await watch(path)).status).toBe(404);
});

it("names only the one film", () => {
  const pass = passFor({
    messageId: "m",
    fileId: "f",
    address: "bob",
    claimed: "",
  });
  expect(viewingOf(pass)).toMatchObject({ messageId: "m", fileId: "f" });
});
