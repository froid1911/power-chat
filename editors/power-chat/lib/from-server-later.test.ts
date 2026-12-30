import { afterEach, expect, it, vi } from "vitest";

const served = vi.hoisted(() => ({ apps: [] as string[] }));
vi.mock("./from-server.js", () => ({
  serveFromServer: (app: string) => served.apps.push(app),
}));
const { serveFromServerLater } = await import("./from-server-later.js");

afterEach(() => {
  vi.unstubAllGlobals();
  served.apps = [];
});

it.each([
  ["a computer", false],
  ["a phone", true],
])("keeps the chat's documents on the server on %s", async (_, coarse) => {
  let start = () => {};
  let latest = 0;
  const requestIdleCallback = (call: () => void, given: any) => {
    start = call;
    latest = given.timeout;
  };
  vi.stubGlobal("window", { requestIdleCallback });
  vi.stubGlobal("matchMedia", () => ({ matches: coarse }));
  serveFromServerLater();
  // Not while the page starts, and not much later either.
  expect(served.apps).toEqual([]);
  expect(latest).toBeLessThanOrEqual(2_000);
  start();
  await vi.waitFor(() => expect(served.apps).toEqual([`power-chat`]));
});

it("does nothing where there is no page", async () => {
  serveFromServerLater();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(served.apps).toEqual([]);
});
