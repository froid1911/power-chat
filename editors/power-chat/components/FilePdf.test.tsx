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
