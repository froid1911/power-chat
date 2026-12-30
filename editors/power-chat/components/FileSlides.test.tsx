/** What a slide looks like, drawn without a browser. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import {
  readPptx,
  type SlideFill,
  type SlideShape,
} from "../lib/readers/pptx.js";
import { makePptx } from "../lib/readers/samples.js";
import { openZip } from "../lib/readers/zip.js";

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
    table: {
      fill: null,
      columns: [100],
      rows: [{ height: 10, cells: [cell] }],
    },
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

it("paints a table behind its cells", async () => {
  const slide =
    '<p:graphicFrame><p:nvGraphicFramePr/><p:xfrm><a:off x="0" y="0"/><a:ext cx="6000000" cy="2000000"/></p:xfrm><a:graphic><a:graphicData uri="table"><a:tbl><a:tblPr><a:solidFill><a:srgbClr val="4F81BD"/></a:solidFill></a:tblPr><a:tblGrid><a:gridCol w="1"/></a:tblGrid><a:tr h="1"><a:tc><a:tcPr/></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>';
  const shown = await readPptx(openZip(makePptx({ slides: [slide] })));
  const page = renderToStaticMarkup(
    <SlidesView shown={shown} zoom={1} area={{ current: null }} />,
  );
  expect(page).toMatch(/<table [^>]*style="background:#4f81bd"/);
});

/** A shape of 50 by 10, as it is drawn. */
const drawnWith = async (look: string) => {
  const slide = `<p:sp><p:nvSpPr/><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="5000000" cy="1000000"/></a:xfrm>${look}</p:spPr></p:sp>`;
  const shown = await readPptx(openZip(makePptx({ slides: [slide] })));
  const page = renderToStaticMarkup(
    <SlidesView shown={shown} zoom={1} area={{ current: null }} />,
  );
  return /<svg.*<\/svg>/s.exec(page)?.[0] ?? "";
};
const RED = '<a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>';
const LINE = `<a:ln w="100000">${RED}</a:ln>`;

it("fills a drawn shape whose outline is there a second time", async () => {
  const path = (more: string) =>
    `<a:path w="50" h="10" ${more}><a:moveTo><a:pt x="0" y="0"/></a:moveTo><a:lnTo><a:pt x="50" y="0"/></a:lnTo><a:lnTo><a:pt x="50" y="10"/></a:lnTo><a:close/></a:path>`;
  const twice = `<a:custGeom><a:pathLst>${path("")}${path('fill="none"')}</a:pathLst></a:custGeom>`;
  const once = "M0 0L50 0L50 10Z";
  const plain = await drawnWith(twice + RED + LINE);
  expect(plain).toContain(
    `<path d="${once}" fill-rule="evenodd" fill="#ff0000"></path>`,
  );
  expect(plain).toMatch(
    new RegExp(`<path d="${once + once}"[^>]* fill="none" stroke="#ff0000"`),
  );
  // Its colours run over the whole shape, not over each of its paths.
  const stops = [0, 100_000].map(
    (at) => `<a:gs pos="${at}"><a:srgbClr val="FF0000"/></a:gs>`,
  );
  const shaded = await drawnWith(
    `${twice}<a:gradFill><a:gsLst>${stops.join("")}</a:gsLst><a:lin ang="0"/></a:gradFill>`,
  );
  expect(shaded).toMatch(
    /<linearGradient[^>]* gradientUnits="userSpaceOnUse" gradientTransform="scale\(50 10\)"/,
  );
});

it("shades the folded corner of a sheet that is filled", async () => {
  const sheet = '<a:prstGeom prst="foldedCorner"/>';
  const fold = /<path d="[^"]*" fill="#000" fill-opacity="0.2"/;
  expect(await drawnWith(sheet + RED)).toMatch(fold);
  expect(await drawnWith(`${sheet}<a:noFill/>${LINE}`)).not.toMatch(fold);
});

it("leaves no seam between the parts of a shape, unless one can see through it", async () => {
  const part = (from: number) =>
    `<a:path w="50" h="10"><a:moveTo><a:pt x="${from}" y="0"/></a:moveTo><a:lnTo><a:pt x="${from + 25}" y="0"/></a:lnTo><a:lnTo><a:pt x="${from + 25}" y="10"/></a:lnTo><a:close/></a:path>`;
  const shape = `<a:custGeom><a:pathLst>${part(0)}${part(25)}</a:pathLst></a:custGeom>`;
  const [left, right] = ["M0 0L25 0L25 10Z", "M25 0L50 0L50 10Z"];
  const filled = (svg: string) =>
    [...svg.matchAll(/<path d="([^"]*)" fill-rule="evenodd" fill="[^n]/g)].map(
      ([, path]) => path,
    );
  expect(filled(await drawnWith(shape + RED))).toEqual([
    left + right,
    left,
    right,
  ]);
  const half = RED.replace("/>", '><a:alpha val="50000"/></a:srgbClr>');
  expect(filled(await drawnWith(shape + half))).toEqual([left, right]);
});
