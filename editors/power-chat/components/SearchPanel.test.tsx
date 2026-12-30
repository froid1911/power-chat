/** What a search found, drawn without a browser. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { ChatMessage, SearchResult } from "../lib/api.js";
import type { ServerState } from "../lib/server.js";

/** The server's answer, which nothing waits for here: the panel's first state. */
const answer = vi.hoisted(() => ({ next: null as unknown }));
vi.mock("react", async (real) => {
  const react = await real<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => {
      const { next } = answer;
      if (initial !== null || !next) return react.useState(initial);
      answer.next = null;
      return [next, () => undefined];
    },
    useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
  };
});
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => null,
  useRenownUrl: () => undefined,
}));
vi.mock("../lib/chat.js", async (real) => ({
  ...(await real<object>()),
  useChat: () => ({ api: {}, serverId: "s1" }),
  useMeetsBots: () => undefined,
}));
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });

const { SearchPanel } = await import("./SearchPanel.js");

const panel = (query: string, contents: string[], total: number) => {
  answer.next = {
    messages: contents.map((content, n): ChatMessage => ({
      id: `m${n}`,
      serverId: "s1",
      channelId: "general",
      bucketId: "b1",
      authorId: "0xann",
      authorName: "Ann",
      authorColor: null,
      content,
      createdAt: "2026-12-28T00:38:00.000Z",
      editedAt: null,
      deleted: false,
      replyToId: null,
      reply: null,
      reactions: [],
      attachments: [],
    })),
    total,
    totalCapped: false,
    tookMs: 2,
  } satisfies SearchResult;
  return renderToStaticMarkup(
    <SearchPanel
      query={query}
      round={1}
      state={{ channels: [], members: [] } as unknown as ServerState}
      onClose={() => undefined}
      onJump={() => undefined}
    />,
  );
};

it("says so where the list ends before all that was found", () => {
  const cut = panel("tea", ["tea", "more tea"], 57);
  expect(cut).toContain("57 messages, found");
  expect(cut).toContain("Only the newest 2 are shown.");
  expect(panel("tea", ["tea", "more tea"], 2)).not.toContain("Only the newest");
  expect(panel("tea", [], 0)).not.toContain("Only the newest");
});

it("marks what was found, not the same letters inside other words", () => {
  const marked = (query: string, content: string) =>
    [...panel(query, [content], 1).matchAll(/<mark[^>]*>([^<]*)<\/mark>/g)].map(
      ([, word]) => word,
    );
  expect(marked("art", "The party starts with art")).toEqual(["art"]);
  expect(marked("power-chat", "We use power-chat")).toEqual(["power-chat"]);
  expect(marked("e-mail", "Send me an email")).toEqual(["email"]);
});
