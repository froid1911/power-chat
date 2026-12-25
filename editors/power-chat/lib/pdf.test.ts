import { readFileSync } from "node:fs";
import type { PDFPageProxy } from "pdfjs-dist";
import { expect, it, vi } from "vitest";
import { draw } from "./pdf.js";

type Steps = { length: number };

/** As much of a page of pdf.js as `draw` knows. */
class Page {
  taken = 0;
  cancel = vi.fn();
  render() {
    return { cancel: this.cancel, promise: Promise.resolve() };
  }
  _renderPageChunk({ length }: Steps) {
    this.taken += length;
  }
}
const drawn = () => {
  const page = new Page();
  const onTooMuch = vi.fn();
  draw(
    page as unknown as PDFPageProxy,
    {} as Parameters<PDFPageProxy["render"]>[0],
    onTooMuch,
  );
  return { page, onTooMuch };
};

it("draws a page, however its steps come in", () => {
  const { page, onTooMuch } = drawn();
  for (let i = 0; i < 100; i++) page._renderPageChunk({ length: 1000 });
  expect(page.taken).toBe(100_000);
  expect(page.cancel).not.toHaveBeenCalled();
  expect(onTooMuch).not.toHaveBeenCalled();
});

it("gives up one that has no end, and keeps nothing more of it", () => {
  const { page, onTooMuch } = drawn();
  for (let i = 0; i < 1000; i++) page._renderPageChunk({ length: 1000 });
  expect(page.taken).toBe(400_000);
  expect(page.cancel).toHaveBeenCalled();
  expect(onTooMuch).toHaveBeenCalled();
});

it("finds the place in pdf.js where the steps come in", () => {
  // It isn't a part of its API: a new version may have another name for it.
  const library = readFileSync(
    "node_modules/pdfjs-dist/legacy/build/pdf.min.mjs",
    "utf8",
  );
  expect(library.match(/\b_renderPageChunk\b/g)?.length).toBeGreaterThan(1);
});
