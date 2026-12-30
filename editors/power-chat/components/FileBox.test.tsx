/** A file in a message: what it says about the rest of itself, and how it unfolds. */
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
const heard = new Map<string, (event: { key: string }) => void>();
/** Another tab reads this one as the app starts here. */
const PAGES = "power-chat:pages";
const stored = new Map([[PAGES, '{"drawing":["4-77.csv"],"died":[]}']]);
vi.stubGlobal("window", {
  addEventListener: (type: string, listener: () => void) =>
    void heard.set(type, listener),
  localStorage: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  },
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
const { FileStart, goesOn } = await import("./FileStart.js");

describe("a file in a message", () => {
  const box = async (
    columns: number,
    height: number,
    first?: (drawn: ReturnType<typeof draw>) => void,
  ) => {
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
    first?.(drawn);
    await vi.waitFor(() =>
      expect(drawn.now().map(nameOf)).toContain("FileStart"),
    );
    return drawn;
  };
  const says = (all: Drawn[]) =>
    all.find(
      ({ props }) => props.children === "There is more. Open the whole file",
    );

  type Controls = {
    said: string | null;
    controls: {
      label: string;
      on?: boolean;
      aria?: object;
      onSelect: () => void;
    }[];
  };
  const controlsOf = (drawn: Awaited<ReturnType<typeof box>>) =>
    drawn.find((each) => nameOf(each) === "FileControls")!
      .props as unknown as Controls;
  const control = (drawn: Awaited<ReturnType<typeof box>>, label: string) =>
    controlsOf(drawn).controls.find((each) => each.label === label);

  it("keeps showing what is in it, however many others came since", async () => {
    const first = await box(4, 100);
    await Promise.all(Array.from({ length: 60 }, (_, i) => box(4, 1000 + i)));
    first.change({ note: "Downloading" });
    expect(first.now().map(nameOf)).toContain("FileStart");
  });

  it("shows by itself what another tab was only busy with", async () => {
    await box(4, 77, (drawn) => {
      const waits = () =>
        drawn.find(({ props }) => props.children === "Show it again");
      expect(waits()).toBeDefined();
      stored.delete(PAGES);
      heard.get("storage")!({ key: PAGES });
      expect(waits()).toBeUndefined();
    });
  });

  it("says in one way only which view a click leads to", async () => {
    const drawn = await box(4, 101);
    // One that isn't in the message's own text switches by itself.
    drawn.change({ written: undefined, message: { id: "m", pending: true } });
    control(drawn, "Show it as it is written")!.onSelect();
    const back = control(drawn, "Show it as it is meant");
    expect(back?.on).toBe(true);
    expect(back?.aria).toBeUndefined();
  });

  it("says the same words again for their full time", async () => {
    const drawn = await box(4, 102);
    vi.useFakeTimers();
    try {
      const copy = async () => {
        control(drawn, "Copy the text")!.onSelect();
        await vi.advanceTimersByTimeAsync(0);
      };
      await copy();
      expect(controlsOf(drawn).said).toBe("Copying didn't work");
      await vi.advanceTimersByTimeAsync(2000);
      await copy();
      await vi.advanceTimersByTimeAsync(2000);
      expect(controlsOf(drawn).said).toBe("Copying didn't work");
      await vi.advanceTimersByTimeAsync(600);
      expect(controlsOf(drawn).said).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says that there are more columns than it shows", async () => {
    const wide = (await box(30, 90)).now();
    expect(says(wide)?.props.tabIndex).toBeUndefined();
    expect(says(wide)).toBeDefined();
    expect(says((await box(24, 90)).now())).toBeUndefined();
  });

  it("says that there are more rows only where it doesn't show them all", () => {
    for (const count of [200, 201, 202]) {
      const rows = Array.from({ length: count }, (_, i) => [`r${i}`]);
      const sheet: Sheet = {
        ...{ name: "A", rows, widths: [4] },
        ...{ merged: [], cut: false, titled: true },
      };
      const shown = { is: "sheets" as const, sheets: [sheet] as [Sheet] };
      const [table] = draw(FileStart, { shown, open: true }).now();
      const drawn = draw(table.type, table.props).now();
      const isAll = drawn.filter(({ type }) => type === "tr").length === count;
      expect(goesOn(shown), `${count} rows`).toBe(!isAll);
    }
  });

  it("has no stop for Tab at what is folded away", async () => {
    expect(says((await box(30, 900)).now())?.props.tabIndex).toBe(-1);
  });

  it("unfolds for a link in it to a place that is folded away", async () => {
    const folded = await box(4, 900);
    const inside = () =>
      folded.find((each) => nameOf(each) === "FileStart")!.props as {
        open: boolean;
        onUnfold?: () => void;
      };
    expect(inside().open).toBe(false);
    inside().onUnfold!();
    expect(inside()).toMatchObject({ open: true, onUnfold: undefined });
  });

  it("unfolds for Tab, though the browser scrolled there already", async () => {
    const folded = await box(4, 900);
    const inside = () =>
      folded.find(({ props }) => "data-file-inside" in props)!.props;
    let isByKeyboard = false;
    const at = (bottom: number) => ({
      matches: () => isByKeyboard,
      getBoundingClientRect: () => ({ bottom }),
      scrollIntoView: vi.fn(),
    });
    const focus = inside().onFocus as (e: object) => void;
    const [el, link] = [{ ...at(300), scrollTop: 0 }, at(290)];
    focus({ currentTarget: el, target: link });
    expect(inside()["data-folded"]).toBe(true);
    el.scrollTop = 181;
    // Pressed with the mouse, the link stays under it.
    focus({ currentTarget: el, target: link });
    expect(inside()["data-folded"]).toBe(true);
    expect(el.scrollTop).toBe(181);
    isByKeyboard = true;
    focus({ currentTarget: el, target: link });
    expect(inside()["data-folded"]).toBeUndefined();
    expect(el.scrollTop).toBe(0);
    expect(link.scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
  });
});
