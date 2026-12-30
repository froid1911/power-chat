/** The emoji picker: what it remembers, where it jumps and what it names. */
import { beforeEach, describe, expect, it, vi } from "vitest";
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
vi.stubGlobal("window", { innerWidth: 1200, innerHeight: 800 });
vi.stubGlobal("HTMLElement", class {});
vi.stubGlobal(
  "DOMRect",
  class {
    right = 0;
    bottom = 0;
    left = 0;
    top = 0;
  },
);
vi.stubGlobal("requestAnimationFrame", (then: () => void) => then());

const { EmojiPicker, loadEmoji, useQuickReactions } =
  await import("./EmojiPicker.js");
const { groups } = await loadEmoji();

it("offers what was used before the page was loaded again", () => {
  const Quick = () => <b>{useQuickReactions(2)}</b>;
  expect(hold(Quick).elements()[0].props.children).toEqual(["🎉", "🔥"]);
});

describe("the open picker", () => {
  const onPick = vi.fn();
  const open = () =>
    hold(() =>
      EmojiPicker({ anchor: { x: 0, y: 0 }, onPick, onClose: () => undefined }),
    );
  let picker = open();
  beforeEach(() => {
    onPick.mockClear();
    picker = open();
  });
  const grid = () => picker.find(({ props }) => !!props.onScroll);

  it("puts the chosen category on top and marks that one", () => {
    const sections = [
      { offsetTop: 0, dataset: { section: "recent" } },
      { offsetTop: 300, dataset: { section: groups[0].id } },
      { offsetTop: 340, dataset: { section: groups[1].id } },
    ];
    const box = {
      // The field to search in is above it. The sections count from the grid.
      offsetTop: 57,
      scrollTop: 0,
      querySelector: () => sections[1],
      querySelectorAll: () => sections,
    };
    grid().props.ref.current = box;
    const category = () =>
      picker.find(({ props }) => props.title === groups[0].label);
    category().props.onClick();
    expect(box.scrollTop).toBe(300);
    grid().props.onScroll();
    expect(category().props["aria-current"]).toBe(true);
  });
});
