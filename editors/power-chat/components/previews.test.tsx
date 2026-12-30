/** What links lead to, drawn without a browser. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { ChatMessage, LinkPreview } from "../lib/api.js";

// Drawn once, as on a server: a store is what it is now.
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
}));
vi.mock("@powerhousedao/reactor-browser", async (real) => ({
  ...(await real<object>()),
  useRenown: () => null,
  useRenownUrl: () => undefined,
}));
let shown: LinkPreview[] = [];
const previews = {
  subscribe: () => () => undefined,
  show: () => undefined,
  of: () => shown,
  noteOf: () => null,
  closable: () => false,
};
vi.mock("../lib/chat.js", async (real) => ({
  ...(await real<object>()),
  useChat: () => ({ previews, me: { id: "me" }, api: {} }),
}));
const { LinkPreviews } = await import("./LinkPreviews.js");

const draw = (preview: Partial<LinkPreview>) => {
  shown = [
    {
      ...{
        link: "https://x.com/ann/status/1",
        site: "X",
        author: "Ann (@ann)",
      },
      ...{ title: null, text: "Look at this", at: "2026-12-30T10:00:00.000Z" },
      ...{ picture: null, player: null, message: null },
      ...preview,
    },
  ];
  const message = {
    ...{ id: "m1", authorId: "ann", content: "https://x.com/ann/status/1" },
    deleted: false,
  } as ChatMessage;
  return renderToStaticMarkup(<LinkPreviews message={message} is24h />);
};

it("leaves no empty room in the box of a post whose photo only X shows", () => {
  const player = { kind: "X" as const, id: "1", start: null, tall: false };
  const html = draw({ player });
  expect(html).toContain("Look at this");
  expect(html).not.toContain("aspect-ratio");
  // As wide as X's own view, which takes its place.
  expect(html).toMatch(/p-3 w-\[432px\]/);
});

it("still has the room for a video that plays in the box", () => {
  const player = {
    kind: "YOUTUBE" as const,
    id: "a",
    start: null,
    tall: false,
  };
  expect(draw({ title: "A film", player })).toContain("aspect-ratio");
});
