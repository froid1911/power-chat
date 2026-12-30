import { afterEach, expect, it, vi } from "vitest";
import { ChatApi } from "./api.js";

vi.mock("@powerhousedao/reactor-browser", () => ({
  ambientRenownTokenProvider: () => Promise.resolve("token"),
}));
afterEach(() => vi.unstubAllGlobals());

const api = new ChatApi("https://services.example/graphql", "0xme");
type Asked = { variables: Record<string, string>; query: string };
const saysNoSchema = () =>
  Promise.resolve(Response.json({ data: { __type: null } }));
/** Answers for each channel that was asked about, but for the closed one. */
const serve = (closed: string | null) => {
  const asked: string[][] = [];
  vi.stubGlobal("fetch", (_url: string, init: { body: string }) => {
    const { variables, query } = JSON.parse(init.body) as Asked;
    if (query.includes("__type(")) return saysNoSchema();
    const ids = Object.entries(variables).filter(([name]) => /^c\d/.test(name));
    asked.push(ids.map(([, id]) => id));
    const isRefused = ids.some(([, id]) => id === closed);
    return Promise.resolve(
      Response.json(
        isRefused
          ? {
              errors: [
                { message: "Forbidden", extensions: { code: "FORBIDDEN" } },
              ],
            }
          : { data: Object.fromEntries(ids.map(([n, id]) => [n, [{ id }]])) },
      ),
    );
  });
  return asked;
};

it("asks about all channels in one request", async () => {
  const asked = serve(null);
  const here = await api.services.hereIn("s1", ["general", "plans"]);
  expect(asked).toEqual([["general", "plans"]]);
  expect(here.get("plans")).toEqual([{ id: "plans" }]);
  expect(await api.services.hereIn("s1", [])).toEqual(new Map());
  expect(asked).toHaveLength(1);
});

it("still has the others where one channel was closed meanwhile", async () => {
  serve("plans");
  const here = await api.services.hereIn("s1", ["general", "plans"]);
  expect([...here.keys()]).toEqual(["general"]);
});

it("doesn't say that nobody listens in a channel it couldn't ask about", async () => {
  serve("plans");
  const { fetch } = globalThis;
  vi.stubGlobal("fetch", (url: string, init: { body: string }) => {
    const { c0, c1 } = (JSON.parse(init.body) as Asked).variables;
    return c0 === "general" && !c1
      ? Promise.reject(new Error("offline"))
      : fetch(url, init);
  });
  await expect(
    api.services.hereIn("s1", ["general", "plans"]),
  ).rejects.toMatchObject({ code: "UNREACHABLE" });
});

it("doesn't take a fault of the server for a channel that is closed", async () => {
  const failed = Response.json({
    errors: [
      { message: "Oops", extensions: { code: "INTERNAL_SERVER_ERROR" } },
    ],
  });
  const fails = () => Promise.resolve(failed.clone());
  vi.stubGlobal("fetch", fails);
  const ask = () => api.services.hereIn("s1", ["general", "plans"]);
  await expect(ask()).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
  // Nor where one is closed, and only the question for the other one fails.
  serve("plans");
  const { fetch } = globalThis;
  vi.stubGlobal("fetch", (url: string, init: { body: string }) => {
    const { c0, c1 } = (JSON.parse(init.body) as Asked).variables;
    return c0 === "general" && !c1 ? fails() : fetch(url, init);
  });
  await expect(ask()).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
});

it("isn't taken for a refusal that nobody answers", async () => {
  const api = new ChatApi("https://away.example/graphql", "0xme");
  const fetch = vi.fn(() => Promise.reject(new Error("offline")));
  vi.stubGlobal("fetch", fetch);
  await expect(api.services.hereIn("s1", ["a", "b"])).rejects.toThrow();
  // Whether it knows the newest, and what there is.
  expect(fetch).toHaveBeenCalledTimes(2);
});

/** Counts what is changed, and answers each change with this. */
const changing = (answer: () => Promise<Response>) => {
  const sent: string[] = [];
  vi.stubGlobal("fetch", (_url: string, init: { body: string }) => {
    const { query } = JSON.parse(init.body) as Asked;
    if (query.includes("__type(")) return saysNoSchema();
    if (!query.startsWith("mutation"))
      return Promise.resolve(
        Response.json({
          data: {
            powerChatOutgoingWebhooks: { webhooks: [] },
            powerChatBotFaces: [],
          },
        }),
      );
    sent.push(query);
    return answer();
  });
  return sent;
};
const save = (api: ChatApi) =>
  api.services.save("s1", "0xme", null, { name: "Fleet", word: "fleet" });

it("sends a refused change once, and still asks for the newest", async () => {
  const api = new ChatApi("https://refuses.example/graphql", "0xme");
  const sent = changing(() =>
    Promise.resolve(
      Response.json({
        errors: [
          {
            message: "@fleet already means Fleet here. Pick another word.",
            extensions: { code: "WORD_TAKEN" },
          },
        ],
      }),
    ),
  );
  await expect(save(api)).rejects.toThrow("already means");
  expect(sent).toHaveLength(1);
  expect((await api.services.settings("s1", "0xme"))?.keepsPurpose).toBe(true);
});

it("doesn't make a bot twice when the answer got lost on the way", async () => {
  const api = new ChatApi("https://loses.example/graphql", "0xme");
  const sent = changing(() => Promise.reject(new TypeError("Failed to fetch")));
  await expect(save(api)).rejects.toThrow();
  expect(sent).toHaveLength(1);
});

it("changes on an older server what it knows, in the end once", async () => {
  const api = new ChatApi("https://older.example/graphql", "0xme");
  let done = 0;
  const sent = changing(() => {
    if (sent.at(-1)?.includes("purpose"))
      return Promise.resolve(
        Response.json({
          errors: [
            {
              message:
                'Cannot query field "purpose" on type "PowerChatOutgoingWebhook".',
            },
          ],
        }),
      );
    done++;
    return Promise.resolve(Response.json({ data: { saved: { id: "o1" } } }));
  });
  expect(await save(api)).toEqual({ id: "o1" });
  expect(done).toBe(1);
});

it("accepts a bot as it stood on the page, and takes one over without that", async () => {
  const api = new ChatApi("https://accepts.example/graphql", "0xme");
  const asked: Asked[] = [];
  vi.stubGlobal("fetch", (_url: string, init: { body: string }) => {
    const one = JSON.parse(init.body) as Asked;
    if (one.query.includes("__type(")) return saysNoSchema();
    asked.push(one);
    return Promise.resolve(Response.json({ data: { now: { id: "o1" } } }));
  });
  await api.services.take("s1", "0xme", "o1", { seen: "as it was" });
  await api.services.take("s1", "0xme", "o1", "OWNER_GONE");
  expect(asked[0].query).toContain("webhookId:$webhookId,mark:$mark)");
  expect(asked[0].variables).toMatchObject({ mark: "as it was" });
  expect(asked[1].query).toContain("powerChatTakeOverOutgoingWebhook(");
  expect(asked[1].variables).not.toHaveProperty("mark");
});
