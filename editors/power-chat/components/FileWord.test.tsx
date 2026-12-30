/** What a Word file looks like, drawn without a browser. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { DocxLayout } from "../lib/readers/docx.js";

vi.mock("../lib/use-urls.js", () => ({ useUrls: () => ({}) }));
const { WordView } = await import("./FileWord.js");

const tableOf = (rtl: boolean) => {
  const borders = { top: "none", right: "none", bottom: "none", left: "none" };
  const cell = {
    ...{ blocks: [], colSpan: 1, rowSpan: 1, background: null },
    ...{ borders, verticalAlign: "top" },
  };
  const shown = {
    ...{ is: "word", header: [], footer: [], notes: [], pictures: {} },
    ...{ baseSizePt: 11, font: null, cut: false },
    page: {
      ...{ widthPt: 600, heightPt: 800, marginTopPt: 0 },
      ...{ marginRightPt: 0, marginBottomPt: 0, marginLeftPt: 0 },
    },
    pages: [
      { blocks: [{ kind: "TABLE", rtl, columns: [100], rows: [[cell]] }] },
    ],
  } as unknown as DocxLayout;
  return renderToStaticMarkup(<WordView shown={shown} />);
};

it("draws the columns from the right, and what is in them as it says itself", () => {
  expect(tableOf(true)).toMatch(/<div dir="rtl"[^>]*><table>.*<td dir="ltr"/);
  expect(tableOf(false)).not.toContain("dir=");
});

it("lets a sheet grow with its text: a limit of its width would limit its height", () => {
  const [sheet] = /<section[^>]*>/.exec(tableOf(false)) ?? [];
  expect(sheet).toContain("aspect-ratio:600 / 800");
  expect(sheet).toContain("width:min(100%, 800px)");
  expect(sheet).not.toContain("max-width");
});
