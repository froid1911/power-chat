/** Where the keys go on once a message's menu is closed. */
import type { ComponentType } from "react";
import { expect, it, vi } from "vitest";
import type { ChatMessage } from "../lib/api.js";
import { draw, nameOf } from "../lib/test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
vi.mock("../lib/profiles.js", async (real) => ({
  ...(await real<object>()),
  useBot: () => undefined,
  useNames: () => (_id: string, name: string) => name,
}));
vi.mock("./EmojiPicker.js", () => ({
  EmojiPicker: () => null,
  useQuickReactions: () => [],
}));
vi.stubGlobal("window", { addEventListener: () => undefined });
vi.stubGlobal("Element", class {});

const { MessageItem } = await import("./MessageItem.js");

const message: ChatMessage = {
  ...{ id: "m1", serverId: "s1", channelId: "general", bucketId: "b1" },
  ...{ authorId: "0x1", authorName: "Ann", authorColor: null },
  ...{ content: "Hello", createdAt: "2026-12-29T10:00:00.000Z" },
  ...{ editedAt: null, deleted: false, replyToId: null, reply: null },
  ...{ reactions: [], attachments: [] },
};

it.each([
  ["a key", 0, 1],
  ["the mouse", 1, 0],
])("after More with %s", (_with, detail, times) => {
  const list = { focus: vi.fn() };
  const row = {
    ...{ closest: () => list, querySelector: () => null },
    ...{ addEventListener: () => {}, removeEventListener: () => {} },
  };
  const { type } = MessageItem as unknown as { type: ComponentType };
  const view = draw(
    type,
    {
      ...{ message, meId: "0x2", who: { name: "Ada" }, grouped: false },
      ...{ canModerate: false, highlighted: false, active: true },
      ...{ is24h: true, wide: false, actions: {} },
    },
    () => row,
  );
  const part = (name: string) => view.find((each) => nameOf(each) === name);
  const toolbar = part("MessageToolbar")!;
  const more = draw(toolbar.type, toolbar.props).find(
    ({ props }) => props.label === "More",
  )!.props as { onClick: (e: object) => void };
  const currentTarget = {
    getBoundingClientRect: () => ({ left: 5, bottom: 9 }),
  };
  more.onClick({ detail, currentTarget });
  (part("MessageMenu")!.props as { onClose: () => void }).onClose();
  expect(part("MessageMenu")).toBeUndefined();
  expect(list.focus).toHaveBeenCalledTimes(times);
});
