/** The emoji picker: what it remembers, where it jumps and what it names. */
import { expect, it, vi } from "vitest";
import { hold } from "../lib/held-hooks.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/held-hooks.js")).heldHooks,
}));
vi.mock("../lib/back.js", () => ({ useBackInHand: () => undefined }));
vi.stubGlobal("localStorage", {
  getItem: () => '["🎉"]',
  setItem: () => undefined,
});

const { useQuickReactions } = await import("./EmojiPicker.js");

it("offers what was used before the page was loaded again", () => {
  const Quick = () => <b>{useQuickReactions(2)}</b>;
  expect(hold(Quick).elements()[0].props.children).toEqual(["🎉", "🔥"]);
});
