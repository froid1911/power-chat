import { afterEach, expect, it, vi } from "vitest";
import { ChatApi } from "./api.js";

vi.mock("@powerhousedao/reactor-browser", () => ({
  ambientRenownTokenProvider: () => Promise.resolve("token"),
}));
afterEach(() => vi.unstubAllGlobals());

const api = new ChatApi("https://services.example/graphql", "0xme");
type Asked = { variables: Record<string, string> };
/** Answers for each channel that was asked about, but for the closed one. */
const serve = (closed: string | null) => {
  const asked: string[][] = [];
  vi.stubGlobal("fetch", (_url: string, init: { body: string }) => {
    const { variables } = JSON.parse(init.body) as Asked;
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

it("isn't taken for a refusal that nobody answers", async () => {
  const fetch = vi.fn(() => Promise.reject(new Error("offline")));
  vi.stubGlobal("fetch", fetch);
  await expect(api.services.hereIn("s1", ["a", "b"])).rejects.toThrow();
  expect(fetch.mock.calls.length).toBeLessThan(3);
});
