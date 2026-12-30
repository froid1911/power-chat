import { readFileSync } from "node:fs";
import type { PDFPageProxy } from "pdfjs-dist";
import { afterEach, expect, it, vi } from "vitest";
import { MAPS } from "./pdf-maps.js";
import { draw, Extras } from "./pdf.js";

afterEach(() => vi.unstubAllGlobals());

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

/** A PDF that says `code` in a font of each of these maps, without the font. */
function asianPdf(maps: string[], collection: string, code: string) {
  const fonts = maps.map(
    (map, at) =>
      `<</Type/Font/Subtype/Type0/BaseFont/F${at}/Encoding/${map}/DescendantFonts[<</Type/Font/Subtype/CIDFontType0/BaseFont/F${at}/CIDSystemInfo<</Registry(Adobe)/Ordering(${collection})/Supplement 2>>/FontDescriptor<</Type/FontDescriptor/FontName/F${at}/Flags 4/FontBBox[0 -200 1000 900]/ItalicAngle 0/Ascent 880/Descent -120/CapHeight 700/StemV 80>>>>]>>`,
  );
  const text = maps
    .map((_, at) => `BT /F${at} 12 Tf 20 ${20 + at * 20} Td <${code}> Tj ET`)
    .join("\n");
  const parts = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    `<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 900]/Contents 4 0 R/Resources<</Font<<${fonts.map((font, at) => `/F${at} ${font}`).join("")}>>>>>>`,
    `<</Length ${text.length}>>stream\n${text}\nendstream`,
  ];
  let file = "%PDF-1.7\n";
  const places = parts.map((part, at) => {
    const place = file.length;
    file += `${at + 1} 0 obj${part}endobj\n`;
    return `${String(place).padStart(10, "0")} 00000 n \n`;
  });
  return new TextEncoder().encode(
    `${file}xref\n0 5\n0000000000 65535 f \n${places.join("")}trailer<</Size 5/Root 1 0 R>>\nstartxref\n${file.length}\n%%EOF`,
  );
}

it("reads Chinese, Japanese and Korean PDFs, whose signs need a map", async () => {
  // As the app has them: files beside it.
  vi.stubGlobal("fetch", async (url: URL) => {
    const [, path] = url.href.split("/pdfjs-dist/");
    return new Response(readFileSync(`node_modules/pdfjs-dist/${path}`));
  });
  const library = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const missed: string[] = [];
  class Asked extends Extras {
    override fetch(of: { filename: string }) {
      return super.fetch(of).catch((error: unknown) => {
        missed.push(of.filename);
        throw error;
      });
    }
  }
  const said = async (maps: string[], collection: string, code: string) => {
    const task = library.getDocument({
      data: asianPdf(maps, collection, code),
      ...{ BinaryDataFactory: Asked, useWorkerFetch: false, verbosity: 0 },
    });
    const page = await (await task.promise).getPage(1);
    const { items } = await page.getTextContent();
    await task.destroy();
    return items.map((item) => ("str" in item ? item.str : "")).join("");
  };
  expect(await said(["UniJIS-UTF16-H"], "Japan1", "65E5672C")).toBe("日本");
  expect(await said(["90ms-RKSJ-H"], "Japan1", "93FA967B")).toBe("日本");
  expect(await said(["GBK-EUC-H"], "GB1", "D6D0")).toBe("中");
  expect(await said(["ETen-B5-H"], "CNS1", "A4A4")).toBe("中");
  expect(await said(["KSCms-UHC-H"], "Korea1", "C7D1")).toBe("한");
  expect(await said(["UniJIS2004-UTF16-H"], "Japan1", "65E5672C")).toBe("日本");
  // It has every one that pdf.js knows, and each has what it builds on.
  const names = Object.keys(MAPS).map((name) => name.replace(".bcmap", ""));
  const worker = readFileSync(
    "node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
    "utf8",
  );
  const [, known] = /BUILT_IN_CMAPS = new Set\(\[([^\]]*)\]/.exec(worker)!;
  expect(names.toSorted()).toEqual(
    [...known.matchAll(/"([^"]+)"/g)].map(([, name]) => name).toSorted(),
  );
  await said(
    names.filter((name) => !name.startsWith("Adobe-")),
    "Japan1",
    "3042",
  );
  expect(missed).toEqual([]);
});

it("asks for both halves of pdf.js anew after the second one didn't load", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const asked: { library: string; worker: string }[] = [];
  vi.stubGlobal("askPdf", (library: string, worker: string) => {
    asked.push({ library, worker });
    const isFirst = asked.length === 1;
    const why = 'Setting up fake worker failed: "Failed to fetch".';
    return {
      promise: isFirst ? Promise.reject(new Error(why)) : Promise.resolve("it"),
    };
  });
  const LIBRARY = `data:text/javascript,${encodeURIComponent(
    `export const GlobalWorkerOptions = {};
export const getDocument = () =>
  askPdf(import.meta.url, GlobalWorkerOptions.workerSrc);`,
  )}//`;
  vi.stubGlobal(
    "URL",
    class extends URL {
      constructor(at: string | URL, base?: string | URL) {
        super(/^pdfjs.*pdf\.min\.mjs$/.test(String(at)) ? LIBRARY : at, base);
      }
    },
  );
  vi.resetModules();
  const { openPdf } = await import("./pdf.js");
  const { NOT_LOADED } = await import("./load-part.js");
  await expect(openPdf(new Blob(["a"])).pdf).rejects.toThrow(NOT_LOADED);
  expect((await openPdf(new Blob(["a"])).pdf).document).toBe("it");
  const [first, second] = asked;
  expect(first.library).not.toContain("again=");
  expect(first.worker).not.toContain("again=");
  expect(second.library).toMatch(/\?again=\d+$/);
  expect(second.worker).toMatch(/pdf\.worker\.min\.mjs\?again=\d+$/);
});
