/** What the bar of a file opened large says. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Attachment, ChatMessage } from "../lib/api.js";
import type { Done, Work } from "../lib/file-worker.js";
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
/** Workers that are ready at once, and never done with a file. */
const workers = vi.hoisted(() => [] as { asked: unknown[]; ended: boolean }[]);
vi.mock("../lib/start-worker.js", () => ({
  startFrom: () => {
    const worker = {
      ...{ asked: [] as unknown[], ended: false },
      onmessage: null as ((event: { data: Done }) => void) | null,
      postMessage: ({ job }: Work) =>
        void worker.asked.push("path" in job ? job.path : job.name),
      terminate: () => void (worker.ended = true),
    };
    workers.push(worker);
    setTimeout(() => worker.onmessage?.({ data: "ready" }), 0);
    return worker;
  },
}));
vi.mock("../lib/file-reader.js", async (real) => ({
  ...(await real<object>()),
  readFile: async ({ as }: { as: string }) =>
    as === "markdown"
      ? { is: "markdown", blocks: [], cut: false }
      : as === "archive"
        ? { is: "archive" }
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

function show(fileName: string, mimeType: string) {
  const file: Attachment = {
    ...{ id: "a", ref: "a", fileName, mimeType },
    ...{ sizeBytes: 4, width: null, height: null },
  };
  return draw(FileDialog, {
    ...{ file, bytes: new Blob(["# Hi"]), onClose: () => undefined },
    from: { focus: () => undefined },
    message: {
      ...{ id: "m", authorId: "0x1", authorName: "Ann" },
      createdAt: "2026-12-30T09:00:00.000Z",
    } as ChatMessage,
  });
}
const drawLevel = (dialog: ReturnType<typeof show>, at: number) => {
  const { type, props } = dialog
    .now()
    .filter((each) => nameOf(each) === "Level")[at];
  return draw(type, props, () =>
    Object.assign(new EventTarget(), {
      focus: () => undefined,
      querySelector: () => null,
    }),
  );
};

async function open() {
  const drawn = drawLevel(show("a.md", "text/markdown"), 0);
  await vi.advanceTimersByTimeAsync(0);
  return {
    tool: (label: string) =>
      drawn.find(({ props }) => props.label === label)?.props as
        | { on?: boolean; lit?: boolean; onClick: () => void }
        | undefined,
    /** Another key draws it anew, also after it failed. */
    shield: () => drawn.find((each) => nameOf(each) === "Shield")!.key,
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

it("draws the other view anew only once that is here", async () => {
  const { tool, shield } = await open();
  const before = shield();
  tool("Show it as it is written")!.onClick();
  expect(shield()).toBe(before);
  await vi.advanceTimersByTimeAsync(0);
  expect(shield()).not.toBe(before);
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

it("stops taking a file out of an archive once that is closed", async () => {
  const dialog = show("a.zip", "application/zip");
  const archive = drawLevel(dialog, 0);
  await vi.advanceTimersByTimeAsync(0);
  const view = archive.find((each) => nameOf(each) === "View")!;
  const openEntry = (path: string) => {
    const from = { focus: () => undefined };
    (view.props.onOpen as (entry: object, from: object) => void)(
      { path, size: 4 },
      from,
    );
    return drawLevel(dialog, 1);
  };
  const slow = openEntry("slow.txt");
  await vi.waitFor(() => expect(workers[0]?.asked).toEqual(["slow.txt"]));
  slow.end();
  openEntry("next.txt");
  await vi.waitFor(() => expect(workers[1]?.asked).toEqual(["next.txt"]));
  expect(workers[0].ended).toBe(true);
});
