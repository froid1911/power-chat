/** Searching for a GIF, where a search fails once. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { draw } from "../lib/test-draw.js";

const gifs = vi.hoisted(() =>
  vi.fn<(server: string, term: string) => Promise<object[]>>(),
);
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
const chat = vi.hoisted(() => ({ api: { gifs }, serverId: "s" }));
vi.mock("../lib/chat.js", () => ({ useChat: () => chat }));
vi.mock("../lib/back.js", () => ({ useBackInHand: () => undefined }));
vi.mock("./EmojiPicker.js", () => ({ placePopover: () => ({}) }));

const { GifPicker } = await import("./GifPicker.js");

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", new EventTarget());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("forgets that a search failed once it is asked for again", async () => {
  const found = (title: string) => [
    { id: title, title, previewUrl: "", width: 1, height: 1 },
  ];
  gifs.mockResolvedValueOnce(found("Trend"));
  const anchor = {};
  const picker = draw(GifPicker, {
    ...{ anchor, onPick: () => undefined, onClose: () => undefined },
  });
  const search = async (value: string) => {
    const field = picker.find(({ type }) => type === "input")!;
    (field.props.onChange as (e: object) => void)({ target: { value } });
    await vi.advanceTimersByTimeAsync(700);
  };
  const shows = (what: string) =>
    picker.now().some(({ props }) => {
      return props.children === what || props["aria-label"] === `Send ${what}`;
    });
  await vi.advanceTimersByTimeAsync(0);

  gifs.mockRejectedValueOnce(new Error("Giphy doesn't answer."));
  await search("cat");
  expect(shows("Giphy doesn't answer.")).toBe(true);

  gifs.mockResolvedValueOnce(found("Dog"));
  await search("dog");
  expect(shows("Dog")).toBe(true);

  // Not even while the answer is on its way.
  let answer: (gifs: object[]) => void = () => undefined;
  gifs.mockReturnValueOnce(new Promise((done) => (answer = done)));
  await search("cat");
  expect(shows("Giphy doesn't answer.")).toBe(false);
  answer(found("Cat"));
  await vi.advanceTimersByTimeAsync(0);
  expect(shows("Cat")).toBe(true);
});
