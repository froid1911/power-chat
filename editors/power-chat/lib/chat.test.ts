import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChatApi, ChatEvent, LinkPreview, MessageLinks } from "./api.js";
import { hearInTalk, unlessSame } from "./chat.js";
import { previewsFor } from "./previews.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("takes a preview away in a conversation when it was closed elsewhere", async () => {
  const link = "https://a.example";
  let left = [{ link } as LinkPreview];
  const viewer = {
    previews: (ids: string[]): Promise<MessageLinks[]> =>
      Promise.resolve(
        ids.map((messageId) => ({ messageId, previews: left, pending: false })),
      ),
    closePreview: () => Promise.resolve(true),
  };
  const api = {
    graphqlBase: "http://x",
    forViewer: () => viewer,
  } as unknown as ChatApi;
  const previews = previewsFor(
    api.graphqlBase,
    "ann",
    viewer.previews,
    viewer.closePreview,
  );
  previews.show("1", link);
  await vi.advanceTimersByTimeAsync(100);
  expect(previews.of("1")).toHaveLength(1);
  left = [];
  hearInTalk(api, "ann", {
    kind: "PREVIEWS",
    serverId: "talk",
    channelId: "talk",
    messageId: "1",
    message: null,
  } as ChatEvent);
  await vi.advanceTimersByTimeAsync(100);
  expect(previews.of("1")).toEqual([]);
});

it("keeps the list of who is here while nobody comes or goes", () => {
  const ann = {
    userId: "ann",
    userName: "Ann",
    avatarColor: null,
    voiceChannelId: null,
    muted: false,
    handSince: null,
    lastSeen: "2026-12-27T10:00:00Z",
  };
  const known = [ann];
  const later = { ...ann, lastSeen: "2026-12-27T10:00:15Z" };
  expect(unlessSame(known, [later])).toBe(known);
  const calling = [{ ...later, voiceChannelId: "lounge" }];
  expect(unlessSame(known, calling)).toBe(calling);
  expect(unlessSame(known, [])).toEqual([]);
});
