import { afterEach, expect, it, vi } from "vitest";
import { Gifs } from "./gifs.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const url = "https://media1.giphy.com/media/a/giphy.gif";
const image = { url, width: "480", height: "270" };
const found = () =>
  Response.json({
    data: [{ id: "a", images: { original: image, fixed_width: image } }],
  });
const late = () => Promise.reject(new DOMException("Too late", "TimeoutError"));

it.each([
  ["can't be reached", () => Promise.reject(new TypeError("fetch failed"))],
  ["takes too long", late],
  [
    "stops in the middle of its answer",
    () => Promise.resolve({ ok: true, status: 200, json: late }),
  ],
  [
    "says that it failed",
    () => Promise.resolve(new Response("", { status: 503 })),
  ],
])("gives earlier GIFs, or says so, when Giphy %s", async (how, fails) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const giphy = vi.fn<() => Promise<unknown>>(() => Promise.resolve(found()));
  vi.stubGlobal("fetch", giphy);
  const gifs = new Gifs();
  const search = (query: string) => gifs.searchGifs("key", query, 24);
  const first = await search(how);
  expect(first).toMatchObject([{ id: "a" }]);
  vi.setSystemTime(Date.now() + 61 * 60_000);
  giphy.mockImplementation(fails);
  expect(await search(how)).toEqual(first);
  await expect(search(`${how}, new`)).rejects.toMatchObject({
    message: "GIF search is unavailable right now.",
    extensions: { code: "GIFS_UNAVAILABLE" },
  });
  expect(giphy).toHaveBeenCalledTimes(3);
  // Nothing of the failure is kept.
  giphy.mockImplementation(() => Promise.resolve(found()));
  expect(await search(`${how}, new`)).toEqual(first);
});
