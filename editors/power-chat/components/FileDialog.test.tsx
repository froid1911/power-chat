/** What the bar of a file opened large says. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Attachment, ChatMessage } from "../lib/api.js";
import { draw, nameOf } from "../lib/test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
vi.mock("../lib/chat.js", () => ({
  useChat: () => ({ api: {}, features: { filesPath: "/files" } }),
}));
vi.mock("../lib/back.js", () => ({
  useBack: () => undefined,
  useBackInHand: () => undefined,
}));
vi.mock("../lib/picture-stage.js", async (real) => ({
  ...(await real<object>()),
  coverScreen: () => () => undefined,
}));
vi.mock("../lib/file-reader.js", async (real) => ({
  ...(await real<object>()),
  readFile: async ({ as }: { as: string }) =>
    as === "markdown"
      ? { is: "markdown", blocks: [], cut: false }
      : { is: "text", pieces: ["# Hi"], cut: false, prose: true },
}));
vi.stubGlobal("window", {
  addEventListener: () => undefined,
  matchMedia: () => ({ matches: false, addEventListener: () => undefined }),
});
vi.stubGlobal("document", new EventTarget());
const { FileDialog } = await import("./FileDialog.js");

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

async function open() {
  const file: Attachment = {
    ...{ id: "a", ref: "a", fileName: "a.md", mimeType: "text/markdown" },
    ...{ sizeBytes: 4, width: null, height: null },
  };
  const dialog = draw(FileDialog, {
    ...{ file, bytes: new Blob(["# Hi"]), onClose: () => undefined },
    from: { focus: () => undefined },
    message: {
      ...{ id: "m", authorId: "0x1", authorName: "Ann" },
      createdAt: "2026-12-30T09:00:00.000Z",
    } as ChatMessage,
  });
  const level = dialog.find((each) => nameOf(each) === "Level")!;
  const drawn = draw(level.type, level.props, () =>
    Object.assign(new EventTarget(), {
      focus: () => undefined,
      querySelector: () => null,
    }),
  );
  await vi.advanceTimersByTimeAsync(0);
  return {
    tool: (label: string) =>
      drawn.find(({ props }) => props.label === label)?.props as
        | { on?: boolean; lit?: boolean; onClick: () => void }
        | undefined,
    note: () =>
      drawn.find(({ type, props }) => type === "div" && props.role === "status")
        ?.props.children as { props: { children: string } } | null,
  };
}

it("says in one way only which view a click leads to", async () => {
  const { tool } = await open();
  tool("Show it as it is written")!.onClick();
  await vi.advanceTimersByTimeAsync(0);
  const back = tool("Show it as it is meant");
  expect(back).toMatchObject({ lit: true });
  expect(back?.on).toBeUndefined();
});

it("says the same words again for their full time", async () => {
  const { tool, note } = await open();
  const copy = async () => {
    tool("Copy the text")!.onClick();
    await vi.advanceTimersByTimeAsync(0);
  };
  await copy();
  expect(note()?.props.children).toBe("Copying didn't work");
  await vi.advanceTimersByTimeAsync(1800);
  await copy();
  await vi.advanceTimersByTimeAsync(1800);
  expect(note()?.props.children).toBe("Copying didn't work");
  await vi.advanceTimersByTimeAsync(500);
  expect(note()).toBeNull();
});
