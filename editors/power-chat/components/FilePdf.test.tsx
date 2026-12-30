/** The pages of a PDF, where one can't be read or a drawing doesn't end. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Pdf } from "../lib/pdf.js";
import { draw, nameOf } from "../lib/test-draw.js";

const lib = vi.hoisted(() => ({
  openPdf: vi.fn(),
  draw: vi.fn<
    (
      page: unknown,
      options: { canvas: Canvas },
    ) => { promise: Promise<void>; cancel: () => void }
  >(),
}));
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("../lib/test-draw.js")).hooks,
  memo: (component: unknown) => component,
}));
vi.mock("../lib/pdf.js", () => ({
  ...lib,
  linksOn: () => Promise.resolve([]),
  sizeOf: (page: { size: unknown }) => page.size,
}));
vi.mock("../lib/use-room.js", () => ({
  useRoom: () => ({ width: 620, height: 800 }),
  useNear: () => [{ current: null }, true],
}));
class Canvas {
  width = 300;
  height = 150;
}

const { PdfView } = await import("./FilePdf.js");

const SHEET = { width: 600, height: 800 };
const WIDE = { width: 800, height: 600 };
const pageOf = (size: object) => ({
  size,
  getViewport: () => size,
  streamTextContent: () => null,
});
const settled = () => new Promise((done) => setTimeout(done, 0));

let made: Canvas[];
beforeEach(() => {
  made = [];
  vi.stubGlobal("HTMLCanvasElement", Canvas);
  vi.stubGlobal("window", {
    devicePixelRatio: 1,
    document: {
      createElement: () => {
        made.push(new Canvas());
        return made.at(-1);
      },
    },
  });
  vi.spyOn(console, "error").mockReturnValue();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("shows the others where one page can't be read", async () => {
  const pages = [SHEET, null, WIDE, null];
  const document = {
    numPages: pages.length,
    getPage: (number: number) => {
      const size = pages[number - 1];
      return size
        ? Promise.resolve(pageOf(size))
        : Promise.reject(new Error("Page dictionary kids"));
    },
  };
  lib.openPdf.mockReturnValue({
    pdf: Promise.resolve({ document, library: {} }),
    close: () => undefined,
  });
  const onFail = vi.fn();
  const view = draw(PdfView, {
    ...{ bytes: new Blob(), zoom: 1, area: { current: null }, onFail },
  });
  await settled();
  const shown = view.now().filter((each) => nameOf(each) === "Page");
  expect(shown.map(({ props }) => props.size)).toEqual([
    ...[SHEET, SHEET, WIDE, SHEET],
  ]);
  expect(onFail).not.toHaveBeenCalled();
});

it("makes no place for each page of a file that says it has a million", async () => {
  const document = {
    numPages: 1_000_000,
    getPage: () => Promise.resolve(pageOf(SHEET)),
  };
  const close = vi.fn();
  lib.openPdf.mockReturnValue({
    pdf: Promise.resolve({ document, library: {} }),
    close,
  });
  const onFail = vi.fn();
  const view = draw(PdfView, {
    ...{ bytes: new Blob(), zoom: 1, area: { current: null }, onFail },
  });
  await settled();
  const isPage = view.shown().some((each) => nameOf(each) === "Page");
  view.end();
  expect(isPage).toBe(false);
  expect(onFail).toHaveBeenCalledWith(expect.stringContaining("too much"));
  expect(close).toHaveBeenCalledOnce();
});

/** One page near the screen, and how its drawing ends. */
async function page(drawing: () => Promise<void>, cancel = () => {}) {
  lib.draw.mockImplementation(() => ({ promise: drawing(), cancel }));
  const library = {
    TextLayer: class {
      render = () => Promise.resolve();
      cancel = () => undefined;
    },
  };
  const document = { getPage: () => Promise.resolve(pageOf(SHEET)) };
  lib.openPdf.mockReturnValue({
    pdf: Promise.resolve({
      document: { ...document, numPages: 1 },
      library,
    } as unknown as Pdf),
    close: () => undefined,
  });
  const view = draw(PdfView, {
    ...{ bytes: new Blob(), zoom: 1, area: { current: null } },
    onFail: () => undefined,
  });
  await settled();
  const { type, props } = view.find((each) => nameOf(each) === "Page")!;
  const one = draw(type, props, () => {
    const holder = {
      children: [] as unknown[],
      replaceChildren: (...all: unknown[]) => (holder.children = all),
    };
    return holder;
  });
  await settled();
  return one;
}
const sizes = () => made.map(({ width, height }) => [width, height]);

it("keeps the picture of a page that is drawn", async () => {
  await page(() => Promise.resolve());
  expect(sizes()).toEqual([[600, 800]]);
});

it("lets go of a picture whose drawing fails", async () => {
  const one = await page(() => Promise.reject(new Error("Bad font")));
  expect(sizes()).toEqual([[0, 0]]);
  expect(one.find(({ type }) => type === "p")).toBeDefined();
});

it("lets go of a picture whose drawing is cancelled", async () => {
  let stop: (e: Error) => void = () => undefined;
  const drawing = new Promise<void>((_, no) => (stop = no));
  const one = await page(
    () => drawing,
    () => stop(new Error("Cancelled")),
  );
  expect(sizes()).toEqual([[600, 800]]);
  one.end();
  await settled();
  expect(sizes()).toEqual([[0, 0]]);
});
