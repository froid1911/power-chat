/** The large view of a table. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Sheet } from "../lib/readers/sheet.js";
import { draw, type Drawn, nameOf } from "../lib/test-draw.js";

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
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
vi.stubGlobal("requestAnimationFrame", (call: () => void) => {
  call();
  return 0;
});
vi.stubGlobal("cancelAnimationFrame", () => undefined);

const { SheetsView } = await import("./FileTable.js");

const sheetOf = (rows: Sheet["rows"], more: Partial<Sheet> = {}): Sheet => ({
  name: "A",
  rows,
  // 26 + 8 letters of 8.2 are 92 pixels.
  widths: Array.from({ length: 20 }, () => 8),
  merged: [],
  cut: false,
  titled: false,
  ...more,
});
const WIDE = 92;
const row = (cells: Record<number, string>) =>
  Array.from({ length: 20 }, (_, i) => cells[i] ?? "");

const scroller = Object.assign(new EventTarget(), {
  scrollTop: 0,
  scrollLeft: 0,
  clientWidth: 390,
  clientHeight: 600,
  getBoundingClientRect: () => ({ left: 0, top: 0 }),
});
beforeEach(() => void Object.assign(scroller, { scrollLeft: 0, scrollTop: 0 }));

/** The grid of a sheet, and what is drawn after it was scrolled. */
function gridOf(sheet: Sheet) {
  const view = draw(SheetsView, {
    shown: { is: "sheets", sheets: [sheet] },
    size: 1,
  });
  const { type, props } = view.find((each) => nameOf(each) === "GridView")!;
  const grid = draw(type, props, () => scroller);
  return {
    ...grid,
    scrollTo: (left: number) => {
      scroller.scrollLeft = left;
      scroller.dispatchEvent(new Event("scroll"));
    },
    texts: () =>
      grid
        .now()
        .filter(({ props }) => props.role === "gridcell")
        .map(({ props }) => props.children)
        .filter(Boolean),
  };
}

describe("a grid that is scrolled to the right", () => {
  it("still shows a merged cell that began further left", () => {
    const grid = gridOf(
      sheetOf([row({ 0: "A long title" }), row({ 0: "1", 10: "2" })], {
        merged: [[0, 0, 1, 20]],
      }),
    );
    grid.scrollTo(9 * WIDE);
    expect(grid.texts()).toContain("A long title");
  });

  it("still shows a merged cell that began further left and above", () => {
    const rows = Array.from({ length: 100 }, () => row({}));
    rows[0] = row({ 0: "A block" });
    const grid = gridOf(sheetOf(rows, { merged: [[0, 0, 100, 20]] }));
    scroller.scrollTop = 1200;
    grid.scrollTo(9 * WIDE);
    expect(grid.texts()).toContain("A block");
  });

  it("still shows a text that runs on over the empty cells beside it", () => {
    const long = "A text ".repeat(30);
    const grid = gridOf(
      sheetOf([row({ 0: long }), row({ 0: "no", 1: "end" })]),
    );
    grid.scrollTo(9 * WIDE);
    expect(grid.texts()).toContain(long);
  });

  /** On the first row's cell that begins in `column`, or on an empty one. */
  const press = (
    grid: ReturnType<typeof gridOf>,
    clientX: number,
    { column, clientY = 27 + 10 }: { column?: number; clientY?: number } = {},
  ) => {
    const target = {
      closest: (what: string) =>
        what === "[data-row]"
          ? { dataset: { row: "0" } }
          : column === undefined
            ? null
            : { dataset: { column } },
    };
    const { onClick } = grid.find(({ props }) => props.role === "grid")!
      .props as { onClick: (e: object) => void };
    onClick({ target, clientX, clientY });
  };
  const chosen = (all: Drawn[]) =>
    all.find(({ props }) => props["aria-selected"] === true)?.props[
      "data-column"
    ];

  it("chooses nothing with a press on a row's number, and stays in its place", () => {
    const grid = gridOf(sheetOf([row({ 0: "a", 8: "b" })]));
    grid.scrollTo(9 * WIDE);
    press(grid, 10);
    expect(chosen(grid.now())).toBeUndefined();
    expect(scroller.scrollLeft).toBe(9 * WIDE);
  });

  it("chooses the empty cell that is pressed", () => {
    const grid = gridOf(sheetOf([row({ 0: "a" })]));
    grid.scrollTo(9 * WIDE);
    // The numbers of its rows take 26 pixels.
    press(grid, 26 + 10);
    expect(chosen(grid.now())).toBe(9);
  });

  it("stays in its place when a merged cell or a long text is pressed that began further left", () => {
    const long = "A text ".repeat(30);
    const sheets = [
      sheetOf([row({ 0: "A long title" })], { merged: [[0, 0, 1, 20]] }),
      sheetOf([row({ 0: long })]),
    ];
    for (const sheet of sheets) {
      const grid = gridOf(sheet);
      grid.scrollTo(9 * WIDE);
      press(grid, 26 + 10, { column: 0 });
      expect(chosen(grid.now())).toBe(0);
      expect(scroller.scrollLeft).toBe(9 * WIDE);
    }
  });

  it("stays in its place when a merged cell is pressed that began further up", () => {
    const rows = Array.from({ length: 100 }, () => row({}));
    rows[0] = row({ 0: "A block" });
    const grid = gridOf(sheetOf(rows, { merged: [[0, 0, 100, 20]] }));
    scroller.scrollTop = 1200;
    grid.scrollTo(9 * WIDE);
    // A hundred rows have wider numbers.
    press(grid, 42 + 10, { column: 0, clientY: 300 });
    expect(chosen(grid.now())).toBe(0);
    expect(scroller.scrollTop).toBe(1200);
    expect(scroller.scrollLeft).toBe(9 * WIDE);
  });

  it("still brings a cell into sight that is half behind the edge", () => {
    const grid = gridOf(sheetOf([row({ 8: "b" })]));
    grid.scrollTo(8 * WIDE + 40);
    press(grid, 26 + 10, { column: 8 });
    grid.now();
    expect(scroller.scrollLeft).toBe(8 * WIDE);
  });
});
