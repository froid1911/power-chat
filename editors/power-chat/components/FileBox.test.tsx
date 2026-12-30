/** A file in a message: what it says about the rest of itself. */
import { describe, expect, it, vi } from "vitest";
import type { Attachment, ChatMessage } from "../lib/api.js";
import type { Sheet } from "../lib/readers/sheet.js";
import { draw, type Drawn, nameOf } from "../lib/test-draw.js";

const read = vi.hoisted(() => ({ sheet: null as unknown }));
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
}));
vi.mock("../lib/chat.js", () => ({
  useChat: () => ({ api: {}, features: { filesPath: "/files" } }),
}));
vi.mock("../lib/file-reader.js", async (real) => ({
  ...(await real<object>()),
  readFile: async () => ({ is: "sheets", sheets: [read.sheet] }),
}));
vi.stubGlobal("window", {
  addEventListener: () => undefined,
  matchMedia: () => ({ matches: false, addEventListener: () => undefined }),
});
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    disconnect() {}
  },
);
const { FileBox } = await import("./FileBox.js");

describe("a file in a message", () => {
  const box = async (columns: number, height: number) => {
    const cells = Array.from({ length: columns }, (_, i) => `c${i}`);
    read.sheet = {
      ...{ name: "A", rows: [cells, cells], widths: cells.map(() => 4) },
      ...{ merged: [], cut: false, titled: true },
    } satisfies Sheet;
    const name = `${columns}-${height}.csv`;
    const drawn = draw(
      FileBox,
      {
        message: { id: "m" } as ChatMessage,
        file: {
          ...{ id: name, ref: name, fileName: name, mimeType: "text/csv" },
          ...{ sizeBytes: 900, width: null, height: null },
        } satisfies Attachment,
        written: { bytes: new Blob(["x"]), onCode: () => undefined },
        seen: true,
        onDownload: () => undefined,
      },
      () => ({ scrollHeight: height, scrollTop: 0 }),
    );
    await vi.waitFor(() =>
      expect(drawn.now().map(nameOf)).toContain("FileStart"),
    );
    return drawn;
  };
  const says = (all: Drawn[]) =>
    all.find(
      ({ props }) => props.children === "There is more. Open the whole file",
    );

  it("says that there are more columns than it shows", async () => {
    const wide = (await box(30, 90)).now();
    expect(says(wide)?.props.tabIndex).toBeUndefined();
    expect(says(wide)).toBeDefined();
    expect(says((await box(24, 90)).now())).toBeUndefined();
  });

  it("has no stop for Tab at what is folded away", async () => {
    expect(says((await box(30, 900)).now())?.props.tabIndex).toBe(-1);
  });
});
