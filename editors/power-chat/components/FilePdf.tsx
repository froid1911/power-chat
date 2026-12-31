/** A PDF as its pages, one below the other. Only those near the screen are drawn. */
import {
  type CSSProperties,
  memo,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { canBeSeen } from "../lib/page-shape.js";
import {
  draw,
  linksOn,
  openPdf,
  type Pdf,
  type PdfLink,
  type Size,
  sizeOf,
} from "../lib/pdf.js";
import { plainError } from "../lib/plain-error.js";
import { useNear, useRoom } from "../lib/use-room.js";
import { FileLink } from "./FileMarkdown.js";
import { PageNumber } from "./PageNumber.js";

/** Pages keep to the size of paper, and a little more. */
const LARGEST = (96 / 72) * 1.2;
/** Around the pages, in pixels. */
const MARGIN = 10;
/** Phones refuse larger pictures, or run out of memory with several. */
const MOST_PIXELS = 9_000_000;
/** Each gets its place at once, also far from the screen. */
const MOST_PAGES = 20_000;
const TOO_MUCH =
  "There is too much in this PDF to show it here. Download it instead.";
/** How long a new size has to last before pages are drawn anew for it. */
const REST_MS = 220;
const NOT_DRAWN =
  "flex w-full max-w-[640px] items-center justify-center rounded-[2px] bg-white px-4 py-10 text-center text-[14px] text-[#555]";

export function PdfView({
  bytes,
  zoom,
  area,
  onFail,
}: {
  bytes: Blob;
  zoom: number;
  /** What the pages scroll in. */
  area: RefObject<HTMLElement | null>;
  onFail: (why: string) => void;
}) {
  const [pdf, setPdf] = useState<Pdf | null>(null);
  const [sizes, setSizes] = useState<Size[]>([]);
  const room = useRoom(area).width;
  const pages = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const opened = openPdf(bytes);
    let gone = false;
    void (async () => {
      const pdf = await opened.pdf;
      const { document } = pdf;
      if (document.numPages > MOST_PAGES) throw new Error(TOO_MUCH);
      const first = sizeOf(await document.getPage(1));
      if (gone) return;
      const all = Array.from({ length: document.numPages }, () => first);
      setPdf(pdf);
      setSizes(all);
      // Most have pages of one size. The others get their own after a moment.
      let changed = false;
      for (let at = 1; at < all.length; at++) {
        // One that can't be read says so in its own place.
        const size = await document
          .getPage(at + 1)
          .then(sizeOf)
          .catch(() => first);
        if (gone) return;
        if (size.width !== first.width || size.height !== first.height) {
          all[at] = size;
          changed = true;
        }
        if (changed && (at % 50 === 0 || at === all.length - 1))
          setSizes([...all]);
      }
    })().catch((e: Error) => {
      if (!gone) onFail(plainError(e, "show this file"));
    });
    return () => {
      gone = true;
      opened.close();
    };
  }, [bytes, onFail]);

  // While fingers zoom, the pages only get larger. Then they are drawn sharp.
  const [sharp, setSharp] = useState(zoom);
  useEffect(() => {
    const timer = setTimeout(() => setSharp(zoom), REST_MS);
    return () => clearTimeout(timer);
  }, [zoom]);

  const onTooMuch = useCallback(() => onFail(TOO_MUCH), [onFail]);
  const goTo = useCallback((page: number) => {
    pages.current?.children[page - 1]?.scrollIntoView({ block: "start" });
  }, []);

  return (
    <>
      <div
        ref={pages}
        className="flex w-fit min-w-full flex-col items-center gap-3"
        style={{ "--pc-pdf-zoom": zoom, padding: MARGIN } as CSSProperties}
      >
        {pdf &&
          room > 0 &&
          sizes.map((size, i) =>
            canBeSeen(size) ? (
              <Page
                key={i}
                pdf={pdf}
                number={i + 1}
                size={size}
                scale={Math.min(LARGEST, (room - 2 * MARGIN) / size.width)}
                zoom={sharp}
                area={area}
                onGo={goTo}
                onTooMuch={onTooMuch}
              />
            ) : (
              <p key={i} data-page={i + 1} className={NOT_DRAWN}>
                Page {i + 1} is too long or too wide to show it here.
              </p>
            ),
          )}
      </div>
      {pdf ? (
        sizes.length > 1 && (
          <PageNumber pages={pages} area={area} of={sizes.length} />
        )
      ) : (
        <div className="pc-shimmer absolute inset-0" />
      )}
    </>
  );
}

