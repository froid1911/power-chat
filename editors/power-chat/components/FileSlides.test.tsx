/** What a slide looks like, drawn without a browser. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { SlideFill, SlideShape } from "../lib/readers/pptx.js";

vi.mock("../lib/use-room.js", () => ({
  useRoom: () => ({ width: 1024, height: 768 }),
  useNear: () => [{ current: null }, true],
}));
vi.mock("../lib/use-urls.js", () => ({
  useUrls: () => ({ "image1.png": "blob:picture" }),
}));
const { SlidesView } = await import("./FileSlides.js");

/** A slide with a table of one cell. */
const cellWith = (fill: SlideFill | null) => {
  const cell = {
    ...{ text: null, columns: 1, rows: 1, fill },
    lines: [null, null, null, null],
  };
  const shape = {
    ...{ x: 0, y: 0, w: 50, h: 20, turn: 0, flipX: false, flipY: false },
    ...{ outline: null, open: false, fill: null, line: null, label: null },
    ...{ text: null, inside: [], missing: null },
    table: { columns: [100], rows: [{ height: 10, cells: [cell] }] },
  } as unknown as SlideShape;
  const html = renderToStaticMarkup(
    <SlidesView
      shown={
        {
          ...{ is: "slides", height: 75, pictures: {} },
          slides: [{ background: null, font: null, shapes: [shape] }],
        } as unknown as Parameters<typeof SlidesView>[0]["shown"]
      }
      zoom={1}
      area={{ current: null }}
    />,
  );
  return /<td.*<\/td>/s.exec(html)?.[0];
};

it("shows the picture that fills a cell of a table", () => {
  const picture: SlideFill = {
    ...{ is: "picture", name: "image1.png", crop: [0, 0, 0, 0.5] },
    ...{ free: [0, 0, 0, 0], tile: null, tones: null, opacity: 1 },
  };
  const cell = cellWith(picture);
  expect(cell).toContain('href="blob:picture"');
  // The left half is cut off, whatever the size of the cell.
  expect(cell).toMatch(/<image[^>]* width="200" height="100" x="-100" y="0"/);
});

it("draws nothing more in a cell with a colour or without a fill", () => {
  expect(cellWith({ is: "colour", colour: "#fff" })).toMatch(
    /background:#fff[^>]*><\/td>$/,
  );
  expect(cellWith(null)).toMatch(/^<td[^>]*><\/td>$/);
});
