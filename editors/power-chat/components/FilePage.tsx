/**
 * A saved web page, as it looks and without what it does. What acts is taken
 * out of it; a policy lets it load nothing, also not from its styles; and its
 * frame runs no scripts and is no part of the app.
 */
import {
  type CSSProperties,
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import { useClock24h } from "../lib/clock.js";
import { pageOnClock } from "../lib/own-clock.js";
import { Hopeless } from "../lib/file-reader.js";
import { isSlowToRead } from "../lib/heavy-page.js";
import { fitEdges } from "../lib/page-edges.js";
import {
  findPlaces,
  heightIn,
  sayHeight,
  withoutWindow,
} from "../lib/page-height.js";
import { isDark, themeFor } from "../lib/page-theme.js";
import { askMenu, menuIn } from "../lib/page-menu.js";
import { readyGroups, readyTables } from "../lib/page-parts.js";
import { pointedIn, sayPointed } from "../lib/page-pointed.js";
import { type Wants, wantsOf } from "../lib/page-wants.js";
import { loadPart } from "../lib/load-part.js";
import type { Shown } from "../lib/readers/read.js";

const POLICY =
  "default-src 'none'; img-src data:; media-src data:; font-src data:; style-src 'unsafe-inline'";

/** What acts, or loads something before the policy is asked. */
const OUT =
  "script, noscript, template, iframe, frame, frameset, object, embed, applet, portal, fencedframe, base, link, meta[http-equiv]";

/** Fingers scroll in there, and don't zoom the app; the buttons zoom the page. */
const HEAD = `<meta http-equiv="Content-Security-Policy" content="${POLICY}"><meta http-equiv="x-dns-prefetch-control" content="off"><style>html{touch-action:pan-x pan-y}</style>`;

/**
 * In a message the page also fits itself to its edges and says how high it is.
 * Of all scripts only ours run, which have a word that nobody knew when the
 * page was written.
 */
function headInMessage(): string {
  const word = crypto.getRandomValues(new Uint32Array(4)).join("-");
  const scripts = [fitEdges, sayHeight, findPlaces, askMenu, sayPointed]
    .map((ours) => `<script nonce="${word}">(${ours.toString()})()</script>`)
    .join("");
  return `${HEAD.replace("'none'; ", () => `'none'; script-src 'nonce-${word}'; `)}<style>html{scrollbar-width:none}@media(pointer:coarse){html{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}}</style>${scripts}`;
}

export type CleanPage = {
  is: "page";
  /** As it can be shown without a thought. */
  html: string;
  /** As it is written: it only runs when a reader says so. */
  raw: string;
  wants: Wants;
  /** Made for a dark window. */
  dark: boolean;
  /** Nothing of it can be seen before its scripts run. */
  empty: boolean;
};
/** What a reader made of a file, where a page is a clean one. */
export type Drawable = Exclude<Shown, { is: "page" }> | CleanPage;

const loadReader = () => loadPart(() => import("../lib/file-worker.js"));
type Reader = Awaited<ReturnType<typeof loadReader>>;

/** What there is to see in a page, besides letters. */
const SEEN =
  "img, svg, video, audio, canvas, hr, input, button, select, textarea, meter, progress, [style]";

const TOO_MUCH = "There is too much in this page to show it here.";
/** The address of what is in the frame, for links to places in it. */
const OWN = "about:srcdoc";
/** So often a page is read and cleaned; a usual one is done after two. */
const MOST_ROUNDS = 6;

const parse = (html: string) =>
  new DOMParser().parseFromString(html, "text/html");

/** The page as it can be shown without a thought. */
export async function cleanPage(
  raw: string,
  /** As high as it is, right in a message, rather than in a window. */
  inMessage = false,
): Promise<CleanPage> {
  if (isSlowToRead(raw)) throw new Hopeless(TOO_MUCH);
  const reader = await loadReader();
  let page = parse(raw);
  const wants = wantsOf(page.querySelectorAll("*"));
  // The frame reads what was cleaned here once more, and a page can be written
  // so that something else comes out then: what was a text becomes a link. So
  // it is read and cleaned until nothing changes any more.
  let html = "";
  for (let round = 1; ; round++) {
    clean(page, reader, inMessage);
    const cleaned = `<!doctype html>${page.documentElement.outerHTML}`;
    if (cleaned === html) break;
    if (round === MOST_ROUNDS)
      throw new Hopeless(
        "This page is built in a way that can't be shown safely. Its code can be.",
      );
    html = cleaned;
    page = parse(html);
  }
  const { drawnBy, MOST_SHAPES, usedBy } = reader;
  const drawn =
    page.querySelector("svg") &&
    drawnBy<Element>(page.documentElement, (element) => ({
      id: element.id || null,
      // A link leads to a part, and doesn't draw it.
      uses: [...element.attributes].flatMap(({ name, value }) =>
        element.localName === "a" && /href$/i.test(name)
          ? []
          : usedBy(name, value),
      ),
      inside: element.children,
    }));
  if (drawn && drawn > MOST_SHAPES) throw new Hopeless(TOO_MUCH);
  const empty =
    page.body.querySelector(SEEN) === null &&
    !page.body.textContent?.replace(/\s/g, "");
  page.head.insertAdjacentHTML(
    "afterbegin",
    (inMessage ? headInMessage() : HEAD) + themeFor(raw),
  );
  return {
    is: "page",
    html: `<!doctype html>${page.documentElement.outerHTML}`,
    raw,
    wants,
    dark: isDark(raw),
    empty,
  };
}

/** Takes out of a page what acts, and what would load something. */
function clean(
  page: Document,
  { drawingIn, isTooMuch, ownPicture, safeLink }: Reader,
  inMessage: boolean,
): void {
  for (const element of page.querySelectorAll(OUT)) element.remove();
  // A drawing may also change where its links lead, and into which window, after this.
  for (const moves of page.querySelectorAll("animate, set"))
    if (/(?:href|target)\s*$/i.test(moves.getAttribute("attributeName") ?? ""))
      moves.remove();
  for (const element of page.querySelectorAll("*")) {
    for (const { name } of [...element.attributes])
      if (
        /^on|^(?:ping|attributionsrc|srcdoc|action|formaction|srcset|background|poster)$/i.test(
          name,
        )
      )
        element.removeAttribute(name);
    // Drawings point to their own parts with these. Formulas can be links.
    if (!element.matches("a, area"))
      for (const name of ["href", "xlink:href"])
        if (!/^(?:#|data:image\/)/i.test(element.getAttribute(name) ?? "#"))
          element.removeAttribute(name);
  }
  // Loading a picture from elsewhere would tell its owner who reads this.
  for (const picture of page.querySelectorAll("img")) {
    const from = picture.getAttribute("src") ?? "";
    if (ownPicture(from)) continue;
    const drawing = drawingIn(from);
    if (drawing !== null && !isTooMuch(drawing)) continue;
    const inside = picture.closest("a") !== null;
    const to = safeLink(from);
    const link = page.createElement(to && !inside ? "a" : "span");
    if (to && !inside) link.setAttribute("href", to);
    link.textContent = picture.alt || "Picture";
    link.setAttribute("title", from.slice(0, 500));
    picture.replaceWith(link);
  }
  for (const link of page.querySelectorAll("a, area")) {
    // Only a drawing in the page has these.
    link.removeAttribute("xlink:href");
    const from = link.getAttribute("href");
    if (from === null) continue;
    // One that has been cleaned before.
    const to = safeLink(
      from.startsWith(`${OWN}#`) ? from.slice(OWN.length) : from,
    );
    if (to === null) link.removeAttribute("href");
    else if (to.startsWith("#")) {
      // The frame's own address: "#place" alone would load the app into it.
      link.setAttribute("href", `${OWN}${to}`);
      link.removeAttribute("target");
    } else {
      link.setAttribute("href", to);
      link.setAttribute("target", "_blank");
      link.setAttribute("rel", "noreferrer noopener");
    }
  }
  readyGroups(page);
  readyTables(page);
  if (inMessage) {
    for (const style of page.querySelectorAll("style"))
      style.textContent = withoutWindow(style.textContent ?? "");
    for (const element of page.querySelectorAll("[style]"))
      element.setAttribute(
        "style",
        withoutWindow(element.getAttribute("style") ?? ""),
      );
  }
}

/**
 * A frame that fills its place, with the page in it larger or smaller. Without
 * paper, the chat shows behind a page that has no background of its own; a
 * browser allows that only where the frame is as dark as the page says it is.
 */
export const frameLook = (zoom: number, dark?: boolean) => ({
  className: `absolute top-0 left-0 origin-top-left border-0 ${dark === undefined ? "bg-white" : ""}`,
  style: {
    colorScheme: dark ? "dark" : "light",
    width: `${100 / zoom}%`,
    height: `${100 / zoom}%`,
    transform: `scale(${zoom})`,
  } satisfies CSSProperties,
});

const LINKS = "allow-popups allow-popups-to-escape-sandbox";

export const PageView = memo(function PageView({
  html: page,
  name,
  zoom = 1,
  dark,
  onHeight,
}: {
  /** As `cleanPage` gave it back. */
  html: string;
  name: string;
  zoom?: number;
  /** For one without paper: in a message, or made for a dark window. */
  dark?: boolean;
  /** For one that was made for a message, which says how high it is. */
  onHeight?: (height: number) => void;
}) {
  const is24h = useClock24h();
  const html = useMemo(() => pageOnClock(page, is24h), [page, is24h]);
  const frame = useRef<HTMLIFrameElement>(null);
  // As soon as the frame is there: in Safari it speaks before other effects run.
  useLayoutEffect(() => {
    if (!onHeight) return;
    const hear = ({ source, data }: MessageEvent) => {
      const { current: el } = frame;
      if (!el?.contentWindow || source !== el.contentWindow) return;
      const height = heightIn(data);
      if (height !== null) onHeight(height);
      const pointed = pointedIn(data);
      // FileControls.tsx looks for this.
      if (pointed !== null) el.toggleAttribute("data-pointed", pointed);
      // A page may never hear that the mouse has left it. The chat does.
      if (pointed)
        document.addEventListener(
          "mousemove",
          () => el.removeAttribute("data-pointed"),
          { once: true },
        );
      const at = menuIn(data);
      if (!at) return;
      // As if the frame were a part of the message.
      const { left, top } = el.getBoundingClientRect();
      el.dispatchEvent(
        new MouseEvent("contextmenu", {
          ...{ bubbles: true, cancelable: true, button: 2 },
          ...{ clientX: left + at.x, clientY: top + at.y },
        }),
      );
    };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, [onHeight]);
  /** The page that has loaded in the frame. */
  const held = useRef<string | null>(null);
  // Nothing in a page may load another one into its frame, where that would
  // look like a part of the chat. If one gets there after all, it goes again.
  // Safari also loads a page anew for a link to one of its own places.
  const onLoad = () => {
    const first = held.current !== html || html.includes(`"${OWN}#`);
    held.current = first ? html : null;
    if (!first && frame.current) frame.current.srcdoc = html;
  };
  return (
    <iframe
      ref={frame}
      onLoad={onLoad}
      data-scrolls
      title={name}
      srcDoc={html}
      // Its policy lets no script of the page's run in there either.
      sandbox={onHeight ? `allow-scripts ${LINKS}` : LINKS}
      referrerPolicy="no-referrer"
      {...frameLook(zoom, dark)}
    />
  );
});
