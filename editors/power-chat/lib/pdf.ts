/**
 * Opens PDFs with pdf.js, which is loaded only here. Phones show no PDF in a
 * page, or only its first sheet. It loads nothing from elsewhere, and what a
 * PDF brings as code never runs: this build has no part that would run it.
 */
import type * as Pdfjs from "pdfjs-dist";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { loadPart, newAddress, notLoaded } from "./load-part.js";

/** Both stay the files they are: packed with the app, they would only grow. */
let library = new URL("pdfjs-dist/legacy/build/pdf.min.mjs", import.meta.url)
  .href;
let worker = new URL(
  "pdfjs-dist/legacy/build/pdf.worker.min.mjs",
  import.meta.url,
).href;

/** What pdf.js needs for some files, by the name it asks for. */
const EXTRAS: Record<string, string | undefined> = {
  // Pictures from scanners and cameras.
  "openjpeg.wasm": new URL("pdfjs-dist/wasm/openjpeg.wasm", import.meta.url)
    .href,
  "jbig2.wasm": new URL("pdfjs-dist/wasm/jbig2.wasm", import.meta.url).href,
  // Signs that no font of the computer has in the same places.
  "FoxitDingbats.pfb": new URL(
    "pdfjs-dist/standard_fonts/FoxitDingbats.pfb",
    import.meta.url,
  ).href,
  "FoxitSymbol.pfb": new URL(
    "pdfjs-dist/standard_fonts/FoxitSymbol.pfb",
    import.meta.url,
  ).href,
};

export class Extras {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const url = filename.endsWith(".bcmap")
      ? (await loadPart(() => import("./pdf-maps.js"))).MAPS[filename]
      : EXTRAS[filename];
    if (!url) throw new Error(`Power Chat has no ${filename}`);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${filename}: ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  }
}

/**
 * Larger pictures are left out: a few letters in a file can say that one has
 * billions of dots. A sheet of A3 from a good scanner has 70 million.
 */
const MOST_PIXELS = 100_000_000;

/** What a page may be made of. A page of text has some thousand steps, a large map a hundred times as many. */
const MOST_STEPS = 400_000;

/**
 * Draws a page as far as it is a sane one. 2 KB can hold a drawing of ten
 * drawings, each of ten more, and so on: pdf.js would collect a billion steps
 * and take the tab with it. It has no limit for that, so they are counted
 * where they come in. pdf.js goes on collecting even then: with `onTooMuch`,
 * the whole file has to be closed.
 */
export function draw(
  page: PDFPageProxy,
  options: Parameters<PDFPageProxy["render"]>[0],
  onTooMuch: () => void,
): ReturnType<PDFPageProxy["render"]> {
  type Takes = (steps: { length: number }, ...rest: unknown[]) => void;
  const inner = page as unknown as { _renderPageChunk?: Takes };
  const task = page.render(options);
  const own = (Object.getPrototypeOf(page) as typeof inner)._renderPageChunk;
  let count = 0;
  if (own)
    inner._renderPageChunk = (steps, ...rest) => {
      count += steps.length;
      if (count <= MOST_STEPS) own.call(page, steps, ...rest);
      else {
        task.cancel();
        onTooMuch();
      }
    };
  return task;
}

type Library = typeof Pdfjs;
export type Pdf = { document: PDFDocumentProxy; library: Library };
export type Size = { width: number; height: number };
/** A link on a page, in shares of its width and height. */
export type PdfLink = {
  place: Record<"left" | "top" | "width" | "height", string>;
  /** An address, or the number of a page in the same file. */
  to: string | number;
};

/** Opens one; the returned call closes it and lets everything go. */
export function openPdf(file: Blob): { pdf: Promise<Pdf>; close: () => void } {
  const gone = new AbortController();
  const open = async (): Promise<Pdf> => {
    const pdfjs = await loadPart<Library>(
      () => import(/* @vite-ignore */ library),
    );
    const data = new Uint8Array(await file.arrayBuffer());
    if (gone.signal.aborted) throw new Error("Closed");
    pdfjs.GlobalWorkerOptions.workerSrc = worker;
    const task = pdfjs.getDocument({
      data,
      BinaryDataFactory: Extras,
      useWorkerFetch: false,
      useSystemFonts: true,
      disableWorkerRendering: true,
      enableXfa: false,
      maxImageSize: MOST_PIXELS,
      verbosity: 0,
    });
    gone.signal.addEventListener("abort", () => void task.destroy());
    return { document: await task.promise, library: pdfjs };
  };
  const pdf = open().catch((error: Error) => {
    if (error.name === "PasswordException")
      throw new Error("This PDF has a password. Download it to open it.");
    if (/^(InvalidPDF|Format|MissingPDF)/.test(error.name))
      throw new Error("This file is damaged or incomplete.");
    // The second half of it, which the first one loads.
    if (/fake worker|import/i.test(error.message)) {
      // The first half remembers that for good. A new copy of it doesn't.
      library = newAddress(library);
      worker = newAddress(worker);
      throw notLoaded(error);
    }
    throw error;
  });
  return { pdf, close: () => gone.abort() };
}

export const sizeOf = (page: PDFPageProxy): Size => {
  const { width, height } = page.getViewport({ scale: 1 });
  return { width, height };
};

/** The page that a link in the file means, from 1; null for one that isn't there. */
async function pageOf(
  document: PDFDocumentProxy,
  to: unknown,
): Promise<number | null> {
  const place: unknown =
    typeof to === "string" ? await document.getDestination(to) : to;
  if (!Array.isArray(place)) return null;
  const page: unknown = place[0];
  const at =
    typeof page === "number"
      ? page
      : page && typeof page === "object"
        ? await document.getPageIndex(page as { num: number; gen: number })
        : -1;
  return at >= 0 && at < document.numPages ? at + 1 : null;
}

const MOST_LINKS = 500;

export async function linksOn(
  document: PDFDocumentProxy,
  page: PDFPageProxy,
): Promise<PdfLink[]> {
  const { safeLink } = await loadPart(() => import("./file-worker.js"));
  const viewport = page.getViewport({ scale: 1 });
  const found = (await page.getAnnotations()) as {
    subtype?: string;
    url?: string;
    dest?: unknown;
    rect: number[];
  }[];
  const links = found
    .filter(({ subtype, url, dest }) => subtype === "Link" && (url || dest))
    .slice(0, MOST_LINKS)
    .map(async ({ url, dest, rect }): Promise<PdfLink | null> => {
      const to = url
        ? safeLink(url)
        : await pageOf(document, dest).catch(() => null);
      if (to === null) return null;
      const [left, bottom, right, top] = rect;
      const at = (x: number, y: number) =>
        viewport.convertToViewportPoint(x, y) as [number, number];
      const [x1, y1] = at(left, bottom);
      const [x2, y2] = at(right, top);
      const share = (length: number, of: number) => `${(length / of) * 100}%`;
      return {
        to,
        place: {
          left: share(Math.min(x1, x2), viewport.width),
          top: share(Math.min(y1, y2), viewport.height),
          width: share(Math.abs(x2 - x1), viewport.width),
          height: share(Math.abs(y2 - y1), viewport.height),
        },
      };
    });
  return (await Promise.all(links)).filter((link) => link !== null);
}
