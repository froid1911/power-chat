import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type {
  ChatApi,
  ChatEvent,
  ChatMessage,
  LinkPreview,
  MessageLinks,
} from "./api.js";
import {
  type ChannelState,
  hearInTalk,
  unlessSame,
  withArrived,
} from "./chat.js";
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

it("counts what comes below someone who scrolled up", () => {
  const written = (id: string) =>
    ({ id, createdAt: `2026-12-30T10:0${id}:00Z` }) as ChatMessage;
  const shown = {
    ...{ messages: [written("1")], hasMore: false, hasNewer: false },
    ...{ total: 1, unseen: 0 },
  } as ChannelState;
  const once = withArrived(shown, written("2"), true);
  expect(once).toMatchObject({ unseen: 1, total: 2 });
  expect(once.messages.map((m) => m.id)).toEqual(["1", "2"]);
  // Told of again, it is still one.
  expect(withArrived(once, written("2"), true)).toMatchObject({
    ...{ unseen: 1, total: 2 },
  });
  expect(withArrived(once, written("3"), true).unseen).toBe(2);
  // At the end one sees it come.
  expect(withArrived(shown, written("2"), false).unseen).toBe(0);
  const further = { ...shown, hasNewer: true };
  expect(withArrived(further, written("2"), true)).toMatchObject({
    ...{ messages: shown.messages, unseen: 1, total: 2 },
  });
});
