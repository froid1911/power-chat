import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { ChatStats } from "../lib/api.js";
import type { ServerState } from "../lib/server.js";

vi.mock("../lib/chat.js", () => ({
  useChat: () => ({ api: {}, serverId: "s1", me: { id: "p1" } }),
}));
const { ScaleLab } = await import("./ScaleLab.js");

const state = {
  ...{ members: [], roles: [], categories: [], channels: [] },
} as unknown as ServerState;
const draw = (stats: ChatStats | null) =>
  renderToStaticMarkup(
    <ScaleLab
      state={state}
      stats={stats}
      lastPageMs={null}
      onRefresh={() => undefined}
      onClose={() => undefined}
    />,
  );

it("says that a server is empty only once that is known", () => {
  const empty = {
    ...{ messages: 0, buckets: 0, sealedBuckets: 0, reactions: 0 },
    ...{ bucketCapacity: 500, tookMs: 3, channels: [], recentBuckets: [] },
  } as unknown as ChatStats;
  expect(draw(empty)).toContain("No documents yet.");
  expect(draw(empty)).toContain(">0<");
  const unknown = draw(null);
  expect(unknown).not.toContain("No documents yet.");
  expect(unknown).not.toContain(">0<");
  expect(unknown).toContain("Loading…");
});