const Page = memo(function Page({
  pdf: { document, library },
  number,
  size,
  scale,
  zoom,
  area,
  onGo,
  onTooMuch,
}: {
  pdf: Pdf;
  number: number;
  size: Size;
  /** Pixels on the screen for a point of the page, before any zoom. */
  scale: number;
  zoom: number;
  area: RefObject<HTMLElement | null>;
  onGo: (page: number) => void;
  onTooMuch: () => void;
}) {
  const [ref, near] = useNear<HTMLElement>(area, number <= 2);
  const picture = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const [links, setLinks] = useState<PdfLink[]>([]);
  const [failed, setFailed] = useState(false);

  // The page as a picture, anew for each size.
  useEffect(() => {
    const { current: holder } = picture;
    if (!near || !holder) return;
    let gone = false;
    let stop: (() => void) | undefined;
    let canvas: HTMLCanvasElement | undefined;
    void (async () => {
      const page = await document.getPage(number);
      if (gone) return;
      const wanted = scale * zoom * Math.min(3, window.devicePixelRatio);
      const most = Math.sqrt(MOST_PIXELS / (size.width * size.height));
      const viewport = page.getViewport({ scale: Math.min(wanted, most) });
      canvas = window.document.createElement("canvas");
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const drawing = draw(page, { canvas, viewport }, onTooMuch);
      stop = () => drawing.cancel();
      await drawing.promise;
      if (gone) return free(canvas);
      const [before] = holder.children;
      holder.replaceChildren(canvas);
      free(before);
      setFailed(false);
    })().catch((e: Error) => {
      free(canvas);
      if (gone) return;
      console.error("[power-chat] A page of a PDF:", e);
      setFailed(true);
    });
    return () => {
      gone = true;
      stop?.();
    };
  }, [near, document, number, size, scale, zoom, onTooMuch]);

  // Its words, to select them, and its links. Both grow with the page.
  useEffect(() => {
    const [{ current: words }, { current: holder }] = [text, picture];
    if (!near || !words) return;
    let gone = false;
    let stop: (() => void) | undefined;
    void (async () => {
      const page = await document.getPage(number);
      if (gone) return;
      const layer = new library.TextLayer({
        textContentSource: page.streamTextContent(),
        container: words,
        viewport: page.getViewport({ scale }),
      });
      stop = () => layer.cancel();
      await layer.render();
      const found = await linksOn(document, page);
      if (!gone) setLinks(found);
    })().catch((e: Error) => {
      if (!gone) console.warn("[power-chat] The text of a PDF:", e);
    });
    return () => {
      gone = true;
      stop?.();
      words.replaceChildren();
      setLinks([]);
      // Far from the screen it is only as large as before.
      free(holder?.children[0]);
      holder?.replaceChildren();
    };
  }, [near, document, library, number, scale]);

  return (
    <section
      ref={ref}
      aria-label={`Page ${number}`}
      data-page={number}
      className="relative shrink-0 scroll-mt-2 overflow-hidden rounded-[2px] bg-white shadow-[0_1px_4px_rgba(0,0,0,0.35)]"
      style={
        {
          width: `calc(${size.width * scale}px * var(--pc-pdf-zoom))`,
          height: `calc(${size.height * scale}px * var(--pc-pdf-zoom))`,
          "--total-scale-factor": `calc(${scale} * var(--pc-pdf-zoom))`,
        } as CSSProperties
      }
    >
      <div
        ref={picture}
        aria-hidden="true"
        className="*:block *:h-full *:w-full absolute inset-0"
      />
      {failed && (
        <p className="absolute inset-0 flex items-center justify-center px-4 text-center text-[14px] text-[#555]">
          This page can't be shown here.
        </p>
      )}
      <div ref={text} className="pc-pdf-text" />
      {links.map(({ to, place }, i) => (
        <span key={i} className="pc-pdf-link absolute z-10" style={place}>
          {typeof to === "number" ? (
            <button
              type="button"
              aria-label={`To page ${to}`}
              onClick={() => onGo(to)}
            />
          ) : (
            <FileLink to={to}>
              <span className="sr-only">{to}</span>
            </FileLink>
          )}
        </span>
      ))}
    </section>
  );
});

/** Safari keeps the memory of a canvas for long, unless it has no size. */
function free(element: Element | undefined) {
  if (element instanceof HTMLCanvasElement) element.width = element.height = 0;
}
