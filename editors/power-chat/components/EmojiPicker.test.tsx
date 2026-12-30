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
  const input = () => picker.find(({ type }) => type === "input");
  const cell = () => picker.find(({ props }) => !!props.onMouseEnter);
  /** The large emoji in the line at the bottom. */
  const named = () =>
    picker
      .elements()
      .find(({ props }) => props.className === "text-[24px] leading-none")
      ?.props.children;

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

  it("names what Enter picks, once the pointer is done with another", () => {
    cell().props.onMouseEnter();
    const pointedAt = named();
    input().props.onChange({ target: { value: "rocket" } });
    const shown = named();
    expect(shown).not.toBe(pointedAt);
    input().props.onKeyDown({ key: "Enter", preventDefault: () => undefined });
    expect(onPick).toHaveBeenCalledWith(shown);
  });

  it("says the whole name, and finds each word of it", () => {
    const line = (query: string) => {
      input().props.onChange({ target: { value: query } });
      return picker.find(({ props }) => !!props.className?.includes("truncate"))
        .props.children;
    };
    expect(line("astronaut woman")).toEqual([":", "woman_astronaut", ":"]);
    expect(line("slightly smiling")).toEqual([
      ":",
      "slightly_smiling_face",
      ":",
    ]);
  });

  it("finds every emoji by its name as it is shown", () => {
    const missed = groups
      .flatMap(({ emojis }) => emojis)
      .filter(([emoji, words]) => {
        const value = `:${words.split(" ")[0]}:`;
        input().props.onChange({ target: { value } });
        return !picker.elements().some(({ key }) => key === emoji);
      });
    expect(missed).toEqual([]);
  });

  it("forgets a cell that the pointer or the keyboard left", () => {
    cell().props.onMouseEnter();
    grid().props.onMouseLeave();
    expect(named()).toBeUndefined();
    cell().props.onFocus();
    grid().props.onBlur();
    expect(named()).toBeUndefined();
  });
});
