/** Who reacted, told while the mouse rests on a reaction. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChatMessage } from "../lib/api.js";
import { draw, nameOf } from "../lib/test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
vi.mock("../lib/profiles.js", async (real) => ({
  ...(await real<object>()),
  useBots: () => new Map(),
  useWebhookFaces: () => new Map(),
  useNames: () => (_id: string, name: string) => name,
}));

const { Reactions } = await import("./Reactions.js");

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const withEmojis = (...emojis: string[]) => ({
  message: {
    id: "m1",
    reactions: emojis.map((emoji) => ({ emoji, count: 1, userIds: ["me"] })),
  } as unknown as ChatMessage,
});
const open = () => {
  const view = draw(Reactions, {
    ...withEmojis("🔥", "🚀"),
    ...{ meId: "me", onToggle: () => undefined, children: null },
  });
  const pill = view.find(({ props }) => props["data-emoji"] === "🚀")!;
  (pill.props.onPointerEnter as (e: object) => void)({
    ...{ pointerType: "mouse", currentTarget: {} },
  });
  const tip = () => view.find((each) => nameOf(each) === "Tip")?.props.emoji;
  return { view, tip };
};

it("says who reacted until that reaction is gone, also when it comes back", () => {
  const { view, tip } = open();
  vi.advanceTimersByTime(300);
  expect(tip()).toBe("🚀");
  view.change(withEmojis("🔥"));
  expect(tip()).toBeUndefined();
  view.change(withEmojis("🔥", "🚀"));
  expect(tip()).toBeUndefined();
});

it("says nothing of a reaction that went before the mouse had rested on it", () => {
  const { view, tip } = open();
  view.change(withEmojis("🔥"));
  vi.advanceTimersByTime(300);
  view.change(withEmojis("🔥", "🚀"));
  expect(tip()).toBeUndefined();
});
