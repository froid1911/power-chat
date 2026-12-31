/** Searching for the same words once more. */
import { expect, it, vi } from "vitest";
import { draw } from "../lib/test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
const chat = vi.hoisted(() => ({ api: { search: vi.fn() }, serverId: "s1" }));
vi.mock("../lib/chat.js", async (real) => ({
  ...(await real<object>()),
  useChat: () => chat,
  useMeetsBots: () => undefined,
}));
vi.mock("../lib/clock.js", async (real) => ({
  ...(await real<object>()),
  useClock24h: () => true,
}));
vi.mock("../lib/profiles.js", async (real) => ({
  ...(await real<object>()),
  useNames: () => (_id: string, name: string) => name,
}));

const { SearchPanel } = await import("./SearchPanel.js");

it("asks again, and shows the newer answer in place of the error or the old one", async () => {
  const { search } = chat.api;
  search.mockResolvedValue(null);
  const view = draw(SearchPanel, {
    ...{ query: "tea", round: 1, state: { channels: [] } },
    ...{ onClose: () => undefined, onJump: () => undefined },
  });
  const answered = async () => {
    await new Promise((done) => setTimeout(done, 0));
    return JSON.stringify(view.now().map(({ props }) => props.children));
  };
  search.mockReset();
  search.mockRejectedValueOnce(new Error("There is no connection."));
  view.change({ round: 2 });
  expect(await answered()).toContain("There is no connection.");

  const found = { messages: [], total: 0, totalCapped: false, tookMs: 2 };
  search.mockResolvedValueOnce(found);
  view.change({ round: 3 });
  const empty = await answered();
  expect(empty).not.toContain("There is no connection.");
  expect(empty).toContain("Nothing matches");

  const tea = {
    ...{ id: "m1", channelId: "general", authorId: "0x1", authorName: "Ann" },
    ...{ content: "tea", createdAt: "2026-12-29T10:00:00.000Z" },
  };
  search.mockResolvedValueOnce({ ...found, messages: [tea], total: 1 });
  view.change({ round: 4 });
  expect(await answered()).not.toContain("Nothing matches");
  expect(search.mock.calls).toEqual(Array(3).fill(["s1", "tea"]));
});
