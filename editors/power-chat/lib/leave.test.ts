import { afterEach, expect, it, vi } from "vitest";
import { ChatApi } from "./api.js";

afterEach(() => vi.unstubAllGlobals());

it("says goodbye at once, in a request that outlives the page", async () => {
  const fetch = vi.fn((_url: string, _init: RequestInit) =>
    Promise.resolve(Response.json({ data: { powerChatHeartbeat: [] } })),
  );
  vi.stubGlobal("fetch", fetch);
  const api = new ChatApi("http://sb/graphql", "0xme");
  await api.heartbeat({ serverId: "s1", userId: "0xme", userName: "Me" });
  fetch.mockClear();
  // A closing page runs nothing that waits, such as asking for a token.
  api.leave({ serverId: "s1", userId: "0xme", userName: "Me", windowId: "w" });
  expect(fetch).toHaveBeenCalledTimes(1);
  const init = fetch.mock.calls[0][1];
  expect(init.keepalive).toBe(true);
  expect(init.headers).toMatchObject({ "content-type": "application/json" });
  expect(JSON.parse(init.body as string)).toMatchObject({
    variables: { serverId: "s1", windowId: "w", leaving: true, active: false },
  });
});
