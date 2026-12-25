/**
 * Runs a web page from a message, like a browser would, and cut off from the
 * chat: in a frame of Switchboard's (run-page.ts in the API), whose policy
 * keeps it there. A frame of the chat's own would have Connect's policy, which
 * lets no script in from elsewhere, and could go to another address.
 */
import { heightIn, sayHeight } from "./page-height.js";
import { themeFor } from "./page-theme.js";
import { standIns } from "./run-shim.js";

/** What stands before all that acts in a page. Browsers show it in full anyway. */
const START = /^\uFEFF?(?:\s|<\?xml[^>]*>|<!--[^]*?-->)*(?:<!doctype[^>]*>)?/i;

/** Fingers scroll in there, and don't zoom the app; the buttons zoom the page. */
const STYLE = "<style>html{touch-action:pan-x pan-y}</style>";

/** The page with what it needs to live in its frame. */
export function runnable(html: string, hasBase: boolean): string {
  const [start] = START.exec(html) ?? [""];
  // Without an address of its own, its paths would lead to Switchboard.
  const base = hasBase ? "" : '<base href="about:srcdoc">';
  const scripts = [standIns, sayHeight]
    .map((script) => `<script>(${script.toString()})()</script>`)
    .join("");
  const theme = themeFor(html);
  return start + base + STYLE + theme + scripts + html.slice(start.length);
}

/** That it takes a page; that the page is there, or not any more. */
type Said =
  | { is: "ready" | "runs" | "gone" }
  | { is: "link"; to: string }
  | { is: "height"; height: number };

/**
 * What the frame says. The page is behind it, and may say anything as well:
 * all that comes of a word is a line about the page, a link in a new tab, and
 * how high the page is in a message.
 */
export function saidIn(data: unknown): Said | null {
  if (typeof data !== "object" || data === null) return null;
  const { powerChatRun: is, link } = data as Record<string, unknown>;
  if (is === "ready" || is === "runs" || is === "gone") return { is };
  if (is === "height") {
    const height = heightIn(data);
    return height === null ? null : { is, height };
  }
  if (is !== "link" || typeof link !== "string") return null;
  return URL.canParse(link) &&
    /^(?:https?|mailto):$/.test(new URL(link).protocol)
    ? { is, to: new URL(link).href }
    : null;
}
